/**
 * Automatic request for persistent storage, once, after sign-in and business load.
 *
 * Rules:
 * - persisted() first. Already protected: nothing else is called.
 * - Not protected: persist() is called ONCE per business on this device (the
 *   answer is remembered), and at most once per session per business even if
 *   the browser never answers. No modal, no loop on navigation.
 * - After the attempt the state is re-read from the browser (persisted() and
 *   estimate()). «Protegido» is shown only when the browser says so.
 * - A refusal is a normal result. Nothing is deleted. The manual retry lives
 *   in Más → Datos.
 *
 * Persistent storage is not a backup.
 */
import {
  browserOriginStorageProbe,
  readOriginStorage,
  requestOriginPersistence,
  type OriginStorageError,
  type OriginStorageProbe,
  type OriginStorageSnapshot,
} from "./origin-storage";

export type StoragePersistAttempt = {
  at: number;
  /** What persist() answered. null: it threw or answered something else. */
  persistResult: boolean | null;
  auto: boolean;
  error: OriginStorageError;
};

export type StoragePersistState = {
  /** idle: nothing read yet. busy: reading or requesting. */
  phase: "idle" | "busy" | "done";
  snapshot: OriginStorageSnapshot | null;
  lastAttempt: StoragePersistAttempt | null;
};

type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type PersistDeps = {
  probe?: OriginStorageProbe | null;
  storage?: KeyValueStorage | null;
  now?: () => number;
};

const ATTEMPT_KEY_PREFIX = "storage-persist-attempt::";

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStoredAttempt(businessId: string, storage: KeyValueStorage | null = defaultStorage()): StoragePersistAttempt | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ATTEMPT_KEY_PREFIX + businessId);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<StoragePersistAttempt>;
    if (typeof p.at !== "number" || !Number.isFinite(p.at)) return null;
    return {
      at: p.at,
      persistResult: p.persistResult === true || p.persistResult === false ? p.persistResult : null,
      auto: p.auto === true,
      error: null,
    };
  } catch {
    return null;
  }
}

function writeStoredAttempt(businessId: string, attempt: StoragePersistAttempt, storage: KeyValueStorage | null): void {
  if (!storage) return;
  try {
    storage.setItem(
      ATTEMPT_KEY_PREFIX + businessId,
      JSON.stringify({ at: attempt.at, persistResult: attempt.persistResult, auto: attempt.auto }),
    );
  } catch {
    /* private mode: the in-memory session guard still applies */
  }
}

const listeners = new Set<() => void>();
let state: StoragePersistState = { phase: "idle", snapshot: null, lastAttempt: null };
const inflight = new Map<string, Promise<StoragePersistState>>();
const sessionAttempted = new Set<string>();

function setState(patch: Partial<StoragePersistState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const storagePersistStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot(): StoragePersistState {
    return state;
  },
  /** Read-only refresh for the Datos screens. Never calls persist(). */
  async refresh(businessId: string | null, deps: PersistDeps = {}): Promise<StoragePersistState> {
    const snapshot = await readOriginStorage(deps.probe === undefined ? browserOriginStorageProbe() : deps.probe);
    const lastAttempt =
      state.lastAttempt ?? (businessId ? readStoredAttempt(businessId, deps.storage === undefined ? defaultStorage() : deps.storage) : null);
    setState({ phase: "done", snapshot, lastAttempt });
    return state;
  },
  /** Manual retry (button in Más → Datos). Always asks the browser again. */
  async requestManually(businessId: string | null, deps: PersistDeps = {}): Promise<StoragePersistState> {
    const probe = deps.probe === undefined ? browserOriginStorageProbe() : deps.probe;
    const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
    const now = deps.now ?? Date.now;
    setState({ phase: "busy" });
    const result = await requestOriginPersistence(probe);
    const attempt: StoragePersistAttempt = { at: now(), persistResult: result.persistResult, auto: false, error: result.error };
    if (businessId && result.persistResult !== null) writeStoredAttempt(businessId, attempt, storage);
    const { persistResult: _ignored, ...snapshot } = result;
    void _ignored;
    setState({ phase: "done", snapshot, lastAttempt: attempt });
    return state;
  },
  /** Test-only. */
  __reset() {
    state = { phase: "idle", snapshot: null, lastAttempt: null };
    inflight.clear();
    sessionAttempted.clear();
  },
};

/**
 * Call after sign-in and business load. Safe to call on every navigation:
 * later calls return the same state without asking the browser again.
 */
export function autoPersistStorage(businessId: string, deps: PersistDeps = {}): Promise<StoragePersistState> {
  const running = inflight.get(businessId);
  if (running) return running;
  const task = runAuto(businessId, deps).finally(() => {
    inflight.delete(businessId);
  });
  inflight.set(businessId, task);
  return task;
}

async function runAuto(businessId: string, deps: PersistDeps): Promise<StoragePersistState> {
  const probe = deps.probe === undefined ? browserOriginStorageProbe() : deps.probe;
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const now = deps.now ?? Date.now;
  const stored = readStoredAttempt(businessId, storage);

  if (sessionAttempted.has(businessId)) {
    return state;
  }

  const before = await readOriginStorage(probe);
  if (!before.supported || before.error === "unsupported" || typeof probe?.persist !== "function") {
    sessionAttempted.add(businessId);
    setState({ phase: "done", snapshot: before, lastAttempt: stored });
    return state;
  }
  if (before.persistent === true) {
    // Already protected: do nothing else.
    sessionAttempted.add(businessId);
    setState({ phase: "done", snapshot: before, lastAttempt: stored });
    return state;
  }
  if (stored) {
    // Asked on an earlier visit and the browser answered: do not ask again on its own.
    sessionAttempted.add(businessId);
    setState({ phase: "done", snapshot: before, lastAttempt: stored });
    return state;
  }

  sessionAttempted.add(businessId);
  setState({ phase: "busy" });
  const result = await requestOriginPersistence(probe);
  const attempt: StoragePersistAttempt = { at: now(), persistResult: result.persistResult, auto: true, error: result.error };
  if (result.persistResult !== null) writeStoredAttempt(businessId, attempt, storage);
  const { persistResult: _ignored, ...snapshot } = result;
  void _ignored;
  setState({ phase: "done", snapshot, lastAttempt: attempt });
  return state;
}

/**
 * Gray line under the status: who asked and when. The outcome itself is the
 * message from storageRequestMessage (F1–F4); this line never claims a result.
 */
export function storageAttemptLine(attempt: StoragePersistAttempt | null, formatAt: (at: number) => string): string | null {
  if (!attempt) return null;
  return attempt.auto
    ? `Se pidió automáticamente al entrar · ${formatAt(attempt.at)}`
    : `Último intento · ${formatAt(attempt.at)}`;
}
