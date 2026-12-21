"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { listCachedProducts } from "@/data/pwa/catalog";
import { cartStore } from "@/store/cartStore";
import { navigateOfflineAware } from "@/data/pwa/offline-nav";
import { useRouter } from "next/navigation";
import { primaryImageUrl } from "@/data/media/urls";
import { ProductImageView } from "@/components/product/ProductImageView";
import { formatCop, mulCop, addCop } from "@/domain/money";
import {
  filterFashionProducts,
  pickVariant,
  productStockStatus,
  
  variantLabel,
} from "@/domain/inventory/fashion";
import { HeroSearch } from "@/components/ui/HeroSearch";
import { Button } from "@/components/ui/Button";
import { ColorDot } from "@/components/fashion/ColorDot";
import { evaluateTilePriceDraft } from "@/domain/sale/validate";
import { useFashionConfig } from "./use-fashion-config";
import { useOnline } from "@/components/shell/use-online";
import { withAvailableStock } from "@/domain/layaway";
import { LayawayCreateSheet } from "@/components/layaways/LayawayCreateSheet";

type Line = {
  key: string;
  productId: string;
  variantId?: string;
  name: string;
  label: string;
  qty: number;
  unitPrice: number;
  catalogPrice: number;
};

/**
 * Fashion quick-cart. Variant selection stays here; settlement goes through the
 * shared checkout so clothing stores reuse credit, partial payments, customer
 * balances, receipts and offline sales from the candy workflow.
 * «Apartar» remains a separate online reservation flow.
 */
