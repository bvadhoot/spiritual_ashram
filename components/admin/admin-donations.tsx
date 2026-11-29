"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  HandCoins,
  Loader2,
  Plus,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  validateCashDonation,
  validateDonationCancellation,
  validateDonationNote,
  validateDonationReceipt,
  type AdminCashDonationInput,
  type AdminDonationCancellationInput,
  type AdminDonationNoteInput,
  type AdminDonationReceiptInput,
} from "@/lib/admin-validation";
import {
  DONATION_PAYMENT_MODES,
  DONATION_STATUSES,
  DONATION_STATUS_LABELS,
  PAYMENT_MODE_LABELS,
  formatDateOnly,
  formatDonationAmount,
  formatMonthKey,
  todayInIndiaDate,
  type DonationFilters,
  type DonationPaymentMode,
  type DonationRecord,
  type DonationRegisterView,
  type DonationStatus,
} from "@/lib/donations";
import { site } from "@/lib/site";
import { useDialog } from "@/lib/use-dialog";
import type { FieldErrors } from "@/lib/validation";

const inputClass =
  "w-full rounded-xl border border-maroon/15 bg-white px-3.5 py-2.5 text-sm text-ink shadow-[0_2px_8px_-6px_rgba(74,28,28,0.3)] transition placeholder:text-ink-soft/45 focus:border-gold focus:ring-2 focus:ring-gold/25 focus:outline-none aria-[invalid=true]:border-red-500";

const labelClass =
  "mb-1.5 block text-[0.66rem] font-semibold tracking-[0.1em] text-maroon uppercase";

interface Props {
  view: DonationRegisterView;
  filters: DonationFilters;
  monthLabel: string;
}

function exportHref(filters: DonationFilters): string {
  const params = new URLSearchParams();
  if (filters.status !== "all") params.set("dstatus", filters.status);
  if (filters.month) params.set("dmonth", filters.month);
  if (filters.query) params.set("dq", filters.query);
  const query = params.toString();
  return `/api/admin/donations/export${query ? `?${query}` : ""}`;
}

function buildPageHref(filters: DonationFilters, page: number): string {
  const params = new URLSearchParams({ tab: "donations" });
  if (filters.status !== "all") params.set("dstatus", filters.status);
  if (filters.month) params.set("dmonth", filters.month);
  if (filters.query) params.set("dq", filters.query);
  if (page > 1) params.set("dpage", String(page));
  return `/admin?${params.toString()}`;
}

