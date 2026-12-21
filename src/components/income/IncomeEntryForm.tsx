"use client";

import { useMemo, useState } from "react";
import { AmountField, amountInputInvalid } from "@/components/ui/AmountField";
import { Button } from "@/components/ui/Button";
import { getPwaApi } from "@/data/pwa/api";
import type { IncomeEntryInput } from "@/data/http/repository";
import { INCOME_METHODS, type IncomeMethod, type RemoteIncomeEntry, type RemoteTaxRate } from "@/data/http/income-mappers";
import { computeEntry, INCOME_COPY, rateLabel } from "@/domain/income";
import { formatCop } from "@/domain/money";
import { errorText } from "@/domain/ux/user-message";
import { ModalSheet } from "./ModalSheet";

type Props = {
  today: string;
  rates: readonly RemoteTaxRate[];
  categories: readonly string[];
  /** Correction: the entry being replaced (reverse + new entry, atomic on the server). */
  correcting?: RemoteIncomeEntry | null;
  onClose: () => void;
  onSaved: () => void;
};

/** B7 §9.2 — alta rápida / corregir. Tax and net are computed while typing (half-up per entry). */
export function IncomeEntryForm({ today, rates, categories, correcting = null, onClose, onSaved }: Props) {
  const active = rates.filter((r) => r.active);
  const [amount, setAmount] = useState(correcting ? String(correcting.taxes.some((t) => t.mode === "added") ? correcting.netCOP : correcting.grossCOP) : "");
  const [category, setCategory] = useState(correcting?.category ?? "");
  const [method, setMethod] = useState<IncomeMethod>(correcting?.method ?? "Efectivo");
  // B7 change 2: a correction is booked today by default (past days never change).
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState(correcting?.description ?? "");
  const [reason, setReason] = useState("");
  const [taxIds, setTaxIds] = useState<string[]>(() =>
    correcting ? correcting.taxes.map((t) => t.taxRateId).filter((x): x is string => !!x && active.some((r) => r.id === x)) : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Same key for retries of this send; a new one only after it is saved.
  const [requestId] = useState(() => crypto.randomUUID());

  const value = Number(amount || "0");
  const preview = useMemo(() => {
    if (!Number.isSafeInteger(value) || value < 1) return null;
    return computeEntry(
      value,
      active.filter((r) => taxIds.includes(r.id)).map((r) => ({ id: r.id, name: r.name, rateBp: r.rateBp, mode: r.mode })),
    );
  }, [value, taxIds, active]);
  const listId = "income-categories";

  async function save() {
    setError(null);
    if (amountInputInvalid() || !preview) return setError("Escribe un monto entero mayor a $ 0.");
    if (!category.trim()) return setError("Escribe la categoría.");
    if (!date || date > today) return setError("La fecha no puede ser después de hoy.");
    const input: IncomeEntryInput = {
      businessDate: date,
      category: category.trim(),
      method,
      amount: value,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(taxIds.length ? { taxRateIds: taxIds } : {}),
    };
    setBusy(true);
    try {
      if (correcting) await getPwaApi().income.reverse(correcting.id, { replacement: input, ...(reason.trim() ? { reason: reason.trim() } : {}) }, requestId);
      else await getPwaApi().income.create(input, requestId);
      onSaved();
    } catch (e) {
      setError(errorText(e, "No se pudo guardar el ingreso."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalSheet title={correcting ? "Corregir " + (correcting.number ?? "asiento") : INCOME_COPY.add} onClose={onClose} testId="income-form">
      {correcting ? <p className="text-sm text-ink-muted">{INCOME_COPY.correctNote}</p> : null}
      <AmountField label="Monto" value={amount} onChange={setAmount} hint={taxIds.length ? "Con impuestos incluidos se escribe el total; con adicionales, el valor antes del impuesto." : undefined} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Categoría</span>
        <input
          list={listId}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          maxLength={60}
          className="min-h-11 rounded-[var(--r-md)] border border-border bg-surface px-3 text-ink"
          placeholder="Servicios, Ventas, Arreglos…"
        />
        <datalist id={listId}>
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Medio</legend>
        <div className="flex flex-wrap gap-2">
          {INCOME_METHODS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={method === m}
              onClick={() => setMethod(m)}
              className={"min-h-11 rounded-full border px-3 text-sm " + (method === m ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink")}
            >
              {m}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Fecha</span>
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-[var(--r-md)] border border-border bg-surface px-3 text-ink" />
      </label>
      {active.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Impuestos</legend>
          {active.map((r) => (
            <label key={r.id} className="flex min-h-11 items-center gap-3 text-sm text-ink">
              <input
                type="checkbox"
                className="size-5"
                checked={taxIds.includes(r.id)}
                onChange={(e) => setTaxIds((prev) => (e.target.checked ? [...prev, r.id] : prev.filter((x) => x !== r.id)))}
              />
              {r.name} {rateLabel(r.rateBp)} · {r.mode === "included" ? "incluido" : "adicional"}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm text-ink-muted">{INCOME_COPY.noTaxes} Se registra sin impuesto (neto = bruto).</p>
      )}
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Descripción (opcional)</span>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} rows={2} className="rounded-[var(--r-md)] border border-border bg-surface px-3 py-2 text-ink" />
      </label>
      {correcting ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Motivo (opcional)</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="min-h-11 rounded-[var(--r-md)] border border-border bg-surface px-3 text-ink" />
        </label>
      ) : null}
      <dl className="grid grid-cols-3 gap-2 rounded-[var(--r-md)] bg-surface-2 p-3 text-sm" data-testid="income-preview" aria-live="polite">
        <div>
          <dt className="text-xs text-ink-muted">Bruto</dt>
          <dd className="font-semibold tabular-nums">{formatCop(preview?.grossCOP ?? 0)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Impuesto</dt>
          <dd className="font-semibold tabular-nums">{preview && preview.taxCOP ? formatCop(preview.taxCOP) : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Neto</dt>
          <dd className="font-semibold tabular-nums">{formatCop(preview?.netCOP ?? 0)}</dd>
        </div>
      </dl>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="button" onClick={save} disabled={busy}>
        {busy ? "Guardando…" : correcting ? "Guardar corrección" : "Guardar"}
      </Button>
    </ModalSheet>
  );
}
