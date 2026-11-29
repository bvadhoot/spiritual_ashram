import { NextResponse } from "next/server";
import { validateDonation, validateHoneypot } from "@/lib/validation";
import { clientIp, isSameOrigin, rateLimit } from "@/lib/rate-limit";
import { createReference } from "@/lib/utils";
import { site } from "@/lib/site";
import { notifySubmission, sendDonationReceipt } from "@/lib/notifications";
import { upsertMember } from "@/lib/members";
import {
  DonationRegisterUnavailableError,
  recordDonationPledge,
} from "@/lib/donation-store";
import { saveSubmission } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16_000;

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { ok: false, error: "This request was blocked for security reasons." },
      { status: 403 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { ok: false, error: "The request is too large." },
      { status: 413 },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please send the form as JSON." },
      { status: 400 },
    );
  }

  // Silently accept honeypot submissions so bots do not learn they were caught.
  if (!validateHoneypot(payload)) {
    return NextResponse.json({ ok: true, reference: createReference("SEVA") });
  }

  const validation = validateDonation(payload);
  if (!validation.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "Please check the highlighted fields.",
        errors: validation.errors,
      },
      { status: 422 },
    );
  }

  const limited = rateLimit(`donation:${clientIp(request)}`, 8, 10 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "Too many requests have been sent. Please try again shortly.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(limited.retryAfterSeconds) },
      },
    );
  }

  const reference = createReference("SEVA");
  const gift = validation.data;
  const entry = {
    reference,
    receivedAt: new Date().toISOString(),
    mode: "offline",
    status: "awaiting-transfer",
    ...gift,
  };

  // D1 is the register the office works from. If it is not connected (a local
  // clone without a binding, or a host without D1), keep the JSON copy so no
  // pledge is lost.
  let inRegister = false;
  try {
    await recordDonationPledge(gift, reference);
    inRegister = true;
  } catch (error) {
    console.error(
      error instanceof DonationRegisterUnavailableError
        ? `Donation: register unavailable (${error.reason}); keeping a JSON copy`
        : "Donation: register insert failed; keeping a JSON copy",
      error,
    );
  }

  const stored = inRegister ? false : await saveSubmission("donation", entry);

  const alert = await notifySubmission("donation", entry);
  const delivered = alert.sent;

  if (!inRegister && !stored && !delivered) {
    return NextResponse.json(
      {
        ok: false,
        error: `We could not record your offering right now. Please email ${site.email} or call the ashram office.`,
      },
      { status: 503 },
    );
  }

  const notifications = await sendDonationReceipt({
    name: gift.name,
    phone: gift.phone,
    amount: gift.amount,
    designation: gift.designation,
    reference,
  });

  let updatesEnrolled = false;
  if (gift.updatesOptIn) {
    try {
      await upsertMember({
        name: gift.name,
        phone: gift.phone,
        email: gift.email,
        source: "donation",
      });
      updatesEnrolled = true;
    } catch (error) {
      console.error("Donation request: member enrolment failed", error);
    }
  }

  return NextResponse.json({
    ok: true,
    reference,
    mode: "offline",
    notifications,
    updatesEnrolled,
  });
}
