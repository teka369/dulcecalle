"use client";

import { useRef, useState } from "react";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteLayaway } from "@/data/http/mappers";
import { AmountField } from "@/components/ui/AmountField";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useOnline } from "@/components/shell/use-online";
import { checkCreate } from "@/domain/layaway";
import { formatCop } from "@/domain/money";
import { payloadBoundRequestId, type PayloadBoundId } from "@/domain/requestId";
import { errorText } from "@/domain/ux/user-message";
import type { PayMethod } from "@/domain/types";
import { MethodChips } from "./MethodChips";
import { OfflineLayawayNotice } from "./OfflineLayawayNotice";

export type LayawayCartLine = { productId: string; variantId?: string; qty: number; unitPrice: number; name: string; label: string };

function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
}

/**
 * B5 §7 — «Apartar» from the fast sale: customer name (required), phone
 * (optional), abono inicial > 0 with method, optional fecha límite. Online only;
 * the same send keeps its Idempotency-Key, so a retry never creates two.
 */
export function LayawayCreateSheet({
  lines,
  total,
  onClose,
  onCreated,
}: {
  lines: LayawayCartLine[];
  total: number;
  onClose: () => void;
  onCreated: (l: RemoteLayaway) => void;
}) {
  const online = useOnline();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [deposit, setDeposit] = useState("");
  const [method, setMethod] = useState<PayMethod>("Efectivo");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef<PayloadBoundId>(null);
  const amount = deposit === "" ? 0 : Number(deposit);
  const check = checkCreate({ customerName: name, total, deposit: amount, dueDate: dueDate || null, today: todayKey() });

  async function submit() {
    if (busy) return;
    if (!check.ok) {
      setError(check.reason);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = {
        customerName: name.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(dueDate ? { dueDate } : {}),
        lines: lines.map((l) => ({ productId: l.productId, ...(l.variantId ? { variantId: l.variantId } : {}), qty: l.qty, unitPrice: l.unitPrice })),
        deposit: { amount, method },
      };
      idRef.current = payloadBoundRequestId(idRef.current, JSON.stringify(body));
      const created = await getPwaApi().layaways.create(body, idRef.current.id);
      idRef.current = null;
      onCreated(created);
    } catch (e) {
      setError(errorText(e, "No se pudo crear el apartado."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-label="Apartar" className="fixed inset-x-0 bottom-0 z-40 flex md:inset-x-auto md:left-1/2 md:w-[min(32rem,100%)] md:-translate-x-1/2 md:border max-h-[90dvh] flex-col gap-3 overflow-y-auto rounded-t-2xl border-t border-border bg-surface p-4 shadow-lg">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Apartar · {formatCop(total)}</h2>
        <button type="button" className="min-h-11 text-sm text-ink-muted underline" onClick={onClose}>
          Cerrar
        </button>
      </div>
      {!online ? <OfflineLayawayNotice /> : null}
      <ul className="flex flex-col gap-0.5 text-sm text-ink-muted">
        {lines.map((l) => (
          <li key={`${l.productId}:${l.variantId ?? ""}`}>
            {l.qty} × {l.name}
            {l.label ? ` (${l.label})` : ""}
          </li>
        ))}
      </ul>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Nombre de quien aparta</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" aria-label="Nombre de quien aparta" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Teléfono (opcional)</span>
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} inputMode="tel" aria-label="Teléfono" />
      </label>
      <AmountField label="Abono inicial" value={deposit} onChange={setDeposit} hint={`Mayor a $ 0 y hasta ${formatCop(total)}`} />
      <MethodChips value={method} onChange={setMethod} label="Medio del abono" />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Fecha límite (opcional, sin multa)</span>
        <Input type="date" value={dueDate} min={todayKey()} onChange={(e) => setDueDate(e.target.value)} aria-label="Fecha límite" />
      </label>
      {amount > 0 && amount <= total ? (
        <p className="text-sm tabular-nums">Saldo después del abono: {formatCop(total - amount)}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button onClick={() => void submit()} disabled={busy || !online}>
        {busy ? "Creando…" : "Crear apartado"}
      </Button>
    </div>
  );
}
