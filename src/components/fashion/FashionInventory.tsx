"use client";

import { useMemo, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { filterFashionProducts, type FashionFilter } from "@/domain/inventory/fashion";
import { FashionProductCard } from "./FashionProductCard";
import { useFashionConfig } from "./use-fashion-config";

const FILTERS: Array<{ id: FashionFilter; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "low", label: "Stock bajo" },
  { id: "out", label: "Agotados" },
];

/** B4 §6.1 — visual inventory grid (2 col at 360, 3 at 768, 4–5 at 1024). Search comes from the page hero. */
export function FashionInventory({ products, query, onClearQuery }: { products: RemoteProduct[]; query: string; onClearQuery: () => void }) {
  const cfg = useFashionConfig();
  const [filter, setFilter] = useState<FashionFilter>("all");
  const shown = useMemo(
    () => filterFashionProducts(products.filter((p) => p.kind !== "combo" && p.sellable !== false), query, filter, cfg.lowStockThreshold),
    [products, query, filter, cfg.lowStockThreshold],
  );
  return (
    <section className="flex flex-col gap-3" aria-label="Inventario visual">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtros">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`min-h-11 rounded-full border px-3 text-sm ${filter === f.id ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"}`}
          >
            {f.label}
          </button>
        ))}
        <span className="text-xs text-ink-muted">Bajo = {cfg.lowStockThreshold} o menos por talla</span>
      </div>
      {shown.length === 0 ? (
        <div className="flex flex-col items-start gap-2 py-6 text-sm text-ink-muted">
          <span>{query.trim() ? `Nada con «${query.trim()}».` : "No hay productos con este filtro."}</span>
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-ink underline"
            onClick={() => {
              setFilter("all");
              onClearQuery();
            }}
          >
            Limpiar filtros
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-5">
          {shown.map((p) => (
            <FashionProductCard key={p.id} product={p} threshold={cfg.lowStockThreshold} presets={cfg.sizePresets} href={`/inventario/${p.id}`} />
          ))}
        </div>
      )}
    </section>
  );
}
