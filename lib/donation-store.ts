import { randomUUID } from "node:crypto";
import {
  getD1,
  type D1DatabaseLike,
  type D1PreparedStatement,
} from "@/lib/db";
import {
  currentMonthKey,
  escapeLikePattern,
  nextMonthKey,
  todayInIndiaDate,
  type DonationFilters,
  type DonationPaymentMode,
  type DonationRecord,
  type DonationRegisterView,
  type DonationSource,
  type DonationStatus,
  type DonationTotals,
} from "@/lib/donations";
import { normalizePhone } from "@/lib/phone";
import { createReference } from "@/lib/utils";
import type { DonationRequest } from "@/lib/validation";

const PAGE_SIZE = 25;
const EXPORT_LIMIT = 10_000;

/**
 * The runtime DDL mirrors db/migrations/0001_donations.sql. It runs once per
 * isolate and makes a fresh local database usable without a manual migration;
 * deployed environments still apply the versioned migration.
 */
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS donations (
    id              TEXT PRIMARY KEY,
    reference       TEXT NOT NULL UNIQUE,
    created_at      TEXT NOT NULL,
    created_on      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pledged'
                    CHECK (status IN ('pledged','received','cancelled')),
    donor_name      TEXT NOT NULL,
    donor_phone     TEXT NOT NULL,
    donor_email     TEXT,
    amount_paise    INTEGER NOT NULL CHECK (amount_paise > 0),
    currency        TEXT NOT NULL DEFAULT 'INR',
    designation     TEXT NOT NULL,
    recurring       INTEGER NOT NULL DEFAULT 0 CHECK (recurring IN (0,1)),
    updates_opt_in  INTEGER NOT NULL DEFAULT 0 CHECK (updates_opt_in IN (0,1)),
    member_enrolled INTEGER NOT NULL DEFAULT 0 CHECK (member_enrolled IN (0,1)),
    source          TEXT NOT NULL DEFAULT 'website'
                    CHECK (source IN ('website','office')),
    payment_mode    TEXT CHECK (payment_mode IS NULL OR payment_mode IN
                    ('upi','bank','cash','cheque','other')),
    transaction_ref TEXT,
    received_on     TEXT,
    received_by     TEXT,
    receipt_no      TEXT,
    cancelled_at    TEXT,
    cancelled_by    TEXT,
    cancel_reason   TEXT,
    note            TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_donations_created_on
    ON donations(created_on DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_donations_status_created
    ON donations(status, created_on DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_donations_received_on
    ON donations(received_on)`,
  `CREATE INDEX IF NOT EXISTS idx_donations_phone
    ON donations(donor_phone)`,
  `CREATE TABLE IF NOT EXISTS donation_events (
    id          TEXT PRIMARY KEY,
    donation_id TEXT NOT NULL,
    action      TEXT NOT NULL
                CHECK (action IN ('created','received','cancelled','updated','receipted')),
    from_status TEXT,
    to_status   TEXT,
    actor       TEXT NOT NULL,
    detail      TEXT,
    created_at  TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_donation_events_donation
    ON donation_events(donation_id, created_at)`,
];

export class DonationRegisterUnavailableError extends Error {
  readonly reason: "not-configured" | "schema";

  constructor(reason: "not-configured" | "schema") {
    super(
      reason === "not-configured"
        ? "The donation register is not connected. Bind the D1 database to DB in wrangler.jsonc."
        : "The donation register tables are missing. Apply db/migrations/0001_donations.sql to the D1 database.",
    );
    this.name = "DonationRegisterUnavailableError";
    this.reason = reason;
  }
}

export function isMissingDonationSchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such table|no such column/i.test(message);
}

let schemaPromise: Promise<void> | null = null;

async function ensureSchema(db: D1DatabaseLike): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await db.batch(
        SCHEMA_STATEMENTS.map((statement) => db.prepare(statement)),
      );
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

async function withDb<T>(
  operation: (db: D1DatabaseLike) => Promise<T>,
): Promise<T> {
  try {
    const db = await getD1();
    if (!db) throw new DonationRegisterUnavailableError("not-configured");
    await ensureSchema(db);
    return await operation(db);
  } catch (error) {
    if (error instanceof DonationRegisterUnavailableError) throw error;
    if (isMissingDonationSchema(error)) {
      throw new DonationRegisterUnavailableError("schema");
    }
    throw error;
  }
}

interface DonationDbRow {
  id: string;
  reference: string;
  created_at: string;
  created_on: string;
  updated_at: string;
  status: DonationStatus;
  donor_name: string;
  donor_phone: string;
  donor_email: string | null;
  amount_paise: number;
  currency: string;
  designation: string;
  recurring: number;
  updates_opt_in: number;
  member_enrolled: number;
  source: DonationSource;
  payment_mode: DonationPaymentMode | null;
  transaction_ref: string | null;
  received_on: string | null;
  received_by: string | null;
  receipt_no: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  note: string | null;
}

function mapRow(row: DonationDbRow): DonationRecord {
  return {
    id: row.id,
    reference: row.reference,
    createdAt: row.created_at,
    createdOn: row.created_on,
    updatedAt: row.updated_at,
    status: row.status,
    donorName: row.donor_name,
    donorPhone: row.donor_phone,
    donorEmail: row.donor_email,
    amountPaise: Number(row.amount_paise),
    designation: row.designation,
    recurring: Boolean(row.recurring),
    source: row.source,
    paymentMode: row.payment_mode,
    transactionRef: row.transaction_ref,
    receivedOn: row.received_on,
    receivedBy: row.received_by,
    receiptNo: row.receipt_no,
    cancelReason: row.cancel_reason,
    cancelledAt: row.cancelled_at,
    note: row.note,
  };
}

interface TotalsDbRow {
  received_paise: number;
  received_count: number;
  pledged_paise: number;
  pledged_count: number;
}

function buildWhere(filters: DonationFilters): {
  sql: string;
  values: unknown[];
} {
  const clauses: string[] = [];
  const values: unknown[] = [];

  if (filters.status !== "all") {
    clauses.push("status = ?");
    values.push(filters.status);
  }

  if (filters.month) {
    clauses.push(
      "COALESCE(received_on, created_on) >= ? AND COALESCE(received_on, created_on) < ?",
    );
    values.push(`${filters.month}-01`, `${nextMonthKey(filters.month)}-01`);
  }

  if (filters.query) {
    const like = `%${escapeLikePattern(filters.query)}%`;
    clauses.push(
      "(donor_name LIKE ? ESCAPE '\\' OR donor_phone LIKE ? ESCAPE '\\' OR reference LIKE ? ESCAPE '\\')",
    );
    values.push(like, like, like);
  }

  return {
    sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    values,
  };
}

const ORDER_BY =
  "ORDER BY COALESCE(received_on, created_on) DESC, created_at DESC";

async function loadRegister(
  db: D1DatabaseLike,
  filters: DonationFilters,
): Promise<{
  records: DonationRecord[];
  totals: DonationTotals;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const where = buildWhere(filters);

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS total FROM donations ${where.sql}`)
    .bind(...where.values)
    .first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, filters.page), totalPages);

  const month = currentMonthKey();
  const monthStart = `${month}-01`;
  const monthEnd = `${nextMonthKey(month)}-01`;

  const totalsRow = await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'received' AND received_on >= ? AND received_on < ? THEN amount_paise ELSE 0 END), 0) AS received_paise,
         COALESCE(SUM(CASE WHEN status = 'received' AND received_on >= ? AND received_on < ? THEN 1 ELSE 0 END), 0) AS received_count,
         COALESCE(SUM(CASE WHEN status = 'pledged' THEN amount_paise ELSE 0 END), 0) AS pledged_paise,
         COALESCE(SUM(CASE WHEN status = 'pledged' THEN 1 ELSE 0 END), 0) AS pledged_count
       FROM donations`,
    )
    .bind(monthStart, monthEnd, monthStart, monthEnd)
    .first<TotalsDbRow>();

  const rows = await db
    .prepare(
      `SELECT * FROM donations ${where.sql} ${ORDER_BY} LIMIT ? OFFSET ?`,
    )
    .bind(...where.values, PAGE_SIZE, (page - 1) * PAGE_SIZE)
    .all<DonationDbRow>();

  return {
    records: (rows.results ?? []).map(mapRow),
    totals: {
      receivedMonthPaise: Number(totalsRow?.received_paise ?? 0),
      receivedMonthCount: Number(totalsRow?.received_count ?? 0),
      pledgedPaise: Number(totalsRow?.pledged_paise ?? 0),
      pledgedCount: Number(totalsRow?.pledged_count ?? 0),
    },
    total,
    page,
    pageSize: PAGE_SIZE,
    totalPages,
  };
}

/** Admin page view: never throws for a missing binding or table. */
export async function getDonationRegisterView(
  filters: DonationFilters,
): Promise<DonationRegisterView> {
  const db = await getD1();
  if (!db) return { status: "unconfigured" };

  try {
    await ensureSchema(db);
    const data = await loadRegister(db, filters);
    return { status: "ready", ...data };
  } catch (error) {
    if (isMissingDonationSchema(error)) return { status: "schema" };
    console.error("Donation register: could not load", error);
    return { status: "error" };
  }
}

function insertEvent(
  db: D1DatabaseLike,
  input: {
    donationId: string;
    action: "created" | "received" | "cancelled" | "updated";
    fromStatus: DonationStatus | null;
    toStatus: DonationStatus | null;
    actor: string;
    detail: string | null;
    createdAt: string;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO donation_events
         (id, donation_id, action, from_status, to_status, actor, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      randomUUID(),
      input.donationId,
      input.action,
      input.fromStatus,
      input.toStatus,
      input.actor,
      input.detail,
      input.createdAt,
    );
}

const INSERT_PLEDGE_SQL = `INSERT INTO donations (
  id, reference, created_at, created_on, updated_at, status,
  donor_name, donor_phone, donor_email, amount_paise, currency, designation,
  recurring, updates_opt_in, member_enrolled, source, note
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Stores a website pledge. Throws when the register is not available. */
export async function recordDonationPledge(
  gift: DonationRequest,
  reference: string,
): Promise<void> {
  await withDb(async (db) => {
    const id = randomUUID();
    const now = new Date().toISOString();
    const createdOn = todayInIndiaDate();
    const amountPaise = Math.round(gift.amount * 100);

    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      throw new Error("Donation amount is not valid.");
    }

    await db.batch([
      db
        .prepare(INSERT_PLEDGE_SQL)
        .bind(
          id,
          reference,
          now,
          createdOn,
          now,
          "pledged",
          gift.name,
          normalizePhone(gift.phone) || gift.phone,
          gift.email || null,
          amountPaise,
          "INR",
          gift.designation,
          gift.recurring ? 1 : 0,
          gift.updatesOptIn ? 1 : 0,
          0,
          "website",
          null,
        ),
      insertEvent(db, {
        donationId: id,
        action: "created",
        fromStatus: null,
        toStatus: "pledged",
        actor: "website",
        detail: `Pledge ${reference} recorded from the website`,
        createdAt: now,
      }),
    ]);
  });
}

