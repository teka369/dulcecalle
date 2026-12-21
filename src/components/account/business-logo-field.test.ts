import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "@/data/errors";
import {
  BusinessLogoPanel,
  isMediaNotConfigured,
  LOGO_UNAVAILABLE_TEXT,
  validateLogoFile,
} from "./BusinessLogoField";

const html = (el: ReturnType<typeof h>) => renderToStaticMarkup(el);

describe("B1 business logo field", () => {
  it("Cloudinary not configured: shows the unavailable notice, keeps the generic icon, no upload button", () => {
    const out = html(h(BusinessLogoPanel, { business: { name: "", displayName: null, logoUrl: null, role: "owner" }, unavailable: true }));
    expect(out).toContain(LOGO_UNAVAILABLE_TEXT);
    expect(out).toContain("La subida de logo no está disponible");
    expect(out).toContain('data-brand-kind="generic"');
    expect(out).not.toContain("Subir logo");
  });

  it("unavailable with a named business keeps its initials fallback (no logo)", () => {
    const out = html(h(BusinessLogoPanel, { business: { name: "Taller Ruiz", displayName: null, logoUrl: null, role: "owner" }, unavailable: true }));
    expect(out).toContain('data-brand-kind="initials"');
    expect(out).toContain(LOGO_UNAVAILABLE_TEXT);
  });

  it("available: owner sees upload, and change/remove once a logo exists", () => {
    const none = html(h(BusinessLogoPanel, { business: { name: "Uno", displayName: null, logoUrl: null, role: "owner" }, unavailable: false }));
    expect(none).toContain("Subir logo");
    expect(none).not.toContain(LOGO_UNAVAILABLE_TEXT);
    const withLogo = html(
      h(BusinessLogoPanel, {
        business: { name: "Uno", displayName: null, logoUrl: "https://res.cloudinary.com/c/image/upload/v1/x.png", role: "owner" },
        unavailable: false,
      }),
    );
    expect(withLogo).toContain("Cambiar");
    expect(withLogo).toContain("Quitar");
  });

  it("staff and no business render nothing", () => {
    expect(html(h(BusinessLogoPanel, { business: { name: "Uno", displayName: null, logoUrl: null, role: "staff" }, unavailable: false }))).toBe("");
    expect(html(h(BusinessLogoPanel, { business: null, unavailable: true }))).toBe("");
  });

  it("detects the 503 MEDIA_NOT_CONFIGURED error only", () => {
    expect(isMediaNotConfigured(new ApiError("MEDIA_NOT_CONFIGURED", LOGO_UNAVAILABLE_TEXT, 503))).toBe(true);
    expect(isMediaNotConfigured(new ApiError("INTERNAL", "x", 500))).toBe(false);
    expect(isMediaNotConfigured(new Error("x"))).toBe(false);
  });

  it("validates type (no SVG) and 2 MB limit", () => {
    expect(validateLogoFile({ type: "image/png", size: 1000 })).toBeNull();
    expect(validateLogoFile({ type: "image/svg+xml", size: 1000 })).toMatch(/PNG, JPG o WebP/);
    expect(validateLogoFile({ type: "image/webp", size: 3 * 1024 * 1024 })).toMatch(/2 MB/);
  });
});
