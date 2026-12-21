"use client";

import { LedgerInicioCards } from "@/components/income/LedgerInicioCards";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { formatCop } from "@/domain/money";
import { LIST_STALE_TEXT } from "@/data/pwa/list-status";
import type { DashboardSnapshot } from "@/domain/dashboard/snapshot";
import { weekTotal, type WeekDay } from "@/domain/dashboard/week";
import { loadWeekSeries } from "./week-source";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { HeroPill } from "@/components/ui/HeroPill";
import { Sheet } from "@/components/ui/Sheet";
import { SectionHead } from "@/components/ui/SectionHead";
import { SegmentedMetrics } from "@/components/ui/SegmentedMetrics";
import { QuickTiles } from "@/components/ui/QuickTiles";
import { Chevron, Cloud, GlyphIcon } from "@/components/ui/icons";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { BrandLogo } from "@/components/account/BrandLogo";
import { useActiveBranding } from "@/components/brand/use-active-branding";
import { resolveBranding } from "@/domain/branding/branding";
import { SyncPill } from "@/components/shell/SyncPill";
import { PrepIndicator } from "@/components/shell/PrepIndicator";
import { useBusinessMode } from "@/components/brand/use-business-mode";
import { dashboardForMode, type BusinessMode } from "@/domain/mode/policy";

/** Existing home shortcuts only. Nueva venta stays the primary action. */
const QUICK_LINKS = [
  { href: "/clientes", label: "Fiados", icon: "users" },
  { href: "/inventario", label: "Surtir", icon: "package" },
  { href: "/mas/gastos", label: "Gastos", icon: "bag" },
] as const;

type QuickLink = { href: string; label: string; icon: "users" | "package" | "bag" | "clock" | "plus" };

/** B3: candy keeps QUICK_LINKS exactly; fashion has no fiado; ledger has no inventory. */
function quickLinksForMode(mode: BusinessMode): readonly QuickLink[] {
  if (mode === "fashion") {
    return [
      { href: "/clientes", label: "Clientes", icon: "users" },
      { href: "/inventario", label: "Surtir", icon: "package" },
      { href: "/mas/gastos", label: "Gastos", icon: "bag" },
    ];
  }
  if (mode === "ledger") {
    return [
      { href: "/ingresos", label: "Ingresos", icon: "plus" },
      { href: "/mas/estadisticas", label: "Estadísticas", icon: "clock" },
      { href: "/mas/gastos", label: "Gastos", icon: "bag" },
    ];
  }
  return QUICK_LINKS;
}

function salesCaption(count: number): string {
  if (count === 0) return "Sin ventas registradas hoy";
  return `${count} ${count === 1 ? "venta" : "ventas"}`;
}

/** Hero pill: Caja state (existing data, existing routes). */
function cajaPill(snap: DashboardSnapshot): {
  href: string;
  label: string;
  dot: "ok" | "warning" | "danger" | null;
} {
  switch (snap.cajaState) {
    case "open":
      return { href: "/mas/caja", label: "Caja abierta", dot: "ok" };
    case "pending":
      return { href: "/mas/caja/gestionar", label: "Caja pendiente", dot: "warning" };
    case "conflict":
      return { href: "/mas/caja", label: "Revisar caja", dot: "danger" };
    default:
      return { href: "/mas/caja", label: "Abrir caja", dot: null };
  }
}

/**
 * 7-day series only when this business's local sales history is prepared;
 * null → spec fallback (no chart, «Ventas de hoy»).
 */
function useWeekSeries(todayTotal: number): WeekDay[] | null {
  const [days, setDays] = useState<WeekDay[] | null>(null);
  useEffect(() => {
    let alive = true;
    void loadWeekSeries(Date.now(), todayTotal)
      .then((d) => {
        if (alive) setDays(d);
      })
      .catch(() => {
        if (alive) setDays(null);
      });
    return () => {
      alive = false;
    };
  }, [todayTotal]);
  return days;
}

