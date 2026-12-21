/**
 * B1: active business branding (name + logo), cached per device so the
 * header does not flash generic on every reload or offline. The cache is
 * bound to a businessId and ignored for any other business.
 */

import type { BusinessBrandingInput } from "@/domain/branding/branding";
import type { AuthStorage } from "@/data/http/session";
import { fashionConfig } from "@/domain/inventory/fashion";
import { parsePalette, type PaletteId } from "@/theme/palettes";

export const BRANDING_STORAGE_KEY = "dulcecalle.branding";
export const BRANDING_CHANGED_EVENT = "dulcecalle:branding-changed";

export type CachedBranding = BusinessBrandingInput & {
  businessId: string;
  /** BUG-59-2 — modesConfig.fashion.lowStockThreshold (fashion only; null = default 2). */
  lowStockThreshold?: number | null;
  /** B6 — IANA zone of the business: «Hoy» and the day colors follow it, not the device. */
  timezone?: string | null;
  themePalette?: PaletteId;
  role?: "owner" | "staff" | null;
};

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function browserStorage(): AuthStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function readCachedBranding(
  businessId: string | null | undefined,
  storage: AuthStorage | null = browserStorage(),
): CachedBranding | null {
  if (!businessId || !storage) return null;
  try {
    const raw = storage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (p.businessId !== businessId) return null;
    return { businessId, name: str(p.name), displayName: str(p.displayName), logoUrl: str(p.logoUrl), mode: str(p.mode), themePalette: parsePalette(str(p.themePalette)), role: p.role === "owner" || p.role === "staff" ? p.role : null, ...(num(p.lowStockThreshold) != null ? { lowStockThreshold: num(p.lowStockThreshold) } : {}), ...(str(p.timezone) ? { timezone: str(p.timezone) } : {}) };
  } catch {
    return null;
  }
}

export function writeCachedBranding(
  value: CachedBranding,
  storage: AuthStorage | null = browserStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(
      BRANDING_STORAGE_KEY,
      JSON.stringify({
        businessId: value.businessId,
        name: value.name ?? null,
        displayName: value.displayName ?? null,
        logoUrl: value.logoUrl ?? null,
        mode: value.mode ?? null,
        themePalette: value.themePalette ?? "neutral",
        role: value.role ?? null,
        lowStockThreshold: value.lowStockThreshold ?? null,
        timezone: value.timezone ?? null,
      }),
    );
  } catch {
    /* private mode */
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(BRANDING_CHANGED_EVENT));
  }
}

/**
 * Last-resort name per business: the `name` from the session's businesses /
 * membership list (GET /v1/businesses). Bound to a businessId like the
 * branding cache, so another business never sees it.
 */
export const BUSINESS_NAME_STORAGE_KEY = "dulcecalle.businessName";

export function rememberBusinessName(
  businessId: string | null | undefined,
  name: string | null | undefined,
  storage: AuthStorage | null = browserStorage(),
): void {
  if (!businessId || !name?.trim() || !storage) return;
  try {
    storage.setItem(BUSINESS_NAME_STORAGE_KEY, JSON.stringify({ businessId, name: name.trim() }));
  } catch {
    /* private mode */
  }
}

export function readRememberedBusinessName(
  businessId: string | null | undefined,
  storage: AuthStorage | null = browserStorage(),
): string | null {
  if (!businessId || !storage) return null;
  try {
    const raw = storage.getItem(BUSINESS_NAME_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { businessId?: unknown; name?: unknown };
    return p.businessId === businessId && typeof p.name === "string" && p.name.trim() ? p.name.trim() : null;
  } catch {
    return null;
  }
}

export function clearCachedBranding(storage: AuthStorage | null = browserStorage()): void {
  try {
    storage?.removeItem(BRANDING_STORAGE_KEY);
    storage?.removeItem(BUSINESS_NAME_STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

/** Minimal API surface (HttpRepository.business.get) so tests can fake it. */
export type BrandingSource = {
  session: { businessId: string | null; authenticated: boolean };
  business: { get: () => Promise<BusinessBrandingInput & { id: string; modesConfig?: Record<string, unknown> | null; timezone?: string | null; role?: "owner" | "staff"; themePalette?: string | null }> };
};

/**
 * Fetch GET /v1/business for the active business and cache it. Returns the
 * cached value when the request fails (offline), null when no business.
 */
export async function refreshActiveBranding(
  api: BrandingSource,
  storage: AuthStorage | null = browserStorage(),
): Promise<CachedBranding | null> {
  const businessId = api.session.businessId;
  if (!api.session.authenticated || !businessId) return null;
  try {
    const b = await api.business.get();
    if (b.id !== businessId) return readCachedBranding(businessId, storage);
    const value: CachedBranding = {
      businessId,
      name: b.name ?? null,
      displayName: b.displayName ?? null,
      logoUrl: b.logoUrl ?? null,
      mode: b.mode ?? null,
      themePalette: parsePalette(b.themePalette),
      role: b.role ?? null,
      timezone: b.timezone ?? null,
      lowStockThreshold: b.mode === "fashion" ? fashionConfig(b.modesConfig ?? null).lowStockThreshold : null,
    };
    writeCachedBranding(value, storage);
    return value;
  } catch {
    return readCachedBranding(businessId, storage);
  }
}
