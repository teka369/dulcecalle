"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { SectionHead } from "@/components/ui/SectionHead";
import { Badge } from "@/components/ui/Badge";
import { getPwaAuthSession } from "@/data/http/session";
import { formatSyncWhen } from "@/data/pwa/sync-copy";
import {
  STORAGE_BACKUP_NOTE,
  STORAGE_NOT_A_BACKUP_BUTTON,
  STORAGE_NOT_A_BACKUP_TITLE,
  storageMissingUsageLine,
  storageProtectionCopy,
  storageQuotaLine,
  storageRequestMessage,
  storageUsageLine,
  storageWarningLine,
  type OriginStorageSnapshot,
} from "@/data/pwa/origin-storage";
import {
  storageAttemptLine,
  storagePersistStore,
  type StoragePersistState,
} from "@/data/pwa/storage-persistence";

function safeBusinessId(): string | null {
  try {
    return getPwaAuthSession().businessId;
  } catch {
    return null;
  }
}

export function StorageProtectionCard() {
  // The state is shared with the automatic attempt (StorageAutoPersist): what shows here is what the
  // browser reported on the last read, never a guess.
  const persist = useSyncExternalStore(
    storagePersistStore.subscribe,
    storagePersistStore.getSnapshot,
    storagePersistStore.getSnapshot,
  );
  const snapshot = persist.snapshot;
  const busy = persist.phase === "busy";
  const businessId = safeBusinessId();

  useEffect(() => {
    void storagePersistStore.refresh(businessId);
  }, [businessId]);

  async function onProtect() {
    await storagePersistStore.requestManually(businessId);
  }

  return (
    <section className="flex flex-col gap-2 text-sm">
      <SectionHead title="Protección del dispositivo" />
      <ul className="divide-y divide-border overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface text-ink-muted [&>li]:px-3 [&>li]:py-2.5 [&>li]:leading-snug">
        <li>
          <span className="font-semibold text-ink">En tu cuenta.</span> Lo que ya está guardado en tu cuenta.
        </li>
        <li>
          <span className="font-semibold text-ink">Guardado solo aquí.</span> Lo que hiciste en este
          dispositivo y aún no llegó a tu cuenta.
        </li>
        <li>
          <span className="font-semibold text-ink">Protección del dispositivo.</span> Pide al dispositivo
          que no borre solo los datos de la app cuando le falte espacio.
        </li>
        <li>
          <span className="font-semibold text-ink">Copia de seguridad.</span> Una copia aparte para
          recuperar todo. Todavía no existe en la app.
        </li>
      </ul>

      {snapshot == null ? (
        <p className="rounded-[var(--r-lg)] border border-border bg-surface px-3 py-2.5 text-ink-muted" aria-busy="true">
          Consultando el espacio de este dispositivo.
        </p>
      ) : (
        <StorageStatus snapshot={snapshot} persist={persist} busy={busy} onProtect={() => void onProtect()} />
      )}

      <div
        data-testid="storage-backup-note"
        className="rounded-[var(--r-lg)] border-l-4 border-info bg-info-soft px-3 py-2.5 leading-snug text-ink"
      >
        <p className="flex items-center gap-2 font-semibold">
          <span aria-hidden className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-info text-xs font-bold text-bg">i</span>
          {STORAGE_NOT_A_BACKUP_TITLE}
        </p>
        <p className="mt-1">{STORAGE_BACKUP_NOTE}</p>
      </div>
    </section>
  );
}

function StorageStatus({
  snapshot,
  persist,
  busy,
  onProtect,
}: {
  snapshot: OriginStorageSnapshot;
  persist: StoragePersistState;
  busy: boolean;
  onProtect: () => void;
}) {
  const copy = storageProtectionCopy(snapshot);
  const usage = storageUsageLine(snapshot);
  const help = storageQuotaLine(snapshot);
  const warning = storageWarningLine(snapshot);
  const missing = storageMissingUsageLine(snapshot);
  const attempt = persist.lastAttempt;
  const attemptLine = storageAttemptLine(attempt, (at) => formatSyncWhen(at));
  const requestMessage = attempt
    ? storageRequestMessage({ ...snapshot, persistResult: attempt.persistResult, error: attempt.error ?? snapshot.error })
    : null;
  const canAsk = snapshot.supported && snapshot.error !== "unsupported" && snapshot.persistent !== true;

  return (
    <div className="rounded-[var(--r-lg)] border border-border bg-surface p-3">
      <p className="flex items-center justify-between gap-2 font-semibold text-ink">
        <span className="min-w-0">{copy.title}</span>
        <Badge tone={copy.tone} className="shrink-0">
          {copy.badge}
        </Badge>
      </p>
      <p className="mt-1 leading-snug text-ink-muted">{copy.body}</p>
      {usage && <p className="mt-3 font-semibold tabular-nums text-ink">{usage}</p>}
      {help && <p className="mt-1 text-ink-muted">{help}</p>}
      {missing && <p className="mt-3 text-ink-muted">{missing}</p>}
      {warning && <p className="mt-3 rounded-[var(--r-md)] bg-danger-soft px-3 py-2 font-semibold text-danger">{warning}</p>}
      {attemptLine && <p className="mt-3 text-xs text-ink-muted">{attemptLine}</p>}
      {requestMessage && (
        <p className="mt-1 rounded-[var(--r-md)] bg-surface-2 px-3 py-2 leading-snug text-ink" role="status">
          {requestMessage}
        </p>
      )}
      {canAsk && (
        <>
          <p className="mt-3 leading-snug text-ink-muted">{STORAGE_NOT_A_BACKUP_BUTTON}</p>
          <Button type="button" variant="primary" className="mt-3 min-h-12 w-full" disabled={busy} onClick={onProtect}>
            {busy ? "Pidiendo protección…" : "Proteger mis datos en este dispositivo"}
          </Button>
        </>
      )}
    </div>
  );
}
