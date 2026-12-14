"use client";

import { useEffect, useMemo, useState } from "react";
import { useAfterSync } from "@/components/shell/use-after-sync";
import { OfflineLink } from "@/components/shell/OfflineLink";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { HeroAmount } from "@/components/ui/HeroAmount";
import { HeroPill } from "@/components/ui/HeroPill";
import { HeroSegmented } from "@/components/ui/HeroSegmented";
import { Sheet } from "@/components/ui/Sheet";
import { RowGroup } from "@/components/ui/RowGroup";
import { Row } from "@/components/ui/Row";
import { StateBlock } from "@/components/ui/StateBlock";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { PendingBadge } from "@/components/ui/StatusBadge";
import { formatCop } from "@/domain/money";
import type { RemoteCustomer } from "@/data/http/mappers";
import { listCachedCustomers } from "@/data/pwa/catalog";
import { listSalesForScreen, type LocalSaleRow } from "@/data/pwa/offline-sales";
import { LIST_STALE_TEXT } from "@/data/pwa/list-status";
import { ventasErrorMessage, ventasHero } from "@/components/sale/sales-list";
import { summarizeSales } from "@/components/sale/checkout";
import { dayGroupLabel } from "@/domain/day-color/day-color";
import { saleReference } from "@/domain/sale-number";
import { DayGroupHead } from "@/components/ui/DayLegend";
import { useBusinessToday } from "@/components/shell/use-business-today";
import { groupByDay, saleCustomerLabel, saleDateLabel, saleMethodLabel, ventasSheetState } from "@/components/sale/sales-list";

const kindLabel: Record<string, string> = {
  paid: "Pagada",
  partial: "Parcial",
  credit: "Fiada",
};

type FilterKind = "all" | "paid" | "partial" | "credit";

const FILTERS: Array<{ id: FilterKind; label: string }> = [
  { id: "all", label: "Todas" },
  { id: "paid", label: "Pagadas" },
  { id: "partial", label: "Parcial" },
  { id: "credit", label: "Fiadas" },
];

function kindTone(kind: string): BadgeTone {
  if (kind === "paid") return "ok";
  if (kind === "partial") return "warning";
  return "info";
}

