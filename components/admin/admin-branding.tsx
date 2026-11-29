"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ImageUp,
  Loader2,
  Move,
  RotateCcw,
  Trash2,
  Upload,
  ZoomIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const STAGE_SIZE = 288;
const EXPORT_SIZE = 640;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;

const labelClass =
  "mb-1.5 block text-[0.66rem] font-semibold tracking-[0.1em] text-maroon uppercase";

type Pan = { x: number; y: number };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Draws the photograph exactly as the square export and the round frame see
 * it: cover the square, then apply the chosen zoom and pan.
 */
function paintPortrait(
  context: CanvasRenderingContext2D,
  size: number,
  image: ImageBitmap,
  zoom: number,
  pan: Pan,
) {
  context.clearRect(0, 0, size, size);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";

  const cover = Math.max(size / image.width, size / image.height);
  const width = image.width * cover * zoom;
  const height = image.height * cover * zoom;
  const spareX = Math.max(0, (width - size) / 2);
  const spareY = Math.max(0, (height - size) / 2);

  context.drawImage(
    image,
    (size - width) / 2 + pan.x * spareX,
    (size - height) / 2 + pan.y * spareY,
    width,
    height,
  );
}

interface Props {
  currentSrc: string;
  isCustom: boolean;
  updatedLabel: string | null;
}

