import { defaultLogoSrc } from "@/lib/site";
import { readPublicJson, writePublicJson } from "@/lib/storage";

const BRANDING_FILE = "branding.json";

/** The portrait the ashram office has chosen for the site's icon. */
export interface SiteBranding {
  /** Public address of the uploaded portrait. */
  logo: string;
  /** ISO timestamp of the last change, shown in the admin studio. */
  updatedAt: string;
}

export async function getSiteBranding(): Promise<SiteBranding | null> {
  const stored = await readPublicJson<SiteBranding | null>(
    BRANDING_FILE,
    null,
  );

  if (!stored || typeof stored.logo !== "string" || !stored.logo.trim()) {
    return null;
  }

  return stored;
}

/**
 * The portrait used in the header and footer: the office's own upload when one
 * exists, otherwise the built-in guru photograph.
 */
export async function getSiteLogoSource(): Promise<string> {
  const branding = await getSiteBranding();
  return branding?.logo ?? defaultLogoSrc;
}

export async function saveSiteBranding(logo: string): Promise<SiteBranding> {
  const branding: SiteBranding = { logo, updatedAt: new Date().toISOString() };
  await writePublicJson(BRANDING_FILE, branding);
  return branding;
}

/** Removes the office's choice, so every page falls back to the built-in photo. */
export async function clearSiteBranding(): Promise<void> {
  await writePublicJson(BRANDING_FILE, null);
}
