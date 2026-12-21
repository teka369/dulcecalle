"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useBusinessToday } from "@/components/shell/use-business-today";
import { DAY_PALETTE, dayColorIndex, dayGroupLabel } from "@/domain/day-color/day-color";
import { DayChip } from "./DayMark";

/** Legend order: Lun … Dom (DISENO §8.2). */
const WEEK = [1, 2, 3, 4, 5, 6, 0].map((w) => DAY_PALETTE.find((c) => c.weekday === w)!);

/** B6 §8.2 — «Colores del día»: 7 rows Lun–Dom, today marked «Hoy» (in the business time zone). */
export function DayLegendSheet({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const { today } = useBusinessToday();
  const todayIndex = dayColorIndex(today);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-ink/40" onClick={onClose} tabIndex={-1} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="day-legend"
        className="relative flex max-h-[85dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-[28px] md:rounded-[28px] bg-bg p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-semibold text-ink">
            Colores del día
          </h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar" className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-xl text-ink">
            ✕
          </button>
        </div>
        <ul className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
          {WEEK.map((c) => {
            const isToday = c.index === todayIndex;
            return (
              <li
                key={c.index}
                data-testid="day-legend-row"
                data-today={isToday ? "true" : "false"}
                className={`relative flex min-h-12 items-center gap-3 overflow-hidden rounded-[var(--r-md)] border bg-surface py-2 pl-4 pr-3 ${isToday ? "border-2 border-cta" : "border-border"}`}
              >
                <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: `var(--day-${c.index})` }} />
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink">
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: `var(--day-${c.index})` }} />
                  {c.short}
                </span>
                <span className="text-sm text-ink">{c.name}</span>
                {isToday ? <span className="ml-auto rounded-full bg-cta px-2 py-0.5 text-xs font-semibold text-cta-fg">Hoy</span> : null}
              </li>
            );
          })}
        </ul>
        <p className="text-sm text-ink-muted">Cada día tiene su color. En los apartados, el color es el del día en que se creó.</p>
      </div>
    </div>
  );
}

/** ⓘ in the header of a list whose rows carry the day stripe: opens the legend. */
export function DayLegendButton({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Colores del día"
        aria-haspopup="dialog"
        data-testid="day-legend-button"
        className={`-my-2 inline-flex size-11 items-center justify-center rounded-full text-base text-ink-muted ${className}`}
      >
        <span aria-hidden className="flex size-5 items-center justify-center rounded-full border border-current text-xs font-semibold leading-none">
          i
        </span>
      </button>
      {open ? <DayLegendSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * B6 — group header «Hoy · Lun 14 dic» with the day dot. The first header of a
 * list also carries the ⓘ that opens the legend.
 */
export function DayGroupHead({ businessDate, today, legend = false }: { businessDate: string; today: string; legend?: boolean }) {
  if (!DATE_KEY.test(businessDate)) {
    return <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{businessDate || "Sin fecha"}</h2>;
  }
  const i = dayColorIndex(businessDate);
  return (
    <div className="flex items-center justify-between gap-2" data-testid="day-group-head" data-day-color={i}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-muted">
        <DayChip businessDate={businessDate} />
        {businessDate === today ? "Hoy · " : ""}
        {dayGroupLabel(businessDate)}
      </h2>
      {legend ? <DayLegendButton /> : null}
    </div>
  );
}
