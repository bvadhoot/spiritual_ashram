import { formatCurrency } from "@/lib/utils";

export const DONATION_STATUSES = ["pledged", "received", "cancelled"] as const;
export type DonationStatus = (typeof DONATION_STATUSES)[number];

export const DONATION_PAYMENT_MODES = [
  "upi",
  "bank",
  "cash",
  "cheque",
  "other",
] as const;
export type DonationPaymentMode = (typeof DONATION_PAYMENT_MODES)[number];

export type DonationSource = "website" | "office";

export const DONATION_STATUS_LABELS: Record<DonationStatus, string> = {
  pledged: "Pledged",
  received: "Received",
  cancelled: "Cancelled",
};

export const PAYMENT_MODE_LABELS: Record<DonationPaymentMode, string> = {
  upi: "UPI",
  bank: "Bank transfer",
  cash: "Cash",
  cheque: "Cheque",
  other: "Other",
};

export const DONATION_SOURCE_LABELS: Record<DonationSource, string> = {
  website: "Website",
  office: "Office",
};

/** One gift as the admin studio and the CSV export see it. */
export interface DonationRecord {
  id: string;
  reference: string;
  createdAt: string;
  createdOn: string;
  updatedAt: string;
  status: DonationStatus;
  donorName: string;
  donorPhone: string;
  donorEmail: string | null;
  amountPaise: number;
  designation: string;
  recurring: boolean;
  source: DonationSource;
  paymentMode: DonationPaymentMode | null;
  transactionRef: string | null;
  receivedOn: string | null;
  receivedBy: string | null;
  receiptNo: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  note: string | null;
}

export interface DonationFilters {
  status: DonationStatus | "all";
  /** `YYYY-MM`, filtering the date the office would report the gift under. */
  month: string;
  query: string;
  page: number;
}

export interface DonationTotals {
  receivedMonthPaise: number;
  receivedMonthCount: number;
  pledgedPaise: number;
  pledgedCount: number;
}

export type DonationRegisterView =
  | {
      status: "ready";
      records: DonationRecord[];
      totals: DonationTotals;
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }
  | { status: "unconfigured" | "schema" | "error" };

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Formats a stored `YYYY-MM-DD` without timezone or hydration surprises. */
export function formatDateOnly(value: string | null): string {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  const index = Number(month) - 1;
  if (!year || !day || !MONTH_NAMES[index]) return value;
  return `${Number(day)} ${MONTH_NAMES[index]} ${year}`;
}

/** `2026-11` → `Nov 2026`. */
export function formatMonthKey(value: string): string {
  const [year, month] = value.split("-");
  const index = Number(month) - 1;
  if (!year || !MONTH_NAMES[index]) return value;
  return `${MONTH_NAMES[index]} ${year}`;
}

/** Today in the ashram's timezone, as `YYYY-MM-DD`. Safe on client and server. */
export function todayInIndiaDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** The current financial month in IST, as `YYYY-MM`. */
export function currentMonthKey(date = new Date()): string {
  return todayInIndiaDate(date).slice(0, 7);
}

/** `2026-12` → `2027-01`. */
export function nextMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  if (!year || !month) return monthKey;
  return month === 12
    ? `${year + 1}-01`
    : `${year}-${String(month + 1).padStart(2, "0")}`;
}

export function formatDonationAmount(amountPaise: number): string {
  return formatCurrency(amountPaise / 100);
}

export function parseDonationStatus(value: unknown): DonationStatus | "all" {
  return typeof value === "string" &&
    (DONATION_STATUSES as readonly string[]).includes(value)
    ? (value as DonationStatus)
    : "all";
}

/** Accepts `YYYY-MM`; anything else means "all months". */
export function parseDonationMonth(value: unknown): string {
  if (typeof value !== "string") return "";
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : "";
}

export function parseDonationQuery(value: unknown): string {
  if (typeof value !== "string") return "";
  // D1 limits LIKE patterns to 50 bytes, and the pattern wraps the term in %.
  return value.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function parseDonationPage(value: unknown): number {
  const page =
    typeof value === "string" ? Number.parseInt(value, 10) : Number(value);
  return Number.isFinite(page) && page > 0 ? Math.min(page, 10_000) : 1;
}

/** Escapes LIKE wildcards so a search for "100%" does not match everything. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);

  let text = value;
  // Spreadsheet formula injection: Excel treats these prefixes as formulas.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export const DONATION_CSV_HEADER = [
  "Reference",
  "Created on",
  "Status",
  "Donor",
  "Phone",
  "Email",
  "Amount (INR)",
  "Seva",
  "Monthly",
  "Source",
  "Payment mode",
  "Transaction ref",
  "Received on",
  "Receipt no",
  "Note",
] as const;

/** CSV with a UTF-8 BOM so Excel reads rupee amounts and names correctly. */
export function donationsToCsv(records: DonationRecord[]): string {
  const rows = records.map((record) => [
    record.reference,
    record.createdOn,
    DONATION_STATUS_LABELS[record.status],
    record.donorName,
    record.donorPhone,
    record.donorEmail ?? "",
    (record.amountPaise / 100).toFixed(2),
    record.designation,
    record.recurring ? "Yes" : "No",
    DONATION_SOURCE_LABELS[record.source],
    record.paymentMode ? PAYMENT_MODE_LABELS[record.paymentMode] : "",
    record.transactionRef ?? "",
    record.receivedOn ?? "",
    record.receiptNo ?? "",
    record.note ?? "",
  ]);

  const lines = [DONATION_CSV_HEADER, ...rows].map((cells) =>
    cells.map(csvCell).join(","),
  );

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
