/**
 * Human customer codes (keep in sync with backend/src/shared/customer-code.ts): {PREFIX}-0001, unique per business, never reused.
 * B2: the prefix is the business docPrefix when the customer is created
 * (new SG businesses → SG-0001; existing DC businesses → DC-0001). Existing
 * codes are never rewritten. LEGACY prefix DC when none is given.
 */
const LEGACY_PREFIX = "DC";
const PREFIX_RE = /^[A-Z]{1,4}$/;

export function formatCustomerCode(n: number, prefix: string = LEGACY_PREFIX): string {
  const p = PREFIX_RE.test(prefix) ? prefix : LEGACY_PREFIX;
  return `${p}-${String(n).padStart(4, "0")}`;
}

/** Number part of any well-formed code (any prefix, so numbering continues if the prefix changes). */
export function parseCustomerCodeNumber(code: string): number | null {
  const m = /^[A-Z]{1,4}-(\d+)$/.exec(code);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** "sg 1", "SG-0001", "dc0001" → "SG-0001" / "DC-0001". Null when it is not a code. */
export function normalizeCustomerCode(raw: string): string | null {
  const compact = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  const m = /^([A-Z]{1,4})(\d+)$/.exec(compact);
  if (!m) return null;
  const n = Number(m[2]);
  if (!Number.isInteger(n) || n <= 0) return null;
  return formatCustomerCode(n, m[1]);
}

export function normalizePersonName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function validateCustomerLoginInput(
  codeRaw: string,
  pinRaw: string,
): { code: string; pin: string } | { error: string } {
  const code = normalizeCustomerCode(codeRaw);
  const pin = pinRaw.trim();
  if (!code || !/^\d{6}$/.test(pin)) {
    return { error: "Escribe el código y el PIN de 6 dígitos." };
  }
  return { code, pin };
}