export interface OfficeDonationInput {
  name: string;
  phone: string;
  email: string;
  amount: number;
  designation: string;
  mode: "cash" | "cheque";
  receivedOn: string;
  transactionRef: string;
  receiptNo: string;
  note: string;
}

const INSERT_OFFICE_SQL = `INSERT INTO donations (
  id, reference, created_at, created_on, updated_at, status,
  donor_name, donor_phone, donor_email, amount_paise, currency, designation,
  recurring, updates_opt_in, member_enrolled, source, payment_mode,
  transaction_ref, received_on, received_by, receipt_no, note
) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, 0, 0, 0, 'office', ?, ?, ?, ?, ?, ?)`;

/** Cash or cheque gift entered by the office, already received. */
export async function recordOfficeDonation(
  input: OfficeDonationInput,
  actor: string,
): Promise<{ reference: string }> {
  return withDb(async (db) => {
    const id = randomUUID();
    const reference = createReference("SEVA");
    const now = new Date().toISOString();
    const createdOn = todayInIndiaDate();
    const amountPaise = Math.round(input.amount * 100);

    await db.batch([
      db
        .prepare(INSERT_OFFICE_SQL)
        .bind(
          id,
          reference,
          now,
          createdOn,
          now,
          input.name,
          normalizePhone(input.phone) || input.phone,
          input.email || null,
          amountPaise,
          "INR",
          input.designation,
          input.mode,
          input.transactionRef || null,
          input.receivedOn,
          actor,
          input.receiptNo || null,
          input.note || null,
        ),
      insertEvent(db, {
        donationId: id,
        action: "created",
        fromStatus: null,
        toStatus: "received",
        actor,
        detail: `${input.mode === "cash" ? "Cash" : "Cheque"} offering entered by the office`,
        createdAt: now,
      }),
      insertEvent(db, {
        donationId: id,
        action: "received",
        fromStatus: "pledged",
        toStatus: "received",
        actor,
        detail: input.transactionRef
          ? `Received · ${input.transactionRef}`
          : "Received by the office",
        createdAt: now,
      }),
    ]);

    return { reference };
  });
}