function WeekChart({ days }: { days: WeekDay[] }) {
  const W = 320;
  const H = 72;
  const pad = 6;
  const max = Math.max(1, ...days.map((d) => d.total));
  const step = (W - pad * 2) / (days.length - 1);
  const pts = days.map((d, i) => ({
    x: pad + i * step,
    y: pad + (H - pad * 2) * (1 - d.total / max),
  }));
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${H} L${pts[0].x.toFixed(1)},${H} Z`;
  const last = pts[pts.length - 1];
  const label = `Ventas de los últimos 7 días: ${days
    .map((d) => `${d.label} ${formatCop(d.total)}`)
    .join(", ")}`;
  return (
    <div role="img" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[72px] w-full" aria-hidden>
        <path d={area} fill="var(--hero-accent)" fillOpacity={0.12} />
        <path
          d={line}
          fill="none"
          stroke="var(--hero-accent)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="relative -mt-[72px] h-[72px]" aria-hidden>
        <span
          className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-on-hero"
          style={{ left: `${(last.x / W) * 100}%`, top: `${(last.y / H) * 100}%` }}
        />
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1" aria-hidden>
        {days.map((d) => (
          <span
            key={d.key}
            className={`truncate text-center text-xs leading-none ${
              d.isToday ? "font-semibold text-on-hero" : "text-on-hero-muted"
            }`}
          >
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Full-bleed hero shell shared by dashboard, skeleton and error states. */
export function InicioHero({ children, busy }: { children: ReactNode; busy?: boolean }) {
  return <HeroBlock busy={busy} arcs>{children}</HeroBlock>;
}

export function InicioDashboard({
  snap,
  onLoadDemo,
  toast,
  fromCache = false,
  capturedAt = null,
  online = false,
}: {
  snap: DashboardSnapshot;
  onLoadDemo?: () => void;
  toast: string | null;
  fromCache?: boolean;
  capturedAt?: number | null;
  /** Online + cached snapshot = the server read failed (B3 band). */
  online?: boolean;
}) {
  const pill = cajaPill(snap);
  const mode = useBusinessMode();
  const show = dashboardForMode(mode);
  // B1 (OBS-5): logo or initials + displayName → name from GET /v1/business (not /v1/me).
  const brand = resolveBranding(useActiveBranding());
  const hasBrand = brand.kind !== "generic";
  // No branding (GET /v1/business failed and no cache): generic icon + the
  // fallback name from the session's businesses list. Never blank.
  const businessName = hasBrand ? brand.name : snap.businessLabel;
  const showTile = hasBrand || Boolean(businessName);
  const ventas = salesCaption(snap.todaySalesCount);
  const days = useWeekSeries(snap.todaySalesTotal);
  const quick = quickLinksForMode(mode).map((item) =>
    item.href === "/inventario" && snap.lowStockCount > 0
      ? { ...item, label: "Stock bajo" }
      : item,
  );

  const banner =
    snap.productCount === 0
      ? { href: "/inventario/nuevo", icon: "plus" as const, title: "Agrega tu primer producto", detail: "El catálogo está vacío" }
      : snap.todaySalesCount === 0
        ? { href: "/ventas/nueva", icon: "bag" as const, title: "Registra tu primera venta", detail: "Todavía no hay ventas hoy" }
        : { href: "/ventas/nueva", icon: "bag" as const, title: "Venta rápida", detail: "Abre la caja registradora" };

  return (
    <div className="flex flex-col">
      <InicioHero>
        {fromCache && online ? (
          <p className="mb-3 flex items-center gap-1.5 text-xs text-on-hero-muted" data-testid="offline-band">
            <Cloud />
            {LIST_STALE_TEXT}
          </p>
        ) : fromCache && capturedAt != null ? (
          <p className="mb-3 flex items-center gap-1.5 text-xs text-on-hero-muted">
            <Cloud />
            Sin conexión · actualizado {new Date(capturedAt).toLocaleString("es-CO")}
          </p>
        ) : null}
        <header className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            {showTile ? (
              <span data-testid="inicio-brand" className="mt-0.5 shrink-0">
                <BrandLogo branding={brand} size={44} decorative />
              </span>
            ) : null}
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold leading-tight tracking-tight">
                {snap.greeting}
              </h1>
              {businessName ? (
                <p className="mt-1 truncate text-sm text-on-hero-muted" data-testid="inicio-business-name">{businessName}</p>
              ) : null}
              <p className="mt-0.5 text-xs text-on-hero-muted">{snap.dateLabel}</p>
            </div>
          </div>
          {show.cajaPill ? <HeroPill href={pill.href} label={pill.label} dot={pill.dot} /> : null}
        </header>
        {/* Status chips only appear when something needs attention (pending, error, offline,
            preparing). In the normal state this wrapper is empty and takes no space. */}
        <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
          <SyncPill inline />
          <PrepIndicator inline />
        </div>

        {mode === "ledger" ? null : (
        <>
        <div className="mt-7" aria-label="Ventas de hoy">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-on-hero-muted">Hoy</p>
            <p className="text-sm text-on-hero-muted">{ventas}</p>
          </div>
          <Link href="/ventas" className="mt-2 block">
            <p className="break-all text-5xl font-semibold leading-none tracking-tight tabular-nums max-[359px]:text-4xl">
              {formatCop(snap.todaySalesTotal)}
            </p>
          </Link>
        </div>

        {days ? (
          <div className="mt-6">
            <WeekChart days={days} />
          </div>
        ) : null}
        <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-[color-mix(in_srgb,var(--on-hero)_20%,transparent)] pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-on-hero-muted">
            {days ? "Últimos 7 días" : "Ventas de hoy"}
          </p>
          <p className="text-sm font-semibold tabular-nums">
            {formatCop(days ? weekTotal(days) : snap.todaySalesTotal)}
          </p>
        </div>
        </>
        )}
        <div className="-mb-2 mt-0 flex items-center justify-end gap-3">
          <Link href="/mas/estadisticas" className="inline-flex min-h-11 items-center text-xs font-semibold underline underline-offset-2">
            Ver estadísticas
          </Link>
        </div>
      </InicioHero>

      <Sheet cols={2}>
        {/* B7: a ledger business sees its libreta (Hoy / Este mes), never ventas. */}
        {mode === "ledger" ? <LedgerInicioCards /> : null}
        {mode === "ledger" ? null : (
        <div className="md:col-span-2">
        <SegmentedMetrics
          label="Señales del día"
          items={[
            {
              href: "/inventario",
              icon: "alert",
              value: String(snap.lowStockCount),
              label: "Stock bajo",
              tone: snap.lowStockCount > 0 ? "danger" : "neutral",
            },
            { href: "/inventario", icon: "package", value: String(snap.productCount), label: "Productos" },
            ...(mode === "fashion" && snap.layaways
              ? [
                  {
                    href: "/apartados",
                    icon: "clock" as const,
                    value: formatCop(snap.layaways.pending),
                    label: "Apartados activos",
                    detail: `${snap.layaways.count} ${snap.layaways.count === 1 ? "apartado" : "apartados"}`,
                    tone: snap.layaways.count > 0 ? ("accent" as const) : ("neutral" as const),
                  },
                ]
              : []),
            ...(show.fiado
              ? [
                  {
                    href: "/clientes",
                    icon: "users" as const,
                    value: formatCop(snap.debtTotal),
                    label: "Por cobrar",
                    detail:
                      snap.debtorCount > 0
                        ? `${snap.debtorCount} ${snap.debtorCount === 1 ? "fiado" : "fiados"}`
                        : undefined,
                    tone: snap.debtTotal > 0 ? ("accent" as const) : ("neutral" as const),
                  },
                ]
              : []),
          ]}
        />
        </div>
        )}

        <div className="md:col-span-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Accesos rápidos</h2>
          <QuickTiles tiles={quick} />
        </div>

        {show.sellBanner ? (
        <Link
          href={banner.href}
          className="flex min-h-16 items-center gap-3 rounded-[var(--r-lg)] bg-hero px-3 py-3 text-on-hero md:col-span-2 md:max-w-lg"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-hero-accent text-hero">
            <GlyphIcon name={banner.icon} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold leading-snug">{banner.title}</span>
            <span className="mt-0.5 block text-xs leading-snug text-on-hero-muted">{banner.detail}</span>
          </span>
          <Chevron />
        </Link>
        ) : null}

        {show.fiado ? (
        <section className="flex flex-col gap-2 md:col-span-1" aria-label="Fiados pendientes">
          <SectionHead title="Fiados pendientes" link={{ href: "/clientes", label: "Ver todos" }} />
          <div className="overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface">
            {snap.debtorCount === 0 ? (
              <p className="px-3 py-2.5 text-sm text-ink-muted">Nadie debe…</p>
            ) : (
              <ul className="divide-y divide-border">
                {snap.debtors.map((c) => (
                  <li key={c.id}>
                    <Link href={`/clientes/${c.id}`} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2.5">
                      <span className="min-w-0 truncate font-medium">{c.name}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <Badge tone="info">Pendiente</Badge>
                        <span className="text-sm font-semibold tabular-nums text-danger">{formatCop(c.debt)}</span>
                        <Chevron />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        ) : null}

        {show.inventory ? (
        <section className="flex flex-col gap-2 md:col-span-1" aria-label="Atención en inventario">
          <SectionHead title="Atención en inventario" link={{ href: "/inventario", label: "Ver inventario" }} />
          <div className="overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface">
            {snap.lowStockCount === 0 ? (
              <p className="px-3 py-2.5 text-sm text-ink-muted">Nada en poco stock</p>
            ) : (
              <ul className="divide-y divide-border">
                {snap.lowStock.map((p) => (
                  <li key={p.id}>
                    <Link href={`/inventario/${p.id}`} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{p.name}</span>
                        <span className="text-xs text-danger">Poco stock · umbral {p.lowStockAt}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums">
                        {p.stock} u.
                        <Chevron />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        ) : null}

        {snap.emptyDb && onLoadDemo ? (
          <Button type="button" variant="secondary" onClick={onLoadDemo} className="bg-primary">
            Cargar demo
          </Button>
        ) : null}
      </Sheet>

      {toast && (
        <div className="fixed bottom-[calc(9.5rem+env(safe-area-inset-bottom))] left-1/2 z-[70] max-w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-center text-sm text-bg">
          {toast}
        </div>
      )}
    </div>
  );
}

export function InicioSkeleton() {
  const bar = "rounded bg-[color-mix(in_srgb,var(--on-hero)_15%,transparent)] motion-safe:animate-pulse";
  const mode = useBusinessMode();
  // Same geometry as the loaded Inicio (header, Hoy, chart, «Ver estadísticas» row, Sheet grid): nothing jumps.
  return (
    <div className="flex flex-col" aria-label="Cargando">
      <InicioHero busy>
        <div className="flex items-start gap-3">
          <div className={`size-11 shrink-0 rounded-full ${bar}`} />
          <div className="min-w-0">
            <div className={`h-7 w-40 ${bar}`} />
            <div className={`mt-2 h-4 w-28 ${bar}`} />
            <div className={`mt-1 h-3 w-24 ${bar}`} />
          </div>
        </div>
        {mode !== "ledger" ? (
          <>
            <div className={`mt-7 h-4 w-16 ${bar}`} />
            <div className={`mt-3 h-12 w-44 ${bar}`} />
            <div className={`mt-6 h-[72px] w-full ${bar}`} />
          </>
        ) : null}
        <div className="-mb-2 h-11" aria-hidden />
      </InicioHero>
      <Sheet cols={2}>
        <div className="h-[4.5rem] rounded-[var(--r-lg)] bg-surface-2 md:col-span-2" />
        <div className="grid grid-cols-3 gap-2 md:col-span-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-[5.75rem] rounded-[var(--r-lg)] bg-surface-2" />
          ))}
        </div>
      </Sheet>
    </div>
  );
}
