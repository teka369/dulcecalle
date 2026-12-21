"use client";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { ShrinkReason } from "@/domain/inventory";

export const ADJUST_REASONS: Array<{ id: ShrinkReason; label: string }> = [
  { id: "adjust", label: "Ajuste" },
  { id: "regalar", label: "Regalo" },
  { id: "perdido", label: "Perdido / dañado" },
];

export const STEP_BTN =
  "flex size-11 items-center justify-center rounded-md border border-border bg-surface text-xl text-ink disabled:opacity-40";

export type AdjustDraft = { qty: string; reason: ShrinkReason; note: string };

/**
 * B4 «−» confirmation (Ajuste: adjust / regalo / perdido), shared by the
 * VariantPanel matrix and the B4.2 inline chip editor. `max` caps the quantity
 * (the inline editor passes stock − reserved so it never goes below apartados).
 */
export function AdjustConfirm({
  productName,
  variantText,
  stock,
  max,
  draft,
  onChange,
  error,
  busy,
  onCancel,
  onConfirm,
  heldNote,
}: {
  productName: string;
  variantText: string;
  stock: number;
  max: number;
  draft: AdjustDraft;
  onChange: (d: AdjustDraft) => void;
  error: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  heldNote?: string | null;
}) {
  const needsNote = draft.reason === "perdido" || draft.reason === "adjust";
  return (
    <div role="dialog" aria-label="Confirmar descuento" className="flex flex-col gap-2 rounded-[var(--r-md)] border border-ink p-3" data-testid="adjust-confirm">
      <p className="text-sm font-semibold">
        ¿Descontar {draft.qty || "0"} de {productName} ({variantText})?
      </p>
      <p className="text-xs text-ink-muted">Ahora hay {stock}. Es un ajuste: no mueve dinero.</p>
      {heldNote ? <p className="text-xs text-ink-muted">{heldNote}</p> : null}
      <div className="flex items-center gap-2">
        <button type="button" className={STEP_BTN} aria-label="Menos" disabled={Number(draft.qty) <= 1} onClick={() => onChange({ ...draft, qty: String(Math.max(1, Number(draft.qty) - 1)) })}>
          –
        </button>
        <Input aria-label="Cantidad a descontar" inputMode="numeric" className="w-20 text-center" value={draft.qty} onChange={(e) => onChange({ ...draft, qty: e.target.value.replace(/\D/g, "") })} />
        <button type="button" className={STEP_BTN} aria-label="Más" disabled={Number(draft.qty) >= max} onClick={() => onChange({ ...draft, qty: String(Math.min(max, Number(draft.qty) + 1)) })}>
          +
        </button>
      </div>
      <div role="radiogroup" aria-label="Motivo" className="flex flex-wrap gap-2">
        {ADJUST_REASONS.map((r) => (
          <button key={r.id} type="button" role="radio" aria-checked={draft.reason === r.id} onClick={() => onChange({ ...draft, reason: r.id })} className={`min-h-11 rounded-full border px-3 text-sm ${draft.reason === r.id ? "border-ink bg-ink text-surface" : "border-border"}`}>
            {r.label}
          </button>
        ))}
      </div>
      {needsNote ? (
        <label className="text-sm">
          Motivo
          <Input
            aria-label={draft.reason === "perdido" ? "Motivo de la pérdida" : "Motivo del ajuste"}
            placeholder={draft.reason === "adjust" ? "Ej: Conteo físico" : undefined}
            value={draft.note}
            onChange={(e) => onChange({ ...draft, note: e.target.value })}
          />
        </label>
      ) : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancelar
        </Button>
        <Button variant="danger" onClick={onConfirm} disabled={busy}>
          {busy ? "Descontando…" : "Descontar"}
        </Button>
      </div>
    </div>
  );
}
