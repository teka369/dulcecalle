import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIMEZONE,
  MODE_OPTIONS,
  TIMEZONE_OPTIONS,
  registerFormError,
  registerPayload,
  type RegisterFormValues,
} from "./register-form";

const ok: RegisterFormValues = {
  name: "Ana Pérez",
  email: "ana@example.com",
  password: "clave1234",
  confirmPassword: "clave1234",
  storeName: "  Dulces Ana ",
  mode: "candy",
  themePalette: "neutral",
  timezone: DEFAULT_TIMEZONE,
  contactPhone: "",
};

describe("B2 register form", () => {
  it("defaults to America/Bogota and offers only real IANA zones", () => {
    expect(DEFAULT_TIMEZONE).toBe("America/Bogota");
    expect(TIMEZONE_OPTIONS[0]?.id).toBe("America/Bogota");
    for (const t of TIMEZONE_OPTIONS) {
      expect(() => new Intl.DateTimeFormat("en-US", { timeZone: t.id })).not.toThrow();
    }
  });

  it("offers the three modes with their labels", () => {
    expect(MODE_OPTIONS.map((m) => m.id)).toEqual(["candy", "fashion", "ledger"]);
    expect(MODE_OPTIONS.map((m) => m.label)).toEqual(["Dulcería", "Ropa y calzado", "Registro de ingresos"]);
  });

  it("reports the first problem in field order", () => {
    expect(registerFormError(ok)).toBeNull();
    expect(registerFormError({ ...ok, name: " " })).toBe("Escribe tu nombre.");
    expect(registerFormError({ ...ok, storeName: " a " })).toBe("Escribe el nombre de la tienda.");
    expect(registerFormError({ ...ok, storeName: "x".repeat(81) })).toBe("El nombre de la tienda es muy largo.");
    expect(registerFormError({ ...ok, mode: "" })).toBe("Elige el tipo de negocio.");
    expect(registerFormError({ ...ok, themePalette: "neon" as never })).toBe("Elige un color válido para la tienda.");
    expect(registerFormError({ ...ok, timezone: "Mars/Olympus" })).toBe("Elige la zona horaria.");
    expect(registerFormError({ ...ok, contactPhone: "abc" })).toBe("El teléfono no es válido.");
    expect(registerFormError({ ...ok, contactPhone: "+57 300 123 4567" })).toBeNull();
  });

  it("trims the payload and leaves the optional phone out when empty", () => {
    expect(registerPayload(ok)).toEqual({
      name: "Ana Pérez",
      email: "ana@example.com",
      password: "clave1234",
      confirmPassword: "clave1234",
      storeName: "Dulces Ana",
      mode: "candy",
      themePalette: "neutral",
      timezone: "America/Bogota",
    });
    expect(registerPayload({ ...ok, contactPhone: " 300 1234567 " }).contactPhone).toBe("300 1234567");
  });
});
