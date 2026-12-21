"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { RemoteLayaway } from "@/data/http/mappers";
import { loadLayawaysWithOfflineFallback, saveLayawaysSnapshot } from "@/data/pwa/offline-layaways";
import { DayGroupHead } from "@/components/ui/DayLegend";
import { useBusinessToday } from "@/components/shell/use-business-today";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { HeroSearch } from "@/components/ui/HeroSearch";
import { Sheet } from "@/components/ui/Sheet";
import { useOnline } from "@/components/shell/use-online";
import { FILTERS, LAYAWAY_COPY, isOpen, matchesFilter, matchesQuery, type LayawayFilter } from "@/domain/layaway";
import { formatCop } from "@/domain/money";
import { errorText } from "@/domain/ux/user-message";
import { LayawayCard } from "./LayawayCard";
import { LayawayDetail } from "./LayawayDetail";
import { OfflineLayawayNotice } from "./OfflineLayawayNotice";

/**
 * Apartados are server-owned transactions. The screen and the last successful
 * list are readable offline; create/pay/ready/deliver/cancel remain online-only
 * because they reserve stock or mutate money and must be serialized by the server.
 */
export function LayawaysPanel() {
  const online = useOnline();
  const [rows, setRows] = useState<RemoteLayaway[] | null>(null);
  const [source, setSource] = useState<"server" | "cache" | "none" | null>(null);
  const [capturedAt, setCapturedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<LayawayFilter>("activos");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    void loadLayawaysWithOfflineFallback({ online })
      .then((result) => {
        setRows(result.data);
        setSource(result.source);
        setCapturedAt(result.capturedAt);
      })
      .catch((e) => {
        setRows(null);
        setSource(null);
        setCapturedAt(null);
        setError(errorText(e, "No se pudieron cargar los apartados."));
      });
  }, [online]);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => (rows ?? []).filter((l) => matchesFilter(l, filter) && matchesQuery(l, query)), [rows, filter, query]);
  const { today } = useBusinessToday();
  // B6: grouped by the creation day (the layaway's color day), in list order.
  const groups = useMemo(() => {
    const out: { key: string; rows: RemoteLayaway[] }[] = [];
    for (const l of shown) {
      const key = l.createdBusinessDate;
      const last = out[out.length - 1];
      const g = last && last.key === key ? last : out.find((x) => x.key === key);
      if (g) g.rows.push(l);
      else out.push({ key, rows: [l] });
    }
    return out;
  }, [shown]);
  const active = useMemo(() => (rows ?? []).filter((l) => isOpen(l)), [rows]);
  const owed = active.reduce((s, l) => s + l.balance, 0);
  const selected = openId ? (rows ?? []).find((l) => l.id === openId) ?? null : null;
  // Read-only whenever the device is offline OR the list came from the local copy
  // because the request failed with a NetworkError while navigator.onLine is still true.
  const readOnly = !online || source === "cache" || source === "none";

  function replaceLayaway(next: RemoteLayaway) {
    const updated = (rows ?? []).map((item) => (item.id === next.id ? next : item));
    setRows(updated);
    if (source === "server" || source === "cache") {
      void saveLayawaysSnapshot(updated).then(() => setCapturedAt(Date.now())).catch(() => {
        // The server transaction already succeeded; a failed local cache write
        // must never turn it into a reported business-operation failure.
      });
    }
  }

  return (
    <div className="flex flex-col pb-24">
      <HeroBlock
        size="compact"
        title="Apartados"
        subtitle={rows ? `${active.length} activos · Saldo ${formatCop(owed)}` : undefined}
      >
        {!selected ? <HeroSearch value={query} onChange={setQuery} placeholder="Buscar nombre, teléfono o número" label="Buscar apartado" /> : null}
      </HeroBlock>
      <Sheet>
        <div className="flex flex-col gap-3">
          {selected ? (
            <div className="mx-auto w-full max-w-2xl">
              <LayawayDetail
                layaway={selected}
                online={!readOnly}
                capturedAt={source === "none" ? null : capturedAt}
                onBack={() => setOpenId(null)}
                onChange={replaceLayaway}
              />
            </div>
          ) : (
            <>
              {readOnly ? <OfflineLayawayNotice capturedAt={source === "cache" ? capturedAt : null} /> : null}
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filtros">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={`min-h-11 shrink-0 rounded-full border px-3 text-sm ${filter === f.id ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {error ? (
                <div role="alert" className="flex flex-col items-start gap-2 text-sm text-danger">
                  <span>{error}</span>
                  <button type="button" className="min-h-11 font-semibold underline" onClick={load}>
                    Reintentar
                  </button>
                </div>
              ) : null}
              {rows && rows.length === 0 ? (
                <div className="flex flex-col items-start gap-2 py-6" data-testid="layaways-empty">
                  <p className="text-base font-semibold">{source === "none" ? "No hay apartados guardados en este dispositivo." : LAYAWAY_COPY.empty}</p>
                  <p className="text-sm text-ink-muted">{source === "none" ? "Conéctate a Internet para cargar los apartados de la tienda." : LAYAWAY_COPY.emptyDetail}</p>
                  {!readOnly ? (
                    <Link href="/ventas/nueva" className="min-h-11 rounded-full bg-cta px-4 py-2.5 text-sm font-semibold text-cta-fg">
                      {LAYAWAY_COPY.createFromSale}
                    </Link>
                  ) : null}
                </div>
              ) : rows && shown.length === 0 ? (
                <p className="py-4 text-sm text-ink-muted">{query.trim() ? `Nada con «${query.trim()}».` : "No hay apartados con este filtro."}</p>
              ) : (
                <div className="flex flex-col gap-3" aria-label="Lista de apartados">
                  {groups.map((g, gi) => (
                    <section key={g.key} className="flex flex-col gap-2">
                      <DayGroupHead businessDate={g.key} today={today} legend={gi === 0} />
                      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                        {g.rows.map((l) => (
                          <LayawayCard key={l.id} layaway={l} onOpen={() => setOpenId(l.id)} />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
              {!rows && !error ? <p className="text-sm text-ink-muted">Cargando…</p> : null}
            </>
          )}
        </div>
      </Sheet>
    </div>
  );
}
