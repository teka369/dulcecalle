/**
 * B2 — a business timezone is chosen once, at registration (read-only after,
 * v1). Only real IANA zone names; offsets and junk are rejected.
 *
 * BUG-57-3: Intl only validates; the IANA name the user chose is kept with its
 * correct capitalization. Intl's resolved name is not used, because it swaps
 * current names for older ones (Asia/Kolkata → Asia/Calcutta, Europe/Kyiv →
 * Europe/Kiev, America/Argentina/Buenos_Aires → America/Buenos_Aires).
 * The list is the IANA tz database (tzdata 2026e): zones and links.
 */
import { IANA_TIMEZONES } from "./iana-timezones";

const BY_LOWER = new Map<string, string>(IANA_TIMEZONES.map((z) => [z.toLowerCase(), z]));

export function isIanaTimezone(tz: string): boolean {
  return canonicalTimezone(tz) !== null;
}

/**
 * The IANA name as chosen, with canonical capitalization
 * ("america/bogota" → "America/Bogota", "asia/kolkata" → "Asia/Kolkata"),
 * or null when it is not a real IANA zone name.
 */
export function canonicalTimezone(raw: string): string | null {
  const tz = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return null;
  // Same shape as before: Area/Location names, or UTC. Bare tzdata
  // abbreviations and links (EST, GMT, Japan…) stay rejected.
  if (!tz.includes("/") && tz.toUpperCase() !== "UTC") return null;
  const known = BY_LOWER.get(tz.toLowerCase());
  if (known) return known;
  // Newer tzdata than the bundled list: accept a mixed-case name Intl accepts, as typed.
  // All-caps abbreviations (EST, GMT-5…) stay rejected.
  if (tz !== tz.toUpperCase()) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return tz;
    } catch {
      return null;
    }
  }
  return null;
}
