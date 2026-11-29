import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import {
  validateCashDonation,
  validateDonationCancellation,
  validateDonationNote,
  validateDonationReceipt,
} from "@/lib/admin-validation";
import {
  cancelDonation,
  DonationRegisterUnavailableError,
  isMissingDonationSchema,
  markDonationReceived,
  recordOfficeDonation,
  updateDonationNote,
  type DonationMutationResult,
} from "@/lib/donation-store";
import { isSameOrigin } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_000;

async function requireAdmin(request: Request) {
  const session = await getAdminSession();
  if (!session) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: "Please sign in to the admin studio." },
        { status: 401 },
      ),
    };
  }

  if (!isSameOrigin(request)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: "This request was blocked for security reasons." },
        { status: 403 },
      ),
    };
  }

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: "The request is too large." },
        { status: 413 },
      ),
    };
  }

  return { ok: true as const, session, response: null };
}

function failure(error: unknown) {
  if (error instanceof DonationRegisterUnavailableError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: 503 },
    );
  }

  if (isMissingDonationSchema(error)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "The donation register tables are missing. Apply the D1 migration and try again.",
      },
      { status: 503 },
    );
  }

  console.error("Admin donations: request failed", error);
  return NextResponse.json(
    { ok: false, error: "The donation register could not save this change." },
    { status: 500 },
  );
}

function mutationResponse(result: DonationMutationResult) {
  if (result === "updated") return NextResponse.json({ ok: true });

  if (result === "not-found") {
    return NextResponse.json(
      { ok: false, error: "That gift is no longer in the register." },
      { status: 404 },
    );
  }

  return NextResponse.json(
    {
      ok: false,
      error:
        "That gift was already updated. Refresh the register to see its current status.",
    },
    { status: 409 },
  );
}

export async function POST(request: Request) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please send the gift as JSON." },
      { status: 400 },
    );
  }

  const validation = validateCashDonation(payload);
  if (!validation.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "Please check the gift details.",
        errors: validation.errors,
      },
      { status: 422 },
    );
  }

  try {
    const result = await recordOfficeDonation(
      validation.data,
      guard.session.email,
    );
    return NextResponse.json({ ok: true, reference: result.reference });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please send the change as JSON." },
      { status: 400 },
    );
  }

  const record =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : {};

  const id = typeof record.id === "string" ? record.id.slice(0, 64) : "";
  const action = typeof record.action === "string" ? record.action : "";

  if (!id) {
    return NextResponse.json(
      { ok: false, error: "Choose the gift you want to update." },
      { status: 400 },
    );
  }

  try {
    if (action === "receive") {
      const validation = validateDonationReceipt(payload);
      if (!validation.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: "Please check the receipt details.",
            errors: validation.errors,
          },
          { status: 422 },
        );
      }

      const result = await markDonationReceived(
        id,
        validation.data,
        guard.session.email,
      );
      return mutationResponse(result);
    }

    if (action === "cancel") {
      const validation = validateDonationCancellation(payload);
      if (!validation.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: "Please write why the gift is being cancelled.",
            errors: validation.errors,
          },
          { status: 422 },
        );
      }

      const result = await cancelDonation(
        id,
        validation.data.reason,
        guard.session.email,
      );
      return mutationResponse(result);
    }

    if (action === "note") {
      const validation = validateDonationNote(payload);
      if (!validation.ok) {
        return NextResponse.json(
          { ok: false, error: "Please check the note." },
          { status: 422 },
        );
      }

      const result = await updateDonationNote(
        id,
        validation.data.note,
        guard.session.email,
      );
      return mutationResponse(result);
    }

    return NextResponse.json(
      { ok: false, error: "Unknown change requested." },
      { status: 400 },
    );
  } catch (error) {
    return failure(error);
  }
}
