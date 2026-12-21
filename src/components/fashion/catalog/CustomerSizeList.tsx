"use client";

import { useState } from "react";
import type { CustomerSize } from "@/domain/inventory/catalog";

/**
 * B4.2 §3 — available sizes for the customer. «short» = card chips «39 · 4 pares»
 * (aria-label long), «long» = detail rows «Talla 39 · 4 pares disponibles» with an
 * optional «Ver tallas agotadas». Never physical stock or apartados.
 */
export function CustomerSizeList({
  sizes,
  soldOut = [],
  variant,
  max,
  showSoldOutToggle = false,
}: {
  sizes: CustomerSize[];
  soldOut?: Array<{ size: string; long: string }>;
  variant: "short" | "long";
  max?: number;
  showSoldOutToggle?: boolean;
}) {
  const [showOut, setShowOut] = useState(false);
  if (variant === "short") {
    const cap = max && sizes.length > max ? max - 1 : sizes.length;
    const more = sizes.length - cap;
    return (
      <ul className="flex flex-wrap gap-1.5" aria-label="Tallas disponibles" data-testid="customer-sizes-short">
        {sizes.slice(0, cap).map((s) => {
          // «39 · 4» always; the unit («pares», «unidad»…) only when the card is ≥ 220 px wide (@container).
          const base = `${s.size} · ${s.available}`;
          const unit = s.short.startsWith(base) ? s.short.slice(base.length) : "";
          return (
            <li
              key={s.size}
              aria-label={s.ariaLabel}
              className="inline-flex h-6 items-center rounded-md border border-border bg-surface-2 px-1.5 text-[12px] font-medium tabular-nums text-ink"
            >
              {base}
              {unit ? <span className="hidden @[220px]:inline">{unit}</span> : null}
            </li>
          );
        })}
        {more > 0 ? <li className="inline-flex h-6 items-center rounded-md border border-border bg-surface-2 px-1.5 text-[12px] font-medium text-ink">+{more}</li> : null}
      </ul>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col gap-1 text-sm text-ink" aria-label="Tallas disponibles" data-testid="customer-sizes-long">
        {sizes.map((s) => (
          <li key={s.size} className="tabular-nums">
            {s.long}
          </li>
        ))}
        {showOut
          ? soldOut.map((s) => (
              <li key={s.size} className="text-ink-muted" data-testid="sold-out-size">
                {s.long}
              </li>
            ))
          : null}
      </ul>
      {showSoldOutToggle && soldOut.length > 0 ? (
        <button type="button" className="min-h-11 self-start text-sm text-ink underline" aria-expanded={showOut} onClick={() => setShowOut((v) => !v)}>
          {showOut ? "Ocultar tallas agotadas" : "Ver tallas agotadas"}
        </button>
      ) : null}
    </div>
  );
}
