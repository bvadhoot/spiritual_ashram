/**
 * D1 binding access. Unlike the R2 resolver in lib/storage.ts, this also works
 * under `next dev`: OpenNext's dev context exposes a Miniflare D1 database, so
 * local testing uses the same SQL as the deployed Worker.
 */

export type D1Meta = { changes?: number; last_row_id?: number };

export type D1Result<T = Record<string, unknown>> = {
  results?: T[];
  success: boolean;
  meta?: D1Meta;
};

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[],
  ): Promise<D1Result<T>[]>;
}

function isD1Binding(value: unknown): value is D1DatabaseLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { prepare?: unknown }).prepare === "function"
  );
}

let probe: Promise<D1DatabaseLike | null> | null = null;

async function resolveD1(): Promise<D1DatabaseLike | null> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const context = await getCloudflareContext({ async: true });
    const binding = (context?.env as Record<string, unknown> | undefined)?.DB;
    return isD1Binding(binding) ? binding : null;
  } catch {
    // No Cloudflare context: local build, tests, or a host without bindings.
    return null;
  }
}

/** The `DB` D1 binding, or null when the register is not connected. */
export async function getD1(): Promise<D1DatabaseLike | null> {
  if (!probe) probe = resolveD1();
  return probe;
}
