import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import { hasValidImageSignature } from "@/lib/image-signature";
import { isSameOrigin } from "@/lib/rate-limit";
import { defaultLogoSrc } from "@/lib/site";
import {
  clearSiteBranding,
  getSiteBranding,
  saveSiteBranding,
} from "@/lib/site-branding";
import {
  deleteUpload,
  saveUpload,
  StorageNotConfiguredError,
  UploadTooLargeError,
} from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * The portrait sits in the layout, so every page under it is refreshed. A
 * cache that cannot revalidate must not undo a portrait that was just saved:
 * the pages fall back to their normal revalidation window instead.
 */
function revalidateSite() {
  try {
    revalidatePath("/", "layout");
  } catch (error) {
    console.error("Admin branding: could not revalidate the site", error);
  }
}

function failure(error: unknown, action: "saved" | "removed") {
  if (error instanceof UploadTooLargeError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: 413 },
    );
  }
  if (error instanceof StorageNotConfiguredError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: 503 },
    );
  }
  console.error(`Admin branding: ${action} failed`, error);
  return NextResponse.json(
    { ok: false, error: `The portrait could not be ${action} right now.` },
    { status: 500 },
  );
}

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Please sign in to the admin studio." },
      { status: 401 },
    );
  }

  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { ok: false, error: "This request was blocked for security reasons." },
      { status: 403 },
    );
  }

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json(
      { ok: false, error: "The portrait is too large. Please choose a smaller image." },
      { status: 413 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please upload the portrait as a form." },
      { status: 400 },
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { ok: false, error: "Please choose a photograph to use as the portrait." },
      { status: 422 },
    );
  }

  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json(
      { ok: false, error: "The portrait is larger than 2 MB." },
      { status: 413 },
    );
  }

  const extension = ALLOWED_TYPES[file.type];
  if (!extension) {
    return NextResponse.json(
      { ok: false, error: "Please use a JPEG, PNG or WebP photograph." },
      { status: 422 },
    );
  }

  if (!(await hasValidImageSignature(file))) {
    return NextResponse.json(
      { ok: false, error: "That file is not a valid JPEG, PNG or WebP image." },
      { status: 422 },
    );
  }

  const previous = await getSiteBranding();
  const filename = `branding-${Date.now()}-${randomUUID()
    .slice(0, 8)
    .toLowerCase()}.${extension}`;

  let src: string;
  try {
    src = await saveUpload(file, filename);
  } catch (error) {
    return failure(error, "saved");
  }

  try {
    const branding = await saveSiteBranding(src);

    // The old upload is no longer referenced anywhere, so clean it up.
    if (previous?.logo && previous.logo !== src) {
      await deleteUpload(previous.logo);
    }

    revalidateSite();
    return NextResponse.json({
      ok: true,
      logoSrc: src,
      updatedAt: branding.updatedAt,
    });
  } catch (error) {
    await deleteUpload(src).catch(() => undefined);
    return failure(error, "saved");
  }
}

export async function DELETE(request: Request) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Please sign in to the admin studio." },
      { status: 401 },
    );
  }

  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { ok: false, error: "This request was blocked for security reasons." },
      { status: 403 },
    );
  }

  const previous = await getSiteBranding();

  try {
    await clearSiteBranding();

    if (previous?.logo && previous.logo !== defaultLogoSrc) {
      await deleteUpload(previous.logo);
    }

    revalidateSite();
    return NextResponse.json({ ok: true, logoSrc: defaultLogoSrc });
  } catch (error) {
    return failure(error, "removed");
  }
}