export default function VentasPage() {
  const [sales, setSales] = useState<LocalSaleRow[]>([]);
  const [customers, setCustomers] = useState<RemoteCustomer[]>([]);
  const [fromCache, setFromCache] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [filter, setFilter] = useState<FilterKind>("all");

  function load() {
    setError(null);
    void listSalesForScreen()
      .then((result) => {
        setSales(result.sales);
        setFromCache(result.source === "cache");
        setFailed(result.failed);
      })
      .catch((e: unknown) => {
        setError(ventasErrorMessage(e, typeof navigator === "undefined" || navigator.onLine !== false));
      })
      .finally(() => setReady(true));
  }

  useAfterSync(load);

  useEffect(() => {
    load();
    void listCachedCustomers()
      .then(setCustomers)
      .catch(() => setCustomers([]));
  }, []);

  const customerName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) map.set(c.id, c.name);
    return map;
  }, [customers]);

  // B6: «Hoy» follows the business time zone, not the device.
  const { today: todayKey, timeZone } = useBusinessToday();

  const filtered = useMemo(
    () => (filter === "all" ? sales : sales.filter((s) => s.paymentKind === filter)),
    [sales, filter],
  );
  const totals = useMemo(() => summarizeSales(filtered), [filtered]);
  // BUG-61-2: pending offline rows fall on the business day, not Bogotá's.
  const groups = useMemo(() => groupByDay(filtered, timeZone), [filtered, timeZone]);
  const hero = ventasHero({ ready, fromCache, salesCount: sales.length, error });
  const sheet = ventasSheetState({ ready, error, salesCount: sales.length, filteredCount: filtered.length });

  return (
    <div className="flex flex-col">
      <HeroBlock
        title="Ventas"
        action={<HeroPill href="/ventas/nueva" label="Nueva venta" />}
        offline={
          fromCache
            ? { text: failed ? LIST_STALE_TEXT : "Sin conexión · mostrando ventas guardadas en este dispositivo." }
            : null
        }
        busy={!ready}
      >
        {hero === "none" ? null : hero === "local" ? (
          <p className="mt-6 text-sm text-on-hero-muted" data-testid="ventas-local-note">
            {sales.length} {sales.length === 1 ? "venta guardada" : "ventas guardadas"} en este teléfono. Puede que falten
            ventas: el total aparece al actualizar.
          </p>
        ) : (
          <>
            <HeroAmount
              className="mt-6"
              label="Total listado"
              loading={hero === "skeleton"}
              value={formatCop(totals.ventas)}
              caption={`${totals.count} ${totals.count === 1 ? "venta" : "ventas"}`}
            />
            {ready ? (
            <p className="mt-2 text-sm tabular-nums text-on-hero-muted">
              Recibido {formatCop(totals.recibido)} · Fiado {formatCop(totals.fiado)}
            </p>
            ) : null}
          </>
        )}
        <div className="mt-5">
          <HeroSegmented label="Filtrar por cobro" options={FILTERS} value={filter} onChange={setFilter} />
        </div>
      </HeroBlock>

      <Sheet>
        {sheet === "loading" ? (
          <SkeletonRows rows={4} />
        ) : sheet === "error" ? (
          <StateBlock
            kind="error"
            title={error ?? "No se pudo cargar."}
            action={
              <button
                type="button"
                onClick={load}
                className="inline-flex min-h-11 items-center justify-center rounded-[var(--r-md)] bg-cta px-4 text-sm font-semibold text-cta-fg"
              >
                Reintentar
              </button>
            }
          />
        ) : sheet === "empty" ? (
          <StateBlock
            kind="empty"
            title={
              fromCache
                ? "Este historial todavía se está preparando para uso sin conexión, o no hay ventas de los últimos 90 días en este teléfono."
                : "Aún no hay ventas hoy."
            }
            action={
              <OfflineLink
                href="/ventas/nueva"
                className="inline-flex min-h-11 items-center justify-center rounded-[var(--r-md)] bg-cta px-4 text-sm font-semibold text-cta-fg"
              >
                Registrar venta
              </OfflineLink>
            }
          />
        ) : sheet === "filter-empty" ? (
          <StateBlock
            kind="empty"
            title="No hay ventas con ese filtro."
            action={
              <button
                type="button"
                onClick={() => setFilter("all")}
                className="min-h-11 text-sm font-semibold text-ink underline underline-offset-2"
              >
                Ver todas
              </button>
            }
          />
        ) : (
          groups.map((g, gi) => (
            <section key={g.key} className="flex flex-col gap-2" aria-label={g.key === todayKey ? `Hoy · ${dayGroupLabel(g.key)}` : /^\d{4}-\d{2}-\d{2}$/.test(g.key) ? dayGroupLabel(g.key) : g.key || "Sin fecha"}>
              <DayGroupHead businessDate={g.key} today={todayKey} legend={gi === 0} />
              <RowGroup>
                {g.rows.map((s) => {
                  const name = s.customerId ? customerName.get(s.customerId) : null;
                  const title = `${saleCustomerLabel(s.customerId, name)} · ${saleMethodLabel(s.paymentKind, s.method)}`;
                  const meta =
                    s.paymentKind === "partial"
                      ? `Recibió ${formatCop(s.amountReceived)} · Fía ${formatCop(s.credit)}`
                      : s.paymentKind === "credit"
                        ? `Fía ${formatCop(s.credit)}`
                        : undefined;
                  return (
                    <Row
                      key={s.id}
                      dayDate={/^\d{4}-\d{2}-\d{2}$/.test(g.key) ? g.key : undefined}
                      href={`/ventas/${s.id}`}
                      title={title}
                      meta={
                        <span className="flex flex-col gap-1">
                          <span>{saleDateLabel(s)}</span>
                          {meta ? <span>{meta}</span> : null}
                          <span className="flex flex-wrap gap-1.5">
                            <Badge tone={kindTone(s.paymentKind)}>{kindLabel[s.paymentKind] ?? s.paymentKind}</Badge>
                            {s.reversal ? (
                              <span className="inline-flex items-center rounded-[var(--r-pill)] bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink-muted">Anulada</span>
                            ) : null}
                            {s.syncState === "rejected" ? (
                              <Badge tone="danger" data-testid="sale-rejected-badge">! Rechazada</Badge>
                            ) : s.pending ? (
                              <PendingBadge />
                            ) : null}
                            {saleReference(s) ? <span className="text-xs text-ink-muted">{saleReference(s)}</span> : null}
                          </span>
                        </span>
                      }
                      trailing={
                        <span
                          className={`text-base font-semibold tabular-nums ${s.reversal ? "text-ink-muted line-through" : "text-ink"}`}
                          aria-label={s.reversal ? `${formatCop(s.saleTotal)}, anulada` : undefined}
                        >
                          {formatCop(s.saleTotal)}
                        </span>
                      }
                    />
                  );
                })}
              </RowGroup>
            </section>
          ))
        )}
        {error && sales.length > 0 && <StateBlock kind="error" title={error} />}
      </Sheet>
    </div>
  );
}
