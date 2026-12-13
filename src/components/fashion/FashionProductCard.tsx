"use client";

import Link from "next/link";
import type { RemoteProduct } from "@/data/http/mappers";
import { primaryImageUrl } from "@/data/media/urls";
import { ProductImageView } from "@/components/product/ProductImageView";
import { formatCop } from "@/domain/money";
import { colorsOf, productStockStatus, sizeChips, swatchFor } from "@/domain/inventory/fashion";
import { withAvailableStock } from "@/domain/layaway";

const CHIP: Record<"available" | "low" | "out", string> = {
  available: "border-border bg-surface-2 text-ink",
  low: "border-warning text-ink",
  out: "border-dashed border-border text-ink-muted line-through",
};

/** B4 §6.1 — grid card: image 4:5 + StockBadge, name, price, size chips «M·1», color dots, total. */
export function FashionProductCard({
  product,
  threshold,
  presets,
  href,
}: {
  product: RemoteProduct;
  threshold: number;
  presets: Record<string, string[]>;
  href: string;
}) {
  // B5: badges and chips show what is AVAILABLE (units in active apartados are held).
  const view = withAvailableStock(product);
  const reserved = product.reserved ?? 0;
  const status = productStockStatus(view, threshold);
  const chips = sizeChips(view, threshold, presets);
  const colors = colorsOf(product);
  return (
    <Link
      href={href}
      className="flex flex-col gap-1.5 rounded-[var(--r-md)] border border-border bg-surface p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      data-testid="fashion-card"
    >
      <div className="relative">
        <ProductImageView secureUrl={primaryImageUrl(product.images)} alt={product.name} variant="card" className="aspect-[4/5] w-full" />
        {status !== "ok" ? (
          <span
            className={`absolute right-1.5 top-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${status === "out" ? "bg-danger text-white" : "bg-warning text-ink"}`}
          >
            {status === "out" ? "✕ Agotado" : "⚠ Bajo"}
          </span>
        ) : null}
      </div>
      <span className="line-clamp-2 text-sm font-semibold text-ink">{product.name}</span>
      <span className="text-sm tabular-nums text-ink">{formatCop(product.price)}</span>
      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-1" aria-label="Tallas">
          {chips.map((c) => (
            <span key={c.size} className={`rounded-md border px-1.5 py-0.5 text-xs tabular-nums ${CHIP[c.state]}`}>
              {c.state === "low" ? "⚠ " : ""}
              {c.label}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
        <span className="flex items-center gap-1">
          {colors.map((c) => (
            <span key={c} title={c} aria-label={c} className="inline-block size-3 rounded-full border border-border" style={{ background: swatchFor(c) }} />
          ))}
        </span>
        <span className="tabular-nums">
          {reserved > 0 ? `Disponible ${view.stock} · ${reserved} apartada${reserved === 1 ? "" : "s"}` : `Total ${product.stock}`}
        </span>
      </div>
    </Link>
  );
}
