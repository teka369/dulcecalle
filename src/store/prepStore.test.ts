import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetLocalDbForTests } from "@/data/local/db";
import {
  resetOutboxStoreSingleton,
  resetOutboxSyncEngineSingleton,
} from "@/data/local/outbox";
import { resetLocalStoreSingleton } from "@/data/local/store";
import { resetCatalogReadCache } from "@/data/local/read-cache";
import { getPwaAuthSession } from "@/data/http/session";
import { BRANDING_STORAGE_KEY } from "@/data/pwa/business-branding";
import { prepStore } from "./prepStore";

const BIZ = "11111111-1111-4111-8111-111111111111";

const api = {
  session: { businessId: BIZ },
  products: { list: vi.fn() },
  customers: { list: vi.fn(), ledger: vi.fn(async () => ({ customer: {}, initials: [], sales: [], payments: [] })) },
  suppliers: { list: vi.fn() },
  sales: { list: vi.fn(async () => []), returns: vi.fn(async () => []) },
  cash: {
    today: vi.fn(async () => ({ moves: [], session: null, localDate: "2026-10-04", expected: { efectivo: 0, nequi: 0, total: 0 }, closed: false })),
    expenses: vi.fn(async () => []),
    moves: vi.fn(async () => []),
  },
  inventory: { moves: vi.fn(async () => []) },
  production: { list: vi.fn(async () => []) },
  auth: { me: vi.fn(async () => null) },
  stats: { get: vi.fn(async (period: string) => ({ period, ventas: 0, emptyPeriod: true })) },
  business: { get: vi.fn(async () => ({ mode: "candy" })) },
  layaways: { list: vi.fn(async () => []) },
};

vi.mock("@/data/pwa/api", () => ({ getPwaApi: () => api, getPrepPwaApi: () => api }));

/** Business mode as the branding cache holds it once the business has loaded. */
function seedMode(mode: string | null) {
  const store = new Map<string, string>();
  if (mode) store.set(BRANDING_STORAGE_KEY, JSON.stringify({ businessId: BIZ, mode }));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

function installStubs(online = true) {
  const stored = new Map<string, Response>();
  vi.stubGlobal("fetch", async () => new Response("x", { status: 200 }));
  vi.stubGlobal("window", {
    navigator: { serviceWorker: { controller: {} } },
    caches: {
      open: async () => ({
        put: async (key: string, res: Response) => {
          stored.set(key, res);
        },
        match: async (key: string) => stored.get(key) ?? undefined,
      }),
    },
    dispatchEvent: () => true,
  });
  vi.stubGlobal("navigator", {
    onLine: online,
    storage: {
      estimate: async () => ({ usage: 1048576, quota: 536870912 }),
      persist: async () => true,
    },
  });
}

describe("prepStore evaluate/start", () => {
  beforeEach(async () => {
    resetOutboxStoreSingleton();
    resetOutboxSyncEngineSingleton();
    resetLocalStoreSingleton();
    resetCatalogReadCache();
    await __resetLocalDbForTests();
    prepStore.__reset();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    getPwaAuthSession().businessId = null;
    api.products.list.mockResolvedValue([]);
    api.customers.list.mockResolvedValue([]);
    api.suppliers.list.mockResolvedValue([]);
    installStubs(true);
    seedMode("candy");
  });

  it("stays idle without a business session", async () => {
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("idle");
    expect(prepStore.getSnapshot().modalOpen).toBe(false);
  });

  it("runs to ready and opens the blocking modal", async () => {
    getPwaAuthSession().businessId = BIZ;
    await prepStore.evaluate();
    const snap = prepStore.getSnapshot();
    expect(snap.phase).toBe("ready");
    expect(snap.modalOpen).toBe(true);
    expect(snap.completed).toBe(snap.total);
    // 20 static docs + 3 catalogs + 4 history + 5 snapshots + 1 thumbs + 3 sistema.
    expect(snap.total).toBe(38);
    expect(snap.lastReadyAt).toBeGreaterThan(0);
  });

  it("skips work when already ready and keeps the modal closed", async () => {
    getPwaAuthSession().businessId = BIZ;
    await prepStore.evaluate();
    api.products.list.mockClear();
    await prepStore.evaluate();
    expect(api.products.list).not.toHaveBeenCalled();
    expect(prepStore.getSnapshot().modalOpen).toBe(false);
  });

  it("concurrent starts share one run", async () => {
    getPwaAuthSession().businessId = BIZ;
    const [first, second] = await Promise.all([prepStore.start(), prepStore.start()]);
    expect(first).toBeUndefined();
    expect(second).toBeUndefined();
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("keeps the app usable while preparation continues after dismiss", async () => {
    getPwaAuthSession().businessId = BIZ;
    const pending = prepStore.evaluate();
    prepStore.continueUsing();
    expect(prepStore.getSnapshot().modalOpen).toBe(false);
    await pending;
    expect(prepStore.getSnapshot().phase).toBe("ready");
    expect(prepStore.getSnapshot().dismissed).toBe(true);
  });

  it("does nothing while offline", async () => {
    getPwaAuthSession().businessId = BIZ;
    installStubs(false);
    await prepStore.start();
    expect(prepStore.getSnapshot().phase).toBe("idle");
  });

  it("B1: an offline boot of a prepared device reports ready (lastReadyAt) without starting prep", async () => {
    getPwaAuthSession().businessId = BIZ;
    await prepStore.evaluate();
    const readyAt = prepStore.getSnapshot().lastReadyAt;
    prepStore.__reset();
    api.products.list.mockClear();
    installStubs(false);
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("ready");
    expect(prepStore.getSnapshot().lastReadyAt).toBe(readyAt);
    expect(api.products.list).not.toHaveBeenCalled();
  });

  it("B1: offline without a completed prep stays idle", async () => {
    getPwaAuthSession().businessId = BIZ;
    installStubs(false);
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("idle");
    expect(prepStore.getSnapshot().lastReadyAt).toBeNull();
  });
});
