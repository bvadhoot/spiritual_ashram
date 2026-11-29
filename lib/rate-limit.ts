type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 20_000;
let lastSweep = Date.now();

function sweep(now: number) {
  for (const [bucketKey, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(bucketKey);
  }
}

/**
 * Basic sliding-window limiter for a single Node process.
 *
 * This is a defence-in-depth fallback, not a replacement for Cloudflare's
 * edge rate limiting. On Workers each isolate has its own map, so the same
 * client can get a fresh allowance from a different isolate. Put the real
 * limits in Cloudflare (Rate Limiting rules / WAF) as well.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfterSeconds: number } {
  const now = Date.now();

  if (now - lastSweep > 60_000) {
    sweep(now);
    lastSweep = now;
  }

  // Never let a flood of unique keys grow this map without bound.
  if (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest) buckets.delete(oldest);
  }

  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSeconds: 0 };
  }

  if (existing.count >= limit) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { ok: true, retryAfterSeconds: 0 };
}

/**
 * The client address for rate limiting.
 *
 * Cloudflare sets `CF-Connecting-IP` and is authoritative; `X-Forwarded-For`
 * is client-controllable on many hosts. Only fall back to it outside
 * production, and use the platform's `x-real-ip` where available.
 */
export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;

  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;

  if (process.env.NODE_ENV !== "production") {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  }

  return "unknown";
}

/**
 * Same-origin guard for state-changing requests.
 *
 * Browsers send Origin on cross-origin and same-origin POSTs. Requiring it for
 * mutations closes the "missing Origin" CSRF gap; GET/HEAD remain usable for
 * ordinary navigation and API reads.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const method = request.method.toUpperCase();

  if (!origin) return method === "GET" || method === "HEAD";

  try {
    const originHost = new URL(origin).host;
    const host = request.headers.get("host");
    return Boolean(host) && originHost === host;
  } catch {
    return false;
  }
}
