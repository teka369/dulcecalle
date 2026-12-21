"use client";

import type { RemoteProduct } from "@/data/http/mappers";
import { primaryImageUrl } from "@/data/media/urls";
import { ProductImageView } from "@/components/product/ProductImageView";
import { formatCop } from "@/domain/money";
import { customerSizes, customerStatus } from "@/domain/inventory/catalog";
import { initials } from "@/domain/inventory/fashion";
import { CustomerSizeList } from "./CustomerSizeList";

/**
 * B4.2 §4 — customer card: the photo is the hero (4:5, cover); a bottom panel over a
 * dark gradient (≥ 0.65 black where text starts) with name (2 lines), price and up to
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
    <div className="relative">
    <button
      type="button"
      onClick={onOpen}
      data-testid="customer-card"
      data-status={status}
      aria-label={`${product.name}, ${formatCop(product.price)}${status === "out" ? ", agotado" : ""}`}
      title={product.name}
      className="group relative block aspect-[4/5] w-full overflow-hidden rounded-[14px] bg-surface-2 text-left transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cta)]"
    >
      <ProductImageView
        secureUrl={primaryImageUrl(product.images)}
        alt=""
        variant="card"
        placeholderText={initials(product.name)}
        className="absolute inset-0 h-full w-full rounded-none border-0 [&_img]:h-full [&_img]:w-full [&_img]:object-cover"
      />
      {status === "out" ? <span aria-hidden className="absolute inset-0 bg-black/40" /> : null}
      {status !== "ok" ? (
        <span className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-xs font-semibold ${status === "out" ? "bg-danger text-white" : "bg-warning text-ink"}`} data-testid="customer-status">
          {status === "out" ? "Agotado" : "⚠ Últimas"}
        </span>
      ) : null}
      <span className="absolute inset-x-0 bottom-0 top-[20%] bg-[linear-gradient(to_bottom,transparent,rgba(0,0,0,.65)_35%,rgba(0,0,0,.72))]" aria-hidden />
      <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-2 text-white [text-shadow:0_1px_2px_rgba(0,0,0,.6)]">
        <span className="line-clamp-2 shrink-0 text-sm font-semibold leading-tight">{product.name}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{formatCop(product.price)}</span>
        {status === "out" ? <span className="text-xs">Agotado</span> : <CustomerSizeList sizes={sizes.shown} variant="short" max={4} />}
      </span>
    </button>
    {onShare ? (
      <button
        type="button"
        onClick={onShare}
        aria-label={`Compartir ${product.name}`}
        data-testid="card-share"
        className="absolute left-1 top-1 flex size-11 items-center justify-center rounded-full bg-black/45 text-lg text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cta)]"
      >
        <span aria-hidden>↗</span>
      </button>
    ) : null}
    </div>
  );
}