export interface DonationReceiptInput {
  mode: DonationPaymentMode;
  transactionRef: string;
  receivedOn: string;
  receiptNo: string;
  note: string;
}

export type DonationMutationResult = "updated" | "not-found" | "conflict";

const RECEIVE_EVENT_SQL = `INSERT INTO donation_events
  (id, donation_id, action, from_status, to_status, actor, detail, created_at)
  SELECT ?, id, 'received', 'pledged', 'received', ?, ?, ?
  FROM donations
  WHERE id = ? AND status = 'received' AND updated_at = ?`;

/** Marks a pledged gift received. The conditional update prevents double work. */
export async function markDonationReceived(
  id: string,
  input: DonationReceiptInput,
  actor: string,
): Promise<DonationMutationResult> {
  return withDb(async (db) => {
    const now = new Date().toISOString();
    const detail = input.transactionRef
      ? `Received via ${input.mode} · ${input.transactionRef}`
      : `Received via ${input.mode}`;

    const [update] = await db.batch([
      db
        .prepare(
          `UPDATE donations
             SET status = 'received', payment_mode = ?, transaction_ref = ?,
                 received_on = ?, received_by = ?, receipt_no = ?,
                 note = ?, updated_at = ?
           WHERE id = ? AND status = 'pledged'`,
        )
        .bind(
          input.mode,
          input.transactionRef || null,
          input.receivedOn,
          actor,
          input.receiptNo || null,
          input.note || null,
          now,
          id,
        ),
      db
        .prepare(RECEIVE_EVENT_SQL)
        .bind(randomUUID(), actor, detail, now, id, now),
    ]);

    if ((update?.meta?.changes ?? 0) > 0) return "updated";

    const existing = await db
      .prepare("SELECT status FROM donations WHERE id = ?")
      .bind(id)
      .first<{ status: string }>();
    return existing ? "conflict" : "not-found";
  });
}

