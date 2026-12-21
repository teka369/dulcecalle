import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import * as back from "./tax-math";

/**
 * B7 — one tax util, two byte-identical copies (backend deploys alone). Runs in CI's
 * full backend suite and FAILS when the copies differ (sha256) or either copy
 * disagrees with the shared fixture src/domain/income/tax-math.fixture.json.
 */
const FRONT = join(__dirname, "../../../src/domain/income/tax-math.ts");
const FIXTURE = join(__dirname, "../../../src/domain/income/tax-math.fixture.json");
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
type Case = { name: string; amount: number; rates: back.TaxRateInput[]; expected: back.EntryAmounts };

describe("B7 tax math — front/back sync and rounding", () => {
  it("front copy and fixture exist; copies are byte-identical", () => {
    expect(existsSync(FRONT)).toBe(true);
    expect(existsSync(FIXTURE)).toBe(true);
    expect(sha(join(__dirname, "tax-math.ts"))).toBe(sha(FRONT));
  });

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const front = require(FRONT) as typeof back;
  const fx = JSON.parse(readFileSync(FIXTURE, "utf8")) as { cases: Case[] };

  for (const [name, impl] of [["backend", back], ["front", front]] as const) {
    it(name + " copy computes exactly the shared fixture", () => {
      expect(fx.cases.length).toBeGreaterThanOrEqual(8);
      for (const c of fx.cases) expect(impl.computeEntry(c.amount, c.rates)).toEqual(c.expected);
    });
  }

  it("half-up: .5 goes up, below .5 goes down", () => {
    expect(back.divHalfUp(3, 2)).toBe(2);
    expect(back.divHalfUp(5, 2)).toBe(3);
    expect(back.divHalfUp(149, 100)).toBe(1);
    expect(back.divHalfUp(150, 100)).toBe(2);
  });

  it("invariants over many amounts: gross = net + tax, parts add up, never negative", () => {
    const rates: back.TaxRateInput[] = [
      { id: "a", name: "A", rateBp: 1900, mode: "included" },
      { id: "b", name: "B", rateBp: 800, mode: "included" },
      { id: "c", name: "C", rateBp: 414, mode: "added" },
      { id: "d", name: "D", rateBp: 100, mode: "added" },
    ];
    for (let amount = 1; amount < 5000; amount += 7) {
      const e = back.computeEntry(amount, rates);
      expect(e.grossCOP).toBe(e.netCOP + e.taxCOP);
      expect(e.taxes.reduce((s, t) => s + t.taxCOP, 0)).toBe(e.taxCOP);
      expect(e.taxes.every((t) => t.taxCOP >= 0)).toBe(true);
      const r = back.reverseAmounts(e);
      expect(r.grossCOP + e.grossCOP).toBe(0);
    }
  });

  it("rejects non-integer or non-positive amounts and bad rates", () => {
    expect(() => back.computeEntry(0)).toThrow();
    expect(() => back.computeEntry(1.5)).toThrow();
    expect(() => back.computeEntry(10, [{ name: "X", rateBp: 0, mode: "added" }])).toThrow();
    expect(() => back.computeEntry(10, [{ name: "X", rateBp: 10_001, mode: "included" }])).toThrow();
  });
});
