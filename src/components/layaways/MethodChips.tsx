"use client";

import type { PayMethod } from "@/domain/types";

export const LAYAWAY_METHODS: Array<{ id: PayMethod; label: string }> = [
  { id: "Efectivo", label: "Efectivo" },
  { id: "Nequi", label: "Nequi" },
  { id: "Transferencia", label: "Transferencia" },
];

export function MethodChips({ value, onChange, label = "Medio de pago", disabled }: { value: PayMethod | null; onChange: (m: PayMethod) => void; label?: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {LAYAWAY_METHODS.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={value === m.id}
          disabled={disabled}
          onClick={() => onChange(m.id)}
          className={`min-h-11 rounded-full border px-3 text-sm disabled:opacity-50 ${value === m.id ? "border-ink bg-ink text-surface" : "border-border"}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