const CANCEL_EVENT_SQL = `INSERT INTO donation_events
  (id, donation_id, action, from_status, to_status, actor, detail, created_at)
  SELECT ?, id, 'cancelled',
         CASE WHEN received_on IS NOT NULL THEN 'received' ELSE 'pledged' END,
         'cancelled', ?, ?, ?
  FROM donations
  WHERE id = ? AND status = 'cancelled' AND updated_at = ?`;

export async function cancelDonation(
  id: string,
  reason: string,
  actor: string,
): Promise<DonationMutationResult> {
  return withDb(async (db) => {
    const now = new Date().toISOString();

    const [update] = await db.batch([
      db
        .prepare(
          `UPDATE donations
             SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?,
                 cancelled_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('pledged', 'received')`,
        )
        .bind(reason, actor, now, now, id),
      db
        .prepare(CANCEL_EVENT_SQL)
        .bind(randomUUID(), actor, reason, now, id, now),
    ]);

    if ((update?.meta?.changes ?? 0) > 0) return "updated";

    const existing = await db
      .prepare("SELECT status FROM donations WHERE id = ?")
      .bind(id)
      .first<{ status: string }>();
    return existing ? "conflict" : "not-found";
  });
}

const NOTE_EVENT_SQL = `INSERT INTO donation_events
  (id, donation_id, action, from_status, to_status, actor, detail, created_at)
  SELECT ?, id, 'updated', status, status, ?, ?, ?
  FROM donations
  WHERE id = ? AND updated_at = ?`;

export async function updateDonationNote(
  id: string,
  note: string,
  actor: string,
): Promise<DonationMutationResult> {
  return withDb(async (db) => {
    const now = new Date().toISOString();

    const [update] = await db.batch([
      db
        .prepare(
          "UPDATE donations SET note = ?, updated_at = ? WHERE id = ?",
        )
        .bind(note || null, now, id),
      db
        .prepare(NOTE_EVENT_SQL)
        .bind(randomUUID(), actor, note ? "Office note updated" : "Office note cleared", now, id, now),
    ]);

    if ((update?.meta?.changes ?? 0) > 0) return "updated";

    const existing = await db
      .prepare("SELECT id FROM donations WHERE id = ?")
      .bind(id)
      .first<{ id: string }>();
    return existing ? "conflict" : "not-found";
  });
}

/** Every row matching the admin filters, for the CSV download. */
export async function listDonationsForExport(
  filters: DonationFilters,
): Promise<DonationRecord[]> {
  return withDb(async (db) => {
    const where = buildWhere(filters);
    const rows = await db
      .prepare(
        `SELECT * FROM donations ${where.sql} ${ORDER_BY} LIMIT ${EXPORT_LIMIT}`,
      )
      .bind(...where.values)
      .all<DonationDbRow>();
    return (rows.results ?? []).map(mapRow);
  });
}
