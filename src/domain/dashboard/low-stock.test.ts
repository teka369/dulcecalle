import { describe, expect, it } from "vitest";
import { lowStockRows, lowStockRule } from "./low-stock";

const v = (size: string, stock: number) => ({ id: size, size, color: null, stock });

describe("lowStockRows (BUG-59-2)", () => {
  it("candy keeps stock ≤ lowStockAt per product", () => {
    const rows = lowStockRows([
      { id: 1, name: "A", stock: 5, lowStockAt: 5 },
      { id: 2, name: "B", stock: 6, lowStockAt: 5 },
      { id: 3, name: "C", stock: 0, lowStockAt: 5 },
    ]);
    expect(rows.map((r) => r.id)).toEqual([3, 1]);
  });

  it("fashion uses the configured threshold per variant, not the product's lowStockAt", () => {
    const rule = lowStockRule("fashion", 2);
    const rows = lowStockRows(
      [
        { id: "m3", name: "M=3", stock: 3, lowStockAt: 5, variants: [v("M", 3)] },
        { id: "s2", name: "S=2 + L=9", stock: 11, lowStockAt: 5, variants: [v("S", 2), v("L", 9)] },
        { id: "out", name: "Agotado", stock: 0, lowStockAt: 5, variants: [v("S", 0), v("M", 0)] },
        { id: "plain", name: "Sin variantes", stock: 4, lowStockAt: 5 },
      ],
      rule,
    );
    expect(rows.map((r) => r.id)).toEqual(["out", "s2"]);
    expect(rows.every((r) => r.lowStockAt === 2)).toBe(true);
  });

  it("fashion threshold: configured value, default 2 when missing or invalid; other modes → candy", () => {
    expect(lowStockRule("fashion", 4)).toEqual({ kind: "fashion", threshold: 4 });
    expect(lowStockRule("fashion", null)).toEqual({ kind: "fashion", threshold: 2 });
    expect(lowStockRule("fashion", -1)).toEqual({ kind: "fashion", threshold: 2 });
    expect(lowStockRule("candy", 4)).toEqual({ kind: "candy" });
    expect(lowStockRule(null)).toEqual({ kind: "candy" });
  });
});
