import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetLocalDbForTests, getLocalDb } from "@/data/local/db";
import { resetOutboxStoreSingleton, resetOutboxSyncEngineSingleton } from "@/data/local/outbox";
import { resetLocalStoreSingleton } from "@/data/local/store";
import { resetCatalogReadCache } from "@/data/local/read-cache";
import { getPwaAuthSession } from "@/data/http/session";
import { BRANDING_STORAGE_KEY } from "@/data/pwa/business-branding";
import { PREP_AUTO_RETRY_MS, prepStore } from "./prepStore";

/** Automatic offline preparation: login/business load, mode gate, no duplicate runs, outbox integrity. */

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
  layaways: { list: vi.fn(async () => []) },
  inventory: { moves: vi.fn(async () => []) },
  production: { list: vi.fn(async () => []) },
  auth: { me: vi.fn(async () => null) },
  stats: { get: vi.fn(async (period: string) => ({ period, ventas: 0, emptyPeriod: true })) },
  business: { get: vi.fn(async () => ({ mode: "candy" })) },
};

vi.mock("@/data/pwa/api", () => ({ getPwaApi: () => api, getPrepPwaApi: () => api }));

const fetchSpy = vi.fn(async () => new Response("x", { status: 200 }));

function seedMode(mode: string | null) {
  const store = new Map<string, string>();
  if (mode) store.set(BRANDING_STORAGE_KEY, JSON.stringify({ businessId: BIZ, mode }));
  if (mode) api.business.get.mockResolvedValue({ mode });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

function installStubs(online = true) {
  const stored = new Map<string, Response>();
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("window", {
    navigator: { serviceWorker: { controller: {} } },
    caches: {
      open: async () => ({
        put: async (key: string, res: Response) => void stored.set(key, res),
        match: async (key: string) => stored.get(key) ?? undefined,
      }),
    },
    dispatchEvent: () => true,
  });
  vi.stubGlobal("navigator", {
    onLine: online,
    storage: { estimate: async () => ({ usage: 1048576, quota: 536870912 }), persist: async () => true },
  });
}

async function addPendingOutbox(): Promise<number> {
  const db = getLocalDb();
  await db.outbox.put({
    operationId: "22222222-2222-4222-8222-222222222222",
    businessId: BIZ,
    status: "pending",
    requestId: "33333333-3333-4333-8333-333333333333",
    localCreatedAt: Date.now(),
    entity: "sale",
    operation: "create",
    attempts: 0,
    nextAttemptAt: null,
    payload: {},
  } as never);
  return db.outbox.count();
}

describe("automatic offline preparation", () => {
  beforeEach(async () => {
    resetOutboxStoreSingleton();
    resetOutboxSyncEngineSingleton();
    resetLocalStoreSingleton();
    resetCatalogReadCache();
    await __resetLocalDbForTests();
    prepStore.__reset();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    getPwaAuthSession().businessId = BIZ;
    api.products.list.mockResolvedValue([]);
    api.customers.list.mockResolvedValue([]);
    api.suppliers.list.mockResolvedValue([]);
    installStubs(true);
    seedMode("candy");
  });

  for (const mode of ["candy", "fashion"] as const) {
    it(`${mode}: prepares by itself once the business is loaded`, async () => {
      seedMode(mode);
      await prepStore.evaluate();
      expect(prepStore.getSnapshot().phase).toBe("ready");
      expect(api.products.list).toHaveBeenCalled();
    });
  }

  it("ledger is online-only: no downloads, no network, no state", async () => {
    seedMode("ledger");
    await prepStore.evaluate();
    await prepStore.start();
    await prepStore.start({ refresh: true });
    expect(prepStore.getSnapshot().phase).toBe("idle");
    expect(prepStore.getSnapshot().modalOpen).toBe(false);
    expect(api.products.list).not.toHaveBeenCalled();
    expect(api.customers.list).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("waits while the business mode is unknown, then runs when it loads", async () => {
    seedMode(null);
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("idle");
    expect(api.products.list).not.toHaveBeenCalled();
    seedMode("fashion");
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("offline: never fires a network request", async () => {
    installStubs(false);
    await prepStore.evaluate();
    await prepStore.evaluate({ force: true });
    expect(prepStore.getSnapshot().phase).toBe("idle");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(api.products.list).not.toHaveBeenCalled();
  });

  it("resumes when the connection returns", async () => {
    installStubs(false);
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("idle");
    installStubs(true);
    await prepStore.evaluate({ force: true });
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("a prepared device is not downloaded again on later navigations", async () => {
    await prepStore.evaluate();
    api.products.list.mockClear();
    api.customers.list.mockClear();
    fetchSpy.mockClear();
    for (let i = 0; i < 3; i++) await prepStore.evaluate();
    expect(api.products.list).not.toHaveBeenCalled();
    expect(api.customers.list).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("simultaneous evaluations share one run", async () => {
    await Promise.all([prepStore.evaluate(), prepStore.evaluate(), prepStore.evaluate(), prepStore.start()]);
    const concurrent = api.products.list.mock.calls.length;
    expect(concurrent).toBeGreaterThan(0);
    // One more single full run reads the catalog exactly as often as the four callers together did.
    api.products.list.mockClear();
    await prepStore.start({ refresh: true });
    expect(api.products.list.mock.calls.length).toBe(concurrent);
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("after a failed run, navigating does not hammer the network; reconnecting retries at once", async () => {
    api.products.list.mockRejectedValue(new Error("boom"));
    await prepStore.evaluate();
    expect(prepStore.getSnapshot().phase).toBe("failed");
    const calls = api.products.list.mock.calls.length;
    await prepStore.evaluate();
    await prepStore.evaluate();
    expect(api.products.list.mock.calls.length).toBe(calls);
    expect(prepStore.getSnapshot().phase).toBe("failed");
    api.products.list.mockResolvedValue([]);
    await prepStore.evaluate({ force: true });
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("after the retry wait an automatic evaluation retries by itself", async () => {
    api.products.list.mockRejectedValue(new Error("boom"));
    await prepStore.evaluate();
    api.products.list.mockResolvedValue([]);
    const real = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => real() + PREP_AUTO_RETRY_MS + 1_000);
    await prepStore.evaluate();
    vi.restoreAllMocks();
    expect(prepStore.getSnapshot().phase).toBe("ready");
  });

  it("never deletes pending outbox operations, whether the run succeeds, fails or is skipped", async () => {
    expect(await addPendingOutbox()).toBe(1);
    await prepStore.evaluate();
    expect(await getLocalDb().outbox.count()).toBe(1);
    prepStore.__reset();
    api.products.list.mockRejectedValue(new Error("boom"));
    await prepStore.start({ refresh: true });
    expect(prepStore.getSnapshot().phase).toBe("failed");
    expect(await getLocalDb().outbox.count()).toBe(1);
    const row = await getLocalDb().outbox.get("22222222-2222-4222-8222-222222222222");
    expect(row?.status).toBe("pending");
  });

  it("a quota error tells the truth and keeps the outbox", async () => {
    await addPendingOutbox();
    const quota = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    api.products.list.mockRejectedValue(quota);
    await prepStore.start({ refresh: true });
    const failed = prepStore.getSnapshot().tasks.find((t) => t.status === "failed");
    expect(failed?.error).toMatch(/No hay espacio suficiente/);
    expect(failed?.error).toMatch(/No se borró nada pendiente/);
    expect(await getLocalDb().outbox.count()).toBe(1);
  });

  it("local readiness is not confirmation: the prep never writes to the outbox", async () => {
    const before = await getLocalDb().outbox.count();
    await prepStore.evaluate();
    expect(await getLocalDb().outbox.count()).toBe(before);
    expect(await getLocalDb().sales.count()).toBe(0);
  });
});
