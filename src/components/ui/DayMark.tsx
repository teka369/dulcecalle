import { DAY_PALETTE, dayColorIndex } from "@/domain/day-color/day-color";

/** B6 — 4 px left stripe of a row/card in its day color. Decorative: the chip always carries the day. */
export function DayStripe({ businessDate, className = "" }: { businessDate: string; className?: string }) {
  const i = dayColorIndex(businessDate);
  return (
    <span
      aria-hidden
      data-testid="day-stripe"
      data-day-color={i}
      className={`day-stripe pointer-events-none absolute inset-y-0 left-0 w-1 ${className}`}
      style={{ background: `var(--day-${i})` }}
    />
  );
}

/**
 * B6 — 2-letter day chip («Lu») with a 10 px dot in the day color (inset ring so it reads on surface-2). The text is
 * always --ink on --surface-2 (no text on the color) and the letters carry the
 * day, so the color is never the only signal.
 */
export function DayChip({ businessDate, className = "" }: { businessDate: string; className?: string }) {
  const c = DAY_PALETTE[dayColorIndex(businessDate)]!;
  return (
    <span
      data-testid="day-chip"
      data-day-color={c.index}
      title={c.name}
      className={`inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-1 text-xs font-semibold text-ink ${className}`}
    >
      <span aria-hidden className="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-[color-mix(in_srgb,var(--ink)_16%,transparent)]" style={{ background: `var(--day-${c.index})` }} />
      <span aria-label={c.name}>{c.short}</span>
    </span>
  );
}
