/**
 * B3 — payment methods. `Transferencia` (Bancolombia / transferencia) is additive.
 * Caja (expected cash) only counts Efectivo; Nequi keeps its own bucket and
 * Transferencia is in neither: it is dinero recibido, never caja.
 */
export const PAY_METHODS = ["Efectivo", "Nequi", "Transferencia"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** Caja aportes/retiros move physical/Nequi money in the drawer only. */
export const CAJA_OWNER_METHODS = ["Efectivo", "Nequi"] as const;

export function isPayMethod(v: unknown): v is PayMethod {
  return typeof v === "string" && (PAY_METHODS as readonly string[]).includes(v);
}

/** Stored method → known method; legacy unknown values read as Efectivo (previous behaviour). */
export function asPayMethod(v: unknown): PayMethod {
  return isPayMethod(v) ? v : "Efectivo";
}
