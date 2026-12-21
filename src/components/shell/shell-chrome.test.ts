import { describe, expect, it } from "vitest";
import { SHELL_COLUMN, shellHidesChrome, shellWidth } from "./shell-chrome";

const MODES = ["candy", "fashion", "ledger"] as const;

describe("shellWidth (content column per route)", () => {
  it("defaults to the 512px focus column (unknown routes, settings, offline)", () => {
    for (const mode of MODES) {
      for (const path of ["/mas", "/mas/apariencia", "/mas/negocio", "/mas/datos", "/mas/impuestos", "/mas/portal", "/sincronizacion", "/offline", "/ruta-desconocida"]) {
        expect(shellWidth(path, mode)).toBe("focus");
      }
    }
  });

  it("forms, auth, portal, cobrar, devolver, abono and similar stay focus", () => {
    for (const mode of MODES) {
      for (const path of [
        "/login",
        "/register",
        "/acceso-tienda",
        "/cliente/login",
        "/ventas/cobrar",
        "/ventas/abc/devolver",
        "/clientes/nuevo",
        "/clientes/abc/abono",
        "/clientes/abc/deuda-inicial",
        "/inventario/nuevo",
        "/inventario/abc/surtir",
        "/mas/gastos/nuevo",
        "/mas/caja/cerrar",
      ]) {
        expect(shellWidth(path, mode)).toBe("focus");
      }
    }
  });

  it("Inicio, apartados, ingresos and estadísticas are wide (1152px) in every mode", () => {
    for (const mode of MODES) {
      for (const path of ["/", "/apartados", "/ingresos", "/mas/estadisticas"]) expect(shellWidth(path, mode)).toBe("wide");
    }
  });

  it("/ventas/nueva is wide even though it hides the chrome", () => {
    for (const mode of MODES) expect(shellWidth("/ventas/nueva", mode)).toBe("wide");
  });

  it("/inventario changes with the mode: wide catalog grid in fashion, detail list otherwise", () => {
    expect(shellWidth("/inventario", "fashion")).toBe("wide");
    expect(shellWidth("/inventario", "candy")).toBe("detail");
    expect(shellWidth("/inventario", "ledger")).toBe("detail");
  });

  it("lists and fichas are detail (768px)", () => {
    for (const mode of MODES) {
      for (const path of [
        "/ventas",
        "/clientes",
        "/mas/caja",
        "/mas/gastos",
        "/mas/caja/gestionar",
        "/inventario/abc",
        "/clientes/abc",
        "/ventas/abc",
        "/inventario/proveedores/abc",
        "/mas/caja/gestionar/abc",
      ]) {
        expect(shellWidth(path, mode)).toBe("detail");
      }
    }
  });

  it("the Super Admin portal uses the focused, chrome-free shell", () => {
    for (const mode of MODES) {
      for (const path of ["/admin", "/admin/tiendas", "/admin/registros"]) {
        expect(shellWidth(path, mode)).toBe("focus");
        expect(shellHidesChrome(path)).toBe(true);
      }
    }
  });

  it("every column class pins the CSS variable the hero arcs read (--col-w)", () => {
    expect(SHELL_COLUMN.focus).toContain("max-w-lg");
    expect(SHELL_COLUMN.focus).toContain("[--col-w:32rem]");
    expect(SHELL_COLUMN.detail).toContain("md:max-w-3xl");
    expect(SHELL_COLUMN.detail).toContain("md:[--col-w:48rem]");
    expect(SHELL_COLUMN.wide).toContain("xl:max-w-6xl");
    expect(SHELL_COLUMN.wide).toContain("xl:[--col-w:72rem]");
  });
});
