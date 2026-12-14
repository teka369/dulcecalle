import { describe, expect, it } from "vitest";
import { mapProduct } from "./mappers";

const base = {
  id: "00000000-0000-4000-8000-000000000101",
  name: "Bombón",
  category: "Dulces",
  price: 1000,
  avgCost: 400,
  stock: 3,
  lowStockAt: 2,
  sellable: true,
  archivedAt: null,
  createdAt: "2026-12-13T00:00:00.000Z",
  images: [],
};

describe("B4 mapProduct variants", () => {
  it("a product without variants maps exactly as before (no variants key)", () => {
    expect(mapProduct({ ...base, variants: [] })).not.toHaveProperty("variants");
    expect(mapProduct(base)).not.toHaveProperty("variants");
  });

  it("maps active variants with size/color/stock", () => {
    const p = mapProduct({
      ...base,
      variants: [{ id: "00000000-0000-4000-8000-000000000911", productId: base.id, size: "M", color: null, sku: "X", stock: 2, archivedAt: null }],
    });
    expect(p.variants).toEqual([{ id: "00000000-0000-4000-8000-000000000911", productId: base.id, size: "M", color: null, sku: "X", stock: 2 }]);
  });
});
