/**
 * B2 — a business timezone is chosen once, at registration (read-only after,
 * v1). Only real IANA zone names; offsets and junk are rejected.
 */
export function isIanaTimezone(tz: string): boolean {
  return canonicalTimezone(tz) !== null;
}

/**
 * The canonical spelling Intl resolves for a real IANA zone name
 * ("america/bogota" → "America/Bogota"; legacy aliases resolve to their
 * canonical zone), or null when it is not one.
 */
export function canonicalTimezone(raw: string): string | null {
  const tz = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$|^UTC$/i.test(tz)) return null;
  try {
    const resolved = new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
    return resolved || null;
  } catch {
    return null;
  }
}
