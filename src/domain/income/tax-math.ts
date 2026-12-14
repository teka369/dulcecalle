/**
 * B7 — libreta de ingresos: tax math of one entry. Integer COP; the rounding is
 * half-up ONCE PER ENTRY (included total and added total), and each total is split
 * across its rates by largest remainder, so the parts always add up exactly.
 *
 * ONE util shared by front and back: src/domain/income/tax-math.ts and
 * backend/src/shared/tax-math.ts are byte-identical copies (no imports), checked
 * by a test in each suite. Edit both or neither.
 *
 * - No tax: tax 0, net = gross = amount.
 * - Included rates (sum I bp): the typed amount is the gross;
 *   net = halfUp(amount × 10000 / (10000 + I)), included tax = amount − net.
 * - Added rates (sum A bp): computed on the net and added on top;
 *   added tax = halfUp(net × A / 10000), gross = amount + added tax.
 */
export type TaxMode = "included" | "added";
export type TaxRateInput = { id?: string | null; name: string; rateBp: number; mode: TaxMode };
export type TaxLine = { id: string | null; name: string; rateBp: number; mode: TaxMode; taxCOP: number };
export type EntryAmounts = { grossCOP: number; taxCOP: number; netCOP: number; taxes: TaxLine[] };

export const MAX_RATE_BP = 10_000;

/** round(n / d) half-up, for integers n ≥ 0 and d > 0. */
export function divHalfUp(n: number, d: number): number {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || n < 0 || d <= 0) {
    throw new Error("divHalfUp: integers n >= 0 and d > 0 expected");
  }
  return Math.floor((2 * n + d) / (2 * d));
}

/** Splits an integer total across weights by largest remainder (ties: first wins). */
export function splitByWeights(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map((r) => Math.floor(r));
  let left = total - out.reduce((s, v) => s + v, 0);
  const order = raw.map((r, i) => ({ i, rem: r - Math.floor(r) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length; k += 1, left -= 1) out[order[k]!.i]! += 1;
  return out;
}

function assertRate(r: TaxRateInput): void {
  if (!Number.isInteger(r.rateBp) || r.rateBp < 1 || r.rateBp > MAX_RATE_BP) throw new Error("rateBp must be an integer 1..10000");
  if (r.mode !== "included" && r.mode !== "added") throw new Error("mode must be included|added");
}

/** Amounts of a new entry from the typed amount and the chosen tax rates. */
export function computeEntry(amount: number, rates: readonly TaxRateInput[] = []): EntryAmounts {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("amount must be a positive integer (COP)");
  rates.forEach(assertRate);
  const inc = rates.filter((r) => r.mode === "included");
  const add = rates.filter((r) => r.mode === "added");
  const sumInc = inc.reduce((s, r) => s + r.rateBp, 0);
  const sumAdd = add.reduce((s, r) => s + r.rateBp, 0);
  const net = sumInc > 0 ? divHalfUp(amount * 10_000, 10_000 + sumInc) : amount;
  const incTotal = amount - net;
  const addTotal = sumAdd > 0 ? divHalfUp(net * sumAdd, 10_000) : 0;
  const incParts = splitByWeights(incTotal, inc.map((r) => r.rateBp));
  const addParts = splitByWeights(addTotal, add.map((r) => r.rateBp));
  const taxes: TaxLine[] = rates.map((r) => {
    const parts = r.mode === "included" ? incParts : addParts;
    const list = r.mode === "included" ? inc : add;
    return { id: r.id ?? null, name: r.name, rateBp: r.rateBp, mode: r.mode, taxCOP: parts[list.indexOf(r)]! };
  });
  return { grossCOP: amount + addTotal, taxCOP: incTotal + addTotal, netCOP: net, taxes };
}

/** The reversal of an entry: every amount negated (the pair sums 0). */
export function reverseAmounts(e: EntryAmounts): EntryAmounts {
  const neg = (n: number) => (n === 0 ? 0 : -n);
  return {
    grossCOP: neg(e.grossCOP),
    taxCOP: neg(e.taxCOP),
    netCOP: neg(e.netCOP),
    taxes: e.taxes.map((t) => ({ ...t, taxCOP: neg(t.taxCOP) })),
  };
}

/** "19 %", "8,5 %" — rate for display. */
export function rateLabel(rateBp: number): string {
  const whole = Math.trunc(rateBp / 100);
  const frac = rateBp % 100;
  return frac === 0 ? whole + " %" : whole + "," + String(frac).padStart(2, "0").replace(/0$/, "") + " %";
}
