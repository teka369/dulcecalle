"use client";

import { useId, useState, type ReactNode } from "react";
import { formatCop } from "@/domain/money";

/**
 * B7 §9.3 — chart cards. Charts do NOT use the daily palette: a 4-step --cta ramp
 * plus --ink-muted, and every series also has a direct text label, a pattern or a
 * shape (never color alone). Each card has «Ver tabla» (accessible alternative).
 */
export const RAMP = [
  "var(--cta)",
  "color-mix(in srgb, var(--cta) 72%, var(--surface))",
  "color-mix(in srgb, var(--cta) 48%, var(--surface))",
  "color-mix(in srgb, var(--cta) 28%, var(--surface))",
  "var(--ink-muted)",
];

export type ChartTable = { columns: string[]; rows: Array<Array<string>> };

export function ChartCard({
  title,
  figure,
  empty,
  emptyText = "Sin datos en este período.",
  table,
  children,
  testId,
}: {
  title: string;
  figure?: string;
  empty: boolean;
  emptyText?: string;
  table: ChartTable;
  children: ReactNode;
  testId?: string;
}) {
  const [showTable, setShowTable] = useState(false);
  const id = useId();
  return (
    <section className="flex flex-col gap-2 rounded-[var(--r-lg)] border border-border bg-surface p-3" aria-labelledby={id} data-testid={testId}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={id} className="text-sm font-semibold text-ink">
            {title}
          </h3>
          {figure ? <p className="text-lg font-semibold tabular-nums text-ink">{figure}</p> : null}
        </div>
        {!empty ? (
          <button
            type="button"
            className="min-h-11 shrink-0 text-xs font-semibold underline underline-offset-2"
            aria-expanded={showTable}
            onClick={() => setShowTable((v) => !v)}
          >
            {showTable ? "Ver gráfica" : "Ver tabla"}
          </button>
        ) : null}
      </div>
      {empty ? (
        <p className="py-4 text-sm text-ink-muted" data-testid="chart-empty">
          {emptyText}
        </p>
      ) : showTable ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-xs" data-testid="chart-table">
            <thead>
              <tr>
                {table.columns.map((c, i) => (
                  <th key={c} scope="col" className={"border-b border-border py-1 font-semibold " + (i > 0 ? "text-right" : "")}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((v, i) =>
                    i === 0 ? (
                      <th key={i} scope="row" className="py-1 font-normal">
                        {v}
                      </th>
                    ) : (
                      <td key={i} className="py-1 text-right tabular-nums">
                        {v}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div aria-hidden>{children}</div>
      )}
    </section>
  );
}

/** Columns (chart 1): one bar per day, the max labelled. */
export function Columns({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(1, ...values);
  const top = values.indexOf(Math.max(...values));
  return (
    <div>
      <div className="flex h-28 items-end gap-px">
        {values.map((v, i) => (
          <div key={i} className="relative flex h-full flex-1 items-end">
            <div className="w-full rounded-t-sm" style={{ height: Math.max(0, (v / max) * 100) + "%", background: RAMP[0], minHeight: v > 0 ? 2 : 0 }} />
            {i === top && v > 0 ? <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 -translate-y-full whitespace-nowrap text-[12px] font-semibold text-ink">{formatCop(v)}</span> : null}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-ink-muted">
        <span>{labels[0]}</span>
        <span>{labels[labels.length - 1]}</span>
      </div>
    </div>
  );
}

/** Two lines (chart 2): solid = current, dashed = previous; legend with the line style. */
export function TwoLines({ current, previous, currentLabel, previousLabel }: { current: number[]; previous: number[]; currentLabel: string; previousLabel: string }) {
  const n = Math.max(current.length, previous.length, 2);
  const max = Math.max(1, ...current, ...previous);
  const pts = (arr: number[]) => arr.map((v, i) => (i / (n - 1)) * 100 + "," + (40 - (Math.max(0, v) / max) * 38)).join(" ");
  return (
    <div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-28 w-full">
        <polyline points={pts(previous)} fill="none" stroke="var(--ink-muted)" strokeWidth="1.2" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
        <polyline points={pts(current)} fill="none" stroke="var(--cta)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <ul className="mt-1 flex flex-wrap gap-3 text-[12px] text-ink">
        <li className="flex items-center gap-1">
          <svg width="20" height="6" aria-hidden>
            <line x1="0" y1="3" x2="20" y2="3" stroke="var(--cta)" strokeWidth="2" />
          </svg>
          {currentLabel}
        </li>
        <li className="flex items-center gap-1">
          <svg width="20" height="6" aria-hidden>
            <line x1="0" y1="3" x2="20" y2="3" stroke="var(--ink-muted)" strokeWidth="1.5" strokeDasharray="3 2" />
          </svg>
          {previousLabel}
        </li>
      </ul>
    </div>
  );
}

/** Horizontal bars (charts 3 and 5) with direct labels and values. */
export function HBars({ rows }: { rows: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r, i) => (
        <li key={r.label + i} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-[12px]">
          <span className="truncate text-ink">{r.label}</span>
          <span className="h-3 rounded-sm bg-surface-2">
            <span className="block h-3 rounded-sm" style={{ width: (Math.max(0, r.value) / max) * 100 + "%", background: RAMP[Math.min(i, 3)] }} />
          </span>
          <span className="tabular-nums text-ink">{formatCop(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Donut (chart 4) with the percentage written next to each segment's name. */
export function Donut({ rows }: { rows: Array<{ label: string; value: number }> }) {
  const total = rows.reduce((s, r) => s + Math.max(0, r.value), 0) || 1;
  const C = 2 * Math.PI * 15.915;
  const parts = rows.map((r) => (Math.max(0, r.value) / total) * C);
  const offsets = parts.map((_, i) => parts.slice(0, i).reduce((s, x) => s + x, 0));
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 42 42" className="size-28 shrink-0 -rotate-90">
        <circle cx="21" cy="21" r="15.915" fill="none" stroke="var(--surface-2)" strokeWidth="7" />
        {rows.map((r, i) => {
          const part = parts[i];
          return (
            <circle key={r.label} cx="21" cy="21" r="15.915" fill="none" stroke={RAMP[i === 2 ? 4 : i]} strokeWidth="7" strokeDasharray={part + " " + (C - part)} strokeDashoffset={-offsets[i]} />
          );
        })}
      </svg>
      <ul className="flex flex-col gap-1 text-[12px] text-ink">
        {rows.map((r, i) => (
          <li key={r.label} className="flex items-center gap-2">
            <span aria-hidden className="size-3 shrink-0 rounded-sm" style={{ background: RAMP[i === 2 ? 4 : i] }} />
            <span>
              {r.label} · {Math.round((Math.max(0, r.value) / total) * 100)} %
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Stacked columns (chart 6): net + tax = gross, per month. Tax is hatched (pattern, not only color). */
export function StackedMonths({ rows }: { rows: Array<{ label: string; net: number; tax: number }> }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(0, r.net) + Math.max(0, r.tax)));
  return (
    <div>
      <div className="flex h-32 items-end gap-2">
        {rows.map((r) => (
          <div key={r.label} className="flex h-full flex-1 flex-col justify-end">
            <div
              className="w-full rounded-t-sm"
              style={{
                height: (Math.max(0, r.tax) / max) * 100 + "%",
                background: "repeating-linear-gradient(45deg, " + RAMP[2] + " 0 3px, var(--surface) 3px 5px)",
              }}
            />
            <div className="w-full" style={{ height: (Math.max(0, r.net) / max) * 100 + "%", background: RAMP[0] }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2 text-[12px] text-ink-muted">
        {rows.map((r) => (
          <span key={r.label} className="flex-1 truncate text-center">
            {r.label}
          </span>
        ))}
      </div>
      <ul className="mt-1 flex flex-wrap gap-3 text-[12px] text-ink">
        <li className="flex items-center gap-1">
          <span aria-hidden className="size-3 rounded-sm" style={{ background: RAMP[0] }} /> Neto
        </li>
        <li className="flex items-center gap-1">
          <span aria-hidden className="size-3 rounded-sm" style={{ background: "repeating-linear-gradient(45deg, " + RAMP[2] + " 0 3px, var(--surface) 3px 5px)" }} /> Impuesto (rayado)
        </li>
      </ul>
    </div>
  );
}
