/**
 * B7 — libreta de ingresos (ledger mode): pure helpers for the screens.
 * Money math lives in ./tax-math (shared with the backend). Separate from ventas,
 * dinero recibido, ganancia, caja, fiado and valor inventario.
 */
export { computeEntry, rateLabel, reverseAmounts, type EntryAmounts, type TaxRateInput, type TaxMode } from "./tax-math";

export type IncomePeriod = "hoy" | "semana" | "mes" | "anio";
export const INCOME_PERIODS: ReadonlyArray<{ id: IncomePeriod; label: string }> = [
  { id: "hoy", label: "Hoy" },
  { id: "semana", label: "Semana" },
  { id: "mes", label: "Mes" },
  { id: "anio", label: "Año" },
];

const DAY = 86_400_000;
const asDate = (key: string) => new Date(key + "T00:00:00.000Z");
export const addDaysKey = (key: string, n: number) => new Date(asDate(key).getTime() + n * DAY).toISOString().slice(0, 10);

/** Period → date range ending today (business day). Semana = last 7 days; Mes/Año = to date. */
export function periodRange(p: IncomePeriod, today: string): { from: string; to: string } {
  if (p === "hoy") return { from: today, to: today };
  if (p === "semana") return { from: addDaysKey(today, -6), to: today };
  if (p === "mes") return { from: today.slice(0, 7) + "-01", to: today };
  return { from: today.slice(0, 4) + "-01-01", to: today };
}

/** Month range of the business day (Inicio «Mes»). */
export function monthRange(today: string): { from: string; to: string } {
  return { from: today.slice(0, 7) + "-01", to: today };
}

/** «▲ 12 %», «▼ 9 %», «= 0 %», «Nuevo» or «—» (always text, never color alone). */
export function variation(current: number, previous: number): { text: string; dir: "up" | "down" | "flat" | "none" } {
  if (previous === 0) return current === 0 ? { text: "—", dir: "none" } : { text: "Nuevo", dir: "up" };
  const pct = Math.round(((current - previous) / Math.abs(previous)) * 100);
  if (pct > 0) return { text: "▲ " + pct + " %", dir: "up" };
  if (pct < 0) return { text: "▼ " + Math.abs(pct) + " %", dir: "down" };
  return { text: "= 0 %", dir: "flat" };
}

/** Top n by value + «Otras» with the rest (DISENO §9.3 chart 3). */
export function topWithOthers<T extends { label: string; value: number }>(rows: readonly T[], n = 8): Array<{ label: string; value: number }> {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  if (sorted.length <= n) return sorted.map((r) => ({ label: r.label, value: r.value }));
  const head = sorted.slice(0, n).map((r) => ({ label: r.label, value: r.value }));
  const rest = sorted.slice(n).reduce((s, r) => s + r.value, 0);
  return [...head, { label: "Otras", value: rest }];
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** "2026-12" → "dic 2026". */
export function monthLabel(ym: string): string {
  const m = Number(ym.slice(5, 7));
  return (MONTHS[m - 1] ?? ym) + " " + ym.slice(0, 4);
}
/** "2026-12-14" → "14 dic". */
export function shortDate(key: string): string {
  return Number(key.slice(8, 10)) + " " + (MONTHS[Number(key.slice(5, 7)) - 1] ?? "");
}

/** "19" / "8,5" / "8.5" → basis points (1900 / 850). null if not a rate in (0, 100]. */
export function parseRatePercent(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp >= 1 && bp <= 10_000 ? bp : null;
}

export const INCOME_COPY = {
  title: "Ingresos",
  add: "Registrar ingreso",
  export: "Exportar CSV",
  empty: "Aún no hay ingresos",
  emptyDetail: "Registra tu primer ingreso: monto, categoría y medio. Los impuestos se calculan solos.",
  emptyFilter: "No hay ingresos con estos filtros.",
  online: "La libreta de ingresos necesita conexión. Cuando vuelva la señal, podrás registrar y ver los asientos.",
  noTaxes: "Aún no configuras impuestos.",
  totals: "Total del filtro",
  reversed: "Reversado",
  reversal: "Reverso",
  correctNote: "Se conservará el asiento original como reversado.",
  reverseNote: "El asiento no se borra: se crea un reverso que lo deja en $ 0.",
} as const;

export const METHOD_SHORT: Record<string, string> = { Efectivo: "Efectivo", Nequi: "Nequi", Transferencia: "Transf." };
