/** B7 — transport mappers for the libreta de ingresos. No tax math here (see domain/income/tax-math). */
import { ContractError } from "../errors";
import { asCopJson, asDateKey, asUuid } from "./mappers";

export type IncomeMethod = "Efectivo" | "Nequi" | "Transferencia";
export const INCOME_METHODS: readonly IncomeMethod[] = ["Efectivo", "Nequi", "Transferencia"];
export type IncomeStatus = "vigente" | "reversado" | "reverso";
export type RemoteIncomeTax = { taxRateId: string | null; name: string; rateBp: number; mode: "included" | "added"; taxCOP: number };
export type RemoteIncomeRef = { id: string; number: string | null };
export type RemoteIncomeEntry = {
  id: string;
  number: string | null;
  businessDate: string;
  category: string;
  description: string | null;
  method: IncomeMethod;
  grossCOP: number;
  taxCOP: number;
  netCOP: number;
  status: IncomeStatus;
  reversalOfId: string | null;
  reversalOf: RemoteIncomeRef | null;
  reversedBy: RemoteIncomeRef | null;
  correctsId: string | null;
  corrects: RemoteIncomeRef | null;
  correctedBy: RemoteIncomeRef | null;
  reason: string | null;
  taxes: RemoteIncomeTax[];
  createdAt: string;
};
export type RemoteIncomeTotals = { grossCOP: number; taxCOP: number; netCOP: number; count: number };
export type RemoteIncomeList = { entries: RemoteIncomeEntry[]; totals: RemoteIncomeTotals; rows: number; truncated: boolean };
export type RemoteTaxRate = { id: string; name: string; rateBp: number; mode: "included" | "added"; active: boolean };
export type RemoteIncomeReverse = { reversed: RemoteIncomeEntry; reversal: RemoteIncomeEntry; replacement: RemoteIncomeEntry | null };
export type IncomeSplit = { grossCOP: number; taxCOP: number; netCOP: number };
export type RemoteIncomeStats = {
  from: string;
  to: string;
  today: string;
  totals: RemoteIncomeTotals;
  previous: { from: string; to: string; totals: RemoteIncomeTotals };
  byDay: Array<{ date: string; netCOP: number }>;
  byCategory: Array<{ category: string } & IncomeSplit>;
  byMethod: Array<{ method: IncomeMethod } & IncomeSplit>;
  byTax: Array<{ taxRateId: string | null; name: string; rateBp: number; mode: "included" | "added"; taxCOP: number }>;
  monthCumulative: { month: string; current: number[]; previousMonth: string; previous: number[] };
  byMonth: Array<{ month: string } & RemoteIncomeTotals>;
  hasTaxRates: boolean;
};

type Raw = Record<string, unknown>;
const obj = (v: unknown, field: string): Raw => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ContractError(field + " must be an object");
  return v as Raw;
};
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);
const str = (v: unknown): string | null => (v == null ? null : String(v));
const mode = (v: unknown, field: string): "included" | "added" => {
  if (v === "included" || v === "added") return v;
  throw new ContractError(field + ": unknown tax mode");
};
const method = (v: unknown): IncomeMethod => {
  if (v === "Efectivo" || v === "Nequi" || v === "Transferencia") return v;
  throw new ContractError("income.method: unknown value");
};
const ref = (v: unknown): RemoteIncomeRef | null => {
  if (!v || typeof v !== "object") return null;
  const r = v as Raw;
  return { id: asUuid(r.id, "income.ref.id"), number: str(r.number) };
};

export function mapIncomeEntry(raw: Raw): RemoteIncomeEntry {
  const status = raw.status;
  if (status !== "vigente" && status !== "reversado" && status !== "reverso") throw new ContractError("income.status: unknown value");
  return {
    id: asUuid(raw.id, "income.id"),
    number: str(raw.number),
    businessDate: asDateKey(raw.businessDate),
    category: String(raw.category ?? ""),
    description: str(raw.description),
    method: method(raw.method),
    grossCOP: asCopJson(raw.grossCOP, "income.grossCOP"),
    taxCOP: asCopJson(raw.taxCOP, "income.taxCOP"),
    netCOP: asCopJson(raw.netCOP, "income.netCOP"),
    status,
    reversalOfId: str(raw.reversalOfId),
    reversalOf: ref(raw.reversalOf),
    reversedBy: ref(raw.reversedBy),
    correctsId: str(raw.correctsId),
    corrects: ref(raw.corrects),
    correctedBy: ref(raw.correctedBy),
    reason: str(raw.reason),
    taxes: arr(raw.taxes).map((t) => ({
      taxRateId: str(t.taxRateId),
      name: String(t.name ?? ""),
      rateBp: Number(t.rateBp ?? 0),
      mode: mode(t.mode, "income.taxes.mode"),
      taxCOP: asCopJson(t.taxCOP, "income.taxes.taxCOP"),
    })),
    createdAt: String(raw.createdAt ?? ""),
  };
}

