"use client";

import type { RemoteProduct } from "@/data/http/mappers";
import { primaryImageUrl } from "@/data/media/urls";
import { ProductImageView } from "@/components/product/ProductImageView";
import { formatCop } from "@/domain/money";
import { customerSizes, customerStatus } from "@/domain/inventory/catalog";
import { initials } from "@/domain/inventory/fashion";
import { CustomerSizeList } from "./CustomerSizeList";

/**
 * Customer card (VENTIKA-DISENO §3.1): the photo stays 100 % clean (4:5, cover) and the
 * text lives in a body BELOW it — nothing covers or darkens the product. Only a status badge
 * (top right) and the share button (top left) sit on the photo. Name (2 lines), price and up to
 * 4 size chips (+N). Only AVAILABLE units; no cost, physical stock, apartados or SKU.
 */
export function CustomerCatalogCard({
  product,
  threshold,
  presets,
  onOpen,
  onShare,
}: {
  product: RemoteProduct;
  threshold: number;
  presets: Record<string, string[]>;
  onOpen: () => void;
  /** «Compartir» from the card (same flow as the detail). */
  onShare?: () => void;
}) {
  const sizes = customerSizes(product, presets);
  const status = customerStatus(product, threshold);
  return (
    <div className="@container relative overflow-hidden rounded-[14px] border border-border bg-surface shadow-[var(--shadow-sm)] transition-shadow hover:shadow-[var(--shadow-md)] focus-within:ring-2 focus-within:ring-[var(--cta)]">
      <button
        type="button"
        onClick={onOpen}
        data-testid="customer-card"
        data-status={status}
        aria-label={`${product.name}, ${formatCop(product.price)}${status === "out" ? ", agotado" : ""}`}
        title={product.name}
        className="group block w-full text-left focus-visible:outline-none"
      >
        <span className="relative block aspect-[4/5] w-full bg-surface-2">
          <ProductImageView
            secureUrl={primaryImageUrl(product.images)}
            alt=""
            variant="card"
            placeholderText={initials(product.name)}
            className={`absolute inset-0 h-full w-full rounded-none border-0 [&_img]:h-full [&_img]:w-full [&_img]:object-cover ${status === "out" ? "saturate-50" : ""}`}
          />
          {status !== "ok" ? (
            <span
              className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-xs font-semibold leading-4 ${
                status === "out"
                  ? "bg-danger text-white"
                  : "border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-warning-soft text-warning"
              }`}
              data-testid="customer-status"
            >
              {status === "out" ? "Agotado" : "⚠ Últimas"}
            </span>
          ) : null}
        </span>
        <span className="flex flex-col gap-1.5 p-3">
          <span className="line-clamp-2 min-h-10 text-sm font-semibold leading-5 text-ink">{product.name}</span>
          <span className="text-base font-bold leading-[22px] tabular-nums text-ink">{formatCop(product.price)}</span>
          {status === "out" ? <span className="text-xs text-ink-muted">Agotado</span> : <CustomerSizeList sizes={sizes.shown} variant="short" max={4} />}
        </span>
      </button>
      {onShare ? (
        <button
          type="button"
          onClick={onShare}
          aria-label={`Compartir ${product.name}`}
          data-testid="card-share"
          className="absolute left-2 top-2 flex size-9 items-center justify-center rounded-full border border-border bg-surface/90 text-lg text-ink before:absolute before:-inset-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cta)]"
        >
          <span aria-hidden>↗</span>
        </button>
      ) : null}
    </div>
  );
}
