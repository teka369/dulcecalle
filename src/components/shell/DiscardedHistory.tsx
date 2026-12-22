"use client";

import { useEffect, useState } from "react";
import type { OutboxItem } from "@/data/local/types";
import { syncStore } from "@/store/syncStore";
import { getLocalDb } from "@/data/local/db";
import { getPwaAuthSession } from "@/data/http/session";
import { getPwaApi } from "@/data/pwa/api";
import { describeOutboxOperation, retryOutboxOperation } from "@/data/pwa/sync-tray";
import { localRef } from "@/data/pwa/local-ref";
import { mergeHistory, type HistoryRow } from "@/data/pwa/op-history";
import { formatCop } from "@/domain/money";
import { Badge } from "@/components/ui/Badge";
import { SectionHead } from "@/components/ui/SectionHead";

/**
 * C01 / DC-14 + C01.1 / C01-INV-04 — Descartar never erases a money op: it
 * stays here as «Descartada» or «Reemplazada». Rows come from this phone
 * (discardedOps) merged with the server trace (any device), one per op.
 */
export function DiscardedHistory({ refreshKey }: { refreshKey?: unknown }) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  // C01.2 / C011-INV-02 — the trace op (clientEvent) of each history row, if it
  // has not reached the server yet; a failed one gets «Reintentar respaldo».
  const [traces, setTraces] = useState<Map<string, OutboxItem>>(new Map());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const businessId = getPwaAuthSession().businessId;
    if (!businessId) return;
    void (async () => {
      const local = await getLocalDb()
        .discardedOps.where("[businessId+discardedAt]")
        .between([businessId, 0], [businessId, Number.MAX_SAFE_INTEGER])
        .reverse()
        .limit(50)
        .toArray()
        .catch(() => []);
      const server = await getPwaApi().audit.list().catch(() => null);
      const outbox = await getLocalDb()
        .outbox.where("businessId")
        .equals(businessId)
        .filter((row) => row.entity === "clientEvent" && row.status !== "synced")
        .toArray()
        .catch(() => [] as OutboxItem[]);
      // C012-INV-03 — select the trace that matches the history state.
      // A discarded operation can have both «rejected» and «discarded» events;
      // retrying the older rejection would leave the actual discard unbacked.
      const localStateByOp = new Map(local.map((row) => [row.operationId, row.state]));
      const byOp = new Map<string, OutboxItem>();
      const priority = (row: OutboxItem, expected: "discarded" | "replaced" | undefined) => {
        const kind = (row.payload as { kind?: string } | null)?.kind;
        if (expected && kind === expected) return 3;
        if (row.status === "failed") return 2;
        return 1;
      };
      for (const row of outbox) {
        const target = (row.payload as { operationId?: string } | null) ?? {};
        if (!target.operationId) continue;
        const expected = localStateByOp.get(target.operationId);
        const prev = byOp.get(target.operationId);
        if (
          !prev ||
          priority(row, expected) > priority(prev, expected) ||
          (priority(row, expected) === priority(prev, expected) && row.localCreatedAt > prev.localCreatedAt)
        ) {
          byOp.set(target.operationId, row);
        }
      }
      if (alive) {
        setRows(mergeHistory(local, server));
        setTraces(byOp);
      }
    })();
    return () => {
      alive = false;
    };
  }, [refreshKey, tick]);

  async function retryBackup(trace: OutboxItem) {
    await retryOutboxOperation(trace.businessId, trace.operationId).catch(() => undefined);
    await syncStore.syncNow();
    setTick((t) => t + 1);
  }

  const shown = new Set(rows.map((r) => r.operationId));
  const orphanFailed = [...traces.entries()].filter(([opId, t]) => !shown.has(opId) && t.status === "failed");
  if (rows.length === 0 && orphanFailed.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="discarded-history">
      <SectionHead title="Historial" />
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.operationId} data-testid="history-row" className="rounded-[var(--r-lg)] border border-border bg-surface p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{describeOutboxOperation(r.entity, r.operation)}</span>
              <Badge tone={r.state === "replaced" ? "info" : "warning"}>
                {r.state === "replaced" ? "Reemplazada" : "Descartada"}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              {localRef(r.operationId, r.localCreatedAt)}
              {r.amount != null ? ` · ${formatCop(r.amount)}` : ""}
              {r.lastError ? ` · Motivo: ${r.lastError}` : ""}
            </p>
            {r.replacedBy ? (
              <p className="mt-1 text-xs">Reemplazada por {localRef(r.replacedBy, r.discardedAt)}</p>
            ) : null}
            <p className="mt-1 text-xs text-ink-muted" data-testid="history-backup">
              {r.backup === "server" ? "Guardada en tu cuenta" : r.backup === "other-device" ? "Registrada en otro dispositivo" : "Sin respaldar en el servidor todavía"}
            </p>
            {r.backup === "local" && traces.get(r.operationId)?.status === "failed" ? (
              <div className="mt-2 flex flex-col gap-1">
                <p className="text-xs text-danger" data-testid="history-backup-failed">
                  No se pudo respaldar{traces.get(r.operationId)?.lastError ? `: ${traces.get(r.operationId)?.lastError}` : "."}
                </p>
                <button
                  type="button"
                  data-testid="retry-backup"
                  onClick={() => void retryBackup(traces.get(r.operationId)!)}
                  className="flex min-h-11 items-center justify-center rounded-[var(--r-md)] border border-border bg-surface text-sm font-semibold"
                >
                  Reintentar respaldo
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {orphanFailed.length > 0 && (
        <ul className="flex flex-col gap-2" data-testid="failed-backups">
          {orphanFailed.map(([opId, t]) => {
            const p = (t.payload as { entity?: string; operation?: string; amount?: number | null; kind?: string } | null) ?? {};
            return (
              <li key={t.operationId} data-testid="failed-backup-row" className="rounded-[var(--r-lg)] border border-border bg-surface p-3 text-sm">
                <p className="font-semibold">
                  {p.kind === "rejected" ? "Rechazo sin respaldar" : "Respaldo sin enviar"}
                  {p.entity && p.operation ? ` · ${describeOutboxOperation(p.entity, p.operation)}` : ""}
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  {localRef(opId, t.localCreatedAt)}
                  {p.amount != null ? ` · ${formatCop(p.amount)}` : ""}
                </p>
                <p className="mt-1 text-xs text-danger" data-testid="history-backup-failed">
                  No se pudo respaldar{t.lastError ? `: ${t.lastError}` : "."}
                </p>
                <button
                  type="button"
                  data-testid="retry-backup"
                  onClick={() => void retryBackup(t)}
                  className="mt-2 flex min-h-11 w-full items-center justify-center rounded-[var(--r-md)] border border-border bg-surface text-sm font-semibold"
                >
                  Reintentar respaldo
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
