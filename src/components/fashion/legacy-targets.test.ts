import { describe, expect, it } from "vitest";
import { isLegacyLineError, legacyLinesOf } from "./LegacyVariantTargets";
import type { RemoteVariant } from "@/data/http/mappers";

const v = (id: string, productId: string): RemoteVariant => ({ id, productId, size: "M", color: null, sku: null, stock: 1 });

describe("legacyLinesOf (B4)", () => {
  const variants = new Map([["p1", [v("v1", "p1")]]]);

  it("picks lines sold without a variant whose product has variants now", () => {
    const lines = [
      { id: "l1", productId: "p1", productName: "Blusa" },
      { id: "l2", productId: "p1", productName: "Blusa (M)", variantId: "v1" },
      { id: "l3", productId: "p2", productName: "Gomitas" },
    ];
    expect(legacyLinesOf(lines, variants).map((l) => [l.id, l.variants.map((x) => x.id)])).toEqual([["l1", ["v1"]]]);
  });

  it("candy: no product has variants, so nothing is legacy", () => {
    expect(legacyLinesOf([{ id: "l1", productId: "p1", productName: "Gomitas" }], new Map())).toEqual([]);
  });

  it("recognizes the 409 code", () => {
    expect(isLegacyLineError({ code: "LEGACY_LINE_HAS_VARIANTS" })).toBe(true);
    expect(isLegacyLineError({ code: "NOT_FOUND" })).toBe(false);
    expect(isLegacyLineError(null)).toBe(false);
  });
});
