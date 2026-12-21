"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { RemoteProduct, RemoteVariant } from "@/data/http/mappers";
import { getPwaApi } from "@/data/pwa/api";
import { newStableUuid } from "@/domain/requestId";
import { errorText } from "@/domain/ux/user-message";
import { chipState, distributionState, swatchFor, variantLabel, type DistributionRow } from "@/domain/inventory/fashion";
import { validateMotivo, validateShrinkQty, type ShrinkReason } from "@/domain/inventory";
import { inventoryStore } from "@/store/inventoryStore";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SectionHead } from "@/components/ui/SectionHead";
import { useOnline } from "@/components/shell/use-online";
import { useFashionConfig } from "./use-fashion-config";

const CELL: Record<"available" | "low" | "out", string> = {
  available: "bg-surface-2 text-ink",
  low: "border border-warning text-ink",
  out: "border border-dashed border-border text-ink-muted line-through",
};

const REASONS: Array<{ id: ShrinkReason; label: string }> = [
  { id: "me_lo_comi", label: "Me lo comí" },
  { id: "regalar", label: "Regalo" },
  { id: "perdido", label: "Perdido / dañado" },
];

const STEP_BTN =
  "flex size-11 items-center justify-center rounded-md border border-border bg-surface text-xl text-ink disabled:opacity-40";

/**
 * B4 §6.1 — VariantMatrix (rows = sizes, columns = colors) with a stepper per cell.
 * No new move type: «+» opens the existing Surtir with the variant chosen, «−» is the
 * existing Ajuste (me lo comí / regalo / perdido) with the variant, after a confirmation.
 * So the product total always equals the sum of its variants.
 */
