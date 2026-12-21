"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { RemoteProduct, RemoteVariant } from "@/data/http/mappers";
import { getPwaApi } from "@/data/pwa/api";
import { primaryImageUrl } from "@/data/media/urls";
import { colorSwatch, DEFAULT_COLOR_SUGGESTIONS } from "@/domain/inventory/colors";
import { colorsOf, type FashionConfig } from "@/domain/inventory/fashion";
import { unitKind, unitWord, variantKey } from "@/domain/inventory/catalog";
import { errorText } from "@/domain/ux/user-message";
import { ProductThumbnail } from "@/components/product/ProductThumbnail";
import { ColorDot } from "@/components/fashion/ColorDot";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

const DASH_SHORTCUT_RE = /^(\d{2})\s*[-–]\s*(\d{1,3})$/;

export function VariantAddForm({
  product,
  cfg,
  onAdded,
}: {
  product: RemoteProduct;
  cfg: FashionConfig;
  onAdded: () => void;
}) {
  const variants = useMemo(() => product.variants ?? [], [product.variants]);
  const categories = Object.keys(cfg.sizePresets);
  const [open, setOpen] = useState(variants.length === 0);
  const [category, setCategory] = useState(categories[0] ?? "Ropa");
  const [size, setSize] = useState("");
  const [color, setColor] = useState("");
  const [qtyRaw, setQtyRaw] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);
  const sizeGroupRef = useRef<HTMLDivElement | null>(null);

  const kind = category.toLowerCase() === "calzado" ? "par" : unitKind(product, cfg.sizePresets);
  const totalWord = unitWord(kind, product.stock);
  const qty = Math.max(0, Number.parseInt(qtyRaw || "0", 10) || 0);

  const colorSuggestions = useMemo(() => {
    const used = colorsOf(product);
    return used.length > 0 ? used : [...DEFAULT_COLOR_SUGGESTIONS];
  }, [product]);

  const duplicate: RemoteVariant | null = useMemo(() => {
    if (!size.trim() && !color.trim()) return null;
    const target = variantKey(size, color);
    return variants.find((v) => variantKey(v.size, v.color) === target) ?? null;
  }, [variants, size, color]);

  const dashMatch = useMemo(() => {
    const m = size.trim().match(DASH_SHORTCUT_RE);
    return m ? { size: m[1]!, qty: m[2]! } : null;
  }, [size]);

  const sw = colorSwatch(color);
  const unknownColor = Boolean(color.trim()) && !sw.known;

  async function add() {
    if (busy || duplicate) return;
    setError(null);
    setStatus(null);
    if (!size.trim() && !color.trim()) {
      setError("Indica la talla, el color o ambos.");
      return;
    }
    setBusy(true);
    try {
      keyRef.current ??= crypto.randomUUID();
      const addedSize = size.trim();
      const addedColor = color.trim();
      await getPwaApi().inventory.createVariant(
        product.id,
        { size: addedSize || undefined, color: addedColor || undefined, stock: qty },
        keyRef.current,
      );
      keyRef.current = null;
      const label = [addedSize ? `${addedSize} - ${qty}` : String(qty), addedColor].filter(Boolean).join(" · ");
      setSize("");
      setQtyRaw("1");
      setStatus(`Agregado: ${label}`);
      onAdded();
      window.requestAnimationFrame(() => {
        const firstBtn = sizeGroupRef.current?.querySelector("button");
        if (firstBtn instanceof HTMLElement) firstBtn.focus();
      });
    } catch (e) {
      setError(errorText(e, "No se pudo agregar."));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        {status ? <p role="status" className="text-sm font-medium text-ok">{status}</p> : null}
        <Button type="button" variant="secondary" className="h-11" onClick={() => setOpen(true)} data-testid="open-variant-add">
          + Agregar talla o color
        </Button>
      </div>
    );
  }

  const previewLabel = [size.trim() ? `${size.trim()} - ${qty}` : null, color.trim() || null].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-3 rounded-[var(--r-lg)] border border-border bg-surface p-3" data-testid="variant-add-form">
      <div className="flex items-center gap-3">
        <ProductThumbnail secureUrl={primaryImageUrl(product.images)} alt={product.name} size="sm" decorative />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-ink">
            Agregando a <strong className="font-semibold">{product.name}</strong>
          </p>
          <p className="text-xs text-ink-muted">
            {product.stock} {totalWord} en total
          </p>
        </div>
        {variants.length > 0 ? (
          <button type="button" onClick={() => setOpen(false)} className="min-h-11 px-2 text-xs font-semibold text-ink-muted underline">
            Cerrar
          </button>
        ) : null}
      </div>

      {categories.length > 1 ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de talla">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={`min-h-11 rounded-full border px-3 text-sm font-medium ${
                category === c ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}

      <div ref={sizeGroupRef} className="flex flex-wrap gap-1.5" role="group" aria-label="Talla">
        {(cfg.sizePresets[category] ?? []).map((s) => {
          const active = size === s;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={active}
              onClick={() => setSize(active ? "" : s)}
              className={`min-h-11 min-w-11 rounded-md border px-2.5 text-sm font-medium ${
                active ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"
              }`}
            >
              {active ? `✓ ${s}` : s}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="var-size-other" className="text-sm font-medium text-ink">
          Otra talla
        </label>
        <Input
          id="var-size-other"
          value={size}
          onChange={(e) => setSize(e.target.value)}
          maxLength={20}
          aria-label="Talla"
          placeholder="Ej: 39 o XL"
        />
        {dashMatch ? (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-xs text-ink">
            <span>
              ¿Talla <strong>{dashMatch.size}</strong> con <strong>{dashMatch.qty}</strong> {unitWord(kind, Number(dashMatch.qty))}?
            </span>
            <button
              type="button"
              onClick={() => {
                setSize(dashMatch.size);
                setQtyRaw(dashMatch.qty);
              }}
              className="font-semibold underline"
            >
              Usar así
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="var-color-input" className="text-sm font-medium text-ink">
          Color
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">
            <ColorDot color={color} size="lg" />
          </span>
          <Input
            id="var-color-input"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            maxLength={40}
            aria-label="Color"
            placeholder="Ej: Negro, Hueso, Azul marino"
            className="pl-11"
          />
        </div>
        {unknownColor ? (
          <p className="text-xs text-ink-muted" data-testid="unknown-color-hint">
            No reconocemos este color; se guardará tal como lo escribes.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Colores sugeridos">
          {colorSuggestions.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-sm text-ink"
            >
              <ColorDot color={c} size="sm" />
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="var-qty-input" className="text-sm font-medium text-ink">
          Cantidad inicial ({unitWord(kind, 2)})
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Restar cantidad"
            disabled={qty <= 0}
            onClick={() => setQtyRaw(String(Math.max(0, qty - 1)))}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-border text-lg font-semibold disabled:opacity-40"
          >
            −
          </button>
          <Input
            id="var-qty-input"
            value={qtyRaw}
            onChange={(e) => setQtyRaw(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            aria-label="Stock inicial"
            className="text-center tabular-nums"
          />
          <button
            type="button"
            aria-label="Sumar cantidad"
            onClick={() => setQtyRaw(String(Math.min(9999, qty + 1)))}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-border text-lg font-semibold"
          >
            +
          </button>
        </div>
        {qty === 0 ? (
          <p className="text-xs text-ink-muted">0 = la creas sin stock; surte después.</p>
        ) : null}
      </div>

      {previewLabel ? (
        <p className="text-sm text-ink-muted" data-testid="variant-preview">
          Quedará como <strong className="font-semibold text-ink">{previewLabel}</strong>
        </p>
      ) : null}

      {duplicate ? (
        <div role="status" data-testid="variant-duplicate" className="flex flex-col gap-2 rounded-[var(--r-md)] border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
          <p>
            Ya tienes <strong>{[duplicate.size ? `Talla ${duplicate.size}` : null, duplicate.color].filter(Boolean).join(" · ")}</strong> con{" "}
            <strong>{duplicate.stock} {unitWord(kind, duplicate.stock)}</strong>. Para sumar, usa Surtir; para corregir, ajusta esa fila.
          </p>
          <Link
            href={`/inventario/${product.id}/surtir?variante=${duplicate.id}`}
            className="inline-flex min-h-11 items-center justify-center rounded-[var(--r-md)] border border-warning/40 bg-surface px-3 text-sm font-semibold text-ink"
          >
            Surtir esa variante
          </Link>
        </div>
      ) : null}

      {status ? <p role="status" className="text-sm font-medium text-ok">{status}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

      <Button type="button" variant="primary" onClick={() => void add()} disabled={busy || Boolean(duplicate)} className="h-11 w-full">
        {duplicate ? "Ya existe" : busy ? "Agregando…" : "Agregar"}
      </Button>
    </div>
  );
}
