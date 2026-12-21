"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { ProductImageView } from "@/components/product/ProductImageView";
import { sortImages } from "@/data/media/urls";
import { formatCop } from "@/domain/money";
import { customerSizes, customerStatus } from "@/domain/inventory/catalog";
import { initials } from "@/domain/inventory/fashion";
import { CustomerSizeList } from "./CustomerSizeList";
import { ShareCardButton } from "./ShareCardButton";

/**
 * B4.2 §4.4 — customer detail: bottom sheet on mobile, 480 px side panel on desktop.
 * Photo 4:5 (up to 3 photos), full name, price, long list of AVAILABLE sizes,
 * «Ver tallas agotadas» and «Compartir». No cost, physical stock, apartados or SKU.
 */
export function CustomerDetail({
  product,
  threshold,
  presets,
  onClose,
}: {
  product: RemoteProduct;
  threshold: number;
  presets: Record<string, string[]>;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [photo, setPhoto] = useState(0);
  const sizes = customerSizes(product, presets);
  const status = customerStatus(product, threshold);
  const photos = sortImages(product.images ?? []).slice(0, 3);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:justify-end">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-ink/40" onClick={onClose} tabIndex={-1} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="customer-detail"
        className="relative flex max-h-[92dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-[28px] bg-bg p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:max-h-none md:h-full md:max-w-[480px] md:rounded-none"
      >
        <div className="flex justify-end">
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar" className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-xl text-ink">
            ✕
          </button>
        </div>
        <div className="relative mx-auto w-full max-w-[320px] md:max-w-none">
          <ProductImageView
            secureUrl={photos[photo]?.secureUrl ?? null}
            alt={product.name}
            variant="detail"
            placeholderText={initials(product.name)}
            className="aspect-[4/5] w-full rounded-[14px] [&_img]:h-full [&_img]:w-full [&_img]:object-cover"
          />
          {status === "out" ? <span className="absolute inset-0 rounded-[14px] bg-black/40" aria-hidden /> : null}
          {status !== "ok" ? (
            <span className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-xs font-semibold ${status === "out" ? "bg-danger text-white" : "bg-warning text-ink"}`}>
              {status === "out" ? "Agotado" : "⚠ Últimas"}
            </span>
          ) : null}
        </div>
        {photos.length > 1 ? (
          <div className="flex justify-center gap-2" role="group" aria-label="Fotos">
            {photos.map((_, i) => (
              <button key={i} type="button" aria-label={`Foto ${i + 1}`} aria-pressed={photo === i} onClick={() => setPhoto(i)} className="flex size-11 items-center justify-center">
                <span className={`size-2.5 rounded-full ${photo === i ? "bg-ink" : "bg-border"}`} />
              </button>
            ))}
          </div>
        ) : null}
        <h2 id={titleId} className="text-lg font-semibold text-ink" title={product.name}>
          {product.name}
        </h2>
        <p className="text-lg font-semibold tabular-nums text-ink">{formatCop(product.price)}</p>
        <section className="flex flex-col gap-1" aria-label="Tallas disponibles">
          <h3 className="text-sm font-semibold text-ink">Tallas disponibles</h3>
          {sizes.shown.length === 0 ? <p className="text-sm text-ink-muted">Agotado</p> : null}
          <CustomerSizeList sizes={sizes.shown} soldOut={sizes.soldOut} variant="long" showSoldOutToggle />
        </section>
        <ShareCardButton product={product} presets={presets} />
      </div>
    </div>
  );
}
