/**
 * B3 (QA answer 1) — «Transferencias recibidas» in the cash drawer summary:
 * informational only. Net of the day's Transferencia moves (in − out, so a
 * refund or void by transfer lowers it). It is never part of the expected
 * cash, which counts Efectivo only, nor of `expected.total` (efectivo + nequi).
 */
export function transferenciasRecibidas(
  moves: ReadonlyArray<{ direction: string; method: string; amount: number }>,
): number {
  let net = 0;
  for (const m of moves) {
    if (m.method !== "Transferencia") continue;
    net += m.direction === "in" ? m.amount : -m.amount;
  }
  return net;
}