export function AdminBranding({ currentSrc, isCustom, updatedLabel }: Props) {
  const router = useRouter();
  const stageRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{
    pointerX: number;
    pointerY: number;
    pan: Pan;
    displayScale: number;
    spareX: number;
    spareY: number;
  } | null>(null);

  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [status, setStatus] = useState<"idle" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  const spare = (() => {
    if (!image) return { x: 0, y: 0 };
    const cover = Math.max(STAGE_SIZE / image.width, STAGE_SIZE / image.height);
    return {
      x: Math.max(0, (image.width * cover * zoom - STAGE_SIZE) / 2),
      y: Math.max(0, (image.height * cover * zoom - STAGE_SIZE) / 2),
    };
  })();

  useEffect(() => {
    const canvas = stageRef.current;
    if (!canvas || !image) return;

    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.round(STAGE_SIZE * ratio);
    canvas.width = size;
    canvas.height = size;

    const context = canvas.getContext("2d");
    if (!context) return;
    paintPortrait(context, size, image, zoom, pan);
  }, [image, zoom, pan]);

  useEffect(() => {
    return () => image?.close();
  }, [image]);

  async function chooseFile(file: File | null) {
    if (!file) return;

    setMessage("");
    setStatus("idle");

    if (!file.type.startsWith("image/")) {
      setStatus("error");
      setMessage("Please choose a photograph from your device.");
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setStatus("error");
      setMessage("That photograph is larger than 8 MB. Please choose a smaller one.");
      return;
    }

    try {
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      } catch {
        bitmap = await createImageBitmap(file);
      }

      image?.close();
      setImage(bitmap);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } catch {
      setStatus("error");
      setMessage("That photograph could not be opened. Please try another image.");
    }
  }

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!image) return;

    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      pan,
      displayScale: rect.width > 0 ? rect.width / STAGE_SIZE : 1,
      spareX: spare.x,
      spareY: spare.y,
    };
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;

    event.preventDefault();
    const deltaX = (event.clientX - drag.pointerX) / drag.displayScale;
    const deltaY = (event.clientY - drag.pointerY) / drag.displayScale;

    setPan({
      x:
        drag.spareX > 0
          ? clamp(drag.pan.x + deltaX / drag.spareX, -1, 1)
          : 0,
      y:
        drag.spareY > 0
          ? clamp(drag.pan.y + deltaY / drag.spareY, -1, 1)
          : 0,
    });
  }

  function endDrag() {
    dragRef.current = null;
  }

  function nudge(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!image) return;

    const step = event.shiftKey ? 0.15 : 0.05;
    const moves: Record<string, Pan> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const move = moves[event.key];
    if (!move) return;

    event.preventDefault();
    setPan((current) => ({
      x: clamp(current.x + move.x, -1, 1),
      y: clamp(current.y + move.y, -1, 1),
    }));
  }

  function resetFrame() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  async function savePortrait() {
    if (!image) return;

    setSaving(true);
    setMessage("");
    setStatus("idle");

    try {
      const canvas = document.createElement("canvas");
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;

      const context = canvas.getContext("2d");
      if (!context) throw new Error("The photograph could not be prepared.");
      paintPortrait(context, EXPORT_SIZE, image, zoom, pan);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.9),
      );
      if (!blob) throw new Error("The photograph could not be prepared.");

      const form = new FormData();
      form.append(
        "file",
        new File([blob], "ashram-portrait.jpg", { type: "image/jpeg" }),
      );

      const response = await fetch("/api/admin/branding", {
        method: "POST",
        body: form,
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };

      if (!response.ok || !result.ok) {
        throw new Error(result.error ?? "The portrait could not be saved.");
      }

      image.close();
      setImage(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setStatus("success");
      setMessage(
        "Saved. The new portrait now appears in the header and footer of every page.",
      );
      router.refresh();
    } catch (caught) {
      setStatus("error");
      setMessage(
        caught instanceof Error
          ? caught.message
          : "The portrait could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function removePortrait() {
    const confirmed = window.confirm(
      "Remove the uploaded portrait and go back to the original guru photograph?",
    );
    if (!confirmed) return;

    setRemoving(true);
    setMessage("");
    setStatus("idle");

    try {
      const response = await fetch("/api/admin/branding", {
        method: "DELETE",
      });
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };

      if (!response.ok || !result.ok) {
        throw new Error(result.error ?? "The portrait could not be removed.");
      }

      setStatus("success");
      setMessage(
        "The original guru photograph is back in the header and footer.",
      );
      router.refresh();
    } catch (caught) {
      setStatus("error");
      setMessage(
        caught instanceof Error
          ? caught.message
          : "The portrait could not be removed.",
      );
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
      <section className="rounded-2xl border border-maroon/10 bg-white p-5 shadow-card sm:p-6">
        <div className="flex items-start gap-3 border-b border-maroon/10 pb-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-maroon text-gold">
            <ImageUp className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xl">Header portrait</h2>
            <p className="mt-1 text-[0.75rem] leading-relaxed text-ink-soft">
              Upload the Guru&rsquo;s photograph and set how it sits inside the
              round frame, the way a profile picture is adjusted on WhatsApp.
              It is used in the header and footer of every page.
            </p>
          </div>
        </div>

        {image ? (
          <div className="mt-5 space-y-4">
            <div className="flex justify-center">
              <div
                role="application"
                aria-label="Photograph frame. Drag to reposition, or use the arrow keys."
                tabIndex={0}
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={nudge}
                className="relative aspect-square w-full max-w-[288px] cursor-grab touch-none overflow-hidden rounded-full border-2 border-gold/60 bg-cream-100 select-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:outline-none active:cursor-grabbing"
              >
                <canvas ref={stageRef} className="block h-full w-full" />
              </div>
            </div>

            <p className="-mt-1 flex items-start justify-center gap-1.5 text-center text-[0.66rem] leading-relaxed text-ink-soft/70">
              <Move className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              Drag the photograph to centre the face. Anything outside the
              circle is cropped away.
            </p>

            <div>
              <label htmlFor="branding-zoom" className={labelClass}>
                Zoom
              </label>
              <div className="flex items-center gap-3">
                <ZoomIn
                  className="h-4 w-4 shrink-0 text-gold"
                  aria-hidden="true"
                />
                <input
                  id="branding-zoom"
                  type="range"
                  min={ZOOM_MIN}
                  max={ZOOM_MAX}
                  step={0.01}
                  value={zoom}
                  onChange={(event) => setZoom(Number(event.target.value))}
                  className="w-full accent-maroon"
                />
                <span className="w-10 shrink-0 text-right font-mono text-[0.68rem] text-ink-soft">
                  {zoom.toFixed(1)}×
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resetFrame}
                disabled={saving}
                className="sm:flex-1"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Reset frame
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={savePortrait}
                disabled={saving}
                className="sm:flex-1"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Save portrait
                  </>
                )}
              </Button>
            </div>

            <button
              type="button"
              onClick={() => {
                image.close();
                setImage(null);
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="mx-auto block text-[0.68rem] font-semibold text-maroon underline decoration-gold/50 underline-offset-4 hover:text-maroon-soft"
            >
              Choose a different photograph
            </button>
          </div>
        ) : (
          <div className="mt-5">
            <label htmlFor="admin-branding-file" className={labelClass}>
              Photograph
            </label>
            <input
              id="admin-branding-file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => {
                void chooseFile(event.target.files?.[0] ?? null);
                event.target.value = "";
              }}
              className="block w-full cursor-pointer rounded-xl border border-dashed border-maroon/20 bg-cream-100/60 px-3.5 py-3 text-[0.75rem] text-ink-soft file:mr-3 file:rounded-full file:border-0 file:bg-maroon file:px-4 file:py-2 file:text-[0.68rem] file:font-semibold file:text-cream hover:border-gold"
            />
            <p className="mt-1.5 text-[0.65rem] text-ink-soft/55">
              JPEG, PNG or WebP up to 8 MB. Phone photos are fine — only the
              square inside the circle is kept, and large files are shrunk
              automatically.
            </p>
          </div>
        )}

        {message ? (
          <div
            role="status"
            className={`mt-4 flex gap-2.5 rounded-xl border px-3.5 py-3 text-[0.75rem] leading-relaxed ${
              status === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {status === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{message}</span>
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-maroon/10 bg-white p-5 shadow-card sm:p-6">
        <div className="border-b border-maroon/10 pb-4">
          <p className="eyebrow">In place</p>
          <h2 className="mt-1 text-xl">Current portrait</h2>
        </div>

        <div className="mt-5 rounded-xl border border-maroon/10 bg-cream/70 p-4">
          <div className="flex items-center gap-3">
            <span className="relative block h-12 w-12 shrink-0 rounded-full p-[2px] ring-1 ring-gold/60">
              <span
                className="absolute inset-0 rounded-full bg-gradient-to-br from-gold-light via-gold to-gold-warm opacity-70 blur-[1px]"
                aria-hidden="true"
              />
              <span className="relative block h-full w-full overflow-hidden rounded-full border border-cream/40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={currentSrc}
                  alt="Current header portrait"
                  className="h-full w-full object-cover object-center"
                />
              </span>
              <span
                className="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-maroon text-[0.55rem] text-gold ring-1 ring-gold/70"
                aria-hidden="true"
              >
                ॐ
              </span>
            </span>
            <span className="min-w-0">
              <span className="block truncate font-serif text-[0.95rem] text-maroon">
                Poojya Sri Dr. Basavalinga Avadhoota
              </span>
              <span className="mt-1 block truncate text-[0.56rem] font-semibold tracking-[0.2em] text-maroon-soft/80 uppercase">
                Ashram · Mallayyagiri
              </span>
            </span>
          </div>
        </div>

        <p className="mt-3 text-[0.65rem] leading-relaxed text-ink-soft/60">
          {isCustom
            ? "This is the photograph the ashram office uploaded."
            : "The built-in guru photograph is in use."}
          {updatedLabel ? ` Last changed ${updatedLabel}.` : ""}
        </p>

        <div className="mt-5 rounded-xl border border-gold/25 bg-cream-100/70 px-3.5 py-3 text-[0.72rem] leading-relaxed text-ink-soft">
          Only the photograph changes. The gold ring, the ॐ badge, the site name,
          colours and layout stay exactly as they are.
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={removePortrait}
          disabled={!isCustom || removing}
          className="mt-4 w-full"
        >
          {removing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Removing…
            </>
          ) : (
            <>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Remove and use the original
            </>
          )}
        </Button>

        {isCustom ? null : (
          <p className="mt-2 text-center text-[0.62rem] text-ink-soft/55">
            There is no uploaded portrait to remove.
          </p>
        )}
      </section>
    </div>
  );
}
