import { describe, expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { brandInitials, GENERIC_APP_NAME, resolveBranding } from "./branding";
import { BrandLogo } from "@/components/account/BrandLogo";
import {
  BRANDING_STORAGE_KEY,
  readCachedBranding,
  refreshActiveBranding,
  writeCachedBranding,
} from "@/data/pwa/business-branding";
import { CustomerSession, CUSTOMER_AUTH_STORAGE_KEY } from "@/data/http/customer-session";

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

const LOGO = "https://res.cloudinary.com/demo/image/upload/v1/dulcecalle/b1/branding/logo/r1.png";

describe("B1 resolveBranding", () => {
  it("before a business loads: generic «Sistema de gestión»", () => {
    expect(resolveBranding(null)).toEqual({ kind: "generic", name: GENERIC_APP_NAME });
    expect(resolveBranding(undefined)).toEqual({ kind: "generic", name: "Sistema de gestión" });
    expect(resolveBranding({ name: "  ", displayName: null })).toEqual({ kind: "generic", name: GENERIC_APP_NAME });
  });

  it("after login with logo: business logo + displayName (else name)", () => {
    expect(resolveBranding({ name: "Tienda", displayName: "Boutique Ana", logoUrl: LOGO })).toEqual({ kind: "logo", name: "Boutique Ana", logoUrl: LOGO });
    expect(resolveBranding({ name: "Tienda Uno", displayName: null, logoUrl: LOGO })).toMatchObject({ kind: "logo", name: "Tienda Uno" });
  });

  it("without logo: initials fallback + name; non-https logos are ignored", () => {
    expect(resolveBranding({ name: "Taller Ruiz", logoUrl: null })).toEqual({ kind: "initials", name: "Taller Ruiz", initials: "TR" });
    expect(resolveBranding({ name: "Taller Ruiz", logoUrl: "javascript:alert(1)" })).toMatchObject({ kind: "initials" });
    expect(resolveBranding({ name: "Taller Ruiz", logoUrl: "http://x/y.png" })).toMatchObject({ kind: "initials" });
    expect(resolveBranding({ name: "¡¡!!" })).toEqual({ kind: "generic", name: "¡¡!!" });
  });

  it("initials: 1–2 letters, accents kept, uppercase", () => {
    expect(brandInitials("ángel")).toBe("Á");
    expect(brandInitials("  la   esquina dulce ")).toBe("LE");
    expect(brandInitials("")).toBe("");
  });
});

describe("B1 BrandLogo", () => {
  const html = (el: ReturnType<typeof h>) => renderToStaticMarkup(el);

  it("pre-load renders the generic icon labelled «Sistema de gestión», never Dulce Calle", () => {
    const out = html(h(BrandLogo, { business: null }));
    expect(out).toContain('data-brand-kind="generic"');
    expect(out).toContain('data-testid="generic-app-icon"');
    expect(out).toContain('aria-label="Sistema de gestión"');
    expect(out).not.toMatch(/dulce ?calle/i);
  });

  it("post-login renders the business logo with its name as alt", () => {
    const out = html(h(BrandLogo, { business: { name: "Boutique Ana", logoUrl: LOGO }, size: 32 }));
    expect(out).toContain('data-brand-kind="logo"');
    expect(out).toContain(`src="${LOGO}"`);
    expect(out).toContain('alt="Boutique Ana"');
  });

  it("fallback renders initials + accessible name; decorative hides it from AT", () => {
    const out = html(h(BrandLogo, { business: { name: "Taller Ruiz" } }));
    expect(out).toContain('data-brand-kind="initials"');
    expect(out).toContain(">TR<");
    expect(out).toContain('aria-label="Taller Ruiz"');
    const deco = html(h(BrandLogo, { business: { name: "Taller Ruiz", logoUrl: LOGO }, decorative: true }));
    expect(deco).toContain('alt=""');
  });
});

describe("B1 branding cache (per business)", () => {
  it("is bound to the businessId and ignored for another business", () => {
    const s = memoryStorage();
    vi.stubGlobal("window", { dispatchEvent: () => true });
    writeCachedBranding({ businessId: "b1", name: "Uno", displayName: null, logoUrl: LOGO }, s);
    expect(readCachedBranding("b1", s)).toEqual({ businessId: "b1", name: "Uno", displayName: null, logoUrl: LOGO, mode: null });
    // B3: the business mode rides with the same per-business cache.
    writeCachedBranding({ businessId: "b1", name: "Uno", displayName: null, logoUrl: LOGO, mode: "fashion" }, s);
    expect(readCachedBranding("b1", s)?.mode).toBe("fashion");
    expect(readCachedBranding("b2", s)).toBeNull();
    expect(readCachedBranding(null, s)).toBeNull();
    s.setItem(BRANDING_STORAGE_KEY, "{bad json");
    expect(readCachedBranding("b1", s)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("refresh: GET /v1/business result is cached; offline falls back to cache; signed-out is null", async () => {
    const s = memoryStorage();
    vi.stubGlobal("window", { dispatchEvent: () => true });
    const ok = {
      session: { businessId: "b1", authenticated: true },
      business: { get: vi.fn(async () => ({ id: "b1", name: "Uno", displayName: "Uno Plus", logoUrl: null })) },
    };
    expect(await refreshActiveBranding(ok, s)).toMatchObject({ businessId: "b1", displayName: "Uno Plus" });
    const offline = { ...ok, business: { get: vi.fn(async () => { throw new Error("Sin conexión."); }) } };
    expect(await refreshActiveBranding(offline, s)).toMatchObject({ displayName: "Uno Plus" });
    const signedOut = { ...ok, session: { businessId: null, authenticated: false } };
    expect(await refreshActiveBranding(signedOut, s)).toBeNull();
    // A response for another business never overwrites the active cache.
    const wrong = { ...ok, business: { get: vi.fn(async () => ({ id: "b2", name: "Otro" })) } };
    expect(await refreshActiveBranding(wrong, s)).toMatchObject({ businessId: "b1", displayName: "Uno Plus" });
    vi.unstubAllGlobals();
  });
});

describe("B1 portal store branding in the customer session", () => {
  it("persists the store name/logo and clears it on logout", () => {
    const s = memoryStorage();
    vi.stubGlobal("window", { dispatchEvent: () => true });
    const a = new CustomerSession(s);
    a.accessToken = "t";
    a.store = { id: "b1", name: "Boutique Ana", logoUrl: LOGO };
    const b = new CustomerSession(s);
    expect(b.store).toEqual({ id: "b1", name: "Boutique Ana", logoUrl: LOGO });
    expect(resolveBranding(b.store)).toMatchObject({ kind: "logo", name: "Boutique Ana" });
    b.clear();
    expect(s.getItem(CUSTOMER_AUTH_STORAGE_KEY)).toBeNull();
    expect(new CustomerSession(s).store).toBeNull();
    vi.unstubAllGlobals();
  });

  it("old persisted sessions without store still hydrate (generic header)", () => {
    const s = memoryStorage();
    s.setItem(CUSTOMER_AUTH_STORAGE_KEY, JSON.stringify({ accessToken: "t", refreshToken: null, customer: { id: "c", code: "DC-0001", name: "Ana" } }));
    const c = new CustomerSession(s);
    expect(c.customer?.name).toBe("Ana");
    expect(resolveBranding(c.store)).toEqual({ kind: "generic", name: GENERIC_APP_NAME });
  });
});
