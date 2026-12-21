"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { RemoteProduct, RemoteVariant } from "@/data/http/mappers";
import { adminSizeChips, stepperBounds, type AdminChipState } from "@/domain/inventory/catalog";
import { variantLabel } from "@/domain/inventory/fashion";
import { validateMotivo, validateShrinkQty } from "@/domain/inventory";
import { newStableUuid } from "@/domain/requestId";
import { errorText } from "@/domain/ux/user-message";
import { inventoryStore } from "@/store/inventoryStore";
import { Button } from "@/components/ui/Button";
import { useOnline } from "@/components/shell/use-online";
import { AdjustConfirm, STEP_BTN, type AdjustDraft } from "./AdjustConfirm";

const CHIP: Record<AdminChipState, string> = {
  normal: "border-border bg-surface-2 text-ink",
  low: "border-warning bg-surface text-ink",
  held: "border-warning bg-surface text-ink",
  out: "border-dashed border-border bg-surface text-ink-muted line-through",
};

/**
 * B4.2 §2 — admin chips «39 - 4» (physical, reserved in parentheses) with an inline
 * editor: «+» opens the existing Surtir with the variant and the quantity, «−» is the
 * existing Ajuste with its confirmation and never goes below what is reserved.
 */
export function AdminSizeChips({
  product,
  threshold,
  presets,
  onChanged,
}: {
  product: RemoteProduct;
  threshold: number;
  presets: Record<string, string[]>;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const online = useOnline();
  const chips = adminSizeChips(product, threshold, presets);
  const [selected, setSelected] = useState<string | null>(null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [target, setTarget] = useState(0);
  const [adjust, setAdjust] = useState<AdjustDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const keyRef = useRef<string | null>(null);
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());

  if (chips.length === 0) return null;
  const chip = chips.find((c) => c.size === selected) ?? null;
  const variants = (chip?.variants ?? []) as RemoteVariant[];
  const variant = variants.length === 1 ? variants[0]! : (variants.find((v) => v.id === variantId) ?? null);
  const min = variant ? stepperBounds(variant).min : 0;

  function open(size: string) {
    if (selected === size) return close();
    const c = chips.find((x) => x.size === size);
    const only = c && c.variants.length === 1 ? c.variants[0]! : null;
    setSelected(size);
    setVariantId(only?.id ?? null);
    setTarget(only?.stock ?? 0);
    setAdjust(null);
    setError(null);
  }
  function close() {
    const was = selected;
    setSelected(null);
    setVariantId(null);
    setAdjust(null);
    setError(null);
    if (was) chipRefs.current.get(was)?.focus();
  }
  function pickVariant(v: RemoteVariant) {
    setVariantId(v.id);
    setTarget(v.stock);
    setAdjust(null);
  }
  function save() {
    if (!variant) return;
    if (target > variant.stock) {
      router.push(`/inventario/${product.id}/surtir?variante=${variant.id}&cantidad=${target - variant.stock}`);
      return;
    }
    if (target < variant.stock) setAdjust({ qty: String(variant.stock - target), reason: "adjust", note: "" });
    else close();
  }
  async function confirmAdjust() {
    if (!variant || !adjust) return;
    setError(null);
    const max = variant.stock - (variant.reserved ?? 0);
    const q = validateShrinkQty(adjust.qty, max);
    if ("error" in q) return setError(q.error);
    if (adjust.reason === "perdido" || adjust.reason === "adjust") {
      const m = validateMotivo(adjust.note);
      if (m) return setError(m);
    }
    setBusy(true);
    try {
      keyRef.current ??= newStableUuid();
      await inventoryStore.applyShrink({
        productId: product.id,
        qtyRaw: adjust.qty,
        reason: adjust.reason,
        note: adjust.reason === "perdido" || adjust.reason === "adjust" ? undefined : adjust.note.trim() || undefined,
        motivoRaw: adjust.reason === "perdido" || adjust.reason === "adjust" ? adjust.note : undefined,
        requestId: keyRef.current,
        variantId: variant.id,
      });
      keyRef.current = null;
      setAnnounce(`Talla ${chip?.size}: ahora ${variant.stock - Number(adjust.qty)}`);
      close();
      onChanged?.();
    } catch (e) {
      setError(errorText(e, "No se pudo registrar el ajuste."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-x-1.5" aria-label="Tallas" data-testid="admin-size-chips">
        {chips.map((c) => (
          <button
            key={c.size}
            ref={(el) => {
              if (el) chipRefs.current.set(c.size, el);
            }}
            type="button"
            data-testid="admin-size-chip"
            data-state={c.state}
            aria-label={c.ariaLabel}
            aria-expanded={selected === c.size}
            onClick={() => open(c.size)}
            className="group flex min-h-11 items-center focus-visible:outline-none"
          >
            <span className={`flex min-h-8 items-center rounded-md border px-2 text-[13px] tabular-nums group-focus-visible:ring-2 group-focus-visible:ring-[var(--cta)] ${CHIP[c.state]} ${selected === c.size ? "ring-2 ring-[var(--cta)]" : ""}`}>
              {c.state === "low" ? "⚠ " : ""}
              {c.label}
              {c.reservedLabel ? <span className="text-ink-muted">{" "}{c.reservedLabel}</span> : null}
              {c.state === "held" ? <span className="text-ink-muted">{" "}· sin disponible</span> : null}
            </span>
          </button>
        ))}
      </div>
      <span aria-live="polite" className="sr-only">
        {announce}
      </span>
      {chip ? (
        <div
          className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border bg-surface p-2"
          data-testid="inline-stock-editor"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          {!online ? <p className="text-xs text-ink-muted">Necesitas conexión para cambiar el stock.</p> : null}
          {variants.length > 1 ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Color">
              {variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={variant?.id === v.id}
                  onClick={() => pickVariant(v)}
                  className={`min-h-11 rounded-full border px-3 text-sm ${variant?.id === v.id ? "border-ink bg-ink text-surface" : "border-border"}`}
                >
                  {v.color || variantLabel(v)} · {v.stock}
                </button>
              ))}
            </div>
          ) : null}
          {variant ? (
            <>
              <p className="text-sm text-ink">
                Talla {chip.size}
                {variants.length > 1 && variant.color ? ` · ${variant.color}` : ""} · hay {variant.stock}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" className={STEP_BTN} aria-label="Quitar uno" disabled={!online || target <= min} onClick={() => setTarget((t) => Math.max(min, t - 1))}>
                  –
                </button>
                <span className="min-w-10 text-center text-lg font-semibold tabular-nums" data-testid="inline-stock-value" aria-live="polite">
                  {target}
                </span>
                <button type="button" className={STEP_BTN} aria-label="Agregar uno" disabled={!online || target >= 9999} onClick={() => setTarget((t) => t + 1)}>
                  +
                </button>
              </div>
              {min > 0 && target <= min ? (
                <p className="text-xs text-ink-muted" data-testid="inline-held-note">
                  Hay {min} apartado{min === 1 ? "" : "s"} en esta talla
                </p>
              ) : null}
              {adjust ? (
                <AdjustConfirm
                  productName={product.name}
                  variantText={variantLabel(variant)}
                  stock={variant.stock}
                  max={Math.max(1, variant.stock - (variant.reserved ?? 0))}
                  draft={adjust}
                  onChange={setAdjust}
                  error={error}
                  busy={busy}
                  onCancel={() => {
                    setAdjust(null);
                    setError(null);
                  }}
                  onConfirm={() => void confirmAdjust()}
                />
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" onClick={close}>
                    Cancelar
                  </Button>
                  <Button onClick={save} disabled={!online || target === variant.stock}>
                    {target > variant.stock ? "Surtir" : "Guardar"}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-ink-muted">Elige el color.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
