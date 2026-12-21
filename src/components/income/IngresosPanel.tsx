"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { DayGroupHead } from "@/components/ui/DayLegend";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { useOnline } from "@/components/shell/use-online";
import { useBusinessToday } from "@/components/shell/use-business-today";
import { getPwaApi } from "@/data/pwa/api";
import type { IncomeFilter } from "@/data/http/repository";
import { INCOME_METHODS, type IncomeMethod, type RemoteIncomeEntry, type RemoteIncomeList, type RemoteTaxRate } from "@/data/http/income-mappers";
import { INCOME_COPY } from "@/domain/income";
import { formatCop } from "@/domain/money";
import { errorText } from "@/domain/ux/user-message";
import { useMediaQuery } from "@/components/ui/use-media-query";
import { IncomeEntryCard } from "./IncomeEntryCard";
import { IncomeEntryTable } from "./IncomeEntryTable";
import { IncomeEntryDetail } from "./IncomeEntryDetail";
import { IncomeEntryForm } from "./IncomeEntryForm";

/** CSV download of the server text (UTF-8 with BOM, so Excel reads the accents). */
function downloadCsv(text: string, name: string) {
  const body = text.startsWith("\uFEFF") ? text : "\uFEFF" + text;
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const inputCls = "min-h-11 w-full rounded-[var(--r-md)] border border-border bg-surface px-3 text-sm text-ink";

/** B7 §9 — Ingresos (ledger): filters, totals of the filter, list grouped by day with the B6 stripe. Online only. */
export function IngresosPanel() {
  const online = useOnline();
  const wide = useMediaQuery("(min-width: 48rem)");
  const { today } = useBusinessToday();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [category, setCategory] = useState("");
  const [method, setMethod] = useState<IncomeMethod | "">("");
  const [data, setData] = useState<RemoteIncomeList | null>(null);
  const [rates, setRates] = useState<RemoteTaxRate[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState<{ correcting: RemoteIncomeEntry | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const filter = useMemo<IncomeFilter>(
    () => ({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(category ? { category } : {}), ...(method ? { method } : {}) }),
    [from, to, category, method],
  );

  const load = useCallback(() => {
    setError(null);
    const api = getPwaApi().income;
    Promise.all([api.list(filter), api.taxRates(), api.categories()])
      .then(([list, r, c]) => {
        setData(list);
        setRates(r);
        setCategories(c);
      })
      .catch((e) => setError(errorText(e, "No se pudieron cargar los ingresos.")));
  }, [filter]);
  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const groups = useMemo(() => {
    const out: { key: string; rows: RemoteIncomeEntry[] }[] = [];
    for (const e of data?.entries ?? []) {
      const last = out[out.length - 1];
      if (last && last.key === e.businessDate) last.rows.push(e);
      else out.push({ key: e.businessDate, rows: [e] });
    }
    return out;
  }, [data]);
  const selected = openId ? (data?.entries ?? []).find((e) => e.id === openId) ?? null : null;
  const filtered = Boolean(from || to || category || method);
  const hasActiveRates = rates.some((r) => r.active);

  async function exportCsv() {
    setExporting(true);
    setNotice(null);
    try {
      const text = await getPwaApi().income.exportCsv(filter);
      downloadCsv(text, "ingresos" + (from || to ? "-" + (from || "inicio") + "_" + (to || today) : "") + ".csv");
    } catch (e) {
      setNotice(errorText(e, "No se pudo exportar el CSV."));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex flex-col pb-24">
      <HeroBlock
        size="compact"
        title={INCOME_COPY.title}
        subtitle={data ? "Neto " + formatCop(data.totals.netCOP) + " · " + data.totals.count + (data.totals.count === 1 ? " asiento" : " asientos") : undefined}
      />
      <Sheet>
        <div className="flex flex-col gap-3">
          {!online ? (
            <p role="status" className="rounded-[var(--r-md)] border border-border bg-surface-2 p-3 text-sm text-ink" data-testid="income-offline">
              {INCOME_COPY.online}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2 md:flex md:justify-start">
            <Button type="button" className="md:w-auto md:px-6" onClick={() => setForm({ correcting: null })} disabled={!online}>
              + {INCOME_COPY.add}
            </Button>
            <Button type="button" variant="secondary" className="md:w-auto md:px-6" onClick={exportCsv} disabled={!online || exporting}>
              {exporting ? "Exportando…" : INCOME_COPY.export}
            </Button>
          </div>
          {notice ? (
            <p role="alert" className="text-sm text-danger">
              {notice}
            </p>
          ) : null}
          {data && !hasActiveRates ? (
            <p className="text-sm text-ink-muted" data-testid="income-no-taxes">
              {INCOME_COPY.noTaxes}{" "}
              <Link href="/mas/impuestos" className="font-semibold text-ink underline underline-offset-2">
                Configurar impuestos
              </Link>
            </p>
          ) : null}

          <details className="rounded-[var(--r-md)] border border-border bg-surface p-3" open={filtered || wide}>
            <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-ink">Filtros{filtered ? " (activos)" : ""}</summary>
            <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4" role="group" aria-label="Filtros">
              <label className="flex flex-col gap-1 text-xs text-ink-muted">
                Desde
                <input type="date" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-muted">
                Hasta
                <input type="date" value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} className={inputCls} />
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs text-ink-muted">
                Categoría
                <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}>
                  <option value="">Todas</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <div className="col-span-2 flex flex-wrap gap-2 md:col-span-4" role="group" aria-label="Medio">
                {(["", ...INCOME_METHODS] as const).map((m) => (
                  <button
                    key={m || "todos"}
                    type="button"
                    aria-pressed={method === m}
                    onClick={() => setMethod(m)}
                    className={"min-h-11 rounded-full border px-3 text-sm " + (method === m ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink")}
                  >
                    {m || "Todos"}
                  </button>
                ))}
              </div>
              {filtered ? (
                <button
                  type="button"
                  className="col-span-2 min-h-11 text-left text-sm font-semibold underline md:col-span-4"
                  onClick={() => {
                    setFrom("");
                    setTo("");
                    setCategory("");
                    setMethod("");
                  }}
                >
                  Quitar filtros
                </button>
              ) : null}
            </div>
          </details>

          {data ? (
            <section aria-label={INCOME_COPY.totals} data-testid="income-totals" className="rounded-[var(--r-md)] bg-surface-2 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {INCOME_COPY.totals} · {data.totals.count} {data.totals.count === 1 ? "asiento" : "asientos"}
              </p>
              <p className="mt-1 text-sm tabular-nums text-ink">
                Bruto {formatCop(data.totals.grossCOP)} · Imp. {formatCop(data.totals.taxCOP)} · <span className="font-semibold">Neto {formatCop(data.totals.netCOP)}</span>
              </p>
              {data.truncated ? <p className="mt-1 text-xs text-ink-muted">Se muestran los {data.entries.length} más recientes; los totales y el CSV incluyen todo el filtro.</p> : null}
            </section>
          ) : null}

          {error ? (
            <div role="alert" className="flex flex-col items-start gap-2 text-sm text-danger">
              <span>{error}</span>
              <button type="button" className="min-h-11 font-semibold underline" onClick={load}>
                Reintentar
              </button>
            </div>
          ) : null}

          {data && data.entries.length === 0 ? (
            filtered ? (
              <p className="py-4 text-sm text-ink-muted">{INCOME_COPY.emptyFilter}</p>
            ) : (
              <div className="flex flex-col items-start gap-2 py-6" data-testid="ingresos-empty">
                <p className="text-base font-semibold">{INCOME_COPY.empty}</p>
                <p className="text-sm text-ink-muted">{INCOME_COPY.emptyDetail}</p>
              </div>
            )
          ) : null}

          {data && data.entries.length > 0 ? (
            wide ? (
              <IncomeEntryTable groups={groups} today={today} onOpen={setOpenId} />
            ) : (
            <div className="flex flex-col gap-3" aria-label="Lista de ingresos">
              {groups.map((g, gi) => (
                <section key={g.key} className="flex flex-col gap-2">
                  <DayGroupHead businessDate={g.key} today={today} legend={gi === 0} />
                  <div className="grid gap-2">
                    {g.rows.map((e) => (
                      <IncomeEntryCard key={e.id} entry={e} onOpen={() => setOpenId(e.id)} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
            )
          ) : null}
          {!data && online && !error ? <p className="text-sm text-ink-muted">Cargando…</p> : null}
        </div>
      </Sheet>

      {selected && !form ? (
        <IncomeEntryDetail
          entry={selected}
          online={online}
          onClose={() => setOpenId(null)}
          onCorrect={() => setForm({ correcting: selected })}
          onChanged={() => {
            setOpenId(null);
            load();
          }}
        />
      ) : null}
      {form ? (
        <IncomeEntryForm
          today={today}
          rates={rates}
          categories={categories}
          correcting={form.correcting}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setOpenId(null);
            load();
          }}
        />
      ) : null}
    </div>
  );
}
