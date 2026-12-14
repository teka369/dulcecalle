"use client";

import { LAYAWAY_COPY } from "@/domain/layaway";

/** B5 — honest offline notice: apartados are online only (no queue). Actions stay visible but disabled. */
export function OfflineLayawayNotice() {
  return (
    <div role="status" data-testid="layaway-offline" className="rounded-[var(--r-md)] border border-warning bg-warning-soft px-3 py-2.5 text-sm">
      <p className="font-semibold text-ink">{LAYAWAY_COPY.offline}</p>
      <p className="text-ink-muted">{LAYAWAY_COPY.offlineDetail}</p>
    </div>
  );
}
