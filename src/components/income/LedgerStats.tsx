"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { HeroSegmented } from "@/components/ui/HeroSegmented";
import { Sheet } from "@/components/ui/Sheet";
import { useOnline } from "@/components/shell/use-online";
import { useBusinessToday } from "@/components/shell/use-business-today";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteIncomeStats } from "@/data/http/income-mappers";
import { INCOME_COPY, INCOME_PERIODS, monthLabel, periodRange, rateLabel, shortDate, topWithOthers, variation, type IncomePeriod } from "@/domain/income";
import { formatCop } from "@/domain/money";
import { errorText } from "@/domain/ux/user-message";
import { ChartCard, Columns, Donut, HBars, StackedMonths, TwoLines } from "./charts";

function Kpi({ label, value, prev, testId }: { label: string; value: string; prev: { text: string; dir: string }; testId: string }) {
  return (
    <div className="rounded-[var(--r-lg)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]" data-testid={testId}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      <p className="mt-1 break-all text-xl font-semibold tabular-nums text-ink md:text-[22px]">{value}</p>
      <p className="text-xs text-ink-muted">
        {prev.text} <span className="sr-only">frente al período anterior</span>
        <span aria-hidden> vs anterior</span>
      </p>
    </div>
  );
}

/** B7 §9.3 — Estadísticas of the libreta: 4 summary cards (with variation) and 6 charts. */
export function LedgerStats() {
  const online = useOnline();
  const { today } = useBusinessToday();
  const [period, setPeriod] = useState<IncomePeriod>("mes");
  const [stats, setStats] = useState<RemoteIncomeStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    setStats(null);
    getPwaApi()
      .income.stats(periodRange(period, today))
      .then(setStats)
      .catch((e) => setError(errorText(e, "No se pudieron cargar las estadísticas.")));
  }, [period, today]);
  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const t = stats?.totals;
  const p = stats?.previous.totals;
  const cats = stats ? topWithOthers(stats.byCategory.map((c) => ({ label: c.category, value: c.netCOP }))) : [];
  const methods = stats ? stats.byMethod.map((m) => ({ label: m.method, value: m.netCOP })) : [];
  const months = stats ? stats.byMonth.map((m) => ({ label: monthLabel(m.month).slice(0, 3), net: m.netCOP, tax: m.taxCOP, month: m.month, gross: m.grossCOP })) : [];

  return (
    <div className="flex flex-col pb-24">
      <HeroBlock size="compact" title="Estadísticas" subtitle="Libreta de ingresos">
        <HeroSegmented label="Período" options={INCOME_PERIODS} value={period} onChange={setPeriod} />
      </HeroBlock>
      <Sheet>
        <div className="flex flex-col gap-3" data-testid="ledger-stats">
          {!online ? <p className="rounded-[var(--r-md)] bg-surface-2 p-3 text-sm text-ink">{INCOME_COPY.online}</p> : null}
          {error ? (
            <div role="alert" className="flex flex-col items-start gap-2 text-sm text-danger">
              <span>{error}</span>
              <button type="button" className="min-h-11 font-semibold underline" onClick={load}>
                Reintentar
              </button>
            </div>
          ) : null}
          {!stats && !error && online ? <p className="text-sm text-ink-muted">Cargando…</p> : null}
          {stats && t && p ? (
            <>
              <p className="text-sm text-ink-muted">
                {shortDate(stats.from)} – {shortDate(stats.to)} · vs {shortDate(stats.previous.from)} – {shortDate(stats.previous.to)}
              </p>
              {!stats.hasTaxRates ? (
                <p className="text-sm text-ink-muted">
                  {INCOME_COPY.noTaxes}{" "}
                  <Link href="/mas/impuestos" className="font-semibold text-ink underline underline-offset-2">
                    Configurar impuestos
                  </Link>
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <Kpi label="Bruto" value={formatCop(t.grossCOP)} prev={variation(t.grossCOP, p.grossCOP)} testId="kpi-bruto" />
                <Kpi label="Impuestos" value={formatCop(t.taxCOP)} prev={variation(t.taxCOP, p.taxCOP)} testId="kpi-impuestos" />
                <Kpi label="Neto" value={formatCop(t.netCOP)} prev={variation(t.netCOP, p.netCOP)} testId="kpi-neto" />
                <Kpi label="Asientos" value={String(t.count)} prev={variation(t.count, p.count)} testId="kpi-asientos" />
              </div>
              {t.count === 0 && t.grossCOP === 0 ? (
                <div className="flex flex-col items-start gap-2 py-2" data-testid="ledger-stats-empty">
                  <p className="text-base font-semibold">Sin ingresos en este período</p>
                  <Link href="/ingresos" className="min-h-11 rounded-full bg-cta px-4 py-2.5 text-sm font-semibold text-cta-fg">
                    Registra tu primer ingreso
                  </Link>
                </div>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                <ChartCard
                  testId="chart-neto-diario"
                  title="Neto diario"
                  figure={formatCop(t.netCOP)}
                  empty={stats.byDay.every((d) => d.netCOP === 0)}
                  table={{ columns: ["Día", "Neto"], rows: stats.byDay.map((d) => [shortDate(d.date), formatCop(d.netCOP)]) }}
                >
                  <Columns values={stats.byDay.map((d) => d.netCOP)} labels={stats.byDay.map((d) => shortDate(d.date))} />
                </ChartCard>
                <ChartCard
                  testId="chart-categoria"
                  title="Por categoría"
                  figure={cats[0] ? cats[0].label : undefined}
                  empty={cats.length === 0}
                  table={{ columns: ["Categoría", "Neto"], rows: cats.map((c) => [c.label, formatCop(c.value)]) }}
                >
                  <HBars rows={cats} />
                </ChartCard>
                <ChartCard
                  testId="chart-medio"
                  title="Por medio de pago"
                  empty={methods.every((m) => m.value <= 0)}
                  table={{ columns: ["Medio", "Neto"], rows: methods.map((m) => [m.label, formatCop(m.value)]) }}
                >
                  <Donut rows={methods} />
                </ChartCard>
                <ChartCard
                  testId="chart-acumulado"
                  title="Acumulado vs mes anterior"
                  figure={formatCop(stats.monthCumulative.current[stats.monthCumulative.current.length - 1] ?? 0)}
                  empty={stats.monthCumulative.current.every((v) => v === 0) && stats.monthCumulative.previous.every((v) => v === 0)}
                  table={{
                    columns: ["Día", monthLabel(stats.monthCumulative.month), monthLabel(stats.monthCumulative.previousMonth)],
                    rows: Array.from({ length: Math.max(stats.monthCumulative.current.length, stats.monthCumulative.previous.length) }, (_, i) => [
                      String(i + 1),
                      stats.monthCumulative.current[i] == null ? "—" : formatCop(stats.monthCumulative.current[i]!),
                      stats.monthCumulative.previous[i] == null ? "—" : formatCop(stats.monthCumulative.previous[i]!),
                    ]),
                  }}
                >
                  <TwoLines
                    current={stats.monthCumulative.current}
                    previous={stats.monthCumulative.previous}
                    currentLabel={monthLabel(stats.monthCumulative.month)}
                    previousLabel={monthLabel(stats.monthCumulative.previousMonth)}
                  />
                </ChartCard>
                <ChartCard
                  testId="chart-impuesto-tarifa"
                  title="Impuesto por tarifa"
                  figure={formatCop(t.taxCOP)}
                  empty={stats.byTax.length === 0}
                  emptyText={stats.hasTaxRates ? "Sin impuestos en este período." : INCOME_COPY.noTaxes}
                  table={{
                    columns: ["Tarifa", "Impuesto"],
                    rows: stats.byTax.map((x) => [x.name + " " + rateLabel(x.rateBp) + " " + (x.mode === "included" ? "incl." : "adic."), formatCop(x.taxCOP)]),
                  }}
                >
                  <HBars rows={stats.byTax.map((x) => ({ label: x.name + " " + rateLabel(x.rateBp), value: x.taxCOP }))} />
                </ChartCard>
                <ChartCard
                  testId="chart-meses"
                  title="Bruto, impuesto y neto por mes"
                  empty={months.every((m) => m.gross === 0)}
                  table={{ columns: ["Mes", "Bruto", "Impuesto", "Neto"], rows: months.map((m) => [monthLabel(m.month), formatCop(m.gross), formatCop(m.tax), formatCop(m.net)]) }}
                >
                  <StackedMonths rows={months} />
                </ChartCard>
              </div>
            </>
          ) : null}
        </div>
      </Sheet>
    </div>
  );
}
