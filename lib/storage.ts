import { appendFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { D1DatabaseLike } from "@/lib/db";

const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;
const R2_PUBLIC_URL = (process.env.R2_PUBLIC_URL ?? "").replace(/\/+$/, "");
const PUBLIC_PREFIX = "ashram/public";
const PRIVATE_PREFIX = "ashram/private";
const UPLOAD_PREFIX = "ashram/uploads";
const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");

/** Private bucket: JSON records, including the opted-in member list. */
const DATA_BINDING = "ASHRAM_DATA";
/** Public bucket: uploaded photographs, served from R2_PUBLIC_URL. */
const MEDIA_BINDING = "ASHRAM_MEDIA";

type LocalScope = "public" | "private";

type ObjectBody = string | ArrayBuffer | Uint8Array;

type PutOptions = {
  httpMetadata?: { contentType?: string; cacheControl?: string };
};

/** The part of an R2 object and the D1 adapter that storage reads. */
type StoredObjectLike = {
  json<T>(): Promise<T>;
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
};

/** R2 and D1 implement this shape, so callers never branch on the backend. */
type ObjectStoreLike = {
  put(key: string, value: ObjectBody, options?: PutOptions): Promise<unknown>;
  get(key: string): Promise<StoredObjectLike | null>;
  delete(key: string): Promise<void>;
};

/**
 * Detects the Cloudflare Workers runtime. `process.env.VERCEL` is not enough:
 * on Workers it is undefined, so a Vercel-only guard would let writes fall
 * through to the in-memory filesystem and disappear after the request.
 */
export function isCloudflareRuntime(): boolean {
  if (
    typeof navigator !== "undefined" &&
    navigator.userAgent === "Cloudflare-Workers"
  ) {
    return true;
  }
  // workerd exposes WebSocketPair globally; neither Node nor Miniflare-in-dev does.
  return (
    typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !==
    "undefined"
  );
}

/** D1 caps a row at 2 MB, so uploads are checked before they are written. */
export const D1_MAX_UPLOAD_BYTES = 1_500_000;

export class UploadTooLargeError extends Error {
  constructor(
    message = "This photograph is too large to store. Please choose a smaller image (under 1.5 MB).",
  ) {
    super(message);
    this.name = "UploadTooLargeError";
  }
}

function toArrayBuffer(value: ObjectBody): ArrayBuffer {
  if (typeof value === "string") {
    return new TextEncoder().encode(value).buffer as ArrayBuffer;
  }
  if (value instanceof Uint8Array) {
    return value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength,
    ) as ArrayBuffer;
  }
  return value;
}

function toBodyArrayBuffer(
  body: ArrayBuffer | Uint8Array | number[],
): ArrayBuffer {
  if (body instanceof ArrayBuffer) return body;
  if (body instanceof Uint8Array) {
    return body.buffer.slice(
      body.byteOffset,
      body.byteOffset + body.byteLength,
    ) as ArrayBuffer;
  }
  return new Uint8Array(body).buffer;
}

function decodeText(body: ArrayBuffer | Uint8Array | number[]): string {
  return new TextDecoder().decode(toBodyArrayBuffer(body));
}

/**
 * Stores the same keys R2 would hold in the D1 database. The preview Worker has
 * no R2 bucket, so this is what keeps events, photographs and submissions.
 */
class D1ObjectStore implements ObjectStoreLike {
  constructor(private readonly db: D1DatabaseLike) {}

