/**
 * Visible identity. The platform is VENTIKA («Tu negocio, claro.»); each
 * business shows its own logo and name inside the app (never in the
 * manifest). VENTIKA only appears where no business is loaded yet (login,
 * registration, splash, customer login). Pure functions so pages and tests
 * share one rule.
 */

export const PLATFORM_NAME = "VENTIKA";
/** Kept for existing imports: the name shown when no business is loaded. */
export const GENERIC_APP_NAME = PLATFORM_NAME;
export const APP_TAGLINE = "Tu negocio, claro.";
export const GENERIC_APP_DESCRIPTION = "Plataforma de gestión adaptable para negocios";

export type BusinessBrandingInput = {
  name?: string | null;
  displayName?: string | null;
  logoUrl?: string | null;
  /** B3: the business mode rides with the branding cache (null when unknown). */
  mode?: string | null;
  themePalette?: string | null;
};

export type ResolvedBranding =
  | { kind: "generic"; name: string }
  | { kind: "logo"; name: string; logoUrl: string }
  | { kind: "initials"; name: string; initials: string };

/** 1–2 uppercase letters from the visible name (first letter of the first two words). */
export function brandInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  if (words.length === 0) return "";
  const letters = words.length === 1 ? [...words[0]].slice(0, 1) : [[...words[0]][0], [...words[1]][0]];
  return letters.join("").toLocaleUpperCase("es-CO");
}

/** Only https URLs are ever rendered as a logo. */
function safeLogoUrl(raw: string | null | undefined): string | null {
  const url = raw?.trim();
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * - No business loaded yet → VENTIKA isotipo + «VENTIKA».
 * - Business with logo → its logo + visible name (displayName, else name).
 * - Business without logo → initials tile + visible name.
 */
export function resolveBranding(business: BusinessBrandingInput | null | undefined): ResolvedBranding {
  const name = business?.displayName?.trim() || business?.name?.trim() || "";
  if (!business || !name) return { kind: "generic", name: GENERIC_APP_NAME };
  const logoUrl = safeLogoUrl(business.logoUrl);
  if (logoUrl) return { kind: "logo", name, logoUrl };
  const initials = brandInitials(name);
  if (!initials) return { kind: "generic", name };
  return { kind: "initials", name, initials };
}
