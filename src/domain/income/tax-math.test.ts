import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeEntry, rateLabel, reverseAmounts, type EntryAmounts, type TaxRateInput } from "./tax-math";
import fixture from "./tax-math.fixture.json";

describe("B7 tax math (front copy)", () => {
  it("computes exactly the shared front/back fixture", () => {
    for (const c of fixture.cases as Array<{ amount: number; rates: TaxRateInput[]; expected: EntryAmounts }>) {
      expect(computeEntry(c.amount, c.rates)).toEqual(c.expected);
    }
  });

  it("no tax: tax 0 and net = gross", () => {
    expect(computeEntry(50_000)).toEqual({ grossCOP: 50_000, taxCOP: 0, netCOP: 50_000, taxes: [] });
  });

  it("reversal negates everything", () => {
    const e = computeEntry(119_000, [{ id: "i", name: "IVA", rateBp: 1900, mode: "included" }]);
    expect(reverseAmounts(e)).toEqual({ grossCOP: -119_000, taxCOP: -19_000, netCOP: -100_000, taxes: [{ id: "i", name: "IVA", rateBp: 1900, mode: "included", taxCOP: -19_000 }] });
  });

  it("rate labels", () => {
    expect(rateLabel(1900)).toBe("19 %");
    expect(rateLabel(850)).toBe("8,5 %");
    expect(rateLabel(414)).toBe("4,14 %");
  });

  it("front and back share ONE file: backend/src/shared/tax-math.ts is identical", () => {
    expect(readFileSync(join(__dirname, "../../../backend/src/shared/tax-math.ts"), "utf8")).toBe(readFileSync(join(__dirname, "tax-math.ts"), "utf8"));
  });
});
