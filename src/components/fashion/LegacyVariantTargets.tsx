"use client";

import { useEffect, useState } from "react";
import type { RemoteVariant } from "@/data/http/mappers";
import { listCachedProducts } from "@/data/pwa/catalog";
import { getPwaApi } from "@/data/pwa/api";
import { variantLabel } from "@/domain/inventory/fashion";

/**
 * B4 — a sale line sold BEFORE its product had sizes/colors, of a product that
 * has them now. Returning or voiding it needs the size/color the units go back to.
 */
export type LegacyCandidate = {
  /** Sale line id. */
  id: string;
  productId: string;
  productName: string;
  variantId?: string | null;
};

export type LegacyTargetLine = LegacyCandidate & { variants: RemoteVariant[] };

export const LEGACY_TARGET_PROMPT = "Esta venta es de antes de las tallas y colores. Elige a qué talla o color vuelven las unidades.";

/**
 * Active variants per product, from the catalog (server or this phone's copy).
 * Candy/ledger products have none, so the map stays empty there.
 */
export async function loadProductVariants(productIds: string[]): Promise<Map<string, RemoteVariant[]>> {
  const out = new Map<string, RemoteVariant[]>();
  if (productIds.length === 0) return out;
  const ids = [...new Set(productIds)];
  try {
    const products = await listCachedProducts();
    for (const p of products) {
      if (ids.includes(p.id) && (p.variants?.length ?? 0) > 0) out.set(p.id, p.variants ?? []);
    }
  } catch {
    // Fall through to the per-product read below.
  }
  // The cached list can be older than the product (variants added later): ask the server per product.
  if (typeof navigator === "undefined" || navigator.onLine) {
    await Promise.all(
      ids
        .filter((id) => !out.has(id))
        .map(async (id) => {
          try {
            const p = await getPwaApi().products.get(id);
            if ((p.variants?.length ?? 0) > 0) out.set(id, p.variants ?? []);
          } catch {
            // Unknown product: the server's 409 still decides.
          }
        }),
    );
  }
  return out;
}

/** Lines sold without a variant whose product has active variants now. */
export function legacyLinesOf(lines: LegacyCandidate[], variantsByProduct: Map<string, RemoteVariant[]>): LegacyTargetLine[] {
  return lines
    .filter((l) => !l.variantId && variantsByProduct.has(l.productId))
    .map((l) => ({ ...l, variants: variantsByProduct.get(l.productId) ?? [] }));
}

export function useProductVariants(productIds: string[]): Map<string, RemoteVariant[]> {
  const key = [...new Set(productIds)].sort().join(",");
  const [map, setMap] = useState<Map<string, RemoteVariant[]>>(new Map());
  useEffect(() => {
    let alive = true;
    void loadProductVariants(key ? key.split(",") : []).then((m) => alive && setMap(m));
    return () => {
      alive = false;
    };
  }, [key]);
  return map;
}

export function isLegacyLineError(e: unknown): boolean {
  return !!e && typeof e === "object" && "code" in e && (e as { code?: unknown }).code === "LEGACY_LINE_HAS_VARIANTS";
}

/** Per-line size/color choice (44 px targets, wraps on a phone). */
export function LegacyVariantTargets({
  lines,
  value,
  onChange,
}: {
  lines: LegacyTargetLine[];
  value: Record<string, string>;
  onChange: (lineId: string, variantId: string) => void;
}) {
  if (lines.length === 0) return null;
  return (
    <section data-testid="legacy-targets" className="flex flex-col gap-3 rounded-[var(--r-lg)] bg-warning-soft px-3 py-2.5">
      <p className="text-sm text-warning">{LEGACY_TARGET_PROMPT}</p>
      {lines.map((l) => (
        <div key={l.id} role="radiogroup" aria-label={"Talla y color para " + l.productName} className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink">{l.productName}</span>
          <div className="flex flex-wrap gap-2">
            {l.variants.map((v) => {
              const on = value[l.id] === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-variant={v.id}
                  onClick={() => onChange(l.id, v.id)}
                  className={"min-h-11 rounded-md border px-3 text-sm tabular-nums " + (on ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink")}
                >
                  {variantLabel(v)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
