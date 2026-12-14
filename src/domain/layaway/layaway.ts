/**
 * B5 — apartados (fashion). Pure rules for the panel. The server enforces all
 * of them; the client mirrors them to disable actions with an honest reason.
 *
 * Persisted states: activo, listo, entregado, cancelado. Derived (never stored):
 * «Pendiente de pago» (saldo > 0) and «Pagado pendiente de entrega» (saldo 0,
 * not delivered). An apartado is never a debt (never in fiado or saldos).
 */
import { formatCop } from "@/domain/money";

export type LayawayStatus = "activo" | "listo" | "entregado" | "cancelado";
export type LayawayDerived = "pendiente_pago" | "pagado_pendiente_entrega" | "entregado" | "cancelado";

export type LayawayLike = { status: LayawayStatus; total: number; paid: number; balance: number };

export const LAYAWAY_COPY = {
  offline: "Los apartados necesitan conexión",
  offlineDetail: "Conéctate para crear, abonar, entregar o cancelar. No se guardan para después.",
  empty: "Aún no hay apartados",
  emptyDetail: "Separa prendas con un abono desde Vender.",
  createFromSale: "Crear desde Vender",
  delivered: "Este apartado ya fue entregado.",
} as const;

export const STATUS_LABEL: Record<LayawayStatus, string> = {
  activo: "Activo",
  listo: "Listo",
  entregado: "Entregado",
  cancelado: "Cancelado",
};

export const DERIVED_LABEL: Record<LayawayDerived, string> = {
  pendiente_pago: "Pendiente de pago",
  pagado_pendiente_entrega: "Pagado pendiente de entrega",
  entregado: "Entregado",
  cancelado: "Cancelado",
};

export function isOpen(l: Pick<LayawayLike, "status">): boolean {
  return l.status === "activo" || l.status === "listo";
}

export function derivedState(l: LayawayLike): LayawayDerived {
  if (l.status === "entregado") return "entregado";
  if (l.status === "cancelado") return "cancelado";
  return l.balance > 0 ? "pendiente_pago" : "pagado_pendiente_entrega";
}

export type LayawayFilter = "activos" | "listos" | "pendiente_pago" | "pagado_pendiente_entrega" | "entregados" | "cancelados" | "todos";

export const FILTERS: Array<{ id: LayawayFilter; label: string }> = [
  { id: "activos", label: "Activos" },
  { id: "listos", label: "Listos" },
  { id: "pendiente_pago", label: "Pendiente de pago" },
  { id: "pagado_pendiente_entrega", label: "Pagado pendiente de entrega" },
  { id: "entregados", label: "Entregados" },
  { id: "cancelados", label: "Cancelados" },
  { id: "todos", label: "Todos" },
];

/** «Activos» = everything still open (activo + listo), the default view. */
export function matchesFilter(l: LayawayLike, f: LayawayFilter): boolean {
  switch (f) {
    case "activos":
      return isOpen(l);
    case "listos":
      return l.status === "listo";
    case "pendiente_pago":
    case "pagado_pendiente_entrega":
      return isOpen(l) && derivedState(l) === f;
    case "entregados":
      return l.status === "entregado";
    case "cancelados":
      return l.status === "cancelado";
    default:
      return true;
  }
}

export function matchesQuery(l: { customerName: string; phone: string | null; number: string | null }, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return [l.customerName, l.phone ?? "", l.number ?? ""].some((s) => s.toLowerCase().includes(t));
}

/** 0..100 for the «Pagó $X de $Y» bar. */
export function progressPct(l: Pick<LayawayLike, "total" | "paid">): number {
  if (l.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((l.paid / l.total) * 100)));
}

/** Entregar needs saldo 0; otherwise the visible reason. */
export function deliverBlock(l: LayawayLike): string | null {
  if (!isOpen(l)) return l.status === "entregado" ? LAYAWAY_COPY.delivered : "Este apartado está cancelado.";
  if (l.balance > 0) return `Falta ${formatCop(l.balance)} · Abona el saldo para entregar`;
  return null;
}

export type CreateCheck = { ok: true } | { ok: false; reason: string };

export function checkCreate(input: { customerName: string; total: number; deposit: number; dueDate: string | null; today: string }): CreateCheck {
  if (!input.customerName.trim()) return { ok: false, reason: "Escribe el nombre de quien aparta." };
  if (input.total <= 0) return { ok: false, reason: "Agrega al menos una prenda." };
  if (!Number.isInteger(input.deposit) || input.deposit <= 0) return { ok: false, reason: "El abono inicial tiene que ser mayor a 0." };
  if (input.deposit > input.total) return { ok: false, reason: `El abono no puede ser mayor al total (${formatCop(input.total)}).` };
  if (input.dueDate && input.dueDate < input.today) return { ok: false, reason: "La fecha límite no puede ser antes de hoy." };
  return { ok: true };
}

export function checkPayment(balance: number, amount: number): CreateCheck {
  if (!Number.isInteger(amount) || amount <= 0) return { ok: false, reason: "Escribe cuánto abona." };
  if (amount > balance) return { ok: false, reason: `El abono no puede ser mayor al saldo (${formatCop(balance)}).` };
  return { ok: true };
}

/** Cancel sheet: refund 0..paid; whatever is retained needs a reason. */
export function cancelSummary(paid: number, refund: number, reason: string) {
  const valid = Number.isInteger(refund) && refund >= 0 && refund <= paid;
  const retained = valid ? paid - refund : 0;
  const needsReason = retained > 0;
  const reasonOk = !needsReason || reason.trim().length >= 3;
  return {
    valid,
    retained,
    needsReason,
    canConfirm: valid && reasonOk,
    text: `Reembolso ${formatCop(valid ? refund : 0)} · Retenido ${formatCop(retained)}`,
    error: !valid ? `El reembolso va de $ 0 a ${formatCop(paid)}.` : !reasonOk ? "Escribe por qué se retiene ese dinero." : null,
  };
}

/** Available to sell or apartar = stock − units held by active apartados. */
export function availableUnits(item: { stock: number; reserved?: number }): number {
  return Math.max(0, item.stock - (item.reserved ?? 0));
}

/** Same product with stock replaced by what is available (fast sale / inventory badges). */
export function withAvailableStock<P extends { stock: number; reserved?: number; variants?: Array<{ stock: number; reserved?: number }> }>(p: P): P {
  if (!p.reserved && !(p.variants ?? []).some((v) => (v.reserved ?? 0) > 0)) return p;
  return {
    ...p,
    stock: availableUnits(p),
    ...(p.variants ? { variants: p.variants.map((v) => ({ ...v, stock: availableUnits(v) })) } : {}),
  };
}
