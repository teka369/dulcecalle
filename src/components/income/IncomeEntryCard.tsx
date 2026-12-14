"use client";

import { Badge } from "@/components/ui/Badge";
import { DayStripe } from "@/components/ui/DayMark";
import type { RemoteIncomeEntry } from "@/data/http/income-mappers";
import { INCOME_COPY, METHOD_SHORT } from "@/domain/income";
import { formatCop } from "@/domain/money";

/** B7 §9.2 — RecordCard of an asiento: day stripe + chip, number, big net, bruto · imp., category · medio. */
export function IncomeEntryCard({ entry, onOpen }: { entry: RemoteIncomeEntry; onOpen: () => void }) {
  const day = Number(entry.businessDate.slice(8, 10));
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="income-card"
      data-status={entry.status}
      className="relative flex w-full flex-col gap-1 overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface py-3 pl-4 pr-3 text-left"
    >
      <DayStripe businessDate={entry.businessDate} />
      <span className="flex items-center gap-2 text-sm text-ink-muted">
        <span className="tabular-nums">
          {day} · {entry.number ?? "—"}
        </span>
        {entry.status === "reversado" ? <Badge tone="warning">{INCOME_COPY.reversed}</Badge> : null}
        {entry.status === "reverso" ? <Badge tone="info">{INCOME_COPY.reversal}</Badge> : null}
      </span>
      <span className="text-2xl font-semibold tabular-nums text-ink">
        {formatCop(entry.netCOP)} <span className="text-sm font-normal text-ink-muted">neto</span>
      </span>
      <span className="text-sm tabular-nums text-ink-muted">
        Bruto {formatCop(entry.grossCOP)} · Imp. {entry.taxCOP === 0 ? "—" : formatCop(entry.taxCOP)}
      </span>
      <span className="text-sm text-ink">
        {entry.category} · <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs">{METHOD_SHORT[entry.method] ?? entry.method}</span>
      </span>
      {entry.description ? <span className="line-clamp-2 text-sm text-ink-muted">{entry.description}</span> : null}
      {entry.reversalOf || entry.reversedBy ? (
        <span className="text-xs text-ink-muted" data-testid="income-link">
          {entry.reversalOf ? "Reverso de " + (entry.reversalOf.number ?? "asiento") : "Reversado por " + (entry.reversedBy?.number ?? "asiento")}
        </span>
      ) : null}
    </button>
  );
}