export function VariantPanel({ product, onChanged }: { product: RemoteProduct; onChanged: () => void }) {
  const cfg = useFashionConfig();
  const online = useOnline();
  const variants = useMemo(() => product.variants ?? [], [product.variants]);
  const sizes = useMemo(() => [...new Set(variants.map((v) => v.size ?? ""))], [variants]);
  const colors = useMemo(() => [...new Set(variants.map((v) => v.color ?? ""))], [variants]);
  const categories = Object.keys(cfg.sizePresets);
  const [category, setCategory] = useState<string>(categories[0] ?? "Ropa");
  const [size, setSize] = useState("");
  const [color, setColor] = useState("");
  const [stock, setStock] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);
  const hasStockWithoutVariants = variants.length === 0 && product.stock > 0;

  // «Repartir stock» (first variants of a product that already has units).
  const [rows, setRows] = useState<DistributionRow[]>([{ size: "", color: "", qty: String(product.stock) }]);
  const dist = distributionState(rows, product.stock);
  const distKeyRef = useRef<{ key: string; fp: string } | null>(null);

  // «−» (Ajuste) pending confirmation.
  const [adjust, setAdjust] = useState<{ variant: RemoteVariant; qty: string; reason: ShrinkReason; note: string } | null>(null);
  const adjustKeyRef = useRef<string | null>(null);

  async function add() {
    setError(null);
    const qty = Number.parseInt(stock || "0", 10);
    if (!size.trim() && !color.trim()) {
      setError("Indica la talla, el color o ambos.");
      return;
    }
    if (!Number.isInteger(qty) || qty < 0) {
      setError("El stock tiene que ser 0 o más.");
      return;
    }
    setBusy(true);
    try {
      keyRef.current ??= newStableUuid();
      await getPwaApi().inventory.createVariant(
        product.id,
        { ...(size.trim() ? { size: size.trim() } : {}), ...(color.trim() ? { color: color.trim() } : {}), stock: qty },
        keyRef.current,
      );
      keyRef.current = null;
      setSize("");
      setStock("0");
      onChanged();
    } catch (e) {
      setError(errorText(e, "No se pudo agregar."));
    } finally {
      setBusy(false);
    }
  }

  async function distribute() {
    setError(null);
    if (!dist.valid) {
      setError(dist.error);
      return;
    }
    setBusy(true);
    try {
      const body = dist.rows.map((r) => ({ ...(r.size ? { size: r.size } : {}), ...(r.color ? { color: r.color } : {}), stock: r.qty }));
      const fp = JSON.stringify(body);
      // Same rows → same key (a retry never distributes twice); edited rows → new key.
      if (distKeyRef.current?.fp !== fp) distKeyRef.current = { key: newStableUuid(), fp };
      await getPwaApi().inventory.distributeVariants(product.id, body, distKeyRef.current.key);
      distKeyRef.current = null;
      onChanged();
    } catch (e) {
      setError(errorText(e, "No se pudo repartir el stock."));
    } finally {
      setBusy(false);
    }
  }

  async function confirmAdjust() {
    if (!adjust) return;
    setError(null);
    const q = validateShrinkQty(adjust.qty, adjust.variant.stock);
    if ("error" in q) {
      setError(q.error);
      return;
    }
    if (adjust.reason === "perdido") {
      const m = validateMotivo(adjust.note);
      if (m) {
        setError(m);
        return;
      }
    }
    setBusy(true);
    try {
      adjustKeyRef.current ??= newStableUuid();
      await inventoryStore.applyShrink({
        productId: product.id,
        qtyRaw: adjust.qty,
        reason: adjust.reason,
        note: adjust.reason === "perdido" ? undefined : adjust.note.trim() || undefined,
        motivoRaw: adjust.reason === "perdido" ? adjust.note : undefined,
        requestId: adjustKeyRef.current,
        variantId: adjust.variant.id,
      });
      adjustKeyRef.current = null;
      setAdjust(null);
      onChanged();
    } catch (e) {
      setError(errorText(e, "No se pudo registrar el ajuste."));
    } finally {
      setBusy(false);
    }
  }

  async function archive(variantId: string) {
    setError(null);
    try {
      await getPwaApi().inventory.archiveVariant(product.id, variantId);
      onChanged();
    } catch (e) {
      setError(errorText(e, "No se pudo quitar."));
    }
  }

  function setRow(i: number, patch: Partial<DistributionRow>) {
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Tallas y colores">
      <SectionHead title="Tallas y colores" />
      {variants.length === 0 ? (
        <p className="text-sm text-ink-muted">Este producto aún no tiene tallas ni colores.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-sm" data-testid="variant-matrix">
            <thead>
              <tr>
                <th className="text-left text-xs font-semibold text-ink-muted">Talla</th>
                {colors.map((c) => (
                  <th key={c} className="text-left text-xs font-semibold text-ink-muted">
                    {c ? (
                      <span className="inline-flex items-center gap-1">
                        <span aria-hidden className="inline-block size-3 rounded-full border border-border" style={{ background: swatchFor(c) }} />
                        {c}
                      </span>
                    ) : (
                      "Sin color"
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sizes.map((s) => (
                <tr key={s}>
                  <th className="text-left font-semibold">{s || "Única"}</th>
                  {colors.map((c) => {
                    const v = variants.find((x) => (x.size ?? "") === s && (x.color ?? "") === c);
                    if (!v) return <td key={c} className="text-ink-muted">—</td>;
                    const st = chipState(v.stock, cfg.lowStockThreshold);
                    return (
                      <td key={c} className="align-top">
                        <div className="flex flex-col items-center gap-1" data-testid="variant-cell" data-variant={v.id}>
                          <span className={`inline-flex min-h-9 min-w-14 items-center justify-center gap-1 rounded-md px-2 tabular-nums ${CELL[st]}`} aria-label={`${variantLabel(v)}: ${v.stock}`}>
                            {st === "low" ? "⚠" : null}
                            {v.stock}
                          </span>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              className={STEP_BTN}
                              aria-label={`Descontar de ${variantLabel(v)}`}
                              disabled={v.stock <= 0 || !online}
                              onClick={() => {
                                setError(null);
                                setAdjust({ variant: v, qty: "1", reason: "me_lo_comi", note: "" });
                              }}
                            >
                              −
                            </button>
                            <Link href={`/inventario/${product.id}/surtir?variante=${v.id}`} className={STEP_BTN} aria-label={`Surtir ${variantLabel(v)}`}>
                              +
                            </Link>
                          </div>
                          {v.stock === 0 && cfg.role === "owner" && online ? (
                            <button type="button" className="min-h-11 text-xs text-ink-muted underline" onClick={() => void archive(v.id)}>
                              Quitar
                            </button>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-ink-muted">Total {product.stock} · «+» abre Surtir con esa talla; «−» es un ajuste y pide confirmación.</p>
        </div>
      )}

      {adjust ? (
        <div role="dialog" aria-label="Confirmar descuento" className="flex flex-col gap-2 rounded-[var(--r-md)] border border-ink p-3" data-testid="adjust-confirm">
          <p className="text-sm font-semibold">
            ¿Descontar {adjust.qty || "0"} de {product.name} ({variantLabel(adjust.variant)})?
          </p>
          <p className="text-xs text-ink-muted">Ahora hay {adjust.variant.stock}. Es un ajuste: no mueve dinero.</p>
          <div className="flex items-center gap-2">
            <button type="button" className={STEP_BTN} aria-label="Menos" disabled={Number(adjust.qty) <= 1} onClick={() => setAdjust({ ...adjust, qty: String(Math.max(1, Number(adjust.qty) - 1)) })}>
              –
            </button>
            <Input aria-label="Cantidad a descontar" inputMode="numeric" className="w-20 text-center" value={adjust.qty} onChange={(e) => setAdjust({ ...adjust, qty: e.target.value.replace(/\D/g, "") })} />
            <button type="button" className={STEP_BTN} aria-label="Más" disabled={Number(adjust.qty) >= adjust.variant.stock} onClick={() => setAdjust({ ...adjust, qty: String(Math.min(adjust.variant.stock, Number(adjust.qty) + 1)) })}>
              +
            </button>
          </div>
          <div role="radiogroup" aria-label="Motivo" className="flex flex-wrap gap-2">
            {REASONS.map((r) => (
              <button key={r.id} type="button" role="radio" aria-checked={adjust.reason === r.id} onClick={() => setAdjust({ ...adjust, reason: r.id })} className={`min-h-11 rounded-full border px-3 text-sm ${adjust.reason === r.id ? "border-ink bg-ink text-surface" : "border-border"}`}>
                {r.label}
              </button>
            ))}
          </div>
          {adjust.reason === "perdido" ? (
            <label className="text-sm">
              Motivo
              <Input aria-label="Motivo de la pérdida" value={adjust.note} onChange={(e) => setAdjust({ ...adjust, note: e.target.value })} />
            </label>
          ) : null}
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => { setAdjust(null); setError(null); }} disabled={busy}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={() => void confirmAdjust()} disabled={busy}>
              {busy ? "Descontando…" : "Descontar"}
            </Button>
          </div>
        </div>
      ) : null}

      {hasStockWithoutVariants ? (
        online ? (
          <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3" data-testid="distribute-form">
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Repartir el stock</span>
            <p className="text-sm text-ink-muted">
              Hay {product.stock} unidades sin talla. Repártelas entre las tallas y colores: la suma tiene que dar {product.stock}. No mueve dinero ni cambia el total.
            </p>
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_4.5rem_2.75rem] items-end gap-1">
                <label className="text-xs">
                  Talla
                  <Input aria-label={`Talla ${i + 1}`} value={r.size} maxLength={20} onChange={(e) => setRow(i, { size: e.target.value })} />
                </label>
                <label className="text-xs">
                  Color
                  <Input aria-label={`Color ${i + 1}`} value={r.color} maxLength={40} onChange={(e) => setRow(i, { color: e.target.value })} />
                </label>
                <label className="text-xs">
                  Cant.
                  <Input aria-label={`Cantidad ${i + 1}`} inputMode="numeric" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value.replace(/\D/g, "") })} />
                </label>
                <button type="button" className={STEP_BTN} aria-label={`Quitar fila ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </div>
            ))}
            <div className="flex flex-wrap gap-1" role="group" aria-label="Tallas sugeridas">
              {(cfg.sizePresets[category] ?? []).map((s) => (
                <button
                  key={s}
                  type="button"
                  className="min-h-11 min-w-11 rounded-md border border-border px-2 text-sm"
                  onClick={() =>
                    setRows((prev) => {
                      const blank = prev.findIndex((r) => !r.size && !r.color);
                      if (blank >= 0) return prev.map((r, j) => (j === blank ? { ...r, size: s } : r));
                      return [...prev, { size: s, color: "", qty: "0" }];
                    })
                  }
                >
                  {s}
                </button>
              ))}
              {categories.length > 1 ? (
                <button type="button" className="min-h-11 rounded-md px-2 text-sm underline" onClick={() => setCategory(categories[(categories.indexOf(category) + 1) % categories.length]!)}>
                  Otras tallas ({category})
                </button>
              ) : null}
            </div>
            <Button variant="secondary" onClick={() => setRows((prev) => [...prev, { size: "", color: "", qty: "0" }])}>
              Agregar fila
            </Button>
            <p role="status" data-testid="distribute-sum" className={`text-sm font-semibold ${dist.valid ? "text-ink" : "text-danger"}`}>
              {dist.valid ? `Suma ${dist.sum} de ${product.stock} ✓` : `Suma ${dist.sum} de ${product.stock} · ${dist.error}`}
            </p>
            {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
            <Button onClick={() => void distribute()} disabled={busy || !dist.valid}>
              {busy ? "Repartiendo…" : "Repartir stock"}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">Para repartir el stock en tallas y colores necesitas conexión.</p>
        )
      ) : !online ? (
        <p className="text-sm text-ink-muted">Para agregar tallas o colores necesitas conexión.</p>
      ) : (
        <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-border p-3">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Agregar talla o color</span>
          {categories.length > 1 ? (
            <div className="flex flex-wrap gap-1" role="group" aria-label="Tipo de talla">
              {categories.map((c) => (
                <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={`min-h-11 rounded-full border px-3 text-sm ${category === c ? "border-ink bg-ink text-surface" : "border-border"}`}>
                  {c}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Talla">
            {(cfg.sizePresets[category] ?? []).map((s) => (
              <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(size === s ? "" : s)} className={`min-h-11 min-w-11 rounded-md border px-2 text-sm ${size === s ? "border-ink bg-ink text-surface" : "border-border"}`}>
                {s}
              </button>
            ))}
          </div>
          <label className="text-sm">
            Talla (otra)
            <Input value={size} onChange={(e) => setSize(e.target.value)} maxLength={20} aria-label="Talla" />
          </label>
          <label className="text-sm">
            Color
            <Input value={color} onChange={(e) => setColor(e.target.value)} maxLength={40} aria-label="Color" placeholder="Ej. Azul" />
          </label>
          <label className="text-sm">
            Stock inicial
            <Input value={stock} onChange={(e) => setStock(e.target.value.replace(/\D/g, ""))} inputMode="numeric" aria-label="Stock inicial" />
          </label>
          {error && !adjust ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <Button onClick={() => void add()} disabled={busy}>
            {busy ? "Agregando…" : "Agregar"}
          </Button>
        </div>
      )}
    </section>
  );
}
