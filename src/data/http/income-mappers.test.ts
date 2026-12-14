import { describe, expect, it } from "vitest";
import { ContractError } from "../errors";
import { mapIncomeEntry, mapIncomeList, mapIncomeStats, mapTaxRate } from "./income-mappers";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const raw = (over: Record<string, unknown> = {}) => ({
  id: id(1), number: "DC-IN-0001", businessDate: "2026-12-13", category: "Servicios", description: null, method: "Nequi",
  grossCOP: 119000, taxCOP: 19000, netCOP: 100000, status: "vigente", reversalOfId: null, reversalOf: null, reversedBy: null,
  correctsId: null, corrects: null, correctedBy: null, reason: null,
  taxes: [{ taxRateId: id(9), name: "IVA", rateBp: 1900, mode: "included", taxCOP: 19000 }], createdAt: "2026-12-13T15:00:00.000Z", ...over,
});

describe("B7 income mappers", () => {
  it("maps an entry with its tax snapshot and reversal refs", () => {
    const e = mapIncomeEntry(raw({ status: "reversado", reversedBy: { id: id(2), number: "DC-IN-0002" } }));
    expect(e).toMatchObject({ number: "DC-IN-0001", method: "Nequi", grossCOP: 119000, taxCOP: 19000, netCOP: 100000, status: "reversado" });
    expect(e.reversedBy).toEqual({ id: id(2), number: "DC-IN-0002" });
    expect(e.taxes[0]).toMatchObject({ name: "IVA", rateBp: 1900, mode: "included", taxCOP: 19000 });
  });
  it("rejects unknown status, method or tax mode (contract errors, never guessed)", () => {
    expect(() => mapIncomeEntry(raw({ status: "borrado" }))).toThrow(ContractError);
    expect(() => mapIncomeEntry(raw({ method: "Tarjeta" }))).toThrow(ContractError);
    expect(() => mapTaxRate({ id: id(9), name: "IVA", rateBp: 1900, mode: "otro", active: true })).toThrow(ContractError);
  });
  it("list keeps totals; stats keep the per-method rows", () => {
    const l = mapIncomeList({ entries: [raw()], totals: { grossCOP: 119000, taxCOP: 19000, netCOP: 100000, count: 1 }, rows: 1, truncated: false });
    expect(l.entries).toHaveLength(1);
    expect(l.totals.netCOP).toBe(100000);
    const z = { grossCOP: 0, taxCOP: 0, netCOP: 0, count: 0 };
    const s = mapIncomeStats({
      from: "2026-12-13", to: "2026-12-13", today: "2026-12-13", totals: z, previous: { from: "2026-12-12", to: "2026-12-12", totals: z },
      byDay: [], byCategory: [], byMethod: [{ method: "Efectivo", grossCOP: 0, taxCOP: 0, netCOP: 0 }], byTax: [],
      monthCumulative: { month: "2026-12", current: [], previousMonth: "2026-11", previous: [] }, byMonth: [], hasTaxRates: false,
    });
    expect(s.byMethod.map((m) => m.method)).toEqual(["Efectivo"]);
    expect(s.hasTaxRates).toBe(false);
  });
});
