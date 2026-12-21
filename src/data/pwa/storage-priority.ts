/**
 * What the device keeps first when the browser runs short of space, and what
 * it may drop. Only rank 5 (rebuildable caches) is ever cleaned up by the
 * app, and only after a quota error. Ranks 1-4 are never deleted by this
 * code: pending operations are business data that exists nowhere else.
 */
export type StorageKeepRule = {
  rank: 1 | 2 | 3 | 4 | 5;
  id: "unsynced-operations" | "recovery-records" | "working-data" | "cached-history" | "expendable-caches";
  label: string;
  /** true only when the app may drop it to free space (it can be downloaded again). */
  expendable: boolean;
};

export const STORAGE_KEEP_PRIORITY: readonly StorageKeepRule[] = [
  { rank: 1, id: "unsynced-operations", label: "Operaciones sin sincronizar", expendable: false },
  { rank: 2, id: "recovery-records", label: "Registros de recuperación", expendable: false },
  { rank: 3, id: "working-data", label: "Datos locales de trabajo", expendable: false },
  { rank: 4, id: "cached-history", label: "Historiales y catálogos guardados", expendable: false },
  { rank: 5, id: "expendable-caches", label: "Cachés prescindibles", expendable: true },
];

/** Cache Storage entries that can be rebuilt from the network (product thumbnails). */
export const EXPENDABLE_CACHE_NAMES: readonly string[] = ["cloudinary-images"];

export const QUOTA_EXCEEDED_MESSAGE =
  "No hay espacio suficiente en este teléfono para guardar esto. No se borró nada pendiente de enviar. Libera espacio y vuelve a intentarlo.";

/** Browser, Dexie (wraps the DOMException in `inner`) and legacy code 22 / 1014. */
export function isQuotaExceededError(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 3) return false;
  const e = error as { name?: unknown; code?: unknown; message?: unknown; inner?: unknown };
  if (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
  if (e.code === 22 || e.code === 1014) return true;
  if (typeof e.message === "string" && /quota/i.test(e.message) && /exceed|reached|full/i.test(e.message)) return true;
  return e.inner ? isQuotaExceededError(e.inner, depth + 1) : false;
}

/** Deletes only the rebuildable caches. Never touches documents, IndexedDB or the outbox. */
export async function freeExpendableCaches(
  cacheStorage: { delete(name: string): Promise<boolean> } | null | undefined,
): Promise<number> {
  if (!cacheStorage) return 0;
  let freed = 0;
  for (const name of EXPENDABLE_CACHE_NAMES) {
    try {
      if (await cacheStorage.delete(name)) freed += 1;
    } catch {
      /* best effort */
    }
  }
  return freed;
}
