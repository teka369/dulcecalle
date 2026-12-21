"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useBusinessToday } from "@/components/shell/use-business-today";
import { useOnline } from "@/components/shell/use-online";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteIncomeTotals } from "@/data/http/income-mappers";
import { INCOME_COPY, monthRange } from "@/domain/income";
import { formatCop } from "@/domain/money";

function Card({ title, t, testId }: { title: string; t: RemoteIncomeTotals | null | "error"; testId: string }) {
  const v = (n: number) => (t && t !== "error" ? formatCop(n) : "—");
  const tt = t && t !== "error" ? t : null;
  return (
    <section className="rounded-[var(--r-lg)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]" aria-label={title} data-testid={testId}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</p>
      <p className="mt-1 break-all text-xl font-semibold tabular-nums text-ink md:text-[22px]">
        {v(tt?.netCOP ?? 0)} <span className="text-sm font-normal text-ink-muted">neto</span>
      </p>
      <p className="text-sm tabular-nums text-ink-muted">
        Bruto {v(tt?.grossCOP ?? 0)} · Imp. {v(tt?.taxCOP ?? 0)}
      </p>
      <p className="text-sm text-ink-muted">{tt ? tt.count + (tt.count === 1 ? " asiento" : " asientos") : "—"}</p>
    </section>
  );
}

/** B7 — Inicio of a ledger business: Hoy and Mes cards (never a fake 0 on error: «—»). */
export function LedgerInicioCards() {
  const online = useOnline();
  const { today } = useBusinessToday();
  const [day, setDay] = useState<RemoteIncomeTotals | null | "error">(null);
  const [month, setMonth] = useState<RemoteIncomeTotals | null | "error">(null);
  useEffect(() => {
    if (!online) return;
    let live = true;
    const api = getPwaApi().income;
    api
      .stats({ from: today, to: today })
      .then((s) => live && setDay(s.totals))
      .catch(() => live && setDay("error"));
    api
      .stats(monthRange(today))
      .then((s) => live && setMonth(s.totals))
      .catch(() => live && setMonth("error"));
    return () => {
      live = false;
    };
  }, [online, today]);
  return (
    <div className="flex flex-col gap-2 md:col-span-2 md:max-w-3xl" data-testid="ledger-inicio">
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
        <Card title="Hoy" t={day} testId="ledger-card-hoy" />
        <Card title="Este mes" t={month} testId="ledger-card-mes" />
      </div>
      {!online ? <p className="text-xs text-ink-muted">{INCOME_COPY.online}</p> : null}
      <Link href="/ingresos" className="flex min-h-11 items-center justify-center rounded-full bg-cta px-4 text-sm font-semibold text-cta-fg">
        + {INCOME_COPY.add}
      </Link>
    </div>
  );
}
