import { describe, expect, it } from "vitest";
import { MODE_LABELS, TIMEZONE_OPTIONS, buildProfilePatch, profileFormFrom } from "./business-profile";

const base = { name: "Dulces Ana", displayName: null, contactPhone: null, timezone: "America/Bogota" };

describe("OBS-3 business profile patch", () => {
  it("prefills the visible name with displayName, else name", () => {
    expect(profileFormFrom(base).displayName).toBe("Dulces Ana");
    expect(profileFormFrom({ ...base, displayName: "Ana Sweet" }).displayName).toBe("Ana Sweet");
  });
  it("sends nothing when nothing changed", () => {
    const r = buildProfilePatch(base, profileFormFrom(base));
    expect(r).toEqual({ ok: true, patch: {} });
  });
  it("sends only the changed fields", () => {
    const form = { displayName: "Ana Sweet", contactPhone: "+57 300 123 4567", timezone: "America/Lima" };
    expect(buildProfilePatch(base, form)).toEqual({
      ok: true,
      patch: { displayName: "Ana Sweet", contactPhone: "+57 300 123 4567", timezone: "America/Lima" },
    });
  });
  it("an empty name or the business name itself clears displayName (name stays the fallback)", () => {
    const withDisplay = { ...base, displayName: "Ana Sweet" };
    expect(buildProfilePatch(withDisplay, { ...profileFormFrom(withDisplay), displayName: "  " })).toEqual({ ok: true, patch: { displayName: null } });
    expect(buildProfilePatch(withDisplay, { ...profileFormFrom(withDisplay), displayName: "Dulces Ana" })).toEqual({ ok: true, patch: { displayName: null } });
  });
  it("clears the phone with null and rejects an invalid one", () => {
    const withPhone = { ...base, contactPhone: "3001234567" };
    expect(buildProfilePatch(withPhone, { ...profileFormFrom(withPhone), contactPhone: "" })).toEqual({ ok: true, patch: { contactPhone: null } });
    expect(buildProfilePatch(base, { ...profileFormFrom(base), contactPhone: "abc" })).toEqual({ ok: false, error: "Teléfono inválido." });
  });
  it("never sends mode, logo or ids; rejects an empty timezone", () => {
    const r = buildProfilePatch(base, { ...profileFormFrom(base), displayName: "X Y" });
    expect(r.ok && Object.keys(r.patch)).toEqual(["displayName"]);
    expect(buildProfilePatch(base, { ...profileFormFrom(base), timezone: " " }).ok).toBe(false);
  });
  it("labels every mode and lists Bogotá first", () => {
    expect(Object.keys(MODE_LABELS).sort()).toEqual(["candy", "fashion", "ledger"]);
    expect(TIMEZONE_OPTIONS[0]).toBe("America/Bogota");
  });
});
