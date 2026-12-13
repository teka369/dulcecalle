"use client";

import type { RemoteVariant } from "@/data/http/mappers";
import { variantLabel } from "@/domain/inventory/fashion";

/** B4 — choose the size/color a surtir or ajuste applies to (required when the product has variants). */
export function VariantPicker({
  variants,
  value,
  onChange,
  disableEmpty = false,
}: {
  variants: RemoteVariant[];
  value: string | null;
  onChange: (id: string) => void;
  disableEmpty?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Talla y color" className="flex flex-col gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Talla y color</span>
      <div className="flex flex-wrap gap-2">
        {variants.map((v) => {
          const off = disableEmpty && v.stock <= 0;
          return (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={value === v.id}
              disabled={off}
              onClick={() => onChange(v.id)}
              className={`min-h-11 rounded-md border px-3 text-sm tabular-nums disabled:opacity-40 ${value === v.id ? "border-ink bg-ink text-surface" : "border-border bg-surface"}`}
            >
              {variantLabel(v)} · {v.stock}
            </button>
          );
        })}
      </div>
    </div>
  );
}
