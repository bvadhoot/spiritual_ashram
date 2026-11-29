import { readUpload } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Generated names only: gallery-<time>-<id>.<ext>, branding-<time>-<id>.<ext>. */
const ALLOWED_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export async function GET(
  _request: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;

  if (!ALLOWED_FILENAME.test(filename)) {
    return new Response("Not found", { status: 404 });
  }

  const object = await readUpload(filename);
  if (!object) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(object.body, {
    headers: {
      "Content-Type": object.contentType,
      "Content-Length": String(object.body.byteLength),
      // Uploads get a new filename every time, so this can never go stale.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
