"use client";

import { useEffect, useMemo, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { getPwaAuthSession } from "@/data/http/session";
import { availableSizesOf, catalogViewKey, categoriesOf, filterCustomerProducts } from "@/domain/inventory/catalog";
import { filterFashionProducts, type FashionFilter } from "@/domain/inventory/fashion";
import { useHydrated, useOnline } from "@/components/shell/use-online";
import { FashionProductCard } from "./FashionProductCard";
import { useFashionConfig } from "./use-fashion-config";
import { CatalogViewToggle } from "./catalog/CatalogViewToggle";
import { CustomerCatalogCard } from "./catalog/CustomerCatalogCard";
import { CustomerDetail } from "./catalog/CustomerDetail";
import { useShareProduct } from "./catalog/use-share-product";

const FILTERS: Array<{ id: FashionFilter; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "low", label: "Stock bajo" },
  { id: "out", label: "Agotados" },
];

const CHIP = "min-h-11 rounded-full border px-3 text-sm";
const chipOn = (on: boolean) => `${CHIP} ${on ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"}`;

/**
 * B4 §6.1 / B4.2 §3 — visual inventory. Admin grid (chips «39 - 4», editable) or, with the
 * «Vista cliente» switch, the photo-first customer grid (available units only).
 * The switch is remembered per device and business; it needs a connection.
 */
export function FashionInventory({ products, query, onClearQuery, onChanged }: { products: RemoteProduct[]; query: string; onClearQuery: () => void; onChanged?: () => void }) {
  const cfg = useFashionConfig();
  const online = useOnline();
  const hydrated = useHydrated();
  const [filter, setFilter] = useState<FashionFilter>("all");
  const [customerView, setCustomerView] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const share = useShareProduct(cfg.sizePresets);
  useEffect(() => {
    if (!hydrated) return;
    try {
      setCustomerView(localStorage.getItem(catalogViewKey(getPwaAuthSession().businessId)) === "1");
    } catch {
      /* storage unavailable: admin view */
    }
  }, [hydrated]);
  function changeView(v: boolean) {
    setCustomerView(v);
    setDetailId(null);
    try {
      localStorage.setItem(catalogViewKey(getPwaAuthSession().businessId), v ? "1" : "0");
    } catch {
      /* not remembered */
    }
  }
  const sellable = useMemo(() => products.filter((p) => p.kind !== "combo" && p.sellable !== false), [products]);
  const shown = useMemo(
    () => filterFashionProducts(sellable, query, filter, cfg.lowStockThreshold),
    [sellable, query, filter, cfg.lowStockThreshold],
  );
  const categories = useMemo(() => categoriesOf(sellable), [sellable]);
  const sizes = useMemo(() => availableSizesOf(sellable, cfg.sizePresets), [sellable, cfg.sizePresets]);
  const customerShown = useMemo(
    () => filterCustomerProducts(sellable, { query, category, size }, cfg.sizePresets),
    [sellable, query, category, size, cfg.sizePresets],
  );
  // Offline: the customer view needs the server's reservations, so it falls back to admin.
  const showCustomer = customerView && online;
  const detail = detailId ? (sellable.find((p) => p.id === detailId) ?? null) : null;
  const clear = () => {
    setFilter("all");
    setCategory(null);
    setSize(null);
    onClearQuery();
  };
  return (
    <section className="flex flex-col gap-3" aria-label={showCustomer ? "Catálogo para clientes" : "Inventario visual"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {showCustomer ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtros del catálogo">
            <button type="button" aria-pressed={category === null} onClick={() => setCategory(null)} className={chipOn(category === null)}>
              Todas
            </button>
            {categories.map((c) => (
              <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)} className={chipOn(category === c)}>
                {c}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtros">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={chipOn(filter === f.id)}>
                {f.label}
              </button>
            ))}
            <span className="text-xs text-ink-muted">Bajo = {cfg.lowStockThreshold} o menos por talla</span>
          </div>
        )}
        <CatalogViewToggle value={showCustomer} onChange={changeView} online={online} />
      </div>
      {showCustomer && sizes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Talla">
          {sizes.map((s) => (
            <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(size === s ? null : s)} className={chipOn(size === s)}>
              {s}
            </button>
          ))}
        </div>
      ) : null}
      {showCustomer && share.message ? (
        <p role="status" className={`text-sm ${share.error ? "text-danger" : "text-ink-muted"}`} data-testid="catalog-share-message">
          {share.message}
        </p>
      ) : null}
      {(showCustomer ? customerShown : shown).length === 0 ? (
        <div className="flex flex-col items-start gap-2 py-6 text-sm text-ink-muted">
          <span>{query.trim() ? `Nada con «${query.trim()}».` : showCustomer ? "No hay productos para mostrar." : "No hay productos con este filtro."}</span>
          <button type="button" className="min-h-11 text-sm font-semibold text-ink underline" onClick={clear}>
            Limpiar filtros
          </button>
        </div>
      ) : showCustomer ? (
        <div className="@container flex flex-col gap-2">
        <p className="text-xs leading-4 text-ink-muted" data-testid="customer-legend">Talla · cantidad disponible</p>
        <div className="grid w-full grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-4 @4xl:gap-4 @6xl:grid-cols-5" data-testid="customer-grid">
          {customerShown.map((p) => (
            <CustomerCatalogCard
              key={p.id}
              product={p}
              threshold={cfg.lowStockThreshold}
              presets={cfg.sizePresets}
              onOpen={() => setDetailId(p.id)}
              onShare={() => void share.share(p)}
            />
          ))}
        </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5 xl:gap-3">
          {shown.map((p) => (
            <FashionProductCard key={p.id} product={p} threshold={cfg.lowStockThreshold} presets={cfg.sizePresets} href={`/inventario/${p.id}`} onChanged={onChanged} />
          ))}
        </div>
      )}
      {detail ? <CustomerDetail product={detail} threshold={cfg.lowStockThreshold} presets={cfg.sizePresets} onClose={() => setDetailId(null)} /> : null}
    </section>
  );
}
