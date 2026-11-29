import { NextResponse } from "next/server";
import {
  adminCookie,
  createAdminSession,
  isAdminConfigured,
  verifyAdminCredentials,
} from "@/lib/admin-auth";
import { clientIp, isSameOrigin, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_000;
const MAX_EMAIL_LENGTH = 160;
const MAX_PASSWORD_LENGTH = 256;

function tooMany(retryAfterSeconds: number) {
  return NextResponse.json(
    {
      ok: false,
      error: "Too many sign-in attempts. Please wait a few minutes and try again.",
    },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    },
  );
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { ok: false, error: "This request was blocked for security reasons." },
      { status: 403 },
    );
  }

  if (!isAdminConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Admin access is not configured for this deployment." },
      { status: 503 },
    );
  }

  const ip = clientIp(request);
  const ipLimit = rateLimit(`admin-login:ip:${ip}`, 6, 15 * 60 * 1000);
  if (!ipLimit.ok) return tooMany(ipLimit.retryAfterSeconds);

  // A broad ceiling stops a distributed attack from rotating source addresses.
  const globalLimit = rateLimit("admin-login:global", 100, 15 * 60 * 1000);
  if (!globalLimit.ok) return tooMany(globalLimit.retryAfterSeconds);

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json(
      { ok: false, error: "The sign-in request is too large." },
      { status: 413 },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please send the sign-in form as JSON." },
      { status: 400 },
    );
  }

  const record =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : {};
  const email = typeof record.email === "string" ? record.email : "";
  const password = typeof record.password === "string" ? record.password : "";

  if (email.length > MAX_EMAIL_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    return NextResponse.json(
      { ok: false, error: "The email or password is incorrect." },
      { status: 401 },
    );
  }

  const accountLimit = rateLimit(
    `admin-login:account:${email.trim().toLowerCase() || "blank"}`,
    12,
    15 * 60 * 1000,
  );
  if (!accountLimit.ok) return tooMany(accountLimit.retryAfterSeconds);

  if (!verifyAdminCredentials(email, password)) {
    return NextResponse.json(
      { ok: false, error: "The email or password is incorrect." },
      { status: 401 },
    );
  }

  const cookie = adminCookie();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(cookie.name, createAdminSession(email), cookie.options);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
