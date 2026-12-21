import { NetworkError } from "../errors";
import type { RemoteLayaway } from "../http/mappers";
import { getLocalDb } from "../local/db";
import { getPwaAuthSession } from "../http/session";
import { getPwaApi } from "./api";

export const LAYAWAYS_SNAPSHOT_KIND = "layaways";

export type LayawaysSnapshotResult = {
  data: RemoteLayaway[];
  source: "server" | "cache" | "none";
  capturedAt: number | null;
};

function currentBusinessId(): string {
  const id = getPwaAuthSession().businessId;
  if (!id) throw new Error("Selecciona un negocio.");
  return id;
}

function snapshotId(businessId: string): string {
  return `${businessId}::${LAYAWAYS_SNAPSHOT_KIND}`;
}

export async function saveLayawaysSnapshot(
  rows: RemoteLayaway[],
  businessId: string = currentBusinessId(),
  capturedAt: number = Date.now(),
): Promise<void> {
  await getLocalDb().snapshots.put({
    id: snapshotId(businessId),
    businessId,
    kind: LAYAWAYS_SNAPSHOT_KIND,
    payload: rows,
    capturedAt,
  });
}

async function readLayawaysSnapshot(businessId: string): Promise<LayawaysSnapshotResult | null> {
  const row = await getLocalDb().snapshots.get(snapshotId(businessId));
  if (!row || row.businessId !== businessId || row.kind !== LAYAWAYS_SNAPSHOT_KIND || !Array.isArray(row.payload)) return null;
  return {
    data: row.payload as RemoteLayaway[],
    source: "cache",
    capturedAt: row.capturedAt,
  };
}

/**
 * Apartados are read-only offline. This helper caches only the last complete
 * server list. No write is queued: payments and reservation changes stay on
 * the server to prevent duplicate money/stock operations or overselling.
 */
export async function loadLayawaysWithOfflineFallback(options: {
  online?: boolean;
  fetchRows?: () => Promise<RemoteLayaway[]>;
} = {}): Promise<LayawaysSnapshotResult> {
  const businessId = currentBusinessId();
  const online = options.online ?? (typeof navigator === "undefined" || navigator.onLine);
  if (!online) {
    return (await readLayawaysSnapshot(businessId)) ?? { data: [], source: "none", capturedAt: null };
  }

  const fetchRows = options.fetchRows ?? (() => getPwaApi().layaways.list("all"));
  try {
    const data = await fetchRows();
    const capturedAt = Date.now();
    await saveLayawaysSnapshot(data, businessId, capturedAt);
    return { data, source: "server", capturedAt };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    return (await readLayawaysSnapshot(businessId)) ?? { data: [], source: "none", capturedAt: null };
  }
}
