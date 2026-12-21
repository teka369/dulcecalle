"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useSync } from "@/store/syncStore";
import { syncPillLabel, syncPillTone, syncPillIsQuiet, syncPillAriaLabel } from "@/data/pwa/sync-copy";
import { shellHidesChrome } from "./shell-chrome";

export { syncPillLabel } from "@/data/pwa/sync-copy";

const HIDDEN_PREFIXES = ["/cliente", "/login", "/register"];

/** Work saved here but still sending fine is not worth a chip until it lasts. */
export const SYNC_PILL_QUIET_MS = 5_000;

const TONE_CLASS = {
  danger: "border-danger/30 bg-danger-soft text-danger",
  warning: "border-warning/30 bg-warning-soft text-warning",
  neutral: "border-border bg-surface text-ink",
} as const;

/**
 * Sync status chip. Calm state: nothing (Inicio stays clean; the manual controls live in
 * Más → Datos). It appears for real issues: pending, failed, offline, sending, sign-in needed.
 * Floating above the nav on other screens; `inline` inside the Inicio header.
 */
export function SyncPill({ inline = false }: { inline?: boolean } = {}) {
  const pathname = usePathname();
  const { online, counts, flushing, authRequired, openCenter } = useSync();
  const aboveNav = !shellHidesChrome(pathname);
  const quiet = syncPillIsQuiet(online, counts, flushing, authRequired);
  const [quietElapsed, setQuietElapsed] = useState(false);

  useEffect(() => {
    if (!quiet) {
      setQuietElapsed(false);
      return;
    }
    const timer = window.setTimeout(() => setQuietElapsed(true), SYNC_PILL_QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [quiet]);

  if (HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return null;
  }
  if (!inline && pathname === "/") return null;

  const label = syncPillLabel(online, counts, flushing, authRequired);
  // Calm state: no chip at all (nothing to show, nothing to tap).
  if (label === null) return null;
  // Just sent something and it is on its way: wait a moment before showing a chip.
  if (quiet && !quietElapsed) return null;
  const tone = TONE_CLASS[syncPillTone(online, counts, flushing, authRequired)];
  const aria = syncPillAriaLabel(label);

  if (inline) {
    return (
      <div role="status" className="contents">
        <button
          type="button"
          onClick={openCenter}
          data-testid="sync-pill-inline"
          aria-label={aria}
          className={`flex min-h-11 max-w-full items-center gap-2 rounded-[var(--r-pill)] border px-3 py-2 text-xs font-semibold ${tone}`}
        >
          <span className="truncate">{label}</span>
        </button>
      </div>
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
      <div role="status" className="mx-auto flex w-full max-w-lg">
        <button
          type="button"
          onClick={openCenter}
          aria-label={aria}
          className={`pointer-events-auto flex min-h-11 max-w-[min(22rem,calc(100%_-_7rem))] items-center gap-2 rounded-[var(--r-pill)] border px-3 py-2 text-xs font-semibold shadow-[var(--shadow-md)] ${tone}`}
        >
          <span className="truncate">{label}</span>
        </button>
      </div>
    </div>
  );
}
