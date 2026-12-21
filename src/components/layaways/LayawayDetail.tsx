"use client";

import { useRef, useState } from "react";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteLayaway } from "@/data/http/mappers";
import { AmountField } from "@/components/ui/AmountField";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DayChip } from "@/components/ui/DayMark";
import { Input } from "@/components/ui/Input";
import {
  DERIVED_LABEL,
  cancelSummary,
  checkPayment,
  deliverBlock,
  derivedState,
  isOpen,
  progressPct,
} from "@/domain/layaway";
import { formatCop } from "@/domain/money";
import { newRequestId, payloadBoundRequestId, type PayloadBoundId } from "@/domain/requestId";
import { errorText } from "@/domain/ux/user-message";
import type { PayMethod } from "@/domain/types";
import { MethodChips } from "./MethodChips";
import { OfflineLayawayNotice } from "./OfflineLayawayNotice";

const PAYMENT_LABEL = { deposit: "Abono inicial", payment: "Abono", refund: "Reembolso" } as const;
const EVENT_LABEL: Record<string, string> = { creado: "Creado", abono: "Abono", listo: "Listo", entregado: "Entregado", cancelado: "Cancelado" };

type Panel = "none" | "pay" | "deliver" | "cancel1" | "cancel2";

/** B5 §7 — detail: Cliente, Artículos, Resumen, Pagos, Historial + actions (online only). */
export function LayawayDetail({
  layaway,
  online,
  capturedAt = null,
  onBack,
  onChange,
}: {
  layaway: RemoteLayaway;
  online: boolean;
  capturedAt?: number | null;
  onBack: () => void;
  onChange: (l: RemoteLayaway) => void;
}) {
  const l = layaway;
  const state = derivedState(l);
  const open = isOpen(l);
  const [panel, setPanel] = useState<Panel>("none");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PayMethod>("Efectivo");
  const [refund, setRefund] = useState("0");
  const [refundMethod, setRefundMethod] = useState<PayMethod | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const payId = useRef<PayloadBoundId>(null);
  const cancelId = useRef<PayloadBoundId>(null);
  const deliverId = useRef<string | null>(null);

  const payAmount = amount === "" ? 0 : Number(amount);
  const payCheck = checkPayment(l.balance, payAmount);
  const refundAmount = refund === "" ? 0 : Number(refund);
  const summary = cancelSummary(l.paid, refundAmount, reason);
  const blockDeliver = deliverBlock(l);

  async function run(fn: () => Promise<RemoteLayaway>, okText: (n: RemoteLayaway) => string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      onChange(next);
      setDone(okText(next));
      setPanel("none");
      return true;
    } catch (e) {
      setError(errorText(e, "No se pudo completar. Intenta de nuevo."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const pay = () =>
    run(async () => {
      const body = { amount: payAmount, method };
      payId.current = payloadBoundRequestId(payId.current, JSON.stringify([l.id, body]));
      const next = await getPwaApi().layaways.pay(l.id, body, payId.current.id);
      payId.current = null;
      setAmount("");
      return next;
    }, (n) => `Abono registrado · Saldo ${formatCop(n.balance)}`);

  const deliver = () =>
    run(async () => {
      deliverId.current ??= newRequestId("layaway-deliver");
      return getPwaApi().layaways.deliver(l.id, deliverId.current);
    }, (n) => `Entregado${n.sale?.number ? ` · Venta ${n.sale.number}` : ""}`);

  const cancel = () =>
    run(async () => {
      const body = {
        refundAmount,
        ...(refundAmount > 0 && refundMethod ? { refundMethod } : {}),
        ...(summary.needsReason ? { retainReason: reason.trim() } : {}),
      };
      cancelId.current = payloadBoundRequestId(cancelId.current, JSON.stringify([l.id, body]));
      return getPwaApi().layaways.cancel(l.id, body, cancelId.current.id);
    }, () => "Apartado cancelado");

  const disabled = !online || busy;

  return (
    <div className="flex flex-col gap-4" data-testid="layaway-detail" data-day-color={l.colorIndex}>
      <button type="button" className="min-h-11 self-start text-sm font-semibold underline" onClick={onBack}>
        ← Apartados
      </button>
      {!online ? <OfflineLayawayNotice capturedAt={capturedAt} /> : null}
      <header className="flex flex-col gap-1">
        <span className="flex items-center gap-2">
          <DayChip businessDate={l.createdBusinessDate} />
          <span className="text-sm tabular-nums text-ink-muted">{l.number}</span>
          <Badge tone={state === "pendiente_pago" ? "warning" : state === "cancelado" ? "danger" : state === "entregado" ? "ok" : "info"}>{DERIVED_LABEL[state]}</Badge>
        </span>
        {l.saleVoid ? (
          <span className="text-xs text-danger" data-testid="layaway-sale-void">
            Venta anulada · {l.saleVoid.number}
          </span>
        ) : null}
        <h2 className="text-xl font-semibold">{l.customerName}</h2>
        {l.phone ? (
          <a href={`tel:${l.phone}`} className="text-sm underline">
            {l.phone}
          </a>
        ) : null}
      </header>

      {done ? (
        <p role="status" className="rounded-[var(--r-md)] bg-surface-2 p-3 text-sm font-semibold">
          {done}
        </p>
      ) : null}

      <section aria-label="Artículos" className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold text-ink-muted">Artículos</h3>
        {l.lines.map((x) => (
          <div key={x.id} className="flex justify-between gap-2 text-sm">
            <span>
              {x.qty} × {x.productName}
            </span>
            <span className="tabular-nums">{formatCop(x.lineTotal)}</span>
          </div>
        ))}
      </section>

      <section aria-label="Resumen" className="flex flex-col gap-1 text-sm tabular-nums">
        <h3 className="text-sm font-semibold text-ink-muted">Resumen</h3>
        <div className="flex justify-between"><span>Total</span><span>{formatCop(l.total)}</span></div>
        <div className="flex justify-between"><span>Pagado</span><span>{formatCop(l.paid)}</span></div>
        {open ? <div className="flex justify-between font-semibold"><span>Saldo</span><span data-testid="layaway-balance">{formatCop(l.balance)}</span></div> : null}
        {l.status === "cancelado" ? (
          <>
            <div className="flex justify-between"><span>Reembolsado</span><span>{formatCop(l.refunded)}</span></div>
            <div className="flex justify-between"><span>Retenido</span><span>{formatCop(l.retained ?? 0)}</span></div>
            {l.retainReason ? <p className="text-ink-muted">Motivo: {l.retainReason}</p> : null}
          </>
        ) : null}
        {l.dueDate ? <div className="flex justify-between"><span>Fecha límite</span><span>{l.dueDate}</span></div> : null}
        <span className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <span className="block h-full bg-ink" style={{ width: `${progressPct(l)}%` }} />
        </span>
      </section>

      <section aria-label="Pagos" className="flex flex-col gap-1 text-sm">
        <h3 className="text-sm font-semibold text-ink-muted">Pagos</h3>
        {l.payments.map((p) => (
          <div key={p.id} className="flex justify-between gap-2">
            <span>
              {PAYMENT_LABEL[p.kind]} · {p.method ?? "—"} · {p.businessDate}
            </span>
            <span className="tabular-nums">{p.kind === "refund" ? "−" : ""}{formatCop(p.amount)}</span>
          </div>
        ))}
      </section>

      <section aria-label="Historial" className="flex flex-col gap-1 text-sm">
        <h3 className="text-sm font-semibold text-ink-muted">Historial</h3>
        <ol className="flex flex-col gap-1 border-l border-border pl-3">
          {l.events.map((e) => (
            <li key={e.id}>
              <span className="font-semibold">{EVENT_LABEL[e.kind] ?? e.kind}</span>
              {e.amount != null && e.kind !== "cancelado" ? ` · ${formatCop(e.amount)}` : ""}
              {e.note ? ` · ${e.note}` : ""}
              <span className="text-ink-muted"> · {new Date(e.at).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" })}</span>
            </li>
          ))}
        </ol>
      </section>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      {open ? (
        <section aria-label="Acciones" className="flex flex-col gap-2">
          {panel === "pay" ? (
            <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3">
              <AmountField label="Abono" value={amount} onChange={setAmount} hint={`Hasta ${formatCop(l.balance)}`} error={amount !== "" && !payCheck.ok ? payCheck.reason : null} />
              <MethodChips value={method} onChange={setMethod} disabled={disabled} />
              <Button onClick={() => void pay()} disabled={disabled || !payCheck.ok}>
                {busy ? "Registrando…" : `Registrar abono · ${formatCop(payAmount)}`}
              </Button>
              <Button variant="ghost" onClick={() => setPanel("none")}>Volver</Button>
            </div>
          ) : panel === "deliver" ? (
            <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3">
              <p className="text-sm">Se registra la venta de {formatCop(l.total)} y salen las prendas del inventario. El dinero ya entró con los abonos.</p>
              <Button onClick={() => void deliver()} disabled={disabled}>{busy ? "Entregando…" : "Confirmar entrega"}</Button>
              <Button variant="ghost" onClick={() => setPanel("none")}>Volver</Button>
            </div>
          ) : panel === "cancel1" ? (
            <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3" data-testid="cancel-step-1">
              <AmountField label="¿Cuánto devuelves?" value={refund} onChange={setRefund} hint={`De $ 0 a ${formatCop(l.paid)} (pagado)`} error={summary.valid ? null : summary.error} />
              {refundAmount > 0 ? <MethodChips value={refundMethod} onChange={setRefundMethod} label="Medio del reembolso" disabled={disabled} /> : null}
              <Button onClick={() => setPanel("cancel2")} disabled={!summary.valid || (refundAmount > 0 && !refundMethod)}>Continuar</Button>
              <Button variant="ghost" onClick={() => setPanel("none")}>Volver</Button>
            </div>
          ) : panel === "cancel2" ? (
            <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3" data-testid="cancel-step-2">
              <p className="text-sm font-semibold tabular-nums" data-testid="cancel-summary">{summary.text}</p>
              {summary.needsReason ? (
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Motivo de la retención</span>
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={280} aria-label="Motivo de la retención" />
                </label>
              ) : null}
              {summary.error && summary.valid ? <p className="text-sm text-ink-muted">{summary.error}</p> : null}
              <Button variant="danger" onClick={() => void cancel()} disabled={disabled || !summary.canConfirm}>
                {busy ? "Cancelando…" : "Cancelar apartado"}
              </Button>
              <Button variant="ghost" onClick={() => setPanel("cancel1")}>Volver</Button>
            </div>
          ) : (
            <>
              <Button onClick={() => { setError(null); setPanel("pay"); }} disabled={disabled || l.balance <= 0}>Abonar</Button>
              {l.status === "activo" ? (
                <Button variant="secondary" onClick={() => void run(() => getPwaApi().layaways.ready(l.id), () => "Marcado como listo")} disabled={disabled}>
                  Marcar listo
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => { setError(null); setPanel("deliver"); }} disabled={disabled || blockDeliver != null}>
                Entregar
              </Button>
              {blockDeliver ? <p className="text-sm text-ink-muted" data-testid="deliver-block">{blockDeliver}</p> : null}
              <Button variant="ghost" onClick={() => { setError(null); setPanel("cancel1"); }} disabled={disabled}>
                Cancelar apartado
              </Button>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
