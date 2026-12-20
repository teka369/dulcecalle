"use client";

import type { RemoteProduct } from "@/data/http/mappers";
import { Button } from "@/components/ui/Button";
import { useShareProduct } from "./use-share-product";

/** B4.2 §5 — «Compartir» (44 px, icon + text) in the customer detail. */
export function ShareCardButton({ product, presets }: { product: RemoteProduct; presets: Record<string, string[]> }) {
  const s = useShareProduct(presets);
  return (
    <div className="flex flex-col gap-1.5">
      <Button onClick={() => void s.share(product)} disabled={s.busy} data-testid="share-button" aria-busy={s.busy}>
        {s.busy ? "Preparando imagen…" : "↗ Compartir"}
      </Button>
      <p role="status" aria-live="polite" className={`text-sm ${s.error ? "text-danger" : "text-ink-muted"}`} data-testid="share-message">
        {s.message}
        {s.error && s.message !== null && s.online ? (
          <button type="button" className="ml-2 min-h-11 underline" onClick={() => void s.share(product)}>
            Reintentar
          </button>
        ) : null}
      </p>
    </div>
  );
}
