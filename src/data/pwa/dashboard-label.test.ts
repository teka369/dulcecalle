import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getCachedBusinessLabel } from "./dashboard";

describe("getCachedBusinessLabel", () => {
  it("is null before any dashboard load (never fetches)", () => {
    expect(getCachedBusinessLabel()).toBeNull();
  });
  it("OBS-5: never reads /v1/me; the name comes from the business branding cache (displayName → name)", () => {
    const src = readFileSync(join(__dirname, "dashboard.ts"), "utf8");
    expect(src).not.toContain("auth.me");
    expect(src).toContain("readCachedBranding");
    expect(src).toContain("displayName?.trim() || b?.name?.trim()");
  });
  it("OBS-5: Inicio header renders the brand logo/initials from the active branding", () => {
    const src = readFileSync(join(__dirname, "../../components/dashboard/InicioDashboard.tsx"), "utf8");
    expect(src).toContain("resolveBranding(useActiveBranding())");
    expect(src).toContain("<BrandLogo branding={brand}");
  });
  it("is used by the Más hero", () => {
    const src = readFileSync(join(__dirname, "../../app/mas/page.tsx"), "utf8");
    expect(src).toContain("getCachedBusinessLabel()");
    expect(src).toContain("${businessLabel} · Caja, gastos y ajustes de la tienda");
  });
});
