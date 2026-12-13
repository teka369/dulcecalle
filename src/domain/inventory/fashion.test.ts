import { describe, expect, it } from "vitest";
import {
  distributionState,
  chipState,
  colorsOf,
  fashionConfig,
  filterFashionProducts,
  initials,
  pickVariant,
  productStockStatus,
  sizeChips,
  variantLabel,
  withLowStockThreshold,
} from "./fashion";

const shirt = {
  id: "p1",
  name: "Camisa lino",
  price: 89000,
  stock: 7,
  variants: [
    { id: "v1", size: "M", color: "Crudo", sku: "CAM-M", stock: 1 },
    { id: "v2", size: "XS", color: "Crudo", stock: 0 },
    { id: "v3", size: "L", color: "Azul", stock: 4 },
    { id: "v4", size: "S", color: "Azul", stock: 2 },
  ],
};

describe("B4 fashion inventory", () => {
  it("defaults: threshold 2 and Ropa/Calzado presets; reads modesConfig.fashion", () => {
    expect(fashionConfig({}).lowStockThreshold).toBe(2);
    expect(fashionConfig(null).sizePresets.Ropa).toEqual(["XS", "S", "M", "L", "XL"]);
    expect(fashionConfig({ fashion: { lowStockThreshold: 5 } }).lowStockThreshold).toBe(5);
    expect(fashionConfig({ fashion: { lowStockThreshold: -1 } }).lowStockThreshold).toBe(2);
    expect(fashionConfig({ fashion: { sizePresets: { Niños: ["2", "4"] } } }).sizePresets).toEqual({ Niños: ["2", "4"] });
  });

  it("threshold update keeps the other modesConfig keys", () => {
    expect(withLowStockThreshold({ lowStock: 1, fashion: { sizePresets: { A: ["1"] } } }, 3)).toEqual({
      lowStock: 1,
      fashion: { sizePresets: { A: ["1"] }, lowStockThreshold: 3 },
    });
  });

  it("chip and product states: low if any variant ≤ threshold and > 0; out only if all 0", () => {
    expect([chipState(0, 2), chipState(2, 2), chipState(3, 2)]).toEqual(["out", "low", "available"]);
    expect(productStockStatus(shirt, 2)).toBe("low");
    expect(productStockStatus({ ...shirt, variants: shirt.variants.map((v) => ({ ...v, stock: 0 })) }, 2)).toBe("out");
    expect(productStockStatus({ ...shirt, variants: [{ id: "x", size: "M", color: null, stock: 9 }] }, 2)).toBe("ok");
    expect(productStockStatus({ id: "c", name: "Bombón", price: 1, stock: 0 }, 2)).toBe("out");
  });

  it("size chips follow the preset order and show «M·1»", () => {
    expect(sizeChips(shirt, 2).map((c) => [c.label, c.state])).toEqual([
      ["XS·0", "out"],
      ["S·2", "low"],
      ["M·1", "low"],
      ["L·4", "available"],
    ]);
    expect(colorsOf(shirt)).toEqual(["Crudo", "Azul"]);
  });

  it("search by name or SKU and filter by Stock bajo / Agotados", () => {
    const empty = { id: "p2", name: "Jean", price: 1, stock: 0, variants: [{ id: "j", size: "30", color: null, stock: 0 }] };
    const list = [shirt, empty];
    expect(filterFashionProducts(list, "cam-m", "all", 2).map((p) => p.id)).toEqual(["p1"]);
    expect(filterFashionProducts(list, "", "out", 2).map((p) => p.id)).toEqual(["p2"]);
    expect(filterFashionProducts(list, "", "low", 2).map((p) => p.id)).toEqual(["p1"]);
  });

  it("variant picking and labels", () => {
    expect(pickVariant(shirt, "L", "Azul")?.id).toBe("v3");
    expect(pickVariant(shirt, "L", "Crudo")).toBeNull();
    expect(variantLabel({ size: "M", color: null })).toBe("M");
    expect(variantLabel({ size: "M", color: "Azul" })).toBe("M · Azul");
    expect(initials("camisa lino blanca")).toBe("CL");
  });
});

describe("B4 distribution of existing stock", () => {
  const row = (size: string, color: string, qty: string) => ({ size, color, qty });
  it("is valid only when the rows add up to the stock exactly", () => {
    expect(distributionState([row("S", "", "2"), row("M", "", "4")], 6)).toMatchObject({ valid: true, sum: 6, left: 0, error: null });
    expect(distributionState([row("S", "", "2"), row("M", "", "3")], 6)).toMatchObject({ valid: false, left: 1, error: "Faltan 1 por repartir." });
    expect(distributionState([row("S", "", "9")], 6).error).toBe("Te pasaste por 3.");
  });
  it("rejects empty axes, blank quantities and duplicate combos", () => {
    expect(distributionState([], 6).error).toMatch(/al menos/);
    expect(distributionState([row("", "", "6")], 6).error).toMatch(/talla, color/);
    expect(distributionState([row("S", "", "")], 6).error).toMatch(/cantidad/);
    expect(distributionState([row("S", "Azul", "3"), row("s", "azul", "3")], 6).error).toMatch(/misma talla y color/);
  });
});
