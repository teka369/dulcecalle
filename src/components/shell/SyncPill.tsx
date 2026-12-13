"use client";

import { usePathname } from "next/navigation";
import { useSync } from "@/store/syncStore";
import { syncPillLabel } from "@/data/pwa/sync-copy";
import { shellHidesChrome } from "./shell-chrome";

export { syncPillLabel } from "@/data/pwa/sync-copy";

const HIDDEN_PREFIXES = ["/cliente", "/login", "/register"];

/**
 * Floating sync status above the nav. B3: on Inicio it is rendered inline in
 * the hero instead (`inline`), so it never floats over the Fiados pendientes list.
 */
export function SyncPill({ inline = false }: { inline?: boolean } = {}) {
  const pathname = usePathname();
  const { online, counts, flushing, authRequired, openCenter } = useSync();
  const aboveNav = !shellHidesChrome(pathname);

  if (HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return null;
  }
  if (!inline && pathname === "/") return null;

  const label = syncPillLabel(online, counts, flushing, authRequired);
  const tone = !online
    ? "border-border bg-surface text-ink-muted"
    : authRequired
      ? "border-danger/30 bg-surface text-danger"
      : flushing && flushing.total > 0
        ? "border-primary/30 bg-surface text-ink"
        : counts.permanent > 0
          ? "border-danger/30 bg-surface text-danger"
          : counts.total > 0
            ? "border-border bg-surface text-ink-muted"
            : "border-ok/25 bg-surface text-ink-muted";

  if (inline) {
    return (
      <button
        type="button"
        onClick={openCenter}
        data-testid="sync-pill-inline"
        aria-label={`Pendientes: ${label}. Abrir detalle.`}
        className={`flex min-h-11 max-w-full items-center gap-2 rounded-[var(--r-pill)] border px-3 py-2 text-xs font-semibold ${tone}`}
      >
        <span className="truncate">{label}</span>
      </button>
    );
  }

  return (
    <div
      className={`sync-pill pointer-events-none fixed inset-x-0 z-50 px-3 ${
        aboveNav
          ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom))]"
          : "bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
      }`}
    >
      <div className="mx-auto flex w-full max-w-lg">
        <button
          type="button"
          onClick={openCenter}
          aria-label={`Pendientes: ${label}. Abrir detalle.`}
          className={`pointer-events-auto flex min-h-11 max-w-[min(22rem,calc(100%_-_7rem))] items-center gap-2 rounded-[var(--r-pill)] border px-3 py-2 text-xs font-semibold shadow-[var(--shadow-md)] ${tone}`}
        >
          <span className="truncate">{label}</span>
        </button>
      </div>
    </div>
  );
}
