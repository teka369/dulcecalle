/**
 * B5/B6 — color of a business day (DC-ARQ): index = daysSinceEpoch(date) mod 7.
 * 1970-01-01 was a Thursday, so index 0 = jueves … 6 = miércoles. An apartado
 * keeps the color of its createdBusinessDate forever. Mirrors
 * backend/src/shared/day-color.ts. The palette arrives in B6: until then the
 * UI only exposes the index (data-day-color) and a neutral stripe.
 */
export const DAY_COLOR_COUNT = 7;

const DAY_MS = 86_400_000;
const WEEKDAY_SHORT = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"] as const;

function parseKey(businessDate: string): number {
  const ms = Date.parse(`${businessDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid business date: ${businessDate}`);
  return ms;
}

export function dayColorIndex(businessDate: string): number {
  const days = Math.floor(parseKey(businessDate) / DAY_MS);
  return ((days % DAY_COLOR_COUNT) + DAY_COLOR_COUNT) % DAY_COLOR_COUNT;
}

/** Day chip «Lu 14» (weekday + day of month of the business date). */
export function dayChipLabel(businessDate: string): string {
  const d = new Date(parseKey(businessDate));
  return `${WEEKDAY_SHORT[d.getUTCDay()]} ${d.getUTCDate()}`;
}