const totals = (v: unknown, field: string): RemoteIncomeTotals => {
  const t = obj(v, field);
  return {
    grossCOP: asCopJson(t.grossCOP ?? 0, field + ".grossCOP"),
    taxCOP: asCopJson(t.taxCOP ?? 0, field + ".taxCOP"),
    netCOP: asCopJson(t.netCOP ?? 0, field + ".netCOP"),
    count: Number(t.count ?? 0),
  };
};
const split = (t: Raw, field: string): IncomeSplit => ({
  grossCOP: asCopJson(t.grossCOP ?? 0, field + ".grossCOP"),
  taxCOP: asCopJson(t.taxCOP ?? 0, field + ".taxCOP"),
  netCOP: asCopJson(t.netCOP ?? 0, field + ".netCOP"),
});

export function mapIncomeList(raw: unknown): RemoteIncomeList {
  const r = obj(raw, "incomeList");
  return {
    entries: arr(r.entries).map(mapIncomeEntry),
    totals: totals(r.totals, "incomeList.totals"),
    rows: Number(r.rows ?? 0),
    truncated: r.truncated === true,
  };
}

export function mapTaxRate(raw: Raw): RemoteTaxRate {
  return {
    id: asUuid(raw.id, "taxRate.id"),
    name: String(raw.name ?? ""),
    rateBp: Number(raw.rateBp ?? 0),
    mode: mode(raw.mode, "taxRate.mode"),
    active: raw.active !== false,
  };
}

export function mapIncomeReverse(raw: unknown): RemoteIncomeReverse {
  const r = obj(raw, "incomeReverse");
  return {
    reversed: mapIncomeEntry(obj(r.reversed, "incomeReverse.reversed")),
    reversal: mapIncomeEntry(obj(r.reversal, "incomeReverse.reversal")),
    replacement: r.replacement ? mapIncomeEntry(obj(r.replacement, "incomeReverse.replacement")) : null,
  };
}

export function mapIncomeStats(raw: unknown): RemoteIncomeStats {
  const r = obj(raw, "incomeStats");
  const prev = obj(r.previous, "incomeStats.previous");
  const mc = obj(r.monthCumulative ?? { month: "", current: [], previousMonth: "", previous: [] }, "incomeStats.monthCumulative");
  const nums = (v: unknown, f: string) => (Array.isArray(v) ? v.map((n) => asCopJson(n, f)) : []);
  return {
    from: asDateKey(r.from),
    to: asDateKey(r.to),
    today: asDateKey(r.today),
    totals: totals(r.totals, "incomeStats.totals"),
    previous: { from: asDateKey(prev.from), to: asDateKey(prev.to), totals: totals(prev.totals, "incomeStats.previous.totals") },
    byDay: arr(r.byDay).map((d) => ({ date: asDateKey(d.date), netCOP: asCopJson(d.netCOP, "incomeStats.byDay.netCOP") })),
    byCategory: arr(r.byCategory).map((c) => ({ category: String(c.category ?? ""), ...split(c, "incomeStats.byCategory") })),
    byMethod: arr(r.byMethod).map((m) => ({ method: method(m.method), ...split(m, "incomeStats.byMethod") })),
    byTax: arr(r.byTax).map((t) => ({
      taxRateId: str(t.taxRateId),
      name: String(t.name ?? ""),
      rateBp: Number(t.rateBp ?? 0),
      mode: mode(t.mode, "incomeStats.byTax.mode"),
      taxCOP: asCopJson(t.taxCOP, "incomeStats.byTax.taxCOP"),
    })),
    monthCumulative: {
      month: String(mc.month ?? ""),
      current: nums(mc.current, "incomeStats.monthCumulative.current"),
      previousMonth: String(mc.previousMonth ?? ""),
      previous: nums(mc.previous, "incomeStats.monthCumulative.previous"),
    },
    byMonth: arr(r.byMonth).map((m) => ({ month: String(m.month ?? ""), ...totals(m, "incomeStats.byMonth") })),
    hasTaxRates: r.hasTaxRates === true,
  };
}
