"use client";

import { useMemo, useRef, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { getPwaApi } from "@/data/pwa/api";
import { newStableUuid } from "@/domain/requestId";
import { errorText } from "@/domain/ux/user-message";
import { chipState, swatchFor, variantLabel } from "@/domain/inventory/fashion";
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

/**
 * B4 §6.1 — VariantMatrix (rows = sizes, columns = colors) with stock per cell,
 * plus «Agregar talla o color». Stock changes go through Surtir / Ajustes (moves),
 * so the product total always equals the sum of its variants.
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
  const blockedByStock = variants.length === 0 && product.stock > 0;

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

  async function archive(variantId: string) {
    setError(null);
    try {
      await getPwaApi().inventory.archiveVariant(product.id, variantId);
      onChanged();
    } catch (e) {
      setError(errorText(e, "No se pudo quitar."));
    }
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
                      <td key={c}>
                        <span className={`inline-flex min-h-11 min-w-14 items-center justify-center gap-1 rounded-md px-2 tabular-nums ${CELL[st]}`} aria-label={`${variantLabel(v)}: ${v.stock}`}>
                          {st === "low" ? "⚠" : null}
                          {v.stock}
                        </span>
                        {v.stock === 0 && cfg.role === "owner" && online ? (
                          <button type="button" className="ml-1 min-h-11 text-xs text-ink-muted underline" onClick={() => void archive(v.id)}>
                            Quitar
                          </button>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-ink-muted">Total {product.stock} · para sumar unidades usa Surtir; para restar, Ajustes.</p>
        </div>
      )}

      {blockedByStock ? (
        <p className="text-sm text-ink-muted">
          Este producto tiene {product.stock} unidades sin talla. Déjalo en 0 antes de agregar tallas o colores.
        </p>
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
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <Button onClick={() => void add()} disabled={busy}>
            {busy ? "Agregando…" : "Agregar"}
          </Button>
        </div>
      )}
      {error && (blockedByStock || !online) ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </section>
  );
}
