"use client";

import { Badge } from "@/components/ui/Badge";
import { DayGroupHead } from "@/components/ui/DayLegend";
import { DayStripe } from "@/components/ui/DayMark";
import type { RemoteIncomeEntry } from "@/data/http/income-mappers";
import { INCOME_COPY, METHOD_SHORT } from "@/domain/income";
import { formatCop } from "@/domain/money";

export type IncomeDayGroup = { key: string; rows: RemoteIncomeEntry[] };

const TH = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted";
const NUM = "text-right tabular-nums";

/**
 * Tablet / desktop view of the asientos: a spreadsheet-style table at the width of the column.
 * Rendered INSTEAD of the cards (never both). Same data and same onOpen as IncomeEntryCard.
 */
export function IncomeEntryTable({
  groups,
  today,
  onOpen,
}: {
  groups: IncomeDayGroup[];
  today: string;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-[var(--r-lg)] border border-border bg-surface" data-testid="income-table-wrap">
      <table className="w-full border-collapse text-sm" data-testid="income-table" aria-label="Lista de ingresos">
        <thead className="sticky top-0 bg-surface">
          <tr className="border-b border-border">
            <th scope="col" className={TH}>Día · N°</th>
            <th scope="col" className={TH}>Categoría</th>
            <th scope="col" className={TH}>Medio</th>
            <th scope="col" className={TH}>Descripción</th>
            <th scope="col" className={TH + " text-right"}>Bruto</th>
            <th scope="col" className={TH + " text-right"}>Imp.</th>
            <th scope="col" className={TH + " text-right"}>Neto</th>
            <th scope="col" className={TH}>Estado</th>
          </tr>
        </thead>
        {groups.map((g, gi) => (
          <tbody key={g.key}>
            <tr>
              <th colSpan={8} scope="colgroup" className="bg-surface-2 px-3 py-2 text-left font-normal">
                <DayGroupHead businessDate={g.key} today={today} legend={gi === 0} />
              </th>
            </tr>
            {g.rows.map((e) => {
              const day = Number(e.businessDate.slice(8, 10));
              return (
                <tr
                  key={e.id}
                  data-testid="income-row"
                  data-status={e.status}
                  onClick={() => onOpen(e.id)}
                  className="min-h-11 cursor-pointer border-t border-border hover:bg-surface-2"
                >
                  <td className="relative min-h-11 py-2 pl-4 pr-3 tabular-nums">
                    <DayStripe businessDate={e.businessDate} />
                    <button type="button" className="min-h-11 text-left underline-offset-2 hover:underline" aria-label={"Abrir asiento " + (e.number ?? day)}>
                      {day} · {e.number ?? "—"}
                    </button>
                  </td>
                  <td className="px-3 py-2">{e.category}</td>
                  <td className="px-3 py-2">{METHOD_SHORT[e.method] ?? e.method}</td>
                  <td className="max-w-[28ch] truncate px-3 py-2 text-ink-muted" title={e.description ?? undefined}>
                    {e.description ?? "—"}
                  </td>
                  <td className={"px-3 py-2 " + NUM}>{formatCop(e.grossCOP)}</td>
                  <td className={"px-3 py-2 " + NUM}>{e.taxCOP === 0 ? "—" : formatCop(e.taxCOP)}</td>
                  <td className={"px-3 py-2 font-semibold " + NUM}>{formatCop(e.netCOP)}</td>
                  <td className="px-3 py-2">
                    {e.status === "reversado" ? <Badge tone="warning">{INCOME_COPY.reversed}</Badge> : null}
                    {e.status === "reverso" ? <Badge tone="info">{INCOME_COPY.reversal}</Badge> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
