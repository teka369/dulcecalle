import type { Prisma } from "@prisma/client";
import { asPayMethod, isPayMethod, type PayMethod } from "./pay-methods";

type Tx = Prisma.TransactionClient;

export const METHOD_ORDER: readonly PayMethod[] = ["Efectivo", "Nequi", "Transferencia"];

/**
 * B5 (BUG-60-1) — what each payment method still holds for the sale created by
 * Entregar: abonos − apartado refunds by method, minus what this sale's returns
 * already refunded (read from their cash moves, so a split return counts per
 * method). null when the sale did not come from an apartado.
 */
export async function layawaySaleMethodNet(tx: Tx, businessId: string, saleId: string): Promise<Map<PayMethod, bigint> | null> {
  const layaway = await tx.layaway.findFirst({ where: { businessId, saleId }, select: { id: true } });
  if (!layaway) return null;
  const net = new Map<PayMethod, bigint>();
  const add = (m: PayMethod, v: bigint) => net.set(m, (net.get(m) ?? 0n) + v);
  const pays = await tx.layawayPayment.findMany({ where: { businessId, layawayId: layaway.id } });
  for (const p of pays) {
    if (!p.method || !isPayMethod(p.method)) continue;
    add(asPayMethod(p.method), p.kind === "refund" ? -p.amount : p.amount);
  }
  const returns = await tx.saleReturn.findMany({ where: { businessId, saleId }, select: { id: true } });
  if (returns.length > 0) {
    const moves = await tx.cashMove.findMany({
      where: { businessId, refType: "saleReturn", refId: { in: returns.map((r) => r.id) }, kind: "devolucion" },
      select: { amount: true, method: true, direction: true },
    });
    for (const m of moves) {
      if (!isPayMethod(m.method)) continue;
      add(asPayMethod(m.method), m.direction === "out" ? -m.amount : m.amount);
    }
  }
  return net;
}

/**
 * Splits a refund across the methods that brought the money, never more than each
 * method's remaining net: the preferred method (the sale's) first, then Efectivo,
 * Nequi, Transferencia. Exactly the remaining nets when they add up to the amount.
 * If the nets cannot cover it (legacy data), the rest goes to the preferred method.
 */
export function splitRefundByMethodNet(amount: bigint, net: Map<PayMethod, bigint>, preferred: PayMethod): Array<{ method: PayMethod; amount: bigint }> {
  if (amount <= 0n) return [];
  const pos = (m: PayMethod) => ((net.get(m) ?? 0n) > 0n ? net.get(m)! : 0n);
  const total = METHOD_ORDER.reduce((a, m) => a + pos(m), 0n);
  if (total === amount) return METHOD_ORDER.filter((m) => pos(m) > 0n).map((m) => ({ method: m, amount: pos(m) }));
  const parts: Array<{ method: PayMethod; amount: bigint }> = [];
  let left = amount;
  for (const m of [preferred, ...METHOD_ORDER.filter((x) => x !== preferred)]) {
    const avail = pos(m);
    if (left <= 0n || avail <= 0n) continue;
    const take = avail < left ? avail : left;
    parts.push({ method: m, amount: take });
    left -= take;
  }
  if (left > 0n) {
    const p = parts.find((x) => x.method === preferred);
    if (p) p.amount += left;
    else parts.unshift({ method: preferred, amount: left });
  }
  return parts;
}
