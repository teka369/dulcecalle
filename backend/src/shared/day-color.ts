/**
 * B6 — daily colors (DC-ARQ «Colores diarios», DC-DISENO §8). ONE util: this file
 * exists identically in src/domain/day-color/day-color.ts (front) and
 * backend/src/shared/day-color.ts (back); a test fails if they ever differ.
 * No imports on purpose, so both builds can carry it as is.
 *
 * color = PALETTE[daysSinceEpoch(businessDate) mod 7]. The business date is the
 * calendar day in the BUSINESS time zone (not the device's), so convert an
 * instant with businessDateKey(instant, timeZone) first. 1970-01-01 was a
 * Thursday, so index 0 = jueves and every color always falls on the same weekday.
 */
export const DAY_COLOR_COUNT = 7;

export type DayColor = {
  /** 0 = jueves … 6 = miércoles. */
  index: number;
  /** getUTCDay() of that weekday (0 = domingo). */
  weekday: number;
  /** Two-letter label, never color alone. */
  short: string;
  name: string;
  /** Same hex on light and dark (DISENO §8.1: ≥ 3:1 on all six backgrounds). */
  hex: string;
};

export const DAY_PALETTE: readonly DayColor[] = [
  { index: 0, weekday: 4, short: "Ju", name: "Jueves", hex: "#B4572A" },
  { index: 1, weekday: 5, short: "Vi", name: "Viernes", hex: "#3F73C8" },
  { index: 2, weekday: 6, short: "Sá", name: "Sábado", hex: "#3D8B4F" },
  { index: 3, weekday: 0, short: "Do", name: "Domingo", hex: "#C2467C" },
  { index: 4, weekday: 1, short: "Lu", name: "Lunes", hex: "#9E7D1F" },
  { index: 5, weekday: 2, short: "Ma", name: "Martes", hex: "#1E8E8E" },
  { index: 6, weekday: 3, short: "Mi", name: "Miércoles", hex: "#7A5BC4" },
];

const DAY_MS = 86_400_000;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"] as const;
const KEY = /^\d{4}-\d{2}-\d{2}$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function utcMs(businessDate: string | Date): number {
  const key = typeof businessDate === "string" ? businessDate.slice(0, 10) : businessDate.toISOString().slice(0, 10);
  const ms = KEY.test(key) ? Date.parse(key + "T00:00:00.000Z") : Number.NaN;
  if (Number.isNaN(ms)) throw new Error("Invalid business date: " + String(businessDate));
  return ms;
}

/** The calendar day (YYYY-MM-DD) of an instant in a time zone, e.g. 23:59 vs 00:00 in America/Bogota. */
export function businessDateKey(instant: Date | number, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, f);
  }
  const parts = f.formatToParts(instant instanceof Date ? instant : new Date(instant));
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return pick("year") + "-" + pick("month") + "-" + pick("day");
}

/** Whole days since 1970-01-01 (negative before 1970). */
export function daysSinceEpoch(businessDate: string | Date): number {
  return Math.floor(utcMs(businessDate) / DAY_MS);
}

/** `YYYY-MM-DD` (or a DATE column read as UTC midnight) → 0..6. Safe before 1970. */
export function dayColorIndex(businessDate: string | Date): number {
  const days = daysSinceEpoch(businessDate);
  return ((days % DAY_COLOR_COUNT) + DAY_COLOR_COUNT) % DAY_COLOR_COUNT;
}

export function dayColor(businessDate: string | Date): DayColor {
  return DAY_PALETTE[dayColorIndex(businessDate)]!;
}

/** «Lu» — the two-letter day label. */
export function dayShort(businessDate: string | Date): string {
  return dayColor(businessDate).short;
}

/** «Lu 14» (weekday + day of month). */
export function dayChipLabel(businessDate: string | Date): string {
  return dayShort(businessDate) + " " + new Date(utcMs(businessDate)).getUTCDate();
}

/** Group header «Lun 14 dic». */
export function dayGroupLabel(businessDate: string | Date): string {
  const d = new Date(utcMs(businessDate));
  const name = dayColor(businessDate).name;
  return name.slice(0, 3) + " " + d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
}
