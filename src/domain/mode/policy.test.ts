import { describe, expect, it } from "vitest";
import {
  activeNavHref,
  blockedFeatureForPath,
  COMING_SOON,
  dashboardForMode,
  masRowsForMode,
  modeAllows,
  modeShowsFab,
  navItemsForMode,
} from "./policy";

const labels = (m: Parameters<typeof navItemsForMode>[0]) => navItemsForMode(m).map((i) => i.label);

describe("B3 mode policy", () => {
  it("candy keeps its five tabs exactly; unknown mode reads as candy", () => {
    expect(labels("candy")).toEqual(["Inicio", "Ventas", "Clientes", "Inventario", "Más"]);
    expect(labels(null)).toEqual(labels("candy"));
    expect(modeShowsFab("candy")).toBe(true);
    expect(masRowsForMode("candy")).toEqual({ caja: true, estadisticas: true, gastos: true, clientes: false, ventas: false, portal: true, impuestos: false, catalogoPublico: false, estadosWhatsapp: false });
    expect(dashboardForMode("candy")).toEqual({ cajaPill: true, inventory: true, fiado: true, sellBanner: true });
    for (const p of ["/inventario", "/mas/caja", "/clientes/x/abono", "/clientes/x/deuda-inicial", "/ventas/nueva"]) {
      expect(blockedFeatureForPath("candy", p)).toBeNull();
    }
  });

  it("fashion: Inicio / Inventario / Apartados / Más, with the circular Vender action and fiado", () => {
    expect(labels("fashion")).toEqual(["Inicio", "Inventario", "Apartados", "Más"]);
    expect(modeShowsFab("fashion")).toBe(true);
    expect(masRowsForMode("fashion").clientes).toBe(true);
    expect(masRowsForMode("fashion").caja).toBe(true);
    expect(masRowsForMode("fashion").impuestos).toBe(false);
    expect(dashboardForMode("fashion").fiado).toBe(true);
    expect(modeAllows("fashion", "credit")).toBe(true);
    expect(modeAllows("fashion", "inventory")).toBe(true);
    expect(blockedFeatureForPath("fashion", "/clientes/abc/abono")).toBeNull();
    expect(blockedFeatureForPath("fashion", "/clientes/abc/deuda-inicial")).toBeNull();
    expect(blockedFeatureForPath("fashion", "/inventario/nuevo")).toBeNull();
    expect(blockedFeatureForPath("fashion", "/mas/caja")).toBeNull();
    expect(masRowsForMode("fashion").catalogoPublico).toBe(true);
    expect(masRowsForMode("fashion").estadosWhatsapp).toBe(true);
    expect(blockedFeatureForPath("fashion", "/inventario/p1/preparar")).toBe("preparations");
    expect(blockedFeatureForPath("fashion", "/inventario/p1/me-lo-comi")).toBe("consumo");
    expect(blockedFeatureForPath("fashion", "/mas/catalogo-publico")).toBeNull();
    expect(blockedFeatureForPath("fashion", "/mas/estados-whatsapp")).toBeNull();
    expect(blockedFeatureForPath("candy", "/mas/catalogo-publico")).toBe("fashionOnly");
    expect(blockedFeatureForPath("candy", "/mas/estados-whatsapp")).toBe("fashionOnly");
    expect(blockedFeatureForPath("ledger", "/mas/catalogo-publico")).toBe("fashionOnly");
    expect(modeAllows("ledger", "credit")).toBe(false);
    expect(blockedFeatureForPath("ledger", "/clientes/abc/abono")).toBe("credit");
  });

  it("ledger: Inicio / Ingresos / Estadísticas / Más; no caja and no inventory anywhere", () => {
    expect(labels("ledger")).toEqual(["Inicio", "Ingresos", "Estadísticas", "Más"]);
    const hrefs = navItemsForMode("ledger").map((i) => i.href);
    expect(hrefs.some((h) => h.startsWith("/inventario") || h.startsWith("/mas/caja"))).toBe(false);
    expect(modeShowsFab("ledger")).toBe(false);
    expect(masRowsForMode("ledger")).toMatchObject({ caja: false, portal: false, impuestos: true });
    expect(dashboardForMode("ledger")).toEqual({ cajaPill: false, inventory: false, fiado: false, sellBanner: false });
    expect(blockedFeatureForPath("ledger", "/inventario")).toBe("inventory");
    expect(blockedFeatureForPath("ledger", "/inventario/p1/surtir")).toBe("inventory");
    expect(blockedFeatureForPath("ledger", "/ventas/nueva")).toBe("inventory");
    expect(blockedFeatureForPath("ledger", "/mas/caja/cerrar")).toBe("caja");
    expect(blockedFeatureForPath("ledger", "/mas/estadisticas")).toBeNull();
  });

  it("the active tab is the longest match: Estadísticas, not Más, on /mas/estadisticas", () => {
    const ledger = navItemsForMode("ledger");
    expect(activeNavHref(ledger, "/mas/estadisticas")).toBe("/mas/estadisticas");
    expect(activeNavHref(ledger, "/mas/gastos")).toBe("/mas");
    expect(activeNavHref(ledger, "/")).toBe("/");
    expect(activeNavHref(navItemsForMode("candy"), "/clientes/1")).toBe("/clientes");
    expect(activeNavHref(navItemsForMode("candy"), "/ventas/1")).toBe("/ventas");
  });

  it("apartados is fashion only and ingresos is ledger only (QA answer 5)", () => {
    for (const p of ["/apartados", "/apartados/x"]) {
      expect(blockedFeatureForPath("candy", p)).toBe("apartados");
      expect(blockedFeatureForPath("ledger", p)).toBe("apartados");
      expect(blockedFeatureForPath("fashion", p)).toBeNull();
    }
    for (const p of ["/ingresos", "/ingresos/x"]) {
      expect(blockedFeatureForPath("candy", p)).toBe("ingresos");
      expect(blockedFeatureForPath("fashion", p)).toBe("ingresos");
      expect(blockedFeatureForPath("ledger", p)).toBeNull();
    }
    expect(blockedFeatureForPath("candy", "/apartadosx")).toBeNull();
  });

  it("coming-soon copy is honest: says it is coming, carries no numbers or demo data", () => {
    for (const c of Object.values(COMING_SOON)) {
      expect(c.detail).toMatch(/próximo bloque/);
      expect(c.detail).not.toMatch(/\d|demo|ejemplo/i);
    }
  });
});
