import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GIFTED_STOCK_NOTE } from "./validate";
import { statusCardFields, variantKey } from "./catalog";
import { shellHidesChrome, shellWidth } from "@/components/shell/shell-chrome";
import { decideAuthGate, isPublicAdminPath } from "@/components/shell/auth-gate-decision";
import { statusFileName } from "@/data/media/status-image";

describe("Fashion beta close unit checks", () => {
  it("Phase 3: GIFTED_STOCK_NOTE is 'Me lo regalaron'", () => {
    expect(GIFTED_STOCK_NOTE).toBe("Me lo regalaron");
  });

  it("Phase 5: globals.css defines .field-ro with opacity 1 and -webkit-text-fill-color", () => {
    const css = readFileSync(join(__dirname, "../../app/globals.css"), "utf8");
    expect(css).toContain(".field-ro:disabled");
    expect(css).toContain("-webkit-text-fill-color: var(--field-ro-fg)");
  });

  it("Phase 6: variantKey detects duplicates across gender/accents/empty", () => {
    expect(variantKey("39", "Negra")).toBe(variantKey("39", "negro"));
    expect(variantKey("M", null)).toBe(variantKey("m", ""));
    expect(variantKey("39", "Blanco")).not.toBe(variantKey("40", "Blanco"));
  });

  it("Phase 7: /catalogo/:token is public, hides admin chrome, uses wide column, and leaves /cliente protected", () => {
    expect(isPublicAdminPath("/catalogo/abc123")).toBe(true);
    expect(
      decideAuthGate({
        pathname: "/catalogo/abc123",
        adminAuthenticated: false,
        adminBusinessId: null,
        customerAuthenticated: false,
      }),
    ).toEqual({ kind: "allow" });
    expect(
      decideAuthGate({
        pathname: "/cliente",
        adminAuthenticated: false,
        adminBusinessId: null,
        customerAuthenticated: false,
      }),
    ).toEqual({ kind: "redirect", to: "/cliente/login" });
    expect(shellHidesChrome("/catalogo/abc123")).toBe(true);
    expect(shellWidth("/catalogo/abc123", "fashion")).toBe("wide");
  });

  it("Phase 8: statusCardFields exposes only public available data and never leaks cost/reserved/VENTIKA", () => {
    const fields = statusCardFields(
      {
        id: "p1",
        name: "Tenis Runner",
        category: "Calzado",
        price: 180_000,
        stock: 5,
        reserved: 2,
        variants: [
          { id: "v1", size: "39", color: "Blanco", stock: 3, reserved: 2 },
          { id: "v2", size: "40", color: "Negro", stock: 2, reserved: 2 }, // 0 available -> hidden
        ],
      },
      2,
      undefined,
      { name: "Mi Tienda", logoUrl: null, businessInitials: "MT", dateKey: "2026-12-21" },
      null,
    );
    expect(fields.sizes).toEqual(["39 · 1 par"]);
    expect(fields.colors.map((c) => c.label)).toEqual(["Blanco"]);
    expect(fields.soldOut).toBe(false);
    expect(fields.lowStock).toBe(true);
    expect(JSON.stringify(fields)).not.toContain("VENTIKA");
    expect(JSON.stringify(fields)).not.toContain("reserved");
    expect(statusFileName("Tenis Runner Café")).toBe("estado-tenis-runner-cafe.jpg");
    expect(shellWidth("/mas/estados-whatsapp", "fashion")).toBe("wide");
    expect(shellWidth("/mas/estados-whatsapp", "candy")).toBe("focus");
    expect(shellWidth("/mas/catalogo-publico", "fashion")).toBe("focus");
    expect(shellHidesChrome("/inventario/p1/ajuste")).toBe(true);
  });
});