function StatusBadge({ status }: { status: DonationStatus }) {
  const tone =
    status === "received"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : status === "pledged"
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : "border-maroon/20 bg-cream-100 text-maroon/70";

  return (
    <span
      className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 text-[0.6rem] font-semibold tracking-[0.08em] uppercase ${tone}`}
    >
      {DONATION_STATUS_LABELS[status]}
    </span>
  );
}

function paymentLabel(record: DonationRecord): string {
  if (record.paymentMode) {
    const mode = PAYMENT_MODE_LABELS[record.paymentMode];
    return record.transactionRef ? `${mode} · ${record.transactionRef}` : mode;
  }
  return record.status === "cancelled" ? "—" : "Awaiting transfer";
}

function Metric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="rounded-2xl border border-maroon/10 bg-white p-4 shadow-[0_10px_30px_-24px_rgba(74,28,28,0.5)]">
      <p className="text-[0.58rem] font-semibold tracking-[0.14em] text-ink-soft/60 uppercase">
        {label}
      </p>
      <p className="mt-2 font-serif text-xl text-maroon sm:text-2xl">{value}</p>
      <p className="mt-1 text-[0.64rem] text-ink-soft/70">{note}</p>
    </div>
  );
}

function RegisterSetup({
  status,
}: {
  status: "unconfigured" | "schema" | "error";
}) {
  const title =
    status === "unconfigured"
      ? "Donation register not connected"
      : status === "schema"
        ? "Donation tables are missing"
        : "The register could not be loaded";

  const body =
    status === "unconfigured"
      ? "The Donations tab reads a D1 database. Add the DB binding to the Worker and deploy; no R2 bucket or payment method is needed."
      : status === "schema"
        ? "The D1 database is connected, but its tables have not been created yet. Apply the migration once."
        : "The database answered with an error. Check the Worker logs for the exact message before retrying.";

  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-maroon text-gold">
          <Database className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-xl">{title}</h2>
          <p className="mt-1.5 text-[0.78rem] leading-relaxed">{body}</p>

          {status === "error" ? null : (
            <pre className="mt-4 overflow-x-auto rounded-xl bg-white px-3.5 py-3 font-mono text-[0.68rem] leading-relaxed text-maroon">
              {status === "unconfigured"
                ? "npm run db:migrate:remote\nnpx wrangler deploy --config wrangler.preview.jsonc"
                : "npm run db:migrate:local\nnpm run db:migrate:remote"}
            </pre>
          )}

          <p className="mt-3 text-[0.68rem] text-amber-900/70">
            Locally, run <code className="rounded bg-white px-1">npm run db:migrate:local</code>{" "}
            once, then restart the dev server if the binding was just added.
          </p>
        </div>
      </div>
    </section>
  );
}

interface DialogProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

function Modal({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(true, panelRef, onClose);

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-maroon-deep/55 backdrop-blur-sm sm:items-center sm:p-6">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl focus:outline-none sm:max-w-lg sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4 border-b border-maroon/10 pb-4">
          <div>
            <h2 id={titleId} className="text-xl">
              {title}
            </h2>
            <p className="mt-1 text-[0.74rem] leading-relaxed text-ink-soft">
              {description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-maroon/15 text-maroon/70 transition hover:border-gold hover:text-maroon"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

function FormMessage({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="mt-3 flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[0.72rem] leading-relaxed text-red-800"
    >
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1 text-xs text-red-700" role="alert">
      {message}
    </p>
  );
}

function ReceiveDialog({
  record,
  onClose,
  onDone,
}: DialogProps & { record: DonationRecord }) {
  const [values, setValues] = useState<AdminDonationReceiptInput>({
    mode: "upi",
    transactionRef: "",
    receivedOn: todayInIndiaDate(),
    receiptNo: "",
    note: record.note ?? "",
  });
  const [errors, setErrors] = useState<
    FieldErrors<AdminDonationReceiptInput>
  >({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  function update<K extends keyof AdminDonationReceiptInput>(
    field: K,
    value: AdminDonationReceiptInput[K],
  ) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    const validation = validateDonationReceipt(values);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSaving(true);

    try {
      const response = await fetch("/api/admin/donations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "receive",
          ...validation.data,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        errors?: FieldErrors<AdminDonationReceiptInput>;
      };

      if (!response.ok || !result.ok) {
        if (result.errors) setErrors(result.errors);
        throw new Error(result.error ?? "The gift could not be marked received.");
      }

      onDone(`${record.donorName}'s gift is marked received.`);
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "The gift could not be marked received.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Mark gift received"
      description={`${record.donorName} · ${formatDonationAmount(record.amountPaise)} · ${record.reference}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="receive-mode" className={labelClass}>
              Received by
            </label>
            <select
              id="receive-mode"
              value={values.mode}
              onChange={(event) =>
                update("mode", event.target.value as DonationPaymentMode)
              }
              aria-invalid={Boolean(errors.mode)}
              className={inputClass}
            >
              {DONATION_PAYMENT_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {PAYMENT_MODE_LABELS[mode]}
                </option>
              ))}
            </select>
            <FieldError message={errors.mode} />
          </div>

          <div>
            <label htmlFor="receive-date" className={labelClass}>
              Received on
            </label>
            <input
              id="receive-date"
              type="date"
              value={values.receivedOn}
              max={todayInIndiaDate()}
              onChange={(event) => update("receivedOn", event.target.value)}
              aria-invalid={Boolean(errors.receivedOn)}
              className={inputClass}
            />
            <FieldError message={errors.receivedOn} />
          </div>
        </div>

        <div>
          <label htmlFor="receive-ref" className={labelClass}>
            Transaction / UTR / cheque no.{" "}
            <span className="text-ink-soft/45">(recommended)</span>
          </label>
          <input
            id="receive-ref"
            value={values.transactionRef}
            onChange={(event) => update("transactionRef", event.target.value)}
            aria-invalid={Boolean(errors.transactionRef)}
            className={inputClass}
            placeholder="UPI reference, UTR or cheque number"
          />
          <FieldError message={errors.transactionRef} />
        </div>

        <div>
          <label htmlFor="receive-receipt" className={labelClass}>
            80G receipt no. <span className="text-ink-soft/45">(optional)</span>
          </label>
          <input
            id="receive-receipt"
            value={values.receiptNo}
            onChange={(event) => update("receiptNo", event.target.value)}
            className={inputClass}
            placeholder="Issued by the office"
          />
        </div>

        <div>
          <label htmlFor="receive-note" className={labelClass}>
            Office note <span className="text-ink-soft/45">(optional)</span>
          </label>
          <textarea
            id="receive-note"
            value={values.note}
            onChange={(event) => update("note", event.target.value)}
            rows={2}
            className={inputClass}
            placeholder="Anything the accountant should know"
          />
        </div>

        <FormMessage message={message} />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Mark received
              </>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CancelDialog({
  record,
  onClose,
  onDone,
}: DialogProps & { record: DonationRecord }) {
  const [values, setValues] = useState<AdminDonationCancellationInput>({
    reason: "",
  });
  const [errors, setErrors] = useState<
    FieldErrors<AdminDonationCancellationInput>
  >({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    const validation = validateDonationCancellation(values);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSaving(true);

    try {
      const response = await fetch("/api/admin/donations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "cancel",
          reason: validation.data.reason,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        errors?: FieldErrors<AdminDonationCancellationInput>;
      };

      if (!response.ok || !result.ok) {
        if (result.errors) setErrors(result.errors);
        throw new Error(result.error ?? "The gift could not be cancelled.");
      }

      onDone(`${record.donorName}'s gift is marked cancelled.`);
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "The gift could not be cancelled.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Cancel this gift"
      description="The row stays in the register for the audit trail. It is never deleted."
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-xl border border-maroon/10 bg-cream-100/70 px-3.5 py-3 text-[0.76rem] text-ink-soft">
          <strong className="text-maroon">{record.donorName}</strong> ·{" "}
          {formatDonationAmount(record.amountPaise)} · {record.reference}
          {record.status === "received" ? (
            <span className="mt-1 block text-[0.68rem] text-amber-800">
              This gift is already marked received. Cancelling it reverses the
              register entry.
            </span>
          ) : null}
        </div>

        <div>
          <label htmlFor="cancel-reason" className={labelClass}>
            Reason <span className="text-maroon/45">*</span>
          </label>
          <textarea
            id="cancel-reason"
            value={values.reason}
            onChange={(event) => {
              setValues({ reason: event.target.value });
              setErrors({});
            }}
            rows={3}
            aria-invalid={Boolean(errors.reason)}
            className={inputClass}
            placeholder="No transfer received, duplicate entry, test gift…"
          />
          <FieldError message={errors.reason} />
        </div>

        <FormMessage message={message} />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Keep gift
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Cancelling…
              </>
            ) : (
              "Cancel gift"
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NoteDialog({
  record,
  onClose,
  onDone,
}: DialogProps & { record: DonationRecord }) {
  const [values, setValues] = useState<AdminDonationNoteInput>({
    note: record.note ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setSaving(true);

    try {
      const validation = validateDonationNote(values);
      if (!validation.ok) {
        throw new Error("Please check the note.");
      }

      const response = await fetch("/api/admin/donations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          action: "note",
          note: validation.data.note,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };

      if (!response.ok || !result.ok) {
        throw new Error(result.error ?? "The note could not be saved.");
      }

      onDone(`Note updated for ${record.donorName}.`);
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "The note could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Office note"
      description={`${record.donorName} · ${record.reference}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <textarea
          value={values.note}
          onChange={(event) => setValues({ note: event.target.value })}
          rows={4}
          maxLength={300}
          className={inputClass}
          placeholder="A short note for the office"
          aria-label="Office note"
        />
        <FormMessage message={message} />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : (
              "Save note"
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface CashValues extends Omit<AdminCashDonationInput, "amount"> {
  amount: string;
}

function CashDialog({ onClose, onDone }: DialogProps) {
  const [values, setValues] = useState<CashValues>({
    name: "",
    phone: "",
    email: "",
    amount: "",
    designation: site.donation.designations[0],
    mode: "cash",
    receivedOn: todayInIndiaDate(),
    transactionRef: "",
    receiptNo: "",
    note: "",
  });
  const [errors, setErrors] = useState<FieldErrors<AdminCashDonationInput>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  function update<K extends keyof CashValues>(
    field: K,
    value: CashValues[K],
  ) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    const validation = validateCashDonation(values);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSaving(true);

    try {
      const response = await fetch("/api/admin/donations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validation.data),
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        reference?: string;
        error?: string;
        errors?: FieldErrors<AdminCashDonationInput>;
      };

      if (!response.ok || !result.ok) {
        if (result.errors) setErrors(result.errors);
        throw new Error(result.error ?? "The cash offering could not be saved.");
      }

      onDone(
        `Recorded ${formatDonationAmount(Number(validation.data.amount) * 100)} from ${validation.data.name}.`,
      );
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "The cash offering could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Record a cash or cheque gift"
      description="Use this for offerings handed to the office, so the register matches the accounts."
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cash-name" className={labelClass}>
              Donor name <span className="text-maroon/45">*</span>
            </label>
            <input
              id="cash-name"
              value={values.name}
              onChange={(event) => update("name", event.target.value)}
              aria-invalid={Boolean(errors.name)}
              className={inputClass}
              placeholder="Full name"
            />
            <FieldError message={errors.name} />
          </div>

          <div>
            <label htmlFor="cash-amount" className={labelClass}>
              Amount (₹) <span className="text-maroon/45">*</span>
            </label>
            <input
              id="cash-amount"
              type="number"
              inputMode="numeric"
              min={1}
              max={site.donation.max}
              step={1}
              value={values.amount}
              onChange={(event) => update("amount", event.target.value)}
              aria-invalid={Boolean(errors.amount)}
              className={inputClass}
              placeholder="1100"
            />
            <FieldError message={errors.amount} />
          </div>

          <div>
            <label htmlFor="cash-phone" className={labelClass}>
              Phone <span className="text-ink-soft/45">(optional)</span>
            </label>
            <input
              id="cash-phone"
              type="tel"
              value={values.phone}
              onChange={(event) => update("phone", event.target.value)}
              aria-invalid={Boolean(errors.phone)}
              className={inputClass}
              placeholder="+91 98765 43210"
            />
            <FieldError message={errors.phone} />
          </div>

          <div>
            <label htmlFor="cash-email" className={labelClass}>
              Email <span className="text-ink-soft/45">(optional)</span>
            </label>
            <input
              id="cash-email"
              type="email"
              value={values.email}
              onChange={(event) => update("email", event.target.value)}
              aria-invalid={Boolean(errors.email)}
              className={inputClass}
              placeholder="donor@example.com"
            />
            <FieldError message={errors.email} />
          </div>

          <div>
            <label htmlFor="cash-seva" className={labelClass}>
              Seva
            </label>
            <select
              id="cash-seva"
              value={values.designation}
              onChange={(event) => update("designation", event.target.value)}
              className={inputClass}
            >
              {site.donation.designations.map((designation) => (
                <option key={designation} value={designation}>
                  {designation}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="cash-mode" className={labelClass}>
              Received as
            </label>
            <select
              id="cash-mode"
              value={values.mode}
              onChange={(event) =>
                update("mode", event.target.value as "cash" | "cheque")
              }
              aria-invalid={Boolean(errors.mode)}
              className={inputClass}
            >
              <option value="cash">Cash</option>
              <option value="cheque">Cheque</option>
            </select>
            <FieldError message={errors.mode} />
          </div>

          <div>
            <label htmlFor="cash-date" className={labelClass}>
              Received on
            </label>
            <input
              id="cash-date"
              type="date"
              value={values.receivedOn}
              max={todayInIndiaDate()}
              onChange={(event) => update("receivedOn", event.target.value)}
              aria-invalid={Boolean(errors.receivedOn)}
              className={inputClass}
            />
            <FieldError message={errors.receivedOn} />
          </div>

          <div>
            <label htmlFor="cash-ref" className={labelClass}>
              Cheque / transaction no.
            </label>
            <input
              id="cash-ref"
              value={values.transactionRef}
              onChange={(event) => update("transactionRef", event.target.value)}
              aria-invalid={Boolean(errors.transactionRef)}
              className={inputClass}
              placeholder="Required for a cheque"
            />
            <FieldError message={errors.transactionRef} />
          </div>
        </div>

        <div>
          <label htmlFor="cash-note" className={labelClass}>
            Note <span className="text-ink-soft/45">(optional)</span>
          </label>
          <textarea
            id="cash-note"
            value={values.note}
            onChange={(event) => update("note", event.target.value)}
            rows={2}
            className={inputClass}
            placeholder="For example: handed at the office after satsang"
          />
        </div>

        <FormMessage message={message} />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Recording…
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Record gift
              </>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function AdminDonations({ view, filters, monthLabel }: Props) {
  const router = useRouter();
  const [receiving, setReceiving] = useState<DonationRecord | null>(null);
  const [cancelling, setCancelling] = useState<DonationRecord | null>(null);
  const [noting, setNoting] = useState<DonationRecord | null>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const [notice, setNotice] = useState("");

  if (view.status !== "ready") {
    return <RegisterSetup status={view.status} />;
  }

  function handleDone(message: string) {
    setReceiving(null);
    setCancelling(null);
    setNoting(null);
    setCashOpen(false);
    setNotice(message);
    router.refresh();
  }

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const params = new URLSearchParams({ tab: "donations" });

    const status = String(data.get("dstatus") ?? "all");
    if (status !== "all") params.set("dstatus", status);

    const month = String(data.get("dmonth") ?? "");
    if (month) params.set("dmonth", month);

    const query = String(data.get("dq") ?? "").trim();
    if (query) params.set("dq", query);

    router.push(`/admin?${params.toString()}`);
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow flex items-center gap-2">
            <HandCoins className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
            Donation register
          </p>
          <h2 className="mt-1 text-xl">Offerings and pledges</h2>
          <p className="mt-1 text-[0.76rem] leading-relaxed text-ink-soft">
            Website pledges arrive here automatically. Confirm them once the
            transfer reaches the ashram&rsquo;s account.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setCashOpen(true)}
          >
            <Banknote className="h-4 w-4" aria-hidden="true" />
            Record cash / cheque
          </Button>
          <a
            href={exportHref(filters)}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-maroon/20 px-4 py-2 text-[0.68rem] font-semibold text-maroon transition hover:border-gold hover:bg-cream-100"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </a>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[0.76rem] text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice("")}
            aria-label="Dismiss message"
            className="text-emerald-700/70 hover:text-emerald-900"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric
          label={`Received · ${monthLabel}`}
          value={formatDonationAmount(view.totals.receivedMonthPaise)}
          note={`${view.totals.receivedMonthCount} gift${view.totals.receivedMonthCount === 1 ? "" : "s"} confirmed`}
        />
        <Metric
          label="Pledged, not received"
          value={formatDonationAmount(view.totals.pledgedPaise)}
          note={`${view.totals.pledgedCount} awaiting confirmation`}
        />
        <Metric
          label="Average gift this month"
          value={formatDonationAmount(
            view.totals.receivedMonthCount > 0
              ? Math.round(
                  view.totals.receivedMonthPaise /
                    view.totals.receivedMonthCount,
                )
              : 0,
          )}
          note="Confirmed gifts only"
        />
        <Metric
          label="Rows in this view"
          value={String(view.total)}
          note={
            filters.status === "all"
              ? "All statuses"
              : DONATION_STATUS_LABELS[filters.status]
          }
        />
      </div>

      <form
        onSubmit={applyFilters}
        className="grid gap-2 rounded-2xl border border-maroon/10 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_10rem_11rem_auto]"
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-soft/40"
            aria-hidden="true"
          />
          <input
            name="dq"
            defaultValue={filters.query}
            placeholder="Name, phone or reference"
            aria-label="Search donations"
            className={`${inputClass} pl-9`}
          />
        </div>

        <select
          name="dstatus"
          defaultValue={filters.status}
          aria-label="Filter by status"
          className={inputClass}
        >
          <option value="all">All statuses</option>
          {DONATION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {DONATION_STATUS_LABELS[status]}
            </option>
          ))}
        </select>

        <input
          name="dmonth"
          type="month"
          defaultValue={filters.month}
          aria-label="Filter by month"
          className={inputClass}
        />

        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" className="flex-1 sm:flex-none">
            Apply
          </Button>
          <Link
            href="/admin?tab=donations"
            className="rounded-full px-2.5 py-2 text-[0.66rem] font-semibold text-maroon/70 underline decoration-gold/50 underline-offset-4 hover:text-maroon"
          >
            Clear
          </Link>
        </div>
      </form>

      <div className="overflow-hidden rounded-2xl border border-maroon/10 bg-white shadow-card">
        <div className="hidden border-b border-maroon/10 bg-cream-100/50 px-4 py-2.5 text-[0.58rem] font-semibold tracking-[0.12em] text-ink-soft/60 uppercase md:grid md:grid-cols-[7.5rem_minmax(0,1.4fr)_9rem_7rem_10rem_auto] md:items-center md:gap-3">
          <span>Date</span>
          <span>Devotee</span>
          <span>Seva</span>
          <span>Amount</span>
          <span>Status</span>
          <span className="text-right">Actions</span>
        </div>

        {view.records.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <HandCoins
              className="mx-auto h-7 w-7 text-gold/70"
              aria-hidden="true"
            />
            <p className="mt-3 font-serif text-lg text-maroon">
              No gifts match these filters
            </p>
            <p className="mt-1 text-[0.74rem] text-ink-soft">
              Try clearing the search, or record a cash offering received at the
              office.
            </p>
          </div>
        ) : (
          <div>
            {view.records.map((record) => (
              <article
                key={record.id}
                className="grid gap-2 border-b border-maroon/8 px-4 py-4 last:border-b-0 md:grid-cols-[7.5rem_minmax(0,1.4fr)_9rem_7rem_10rem_auto] md:items-center md:gap-3"
              >
                <div className="flex items-center justify-between gap-2 md:block">
                  <div>
                    <p className="text-[0.72rem] text-ink-soft">
                      {formatDateOnly(record.createdOn)}
                    </p>
                    {record.receivedOn ? (
                      <p className="text-[0.6rem] text-emerald-800/80">
                        Received {formatDateOnly(record.receivedOn)}
                      </p>
                    ) : null}
                  </div>
                  <span className="md:hidden">
                    <StatusBadge status={record.status} />
                  </span>
                </div>

                <div className="min-w-0">
                  <p className="truncate font-serif text-[0.98rem] text-maroon">
                    {record.donorName}
                  </p>
                  <p className="mt-0.5 truncate text-[0.66rem] text-ink-soft">
                    {record.donorPhone}
                    {record.recurring ? " · Monthly intent" : ""}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-[0.6rem] text-ink-soft/60">
                    {record.reference} · {record.source === "office" ? "Office" : "Website"}
                  </p>
                </div>

                <div className="text-[0.74rem] text-ink-soft">
                  {record.designation}
                </div>

                <div className="font-serif text-[1.02rem] text-maroon tabular-nums">
                  {formatDonationAmount(record.amountPaise)}
                </div>

                <div className="hidden md:block">
                  <StatusBadge status={record.status} />
                  <p className="mt-1 text-[0.6rem] text-ink-soft/70">
                    {paymentLabel(record)}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5 md:justify-end">
                  {record.status === "pledged" ? (
                    <button
                      type="button"
                      onClick={() => setReceiving(record)}
                      className="rounded-full border border-maroon/20 bg-maroon px-3 py-1 text-[0.62rem] font-semibold text-cream transition hover:bg-maroon-deep"
                    >
                      Mark received
                    </button>
                  ) : null}

                  {record.status !== "cancelled" ? (
                    <button
                      type="button"
                      onClick={() => setCancelling(record)}
                      className="rounded-full border border-maroon/20 bg-white px-3 py-1 text-[0.62rem] font-semibold text-maroon transition hover:border-gold hover:bg-cream-100"
                    >
                      Cancel
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setNoting(record)}
                    className="rounded-full border border-maroon/15 bg-white px-3 py-1 text-[0.62rem] font-semibold text-ink-soft transition hover:border-gold hover:text-maroon"
                  >
                    Note
                  </button>
                </div>

                {record.note ? (
                  <p className="text-[0.64rem] leading-relaxed text-ink-soft/70 md:col-span-6">
                    <span className="font-semibold text-maroon/70">Note:</span>{" "}
                    {record.note}
                  </p>
                ) : null}

                {record.cancelReason ? (
                  <p className="text-[0.64rem] leading-relaxed text-red-800/70 md:col-span-6">
                    <span className="font-semibold">Cancelled:</span>{" "}
                    {record.cancelReason}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 border-t border-maroon/10 px-4 py-3 text-[0.66rem] text-ink-soft sm:flex-row sm:items-center sm:justify-between">
          <p>
            {view.total === 0
              ? "Nothing to show"
              : `Showing ${(view.page - 1) * view.pageSize + 1}–${Math.min(
                  view.page * view.pageSize,
                  view.total,
                )} of ${view.total}`}
            {filters.month ? ` · ${formatMonthKey(filters.month)}` : ""}
          </p>

          <div className="flex items-center gap-1.5">
            {view.page > 1 ? (
              <Link
                href={buildPageHref(filters, view.page - 1)}
                className="inline-flex items-center gap-1 rounded-full border border-maroon/15 px-3 py-1.5 font-semibold text-maroon transition hover:border-gold"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Previous
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-maroon/10 px-3 py-1.5 text-ink-soft/40">
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Previous
              </span>
            )}

            <span className="px-2 font-mono text-[0.64rem] text-ink-soft/70">
              {view.page} / {view.totalPages}
            </span>

            {view.page < view.totalPages ? (
              <Link
                href={buildPageHref(filters, view.page + 1)}
                className="inline-flex items-center gap-1 rounded-full border border-maroon/15 px-3 py-1.5 font-semibold text-maroon transition hover:border-gold"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-maroon/10 px-3 py-1.5 text-ink-soft/40">
                Next
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            )}
          </div>
        </div>
      </div>

      {receiving ? (
        <ReceiveDialog
          record={receiving}
          onClose={() => setReceiving(null)}
          onDone={handleDone}
        />
      ) : null}

      {cancelling ? (
        <CancelDialog
          record={cancelling}
          onClose={() => setCancelling(null)}
          onDone={handleDone}
        />
      ) : null}

      {noting ? (
        <NoteDialog
          record={noting}
          onClose={() => setNoting(null)}
          onDone={handleDone}
        />
      ) : null}

      {cashOpen ? (
        <CashDialog onClose={() => setCashOpen(false)} onDone={handleDone} />
      ) : null}
    </section>
  );
}
