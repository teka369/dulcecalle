import "fake-indexeddb/auto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { __resetLocalDbForTests } from "@/data/local/db";
import { PALETTE_IDS } from "@/theme/palettes";
import { loadPalette, savePalette } from "@/theme/storage";
import {
  customerPortalTotals,
  customerPortalSummary,
} from "@/data/pwa/customer-portal";
import type { CustomerLedger } from "@/data/http/customer-api";
import { decideAuthGate } from "@/components/shell/auth-gate-decision";

const ROOT = join(__dirname, "..", "..", "..");

function src(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

function ledger(): CustomerLedger {
  return {
    customer: { id: "c1", code: "DC-0001", name: "Juan", debt: 45200, createdAt: 1 },
    initials: [
      { id: "d1", amount: 20000, note: null, occurredOn: "2026-09-01", createdAt: 1 },
    ],
    sales: [
      {
        id: "s1", paymentKind: "credit", method: null, saleTotal: 30000,
        amountReceived: 0, credit: 30000, note: null, occurredOn: "2026-09-10",
        createdAt: 2, lines: [], returns: [],
      },
    ],
    payments: [
      {
        id: "p1", amount: 4800, method: "Efectivo", occurredOn: "2026-09-12",
        createdAt: 3,
      },
    ],
  };
}

describe("identidad de plataforma VENTIKA (B1)", () => {
  it("usa VENTIKA antes de entrar, la marca del negocio después, y ninguna marca Dulce Calle visible", () => {
    expect(existsSync(join(ROOT, "public", "brand", "dulcecalle-logo.png"))).toBe(false);
    expect(existsSync(join(ROOT, "public", "DulceCalle.png"))).toBe(false);
    expect(existsSync(join(ROOT, "public", "brand", "ventika-isotipo.svg"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "brand", "ventika-isotipo-dark.svg"))).toBe(true);
    for (const f of ["logo", "logo-dark", "logo-compact", "logo-compact-dark"]) {
      expect(existsSync(join(ROOT, "public", "brand", `ventika-${f}.svg`)), f).toBe(true);
    }
    expect(existsSync(join(ROOT, "public", "brand", "ventika-logo-email.png"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "brand", "generic-icon.svg"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "brand", "placeholder.svg"))).toBe(true);
    const all = [
      src("src/app/layout.tsx"),
      src("src/app/login/page.tsx"),
      src("src/app/cliente/login/page.tsx"),
      src("src/app/acceso-tienda/page.tsx"),
      src("src/components/account/BrandLogo.tsx"),
      src("src/components/customer/CustomerChrome.tsx"),
      src("src/components/shell/PrepModal.tsx"),
      src("src/components/product/ProductImageView.tsx"),
      src("src/app/offline/page.tsx"),
      src("src/app/mas/portal/page.tsx"),
      src("public/manifest.webmanifest"),
    ].join("\n");
    expect(all).not.toMatch(/Dulce ?Calle|dulcecalle-logo|dulcería/i);
    expect(src("src/app/login/page.tsx")).toContain("BrandLogo");
    expect(src("src/components/customer/CustomerChrome.tsx")).toContain("BrandLogo");
    expect(all).not.toContain("next.svg");
    expect(all).not.toContain("vercel.svg");
    expect(all).not.toMatch(/emoji|🔥|🛒|store-icon|shop-logo/i);
  });

  it("metadata y manifest apuntan a iconos derivados del brand", () => {
    const layout = src("src/app/layout.tsx");
    expect(layout).toContain("/icons/icon-192.png");
    expect(layout).toContain("/icons/icon-512.png");
    expect(layout).toContain("/icons/apple-touch-icon.png");
    expect(layout).toContain("#F4F1EA");
    expect(layout).toContain("/favicon.ico");
    expect(layout).toContain("/favicon.svg");
    const manifest = src("public/manifest.webmanifest");
    expect(JSON.parse(manifest).name).toBe("VENTIKA");
    expect(JSON.parse(manifest).short_name).toBe("VENTIKA");
    expect(JSON.parse(manifest).description).toContain("Plataforma de gestión adaptable para negocios");
    expect(manifest).toContain("/icons/icon-192.png");
    expect(manifest).toContain("/icons/icon-512.png");
    expect(manifest).toContain("/icons/icon-512-maskable.png");
    expect(manifest).toContain('"theme_color": "#F4F1EA"');
    expect(manifest).toContain('"background_color": "#F4F1EA"');
    expect(existsSync(join(ROOT, "public", "icons", "icon-192.png"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "icons", "icon-512.png"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "icons", "icon-512-maskable.png"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "favicon.ico"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "favicon.svg"))).toBe(true);
    expect(existsSync(join(ROOT, "public", "icons", "apple-touch-icon.png"))).toBe(true);
  });
});

describe("login con la tienda como prioridad", () => {
  it("muestra la tienda primero y conserva el portal de cliente como enlace", () => {
    const page = src("src/app/login/page.tsx");
    expect(page).toContain("StoreLoginForm");
    expect(page).not.toContain("CustomerLoginForm");
    expect(page).toContain('href="/cliente/login"');
    expect(src("src/app/acceso-tienda/page.tsx")).toContain("StoreLoginForm");
    expect(src("src/components/auth/StoreLoginForm.tsx")).toContain("Correo");
  });
});

describe("tema del cliente reutiliza el sistema de la tienda", () => {
  it("expone las mismas 11 paletas (neutral + 6 clásicas + 4 temas) en el portal", () => {
    expect(PALETTE_IDS).toHaveLength(11);
    const perfil = src("src/app/cliente/perfil/page.tsx");
    expect(perfil).toContain("ThemeSelector");
    const selector = src("src/components/theme/ThemeSelector.tsx");
    expect(selector).toContain("PALETTE_IDS");
    const apariencia = src("src/app/mas/apariencia/page.tsx");
    expect(apariencia).toContain("ThemeSelector");
  });

  it("persiste y sobrevive reload (Dexie + localStorage)", async () => {
    await __resetLocalDbForTests();
    await savePalette("ocean");
    expect(await loadPalette()).toBe("ocean");
    await savePalette("amber");
    expect(await loadPalette()).toBe("amber");
  });
});

describe("total abonado sin doble conteo", () => {
  function fullLedger(): CustomerLedger {
    return {
      customer: { id: "c1", code: "DC-0001", name: "Juan", debt: 15000, createdAt: 1 },
      initials: [
        { id: "d1", amount: 5000, note: null, occurredOn: "2026-09-01", createdAt: 1 },
      ],
      sales: [
        {
          id: "s-paid", paymentKind: "paid", method: "Efectivo", saleTotal: 10000,
          amountReceived: 10000, credit: 0, note: null, occurredOn: "2026-09-10",
          createdAt: 2, lines: [], returns: [],
        },
        {
          id: "s-partial", paymentKind: "partial", method: "Efectivo", saleTotal: 20000,
          amountReceived: 8000, credit: 12000, note: null, occurredOn: "2026-09-11",
          createdAt: 3, lines: [], returns: [
            {
              id: "r1", refundAmount: 0, debtReduced: 2000, method: null,
              note: null, occurredOn: "2026-09-12", createdAt: 4, lines: [],
            },
          ],
        },
      ],
      payments: [
        { id: "p1", amount: 3000, method: "Nequi", occurredOn: "2026-09-13", createdAt: 5 },
      ],
    };
  }

  it("fiado = inicial + crédito; abonado = solo pagos; contado y lo recibido en el parcial no cuentan", () => {
    const totals = customerPortalTotals(fullLedger());
    // loop/v1 D6: Fiado 5000 (inicial) + 12000 (crédito del parcial). Abonado: 3000 (pago).
    // Lo recibido en el parcial (8000) ya está descontado del crédito; el contado (10000) no es deuda.
    expect(totals).toEqual({ totalFiado: 17000, totalAbonado: 3000, totalDevuelto: 2000, movimientos: 4 });
  });
});

describe("portal cliente comprensible", () => {
  it("calcula totales del home desde el ledger real", () => {
    const totals = customerPortalTotals(ledger());
    expect(totals).toEqual({ totalFiado: 50000, totalAbonado: 4800, totalDevuelto: 0, movimientos: 3 });
    expect(totals.totalFiado - totals.totalAbonado - totals.totalDevuelto).toBe(customerPortalSummary(ledger()).debt);
    expect(customerPortalSummary(ledger()).debt).toBe(45200);
  });

  it("la ruta de perfil exige sesión de cliente", () => {
    expect(
      decideAuthGate({
        pathname: "/cliente/perfil",
        adminAuthenticated: true,
        adminBusinessId: "b1",
        customerAuthenticated: false,
      }),
    ).toEqual({ kind: "redirect", to: "/cliente/login" });
  });

  it("el chrome del portal muestra la marca de la tienda y navegación a perfil", () => {
    const chrome = src("src/components/customer/CustomerChrome.tsx");
    expect(chrome).toContain("getCustomerAuthSession().store");
    expect(chrome).toContain("PORTAL_TABS");
    expect(src("src/components/customer/portal.ts")).toContain("/cliente/perfil");
  });
});

describe("VENTIKA vs. marca del negocio (VENTIKA-DISENO §2.1)", () => {
  it("PlatformLogo solo se usa en pantallas sin sesión; ningún componente de trabajo la renderiza", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const walk = (dir: string): string[] =>
      readdirSync(join(ROOT, dir)).flatMap((n) => {
        const p = `${dir}/${n}`;
        return statSync(join(ROOT, p)).isDirectory() ? walk(p) : /\.tsx$/.test(n) ? [p] : [];
      });
    const users = walk("src").filter((f) => src(f).includes("<PlatformLogo"));
    expect(users.sort()).toEqual([
      "src/app/acceso-tienda/page.tsx",
      "src/app/cliente/login/page.tsx",
      "src/app/login/page.tsx",
      "src/app/register/page.tsx",
      "src/app/register/verificar/page.tsx",
    ]);
  });
  it("los SVG del logo llevan el wordmark como contornos (sin <text>) y la variante oscura usa colores reales", () => {
    for (const f of ["logo", "logo-dark", "logo-compact", "logo-compact-dark"]) {
      const svg = src(`public/brand/ventika-${f}.svg`);
      expect(svg, f).not.toContain("<text");
      expect(svg, f).not.toMatch(/filter|currentColor/);
    }
    expect(src("public/brand/ventika-logo-dark.svg")).toContain('fill="#F4F1EA"');
    expect(src("public/brand/ventika-logo-compact.svg")).not.toContain("rect"); // no tagline rules
  });
});
