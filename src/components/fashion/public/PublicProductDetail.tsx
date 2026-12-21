"use client";

import { useEffect, useRef, useState } from "react";
import type { PublicCatalogProduct } from "@/data/http/public-catalog";
import { formatCop } from "@/domain/money";
import { initials } from "@/domain/inventory/fashion";
import { customerSizes, sizeGroups } from "@/domain/inventory/catalog";
import { ProductImageView } from "@/components/product/ProductImageView";
import { ColorDot } from "@/components/fashion/ColorDot";
import { toFashionShape } from "./PublicProductCard";

export function PublicProductDetail({
  product,
  availability,
  onClose,
}: {
  product: PublicCatalogProduct;
  availability: string;
  onClose: () => void;
}) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const shape = toFashionShape(product);
  const { shown } = customerSizes(shape);
  const groups = sizeGroups(shape);
  const images = product.images;

  useEffect(() => {
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
      data-testid="public-product-detail"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 md:items-center md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-surface md:max-w-3xl md:rounded-[var(--r-lg)] xl:max-w-4xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-2">
          <span aria-hidden className="mx-auto h-1.5 w-10 rounded-full bg-border-strong md:hidden" />
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Cerrar detalle"
            onClick={onClose}
            className="ml-auto inline-flex size-11 items-center justify-center rounded-full text-lg font-semibold text-ink hover:bg-surface-2"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-12 md:gap-6 md:p-6">
          <div className="flex flex-col gap-2 md:col-span-5">
            {images.length > 0 ? (
              <>
                <div
                  className="flex snap-x snap-mandatory overflow-x-auto rounded-[var(--r-lg)]"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    if (el.clientWidth > 0) {
                      setActiveIdx(Math.round(el.scrollLeft / el.clientWidth));
                    }
                  }}
                >
                  {images.map((img, i) => (
                    <div key={img.url + i} className="aspect-[4/5] w-full shrink-0 snap-center">
                      <ProductImageView
                        secureUrl={img.url}
                        alt={product.name}
                        variant="detail"
                        eager={i === 0}
                        placeholderText={initials(product.name)}
                        className="h-full w-full"
                      />
                    </div>
                  ))}
                </div>
                {images.length > 1 ? (
                  <div className="flex justify-center gap-1.5" aria-hidden>
                    {images.map((_, i) => (
                      <span
                        key={i}
                        className={`size-2 rounded-full ${i === activeIdx ? "bg-ink" : "bg-border-strong"}`}
                      />
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="aspect-[4/5] w-full">
                <ProductImageView
                  secureUrl={null}
                  alt={product.name}
                  placeholderText={initials(product.name)}
                  className="h-full w-full"
                />
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 md:col-span-7">
            <div>
              <h2 className="text-xl font-semibold text-ink">{product.name}</h2>
              <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{formatCop(product.price)}</p>
            </div>

            {product.description ? (
              <p className="text-sm leading-relaxed text-ink-muted">{product.description}</p>
            ) : null}

            {shown.length > 0 ? (
              <div className="flex flex-col gap-2.5 pt-1">
                {shown.map((s) => {
                  const g = groups.find((x) => x.size === s.size);
                  const colorItems = (g?.variants ?? []).filter((v) => v.stock > 0 && v.color);
                  return (
                    <div key={s.size} className="rounded-[var(--r-md)] border border-border bg-surface-2/60 px-3 py-2">
                      <p className="text-sm font-semibold text-ink">{s.long}</p>
                      {colorItems.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-3 text-sm text-ink-muted">
                          {colorItems.map((v, idx) => (
                            <span key={`${v.color}-${idx}`} className="inline-flex items-center gap-1.5">
                              <ColorDot color={v.color} size="md" />
                              {v.color} {v.stock}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : product.available > 0 ? (
              <p className="text-sm font-medium text-ok">{product.available} disponibles</p>
            ) : (
              <p className="text-sm font-semibold text-danger">Agotado por ahora</p>
            )}

            <p className="mt-auto pt-3 text-xs text-ink-muted">
              {availability}. Puede cambiar.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
