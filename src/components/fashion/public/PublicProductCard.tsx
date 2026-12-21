"use client";

import type { PublicCatalogProduct } from "@/data/http/public-catalog";
import { formatCop } from "@/domain/money";
import { DEFAULT_LOW_STOCK_THRESHOLD, initials, type FashionProduct } from "@/domain/inventory/fashion";
import { capChips, customerSizes, customerStatus } from "@/domain/inventory/catalog";
import { ProductImageView } from "@/components/product/ProductImageView";

export function toFashionShape(p: PublicCatalogProduct): FashionProduct & { category: string } {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    price: p.price,
    stock: p.available,
    variants: p.variants.map((v, i) => ({
      id: `${p.id}-${i}`,
      size: v.size,
      color: v.color,
      stock: v.available,
    })),
  };
}

export function primaryPublicImage(images: PublicCatalogProduct["images"]): string | null {
  if (!images.length) return null;
  const primary = images.find((i) => i.isPrimary) ?? images[0];
  return primary?.url ?? null;
}

export function PublicProductCard({
  product,
  onSelect,
}: {
  product: PublicCatalogProduct;
  onSelect: (p: PublicCatalogProduct, trigger: HTMLButtonElement | null) => void;
}) {
  const shape = toFashionShape(product);
  const status = customerStatus(shape, DEFAULT_LOW_STOCK_THRESHOLD);
  const { shown } = customerSizes(shape);
  const { visible, more } = capChips(shown, 4);
  const photo = primaryPublicImage(product.images);
  const soldOut = status === "out";

  return (
    <button
      type="button"
      data-testid="public-product-card"
      onClick={(e) => onSelect(product, e.currentTarget)}
      className="group flex flex-col overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]"
    >
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-surface-2">
        <ProductImageView
          secureUrl={photo}
          alt={product.name}
          variant="card"
          placeholderText={initials(product.name)}
          className={`h-full w-full rounded-none border-0 ${soldOut ? "saturate-50" : ""}`}
        />
        {soldOut ? (
          <span className="absolute right-2 top-2 rounded-full bg-danger px-2.5 py-0.5 text-xs font-semibold text-white">
            Agotado
          </span>
        ) : status === "low" ? (
          <span className="absolute right-2 top-2 rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
            Últimas
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <p className="line-clamp-2 text-sm font-semibold leading-5 text-ink">{product.name}</p>
        <p className="text-base font-bold leading-6 tabular-nums text-ink">{formatCop(product.price)}</p>
        {!soldOut && visible.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {visible.map((s) => (
              <span
                key={s.size}
                aria-label={s.ariaLabel}
                className="inline-flex items-center rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink"
              >
                {s.short}
              </span>
            ))}
            {more > 0 ? (
              <span className="inline-flex items-center rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink-muted">
                +{more}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </button>
  );
}
