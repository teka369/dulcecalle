"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { DayChip } from "@/components/ui/DayMark";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteIncomeEntry } from "@/data/http/income-mappers";
import { dayGroupLabel } from "@/domain/day-color/day-color";
import { INCOME_COPY, rateLabel } from "@/domain/income";
import { formatCop } from "@/domain/money";
import { errorText } from "@/domain/ux/user-message";
import { ModalSheet } from "./ModalSheet";

/** B7 — detail of an asiento with Corregir (reverse + new) and Reversar. No edit, no delete. */
export function IncomeEntryDetail({
  entry,
  online,
  onClose,
  onCorrect,
  onChanged,
}: {
  entry: RemoteIncomeEntry;
  online: boolean;
  onClose: () => void;
  onCorrect: () => void;
  onChanged: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const canFix = entry.status === "vigente" && online;

  async function reverse() {
    setBusy(true);
    setError(null);
    try {
      await getPwaApi().income.reverse(entry.id, reason.trim() ? { reason: reason.trim() } : {}, requestId);
      onChanged();
    } catch (e) {
      setError(errorText(e, "No se pudo reversar el asiento."));
    } finally {
      setBusy(false);
    }
  }

  const link = (label: string, r: { number: string | null } | null) =>
    r ? (
      <p className="text-sm text-ink">
        {label} <span className="font-semibold">{r.number}</span>
      </p>
    ) : null;

  return (
    <ModalSheet title={entry.number ?? "Asiento"} onClose={onClose} testId="income-detail">
      <p className="flex items-center gap-2 text-sm text-ink-muted">
        <DayChip businessDate={entry.businessDate} /> {dayGroupLabel(entry.businessDate)} · {entry.category} · {entry.method}
      </p>
      {entry.description ? <p className="text-sm text-ink">{entry.description}</p> : null}
      <dl className="grid grid-cols-3 gap-2 rounded-[var(--r-md)] bg-surface-2 p-3 text-sm">
        <div>
          <dt className="text-xs text-ink-muted">Bruto</dt>
          <dd className="font-semibold tabular-nums">{formatCop(entry.grossCOP)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Impuesto</dt>
          <dd className="font-semibold tabular-nums">{entry.taxCOP === 0 ? "—" : formatCop(entry.taxCOP)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Neto</dt>
          <dd className="font-semibold tabular-nums">{formatCop(entry.netCOP)}</dd>
        </div>
      </dl>
      {entry.taxes.length ? (
        <ul className="flex flex-col gap-1 text-sm" aria-label="Impuestos aplicados">
          {entry.taxes.map((t, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>
                {t.name} {rateLabel(t.rateBp)} · {t.mode === "included" ? "incluido" : "adicional"}
              </span>
              <span className="tabular-nums">{formatCop(t.taxCOP)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-muted">Sin impuesto.</p>
      )}
      {link("Reverso de", entry.reversalOf)}
      {link("Reversado por", entry.reversedBy)}
      {link("Corrige a", entry.corrects)}
      {link("Corregido por", entry.correctedBy)}
      {entry.reason ? <p className="text-sm text-ink-muted">Motivo: {entry.reason}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {canFix && !confirm ? (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" onClick={onCorrect}>
            Corregir
          </Button>
          <Button type="button" variant="secondary" onClick={() => setConfirm(true)}>
            Reversar
          </Button>
        </div>
      ) : null}
      {canFix && confirm ? (
        <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3" data-testid="income-reverse-confirm">
          <p className="text-sm text-ink">{INCOME_COPY.reverseNote}</p>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            aria-label="Motivo (opcional)"
            placeholder="Motivo (opcional)"
            className="min-h-11 rounded-[var(--r-md)] border border-border bg-surface px-3 text-ink"
          />
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirm(false)}>
              Volver
            </Button>
            <Button type="button" variant="danger" onClick={reverse} disabled={busy}>
              {busy ? "Reversando…" : "Sí, reversar"}
            </Button>
          </div>
        </div>
      ) : null}
    </ModalSheet>
  );
}
