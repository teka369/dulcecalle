/**
 * B2 — a business timezone is chosen once, at registration (read-only after,
 * v1). True only for a real IANA zone name; rejects offsets and junk.
 */
export function isIanaTimezone(tz: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$|^UTC$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
