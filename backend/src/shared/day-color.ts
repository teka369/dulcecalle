/**
 * B5/B6 — color of a business day (DC-ARQ): index = daysSinceEpoch(date) mod 7.
 * 1970-01-01 was a Thursday, so index 0 = jueves, 1 = viernes … 6 = miércoles.
 * An apartado keeps the color of its createdBusinessDate forever. The palette
 * itself arrives in B6; mirrored in src/domain/layaway/day-color.ts (same tests).
 */
export const DAY_COLOR_COUNT = 7;

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` (or a DATE column read as UTC midnight) → 0..6. */
export function dayColorIndex(businessDate: string | Date): number {
  const key = typeof businessDate === "string" ? businessDate.slice(0, 10) : businessDate.toISOString().slice(0, 10);
  const ms = Date.parse(`${key}T00:00:00.000Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid business date: ${String(businessDate)}`);
  const days = Math.floor(ms / DAY_MS);
  return ((days % DAY_COLOR_COUNT) + DAY_COLOR_COUNT) % DAY_COLOR_COUNT;
}