export function FashionQuickSale() {
  const router = useRouter();
  const cfg = useFashionConfig();
  const [products, setProducts] = useState<RemoteProduct[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<RemoteProduct | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [priceDraft, setPriceDraft] = useState("0");
  const [priceError, setPriceError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const online = useOnline();
  const [apartando, setApartando] = useState(false);

  const reload = useCallback(() => {
    void listCachedProducts()
      .then((rows) => setProducts(rows.map(withAvailableStock)))
      .catch(() => setProducts([]));
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  const sellable = useMemo(() => products.filter((p) => p.sellable !== false && p.kind !== "combo"), [products]);
  const shown = useMemo(() => filterFashionProducts(sellable, query, "all", cfg.lowStockThreshold), [sellable, query, cfg.lowStockThreshold]);

  const inCart = useCallback(
    (productId: string, variantId?: string) =>
      lines.filter((l) => l.productId === productId && l.variantId === variantId).reduce((s, l) => s + l.qty, 0),
    [lines],
  );

  function choose(p: RemoteProduct) {
    setDone(null);
    setError(null);
    setOpen(p);
    setQty(1);
    setPriceDraft(String(p.price));
    setPriceError(null);
    const vs = (p.variants ?? []).filter((v) => v.stock > 0);
    const sizes = [...new Set(vs.map((v) => v.size))];
    const s = sizes.length === 1 ? sizes[0]! : null;
    setSize(s);
    const colors = [...new Set(vs.filter((v) => v.size === s).map((v) => v.color))];
    setColor(colors.length === 1 ? colors[0]! : null);
  }

  const openVariants = open?.variants ?? [];
  const hasVariants = openVariants.length > 0;
  const sizeOptions = [...new Set(openVariants.map((v) => v.size))];
  const colorOptions = [...new Set(openVariants.filter((v) => v.size === size).map((v) => v.color))];
  const chosen = open && hasVariants ? pickVariant(open, size, color) : null;
  const available = open ? (hasVariants ? (chosen ? chosen.stock - inCart(open.id, chosen.id) : 0) : open.stock - inCart(open.id)) : 0;
  const evaluatedPrice = open ? evaluateTilePriceDraft(priceDraft, open.price) : null;
  const parsedUnitPrice = evaluatedPrice && !evaluatedPrice.invalid ? Number(evaluatedPrice.effectiveDigits) : open?.price ?? 0;
  const canAdd = !!open && available >= qty && qty > 0 && (!hasVariants || !!chosen)
    && !evaluatedPrice?.invalid && parsedUnitPrice > 0 && parsedUnitPrice <= (open?.price ?? 0) && !priceError;

  function add() {
    if (!open || !canAdd) return;
    const variantId = chosen?.id;
    const unitPrice = parsedUnitPrice;
    const key = open.id + ":" + (variantId ?? "") + ":" + unitPrice;
    setLines((prev) => {
      const found = prev.find((l) => l.key === key);
      if (found) return prev.map((l) => (l.key === key ? { ...l, qty: l.qty + qty } : l));
      return [...prev, {
        key,
        productId: open.id,
        ...(variantId ? { variantId } : {}),
        name: open.name,
        label: chosen ? variantLabel(chosen) : "",
        qty,
        unitPrice,
        catalogPrice: open.price,
      }];
    });
    setOpen(null);
  }
  const total = lines.reduce((s, l) => addCop(s, mulCop(l.unitPrice, l.qty)), 0);
  const count = lines.reduce((s, l) => s + l.qty, 0);

  function checkout() {
    if (!lines.length) return;
    cartStore.replaceItems(lines.map((line) => ({
      productId: line.productId,
      ...(line.variantId ? { variantId: line.variantId } : {}),
      qty: line.qty,
      unitPrice: line.unitPrice,
    })));
    navigateOfflineAware(router, "/ventas/cobrar");
  }
  return (
    <div className="flex min-h-dvh flex-col bg-surface pb-40">
      <header className="sticky top-0 z-10 flex flex-col gap-2 border-b border-border bg-surface px-4 pb-3 pt-4">
        <div className="flex items-center gap-3">
          <Link href="/" aria-label="Cerrar" className="flex size-11 items-center justify-center rounded-full text-xl">
            ✕
          </Link>
          <h1 className="text-xl font-semibold">Vender</h1>
        </div>
        <HeroSearch value={query} onChange={setQuery} placeholder="Buscar camisa, SKU…" label="Buscar producto" />
      </header>

      {done ? (
        <p role="status" className="mx-4 mt-3 rounded-[var(--r-md)] bg-surface-2 p-3 text-sm font-semibold">
          {done}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 p-4 md:grid-cols-3 xl:grid-cols-5" aria-label="Productos">
        {shown.length === 0 ? (
          <p className="col-span-full text-sm text-ink-muted">{sellable.length === 0 ? "Aún no tienes productos." : `Nada con «${query.trim()}».`}</p>
        ) : (
          shown.map((p) => {
            const out = productStockStatus(p, cfg.lowStockThreshold) === "out";
            return (
              <button
                key={p.id}
                type="button"
                disabled={out}
                onClick={() => choose(p)}
                className="relative flex flex-col gap-1 rounded-[var(--r-md)] border border-border bg-surface p-2 text-left disabled:cursor-not-allowed"
                aria-label={`${p.name}${out ? ", agotado" : ""}`}
              >
                <ProductImageView secureUrl={primaryImageUrl(p.images)} alt="" className="aspect-[4/5] w-full" />
                <span className="line-clamp-2 text-sm font-semibold">{p.name}</span>
                <span className="text-sm tabular-nums">{formatCop(p.price)}</span>
                {out ? (
                  <span className="absolute inset-0 flex items-center justify-center rounded-[var(--r-md)] bg-surface/60 text-sm font-semibold">Agotado</span>
                ) : null}
              </button>
            );
          })
        )}
      </div>

      {open ? (
        <div role="dialog" aria-label={open.name} className="fixed inset-x-0 bottom-0 z-30 flex max-h-[85dvh] flex-col gap-3 overflow-y-auto rounded-t-2xl border-t border-border bg-surface p-4 shadow-lg md:inset-x-auto md:left-1/2 md:w-[min(48rem,100%)] md:-translate-x-1/2 md:border">
          <div className="flex gap-3">
            <ProductImageView secureUrl={primaryImageUrl(open.images)} alt={open.name} className="h-32 w-24 shrink-0" variant="detail" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-lg font-semibold">{open.name}</span>
              <span className="tabular-nums">{formatCop(open.price)}</span>
              <button type="button" className="mt-auto self-start text-sm text-ink-muted underline min-h-11" onClick={() => setOpen(null)}>
                Cerrar
              </button>
            </div>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Precio de esta venta (COP)
            <input
              inputMode="numeric"
              value={priceDraft}
              aria-invalid={priceError ? true : undefined}
              onChange={(event) => {
                const next = evaluateTilePriceDraft(event.target.value, open.price);
                setPriceDraft(next.draft);
                setPriceError(next.invalid ? next.priceError : Number(next.effectiveDigits) > open.price
                  ? "En esta tienda puedes aplicar descuentos, no aumentar el precio del catálogo."
                  : null);
              }}
              className="h-12 rounded-[var(--r-md)] border border-border bg-bg px-3 text-lg font-semibold tabular-nums"
              aria-label="Precio de venta de esta unidad"
            />
            <span className="text-xs font-normal text-ink-muted">Precio normal: {formatCop(open.price)}. El descuento solo afecta esta venta, no modifica el catálogo.</span>
            {priceError ? <span role="alert" className="text-xs text-danger">{priceError}</span> : null}
            {open.avgCost > 0 && parsedUnitPrice < open.avgCost ? <span role="status" className="text-xs text-warning">Este precio está por debajo del costo promedio ({formatCop(open.avgCost)}).</span> : null}
          </label>

          {hasVariants && sizeOptions.some((s) => s != null) ? (
            <div role="radiogroup" aria-label="Talla" className="flex flex-wrap items-center gap-2">
              <span className="w-14 text-sm text-ink-muted">Talla</span>
              {sizeOptions.map((s) => {
                const stock = openVariants.filter((v) => v.size === s).reduce((a, v) => a + v.stock, 0);
                return (
                  <button
                    key={s ?? "-"}
                    type="button"
                    role="radio"
                    aria-checked={size === s}
                    disabled={stock <= 0}
                    onClick={() => {
                      setSize(s);
                      const cs = [...new Set(openVariants.filter((v) => v.size === s && v.stock > 0).map((v) => v.color))];
                      setColor(cs.length === 1 ? cs[0]! : null);
                      setQty(1);
                    }}
                    className={`min-h-11 min-w-11 rounded-md border px-2 text-sm tabular-nums disabled:line-through disabled:opacity-50 ${size === s ? "border-ink bg-ink text-surface" : "border-border"}`}
                  >
                    {(s ?? "Única") + "·" + stock}
                  </button>
                );
              })}
            </div>
          ) : null}
          {hasVariants && colorOptions.some((c) => c != null) ? (
            <div role="radiogroup" aria-label="Color" className="flex flex-wrap items-center gap-2">
              <span className="w-14 text-sm text-ink-muted">Color</span>
              {colorOptions.map((c) => {
                const v = pickVariant(open, size, c);
                return (
                  <button
                    key={c ?? "-"}
                    type="button"
                    role="radio"
                    aria-checked={color === c}
                    disabled={!v || v.stock <= 0}
                    onClick={() => {
                      setColor(c);
                      setQty(1);
                    }}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-2 text-sm disabled:opacity-50 ${color === c ? "border-ink bg-ink text-surface" : "border-border"}`}
                  >
                    {c ? <ColorDot color={c} size="sm" /> : null}
                    {c ?? "Sin color"}
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="flex items-center gap-3">
            <span className="w-14 text-sm text-ink-muted">Cantidad</span>
            <button type="button" aria-label="Menos" className="size-11 rounded-md border border-border text-xl" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}>
              –
            </button>
            <span className="w-8 text-center tabular-nums" aria-live="polite">{qty}</span>
            <button type="button" aria-label="Más" className="size-11 rounded-md border border-border text-xl" disabled={qty >= available} onClick={() => setQty((q) => q + 1)}>
              +
            </button>
            {(!hasVariants || chosen) ? <span className="text-xs text-ink-muted">Disponible {Math.max(0, available)}</span> : null}
          </div>
          <Button onClick={add} disabled={!canAdd}>
            {hasVariants && !chosen ? "Elige talla y color" : "Agregar · " + formatCop(mulCop(parsedUnitPrice, qty))}
          </Button>
        </div>
      ) : null}

      {lines.length > 0 && !open ? (
        <div className="fixed inset-x-0 bottom-0 z-20 flex flex-col gap-2 border-t border-border bg-surface p-4 shadow-lg md:inset-x-auto md:left-1/2 md:w-[min(48rem,100%)] md:-translate-x-1/2 md:rounded-t-2xl md:border" aria-label="Carrito">
          <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-sm">
            {lines.map((l) => (
              <li key={l.key} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {l.qty} × {l.name}
                  {l.label ? ` (${l.label})` : ""}
                </span>
                <span className="flex items-center gap-2">
                  <span className="flex flex-col items-end tabular-nums">
                    {l.unitPrice < l.catalogPrice ? <span className="text-[11px] text-ink-muted line-through">{formatCop(mulCop(l.catalogPrice, l.qty))}</span> : null}
                    <span>{formatCop(mulCop(l.unitPrice, l.qty))}</span>
                  </span>
                  <button type="button" className="min-h-11 text-xs text-ink-muted underline" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}>
                    Quitar
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <div className="flex gap-2">
            <Button className="flex-1" onClick={checkout}>{"Continuar · " + count + " · " + formatCop(total)}</Button>
            {online ? (
              <Button variant="secondary" onClick={() => { setError(null); setApartando(true); }}>
                Apartar
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {apartando && lines.length > 0 ? (
        <LayawayCreateSheet
          lines={lines}
          total={total}
          onClose={() => setApartando(false)}
          onCreated={(l) => {
            setApartando(false);
            setLines([]);
            setDone(`Apartado ${l.number ?? ""} creado · Saldo ${formatCop(l.balance)}`);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
