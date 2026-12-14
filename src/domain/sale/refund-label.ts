import { formatCop } from "@/domain/money";

/**
 * BUG-61-1 — how a return's refund reads on the sale detail:
 * one method → «Reembolso $ 50.000 de Nequi»; split → «Reembolso $ 45.000 Nequi + $ 5.000 Efectivo».
 */
export function refundLabel(r: { refundAmount: number; method: string | null; refunds?: ReadonlyArray<{ method: string; amount: number }> }): string {
  if (r.refundAmount <= 0) return "Sin salida de caja";
  const parts = (r.refunds ?? []).filter((p) => p.amount > 0);
  if (parts.length > 1) return "Reembolso " + parts.map((p) => formatCop(p.amount) + " " + p.method).join(" + ");
  const method = parts[0]?.method ?? r.method;
  return "Reembolso " + formatCop(r.refundAmount) + (method ? " de " + method : "");
}
