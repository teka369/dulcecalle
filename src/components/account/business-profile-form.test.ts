import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessProfilePanel, NOT_OWNER_TEXT } from "./BusinessProfileForm";
import { profileFormFrom } from "@/domain/branding/business-profile";

const html = (el: ReturnType<typeof h>) => renderToStaticMarkup(el);
const biz = { name: "Dulces Ana", displayName: null, contactPhone: "3001234567", timezone: "America/Bogota", mode: "fashion" as const, role: "owner" as const };

describe("OBS-3 Mi negocio", () => {
  it("owner sees name and phone; timezone and mode are read-only text (no timezone select, no mode input)", () => {
    const out = html(h(BusinessProfilePanel, { business: biz, form: profileFormFrom(biz) }));
    expect(out).toContain('id="negocio-name"');
    expect(out).toContain('id="negocio-phone"');
    expect(out).not.toContain("<select");
    expect(out).not.toContain('id="negocio-tz"');
    expect(out).toContain('data-testid="negocio-timezone"');
    expect(out).toContain("America/Bogota · no se puede cambiar");
    expect(out).toContain("Ropa y calzado");
    expect(out).toContain("no se puede cambiar aquí");
    expect(out).not.toMatch(/name="mode"|id="negocio-mode"[^>]*<input/);
    expect(out).toContain("Guardar cambios");
  });
  it("staff gets the notice and no form", () => {
    const out = html(h(BusinessProfilePanel, { business: { ...biz, role: "staff" }, form: profileFormFrom(biz) }));
    expect(out).toContain(NOT_OWNER_TEXT);
    expect(out).not.toContain("negocio-form");
    expect(out).not.toContain("Guardar cambios");
  });
  it("shows a server error honestly", () => {
    const out = html(h(BusinessProfilePanel, { business: biz, form: profileFormFrom(biz), error: "Teléfono inválido." }));
    expect(out).toContain("Teléfono inválido.");
  });
  it("Más lists «Mi negocio» only for the owner, and the page reuses the B1 logo field (503 state included)", () => {
    const mas = readFileSync(join(__dirname, "../../app/mas/page.tsx"), "utf8");
    expect(mas).toMatch(/isOwner \? <Row href="\/mas\/negocio"/);
    const form = readFileSync(join(__dirname, "BusinessProfileForm.tsx"), "utf8");
    expect(form).toContain("<BusinessLogoField />");
    expect(form).toContain('business?.role === "owner"');
  });
});
