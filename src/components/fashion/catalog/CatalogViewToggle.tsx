"use client";

/** B4.2 §3 — «Vista cliente» switch (44 px). Disabled offline: reservations come from the server. */
export function CatalogViewToggle({ value, onChange, online }: { value: boolean; onChange: (v: boolean) => void; online: boolean }) {
  return (
    <div className="flex flex-col items-end gap-0.5">
      <button
        type="button"
        role="switch"
        aria-checked={value}
        disabled={!online}
        onClick={() => onChange(!value)}
        data-testid="catalog-view-toggle"
        className="flex min-h-11 items-center gap-2 rounded-full border border-border bg-surface px-3 text-sm text-ink disabled:opacity-50"
      >
        Vista cliente
        <span aria-hidden className={`relative inline-block h-5 w-9 rounded-full transition-colors ${value ? "bg-[var(--cta)]" : "bg-surface-2"}`}>
          <span className={`absolute top-0.5 size-4 rounded-full bg-surface shadow transition-all ${value ? "left-4" : "left-0.5"}`} />
        </span>
      </button>
      {!online ? <span className="text-xs text-ink-muted">La vista cliente necesita conexión</span> : null}
    </div>
  );
}