  async put(
    key: string,
    value: ObjectBody,
    options?: PutOptions,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO objects (object_key, body, content_type, cache_control, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(object_key) DO UPDATE SET
           body = excluded.body,
           content_type = excluded.content_type,
           cache_control = excluded.cache_control,
           updated_at = excluded.updated_at`,
      )
      .bind(
        key,
        toArrayBuffer(value),
        options?.httpMetadata?.contentType ?? "application/octet-stream",
        options?.httpMetadata?.cacheControl ?? null,
        new Date().toISOString(),
      )
      .run();
  }

  async get(key: string): Promise<StoredObjectLike | null> {
    const row = await this.db
      .prepare("SELECT body, content_type FROM objects WHERE object_key = ?1")
      .bind(key)
      .first<{
        body: ArrayBuffer | Uint8Array | number[];
        content_type: string;
      }>();

    if (!row) return null;

    return {
      httpMetadata: { contentType: row.content_type },
      json: async <T>() => JSON.parse(decodeText(row.body)) as T,
      arrayBuffer: async () => toBodyArrayBuffer(row.body),
    };
  }

  async delete(key: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM objects WHERE object_key = ?1")
      .bind(key)
      .run();
  }
}

let dataBucket: ObjectStoreLike | null = null;
let d1Store: D1ObjectStore | null = null;

let bindingProbe: Promise<Record<string, unknown> | null> | null = null;

/**
 * Resolves the Worker environment once per isolate. Off Cloudflare this probe
 * throws, so the failed result is cached too: otherwise every single storage
 * read on Vercel would re-attempt the import and pay for the exception.
 */
function cloudflareEnv(): Promise<Record<string, unknown> | null> {
  if (!bindingProbe) {
    bindingProbe = (async () => {
      // `next dev` also receives a Miniflare-backed context from
      // initOpenNextCloudflareForDev. Using it would move local content into
      // .wrangler/state and out of data/, so only a real Worker uses R2.
      if (!isCloudflareRuntime()) return null;

      try {
        const { getCloudflareContext } = await import("@opennextjs/cloudflare");
        const context = await getCloudflareContext({ async: true });
        return (context?.env as Record<string, unknown>) ?? null;
      } catch {
        // Not running on Workers, or the binding is not configured yet.
        return null;
      }
    })();
  }
  return bindingProbe;
}

async function dataStoreKind(): Promise<"r2" | "d1" | null> {
  const env = await cloudflareEnv();
  if (env?.[DATA_BINDING]) return "r2";
  return env?.DB ? "d1" : null;
}

/**
 * Content lives in R2 when a bucket is bound, otherwise in D1. The preview
 * Worker has no R2 bucket, so D1 keeps the admin working without one.
 */
async function dataStore(): Promise<ObjectStoreLike | null> {
  if (dataBucket) return dataBucket;

  const env = await cloudflareEnv();
  if (env?.[DATA_BINDING]) {
    dataBucket = env[DATA_BINDING] as ObjectStoreLike;
    return dataBucket;
  }
  if (env?.DB) {
    d1Store ??= new D1ObjectStore(env.DB as D1DatabaseLike);
    dataBucket = d1Store;
    return dataBucket;
  }
  return null;
}

type MediaTarget = { kind: "r2" | "d1"; store: ObjectStoreLike };

/**
 * Photographs use ASHRAM_MEDIA when it exists. Without it they share the D1
 * objects table and are served from /api/media/<filename>.
 */
async function mediaTarget(): Promise<MediaTarget | null> {
  const env = await cloudflareEnv();
  if (env?.[MEDIA_BINDING]) {
    return { kind: "r2", store: env[MEDIA_BINDING] as ObjectStoreLike };
  }
  if (env?.DB) {
    d1Store ??= new D1ObjectStore(env.DB as D1DatabaseLike);
    return { kind: "d1", store: d1Store };
  }
  return null;
}

function localPath(filename: string, scope: LocalScope): string {
  return scope === "private"
    ? path.join(process.cwd(), "data", "private", filename)
    : path.join(process.cwd(), "data", filename);
}

export class StorageNotConfiguredError extends Error {
  constructor(message?: string) {
    super(
      message ??
        (isCloudflareRuntime()
          ? "Persistent storage is not configured. Bind the D1 database to DB (or an R2 bucket to ASHRAM_DATA) in wrangler.jsonc so events, festivals and the member list survive deployments."
          : "Persistent storage is not configured. Add BLOB_READ_WRITE_TOKEN to the Vercel project so uploaded images and events survive deployments."),
    );
    this.name = "StorageNotConfiguredError";
  }
}

export function hasBlobStorage(): boolean {
  return Boolean(BLOB_TOKEN);
}

/**
 * Reports whether this runtime can actually save data. It checks the binding,
 * not the platform: a Worker deployed without R2 buckets runs on Cloudflare and
 * still cannot save, so the admin banner must not claim storage is configured.
 */
export async function storageModeAsync(): Promise<
  "r2" | "d1" | "blob" | "local" | "unconfigured"
> {
  if (isCloudflareRuntime()) {
    return (await dataStoreKind()) ?? "unconfigured";
  }
  if (BLOB_TOKEN) return "blob";
  return process.env.VERCEL ? "unconfigured" : "local";
}

/** True when the runtime has no durable filesystem. */
function isEphemeralRuntime(): boolean {
  return Boolean(process.env.VERCEL) || isCloudflareRuntime();
}

async function readLocal<T>(
  filename: string,
  fallback: T,
  scope: LocalScope = "public",
): Promise<T> {
  try {
    // Local development fallback only; production content uses R2 or Vercel Blob.
    const raw = await readFile(
      /* turbopackIgnore: true */ localPath(filename, scope),
      "utf8",
    );
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`Storage: could not read ${filename}`, error);
    }
    return fallback;
  }
}

async function writeLocal<T>(
  filename: string,
  value: T,
  scope: LocalScope = "public",
): Promise<void> {
  if (isEphemeralRuntime()) throw new StorageNotConfiguredError();
  const directory =
    scope === "private"
      ? path.join(process.cwd(), "data", "private")
      : path.join(process.cwd(), "data");
  await mkdir(directory, { recursive: true });
  await writeFile(
    /* turbopackIgnore: true */ localPath(filename, scope),
    `${JSON.stringify(value, null, 2)}\n`,
    "utf8",
  );
}

/** Public content such as events and gallery metadata. */
export async function readPublicJson<T>(
  filename: string,
  fallback: T,
): Promise<T> {
  const bucket = await dataStore();
  if (bucket) {
    try {
      const object = await bucket.get(`${PUBLIC_PREFIX}/${filename}`);
      if (!object) return fallback;
      return await object.json<T>();
    } catch (error) {
      console.error(`Storage: could not read ${filename} from R2`, error);
      return fallback;
    }
  }

  if (!BLOB_TOKEN) return readLocal(filename, fallback);

  try {
    const { list } = await import("@vercel/blob");
    const { blobs } = await list({
      prefix: `${PUBLIC_PREFIX}/${filename}`,
      limit: 10,
      token: BLOB_TOKEN,
    });
    const blob = blobs.find(
      (item) => item.pathname === `${PUBLIC_PREFIX}/${filename}`,
    );
    if (!blob) return fallback;

    const response = await fetch(`${blob.url}?v=${Date.now()}`, {
      cache: "no-store",
    });
    if (!response.ok) return fallback;
    return (await response.json()) as T;
  } catch (error) {
    console.error(`Storage: could not read ${filename}`, error);
    return fallback;
  }
}

export async function writePublicJson<T>(
  filename: string,
  value: T,
): Promise<void> {
  const bucket = await dataStore();
  if (bucket) {
    await bucket.put(
      `${PUBLIC_PREFIX}/${filename}`,
      JSON.stringify(value),
      {
        httpMetadata: {
          contentType: "application/json",
          cacheControl: "public, max-age=60",
        },
      },
    );
    return;
  }

  if (isCloudflareRuntime()) throw new StorageNotConfiguredError();

  if (!BLOB_TOKEN) {
    await writeLocal(filename, value);
    return;
  }

  const { put } = await import("@vercel/blob");
  await put(`${PUBLIC_PREFIX}/${filename}`, JSON.stringify(value), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
    token: BLOB_TOKEN,
  });
}

/**
 * Private content such as the opted-in member list. Never served from a public
 * URL: the ASHRAM_DATA bucket has no public access enabled.
 */
export async function readPrivateJson<T>(
  filename: string,
  fallback: T,
): Promise<T> {
  const bucket = await dataStore();
  if (bucket) {
    try {
      const object = await bucket.get(`${PRIVATE_PREFIX}/${filename}`);
      if (!object) return fallback;
      return await object.json<T>();
    } catch (error) {
      console.error(`Storage: could not read private ${filename}`, error);
      return fallback;
    }
  }

  if (!BLOB_TOKEN) return readLocal(filename, fallback, "private");

  try {
    const { get } = await import("@vercel/blob");
    const result = await get(`${PRIVATE_PREFIX}/${filename}`, {
      access: "private",
      useCache: false,
      token: BLOB_TOKEN,
    });
    if (!result || result.statusCode !== 200) return fallback;
    return (await new Response(result.stream).json()) as T;
  } catch (error) {
    console.error(`Storage: could not read private ${filename}`, error);
    return fallback;
  }
}

export async function writePrivateJson<T>(
  filename: string,
  value: T,
): Promise<void> {
  const bucket = await dataStore();
  if (bucket) {
    await bucket.put(
      `${PRIVATE_PREFIX}/${filename}`,
      JSON.stringify(value),
      {
        httpMetadata: {
          contentType: "application/json",
          cacheControl: "no-store",
        },
      },
    );
    return;
  }

  if (isCloudflareRuntime()) throw new StorageNotConfiguredError();

  if (!BLOB_TOKEN) {
    await writeLocal(filename, value, "private");
    return;
  }

  const { put } = await import("@vercel/blob");
  await put(`${PRIVATE_PREFIX}/${filename}`, JSON.stringify(value), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
    token: BLOB_TOKEN,
  });
}

/**
 * Save an uploaded image and return its public URL. With R2 the file lives in
 * ASHRAM_MEDIA; with D1 it is served back through /api/media/<filename>.
 */
export async function saveUpload(file: File, filename: string): Promise<string> {
  const target = await mediaTarget();
  if (target) {
    if (target.kind === "r2" && !R2_PUBLIC_URL) {
      throw new StorageNotConfiguredError(
        "Photograph uploads need a public web address. Set R2_PUBLIC_URL to the public domain of the ASHRAM_MEDIA bucket and redeploy.",
      );
    }

    const bytes = await file.arrayBuffer();
    if (target.kind === "d1" && bytes.byteLength > D1_MAX_UPLOAD_BYTES) {
      throw new UploadTooLargeError();
    }

    await target.store.put(`${UPLOAD_PREFIX}/${filename}`, bytes, {
      httpMetadata: {
        contentType: file.type,
        cacheControl: "public, max-age=31536000, immutable",
      },
    });

    return target.kind === "r2"
      ? `${R2_PUBLIC_URL}/${UPLOAD_PREFIX}/${filename}`
      : `/api/media/${filename}`;
  }

  if (isCloudflareRuntime()) throw new StorageNotConfiguredError();

  if (BLOB_TOKEN) {
    const { put } = await import("@vercel/blob");
    const blob = await put(`ashram/uploads/${filename}`, file, {
      access: "public",
      addRandomSuffix: false,
      contentType: file.type,
      cacheControlMaxAge: 31_536_000,
      token: BLOB_TOKEN,
    });
    return blob.url;
  }

  if (process.env.VERCEL) throw new StorageNotConfiguredError();

  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(
    path.join(UPLOAD_DIR, filename),
    Buffer.from(await file.arrayBuffer()),
  );
  return `/uploads/${filename}`;
}

/**
 * Removes an uploaded photograph. Deleting only the gallery record would leave
 * the object behind, so the media store is cleaned up as well.
 */
export async function deleteUpload(src: string): Promise<void> {
  const filename = src.split("?")[0]?.split("/").pop() ?? "";
  if (!filename) return;

  const target = await mediaTarget();
  if (target) {
    try {
      await target.store.delete(`${UPLOAD_PREFIX}/${filename}`);
    } catch (error) {
      console.error("Storage: could not delete uploaded file", error);
    }
    return;
  }

  if (isCloudflareRuntime()) return;

  try {
    await unlink(path.join(UPLOAD_DIR, filename));
  } catch {
    // Already gone, or never written to disk.
  }
}

/** Reads an uploaded photograph back for /api/media/<filename>. */
export async function readUpload(
  filename: string,
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const target = await mediaTarget();
  if (!target) return null;

  try {
    const object = await target.store.get(`${UPLOAD_PREFIX}/${filename}`);
    if (!object) return null;

    return {
      body: await object.arrayBuffer(),
      contentType:
        object.httpMetadata?.contentType ?? "application/octet-stream",
    };
  } catch (error) {
    console.error("Storage: could not read uploaded file", error);
    return null;
  }
}

export type SubmissionKind = "contact" | "book-order" | "donation";

const SUBMISSION_FILES: Record<SubmissionKind, string> = {
  contact: "contact-submissions.ndjson",
  "book-order": "book-orders.ndjson",
  donation: "donation-intents.ndjson",
};

/**
 * Persists a form submission. Each entry becomes its own R2 object so two
 * visitors submitting at once cannot overwrite each other, which a
 * read-modify-write log would allow. Returns false when nothing durable was
 * written, so the caller can fall back to a webhook or report the failure
 * instead of telling the visitor their message was received.
 */
export async function saveSubmission(
  kind: SubmissionKind,
  entry: Record<string, unknown>,
): Promise<boolean> {
  const bucket = await dataStore();

  if (bucket) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const reference =
      typeof entry.reference === "string" ? entry.reference : "entry";
    try {
      await bucket.put(
        `${PRIVATE_PREFIX}/submissions/${kind}/${stamp}-${reference}.json`,
        JSON.stringify(entry, null, 2),
        {
          httpMetadata: {
            contentType: "application/json",
            cacheControl: "no-store",
          },
        },
      );
      return true;
    } catch (error) {
      console.error(`Storage: could not save ${kind} submission`, error);
      return false;
    }
  }

  // Workers only has an ephemeral filesystem: writing would lose the record.
  if (isEphemeralRuntime()) return false;

  try {
    const directory = path.join(process.cwd(), "data");
    await mkdir(directory, { recursive: true });
    await appendFile(
      path.join(directory, SUBMISSION_FILES[kind]),
      `${JSON.stringify(entry)}\n`,
      "utf8",
    );
    return true;
  } catch (error) {
    console.error(`Storage: could not save ${kind} submission`, error);
    return false;
  }
}
