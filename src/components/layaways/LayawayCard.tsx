"use client";

import type { RemoteLayaway } from "@/data/http/mappers";
import { Badge } from "@/components/ui/Badge";
import { DayChip, DayStripe } from "@/components/ui/DayMark";
import { dayGroupLabel } from "@/domain/day-color/day-color";
import { DERIVED_LABEL, derivedState, progressPct } from "@/domain/layaway";
import { formatCop } from "@/domain/money";

const TONE = { pendiente_pago: "warning", pagado_pendiente_entrega: "info", entregado: "ok", cancelado: "danger" } as const;

/**
 * B5 §7 / B6 — LayawayCard: day stripe + day chip «Lu» in the color of the day it was
 * CREATED (createdBusinessDate, never rewritten), number, customer, items, progress, saldo.
 */
export function LayawayCard({ layaway, onOpen }: { layaway: RemoteLayaway; onOpen: () => void }) {
  const state = derivedState(layaway);
  const items = layaway.lines.reduce((s, l) => s + l.qty, 0);
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="layaway-card"
      data-day-color={layaway.colorIndex}
      data-status={layaway.status}
      className="relative flex w-full flex-col gap-1.5 overflow-hidden rounded-[var(--r-md)] border border-border bg-surface py-3 pl-5 pr-3 text-left"
      aria-label={`${layaway.number ?? "Apartado"} de ${layaway.customerName}, ${DERIVED_LABEL[state]}`}
    >
      <DayStripe businessDate={layaway.createdBusinessDate} />
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <DayChip businessDate={layaway.createdBusinessDate} />
          <span className="text-xs tabular-nums text-ink-muted">{layaway.number}</span>
          <span className="text-xs text-ink-muted">Creado {dayGroupLabel(layaway.createdBusinessDate)}</span>
        </span>
        <Badge tone={TONE[state]}>{DERIVED_LABEL[state]}</Badge>
      </span>
      <span className="text-base font-semibold">{layaway.customerName}</span>
      <span className="line-clamp-1 text-sm text-ink-muted">
        {items} {items === 1 ? "prenda" : "prendas"} · {layaway.lines.map((l) => l.productName).join(", ")}
      </span>
      <span className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
        <span className="block h-full bg-ink" style={{ width: `${progressPct(layaway)}%` }} />
      </span>
      <span className="flex items-center justify-between text-sm tabular-nums">
        <span>
          Pagó {formatCop(layaway.paid)} de {formatCop(layaway.total)}
        </span>
        {layaway.status === "activo" || layaway.status === "listo" ? <span className="font-semibold">Saldo {formatCop(layaway.balance)}</span> : null}
      </span>
      {layaway.dueDate && (layaway.status === "activo" || layaway.status === "listo") ? (
        <span className="text-xs text-ink-muted">Fecha límite {layaway.dueDate}</span>
      ) : null}
    </button>
  );
}
