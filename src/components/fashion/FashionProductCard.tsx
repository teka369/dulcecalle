"use client";

import Link from "next/link";
import type { RemoteProduct } from "@/data/http/mappers";
import { primaryImageUrl } from "@/data/media/urls";
import { ProductImageView } from "@/components/product/ProductImageView";
import { formatCop } from "@/domain/money";
import { colorsOf, productStockStatus, swatchFor } from "@/domain/inventory/fashion";
import { AdminSizeChips } from "./AdminSizeChips";
import { withAvailableStock } from "@/domain/layaway";


/**
 * B4 §6.1 / B4.2 §2 — admin grid card: image 4:5 + StockBadge, name, price, size chips
 * «39 - 4 (1 apartado)» editable inline, color dots, total. The image and name open the
 * product; the chips are buttons (so the card is no longer one big link).
 */
export function FashionProductCard({
  product,
  threshold,
  presets,
  href,
  onChanged,
}: {
  product: RemoteProduct;
  threshold: number;
  presets: Record<string, string[]>;
  href: string;
  onChanged?: () => void;
}) {
  // B5: badges and chips show what is AVAILABLE (units in active apartados are held).
  const view = withAvailableStock(product);
  const reserved = product.reserved ?? 0;
  const status = productStockStatus(view, threshold);
  const colors = colorsOf(product);
  return (
    <div className="flex flex-col gap-1.5 rounded-[var(--r-md)] border border-border bg-surface p-2.5 shadow-[var(--shadow-sm)]" data-testid="fashion-card">
      <Link href={href} className="flex flex-col gap-1.5 rounded-[var(--r-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <div className="relative">
        <ProductImageView secureUrl={primaryImageUrl(product.images)} alt={product.name} variant="card" className="aspect-[4/5] w-full" />
        {status !== "ok" ? (
          <span
            className={`absolute right-1.5 top-1.5 rounded-full px-2 py-0.5 text-xs font-semibold leading-4 ${status === "out" ? "bg-danger text-white" : "border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-warning-soft text-warning"}`}
          >
            {status === "out" ? "✕ Agotado" : "⚠ Bajo"}
          </span>
        ) : null}
      </div>
      <span className="line-clamp-2 text-sm font-semibold text-ink">{product.name}</span>
      <span className="text-sm font-semibold tabular-nums text-ink">{formatCop(product.price)}</span>
      </Link>
      <AdminSizeChips product={product} threshold={threshold} presets={presets} onChanged={onChanged} />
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
    </div>
  );
}
