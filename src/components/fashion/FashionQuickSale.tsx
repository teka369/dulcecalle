"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { listCachedProducts } from "@/data/pwa/catalog";
import { createSaleWithOfflineFallback } from "@/data/pwa/offline-sales";
import { primaryImageUrl } from "@/data/media/urls";
import { ProductImageView } from "@/components/product/ProductImageView";
import { formatCop, mulCop, addCop } from "@/domain/money";
import { payloadBoundRequestId, type PayloadBoundId } from "@/domain/requestId";
import { errorText } from "@/domain/ux/user-message";
import type { PayMethod } from "@/domain/types";
import {
  filterFashionProducts,
  pickVariant,
  productStockStatus,
  swatchFor,
  variantLabel,
} from "@/domain/inventory/fashion";
import { HeroSearch } from "@/components/ui/HeroSearch";
import { Button } from "@/components/ui/Button";
import { syncStore } from "@/store/syncStore";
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
};

const METHODS: Array<{ id: PayMethod; label: string }> = [
  { id: "Efectivo", label: "Efectivo" },
  { id: "Nequi", label: "Nequi" },
  { id: "Transferencia", label: "Transferencia" },
];

/**
 * B4 §6.2 — fast sale per variant (fashion): search → image → size/color → qty →
 * method → confirm. Always a paid sale (no fiado in fashion; the server guards it
 * too). Atomic on the server; the requestId is bound to the payload, so a retry of
 * the same cart never sells twice. Offline it is saved as Pendiente like any sale.
 * B5: what it offers is the AVAILABLE stock (stock − units in active apartados), and
 * «Apartar» (online only) turns the cart into an apartado with an abono inicial.
 */
export function FashionQuickSale() {
  const cfg = useFashionConfig();
  const [products, setProducts] = useState<RemoteProduct[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<RemoteProduct | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [lines, setLines] = useState<Line[]>([]);
  const [method, setMethod] = useState<PayMethod>("Efectivo");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const requestIdRef = useRef<PayloadBoundId>(null);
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
  const canAdd = !!open && available >= qty && qty > 0 && (!hasVariants || !!chosen);

  function add() {
    if (!open || !canAdd) return;
    const variantId = chosen?.id;
    const key = `${open.id}:${variantId ?? ""}`;
    setLines((prev) => {
      const found = prev.find((l) => l.key === key);
      if (found) return prev.map((l) => (l.key === key ? { ...l, qty: l.qty + qty } : l));
      return [...prev, { key, productId: open.id, ...(variantId ? { variantId } : {}), name: open.name, label: chosen ? variantLabel(chosen) : "", qty, unitPrice: open.price }];
    });
    setOpen(null);
  }

  const total = lines.reduce((s, l) => addCop(s, mulCop(l.unitPrice, l.qty)), 0);
  const count = lines.reduce((s, l) => s + l.qty, 0);

  async function confirm() {
    if (busy || lines.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const request = {
        lines: lines.map((l) => ({ productId: l.productId, ...(l.variantId ? { variantId: l.variantId } : {}), qty: l.qty, unitPrice: l.unitPrice })),
        paymentKind: "paid" as const,
        amountReceived: total,
        method,
      };
      requestIdRef.current = payloadBoundRequestId(requestIdRef.current, JSON.stringify(request));
      const result = await createSaleWithOfflineFallback(request, requestIdRef.current.id);
      requestIdRef.current = null;
      setDone(
        result.mode === "online"
          ? `Venta registrada${result.sale.number ? ` · ${result.sale.number}` : ""} · ${formatCop(total)}`
          : `Venta guardada aquí (Pendiente) · ${formatCop(total)}`,
      );
      if (result.mode === "offline") void syncStore.refresh();
      setLines([]);
      setConfirming(false);
      reload();
    } catch (e) {
      // e.g. «Camisa lino (M · Crudo) ya no tiene stock suficiente. Quedó 0.» — the cart stays; «Quitar» on that line.
      setError(errorText(e, "No se pudo registrar la venta."));
      reload();
    } finally {
      setBusy(false);
    }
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
                    {c ? <span aria-hidden className="inline-block size-4 rounded-full border border-border" style={{ background: swatchFor(c) }} /> : null}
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
            {hasVariants && !chosen ? "Elige talla y color" : `Agregar · ${formatCop(mulCop(open.price, qty))}`}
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
                  <span className="tabular-nums">{formatCop(mulCop(l.unitPrice, l.qty))}</span>
                  <button type="button" className="min-h-11 text-xs text-ink-muted underline" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}>
                    Quitar
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {confirming ? (
            <div role="radiogroup" aria-label="Medio de pago" className="flex flex-wrap gap-2">
              {METHODS.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id)} className={`min-h-11 rounded-full border px-3 text-sm ${method === m.id ? "border-ink bg-ink text-surface" : "border-border"}`}>
                  {m.label}
                </button>
              ))}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          {confirming ? (
            <Button onClick={() => void confirm()} disabled={busy}>
              {busy ? "Registrando…" : `Confirmar · ${formatCop(total)} · ${method}`}
            </Button>
          ) : (
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => setConfirming(true)}>{`Cobrar · ${count} · ${formatCop(total)}`}</Button>
              {online ? (
                <Button variant="secondary" onClick={() => { setError(null); setApartando(true); }}>
                  Apartar
                </Button>
              ) : null}
            </div>
          )}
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
