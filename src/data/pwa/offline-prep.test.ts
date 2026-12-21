import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NetworkError } from "@/data/errors";
import { __resetLocalDbForTests, getLocalDb } from "@/data/local/db";
import {
  resetOutboxStoreSingleton,
  resetOutboxSyncEngineSingleton,
} from "@/data/local/outbox";
import { resetLocalStoreSingleton } from "@/data/local/store";
import { getPwaAuthSession } from "@/data/http/session";
import {
  PREP_VERSION,
  checkReadiness,
  prepTaskDefs,
  runPreparation,
  type PrepProgress,
} from "./offline-prep";
import { resetCatalogReadCache } from "@/data/local/read-cache";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER_BIZ = "22222222-2222-4222-8222-222222222222";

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

vi.mock("./api", () => ({ getPwaApi: () => api, getPrepPwaApi: () => api }));

function installCacheStubs(failPaths: string[] = []) {
  const stored = new Map<string, Response>();
  const cacheStorage = {
    open: async () => ({
      put: async (key: string, res: Response) => {
        stored.set(key, res);
      },
      match: async (key: string) => stored.get(key) ?? undefined,
    }),
  };
  vi.stubGlobal("fetch", async (input: string) => {
    if (failPaths.includes(input)) throw new NetworkError("offline");
    return new Response(`<html>${input}</html>`, {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
  });
  vi.stubGlobal("window", {
    navigator: { serviceWorker: { controller: {} } },
    caches: cacheStorage,
    dispatchEvent: () => true,
  });
  vi.stubGlobal("navigator", {
    onLine: true,
    serviceWorker: { controller: {} },
    storage: {
      estimate: async () => ({ usage: 1048576, quota: 536870912 }),
      persisted: async () => false,
      persist: async () => {
        throw new Error("preparation must not request persistence");
      },
    },
  });
  return stored;
}

function mockCatalogsEmpty() {
  api.products.list.mockResolvedValue([]);
  api.customers.list.mockResolvedValue([]);
  api.suppliers.list.mockResolvedValue([]);
}

describe("offline preparation", () => {
  beforeEach(async () => {
    resetOutboxStoreSingleton();
    resetOutboxSyncEngineSingleton();
    resetLocalStoreSingleton();
    resetCatalogReadCache();
    await __resetLocalDbForTests();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    api.session.businessId = BIZ;
    getPwaAuthSession().businessId = BIZ;
    mockCatalogsEmpty();
    installCacheStubs();
  });

  it("measures storage during preparation and does not request persistence", async () => {
    const order: string[] = [];
    vi.stubGlobal("navigator", {
      onLine: true,
      serviceWorker: { controller: {} },
      storage: {
        estimate: async () => {
          order.push("estimate");
          return { usage: 10 * 1048576, quota: 100 * 1048576 };
        },
        persisted: async () => {
          order.push("persisted");
          return false;
        },
        persist: async () => {
          order.push("persist");
          return true;
        },
      },
    });
    const row = await runPreparation(BIZ);
    const storage = row.tasks.find((t) => t.key === "sys:storage");
    expect(storage?.status).toBe("done");
    expect(storage?.detail).toBe("10 MB de 100 MB · protección: no");
    expect(order).not.toContain("persist");
    expect(order).toContain("persisted");
    expect(order).toContain("estimate");
  });

  it("starts not_ready and finishes ready with real progress", async () => {
    expect((await checkReadiness(BIZ)).status).toBe("not_ready");
    const seen: PrepProgress[] = [];
    const row = await runPreparation(BIZ, (p) => seen.push({ ...p }));
    expect(row.status).toBe("ready");
    // sys:sw + 4 history + media:thumbs + sys:storage + sys:verify
    const expected = prepTaskDefs().length + 8;
    expect(row.tasks).toHaveLength(expected);
    expect(row.tasks.every((t) => t.status === "done")).toBe(true);
    expect(seen.length).toBeGreaterThan(expected - 1);
    expect(seen[seen.length - 1]?.completed).toBe(expected);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
  });

  it("persists readiness across reload and isolates businesses", async () => {
await runPreparation(BIZ);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
    expect((await checkReadiness(OTHER_BIZ)).status).toBe("not_ready");
  });

  it("an existing device prepared before Apartados was added reads stale and re-prepares the Apartados document", async () => {
    const stored = installCacheStubs();
    await runPreparation(BIZ);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
    expect(PREP_VERSION).toBe(13);
    stored.delete("/apartados"); // old device: Apartados document was not part of preparation version 11
    expect((await checkReadiness(BIZ)).status).toBe("stale");
    await runPreparation(BIZ);
    expect(stored.has("/apartados")).toBe(true);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
  });

  it("loop/v1 paged history: a device prepared at PREP_VERSION 9 (history cut at 200 by the paged server) reads stale and re-prepares", async () => {
    await runPreparation(BIZ);
    expect(PREP_VERSION).toBe(13);
    const db = getLocalDb();
    const row = (await db.prepState.get("readiness::" + BIZ))!;
    await db.prepState.put({ ...row, prepVersion: 9 });
    expect((await checkReadiness(BIZ)).status).toBe("stale");
    await runPreparation(BIZ);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
  });

  it("prefetches the Apartados data snapshot during preparation only for fashion businesses", async () => {
    const layaway = {
      id: "33333333-3333-4333-8333-333333333333",
      number: "AP-0001",
      status: "activo" as const,
      customerId: null,
      customerName: "Ana",
      phone: null,
      createdBusinessDate: "2026-12-21",
      colorIndex: 2,
      dueDate: null,
      total: 100000,
      paid: 20000,
      balance: 80000,
      refunded: 0,
      retained: null,
      retainReason: null,
      note: null,
      saleId: null,
      createdAt: 1,
      lines: [],
      payments: [],
      events: [],
    };
    api.business.get.mockResolvedValue({ mode: "fashion" });
    api.layaways.list.mockResolvedValue([layaway] as never);
    const ready = await runPreparation(BIZ);
    expect(ready.status).toBe("ready");
    expect(api.layaways.list).toHaveBeenCalledWith("all");
    const snapshot = await getLocalDb().snapshots.get(`${BIZ}::layaways`);
    expect(snapshot?.payload).toEqual([layaway]);

    await __resetLocalDbForTests();
    api.business.get.mockResolvedValue({ mode: "candy" });
    api.layaways.list.mockClear();
    await runPreparation(BIZ);
    expect(api.layaways.list).not.toHaveBeenCalled();
  });

  it("marks readiness stale if the Apartados snapshot is missing", async () => {
    await runPreparation(BIZ);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
    await getLocalDb().snapshots.delete(`${BIZ}::layaways`);
    expect((await checkReadiness(BIZ)).status).toBe("stale");
  });

  it("goes stale when a catalog snapshot disappears", async () => {
    await runPreparation(BIZ);
    await getLocalDb().cacheMeta.delete(`${BIZ}::products`);
    expect((await checkReadiness(BIZ)).status).toBe("stale");
  });

  it("a failed document marks the run failed without blocking data tasks", async () => {
    installCacheStubs(["/ventas"]);
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("failed");
    const doc = row.tasks.find((t) => t.key === "doc:/ventas");
    expect(doc?.status).toBe("failed");
    expect(doc?.error).toBeTruthy();
    const catalog = row.tasks.find((t) => t.key === "catalog:products");
    expect(catalog?.status).toBe("done");
    expect((await checkReadiness(BIZ)).status).toBe("failed");
  });

  it("retry after failure can complete", async () => {
    installCacheStubs(["/ventas"]);
    await runPreparation(BIZ);
    installCacheStubs();
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("ready");
  });

  it("concurrent callers share a single run", async () => {
    const [first, second] = await Promise.all([runPreparation(BIZ), runPreparation(BIZ)]);
    expect(second).toBe(first);
    expect(first.status).toBe("ready");
  });

  it("creates no outbox operations and no business rows", async () => {
    await runPreparation(BIZ);
    expect(await getLocalDb().outbox.count()).toBe(0);
    expect(await getLocalDb().sales.count()).toBe(0);
    expect(await getLocalDb().customers.count()).toBe(0);
    expect(await getLocalDb().customerPayments.count()).toBe(0);
  });

  it("empty catalogs count as cached and preserve pending rows (D2)", async () => {
    const now = Date.now();
    const requestId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    await getLocalDb().customers.put({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      businessId: BIZ,
      code: null,
      name: "Local",
      phone: null,
      debt: 0,
      archivedAt: null,
      requestId,
      createdAt: now,
      updatedAt: now,
    });
    const { getOutboxStore } = await import("@/data/local/outbox");
    await getOutboxStore().enqueue({
      operationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      businessId: BIZ,
      entity: "customer",
      operation: "create",
      requestId,
      payload: { name: "Local" },
    });
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("ready");
    const rows = await getLocalDb().customers.where("businessId").equals(BIZ).toArray();
    expect(rows.map((r) => r.id)).toContain("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  });

  it("does not require entity documents even when Dexie already has rows", async () => {
    const now = Date.now();
    const product = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    await getLocalDb().customers.put({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      businessId: BIZ, code: null, name: "Rosa", phone: null, debt: 0,
      archivedAt: null, createdAt: now, updatedAt: now,
    });
    await getLocalDb().products.put({
      id: product,
      businessId: BIZ, name: "Gomitas", category: "General", price: 500,
      avgCost: 100, stock: 5, lowStockAt: 5, archivedAt: null,
      createdAt: now, updatedAt: now, images: [],
    });
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("ready");
    const keys = row.tasks.map((task) => task.key);
    expect(keys.some((key) => key.includes("/clientes/aaaaaaaa"))).toBe(false);
    expect(keys.some((key) => key.includes(`/inventario/${product}`))).toBe(false);
    expect(keys.some((key) => key.includes("deuda-inicial"))).toBe(false);
    expect(keys.some((key) => key.includes("/mas/datos"))).toBe(false);
    expect(await getLocalDb().cacheMeta.get(`${BIZ}::products`)).toBeTruthy();
    expect((await checkReadiness(BIZ)).status).toBe("ready");
  });

  it("fails document tasks clearly when the SW does not control the page", async () => {
    vi.stubGlobal("window", {
      navigator: {},
      caches: { open: async () => ({ put: async () => {} }) },
      dispatchEvent: () => true,
    });
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("failed");
    const sw = row.tasks.find((t) => t.key === "sys:sw");
    expect(sw?.status).toBe("failed");
    expect(sw?.error).toContain("modo sin conexión");
    expect(row.tasks.find((t) => t.key === "catalog:products")?.status).toBe("done");
  });

  it("prefetches primary thumbs best-effort and reports the count", async () => {
    const now = Date.now();
    const remote = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Gomitas",
      category: "General",
      price: 500,
      avgCost: 100,
      stock: 5,
      lowStockAt: 5,
      archivedAt: null,
      createdAt: now,
      images: [
        {
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          productId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          publicId: "dulcecalle/biz/products/prod/req",
          secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/x.jpg",
          version: 1,
          width: 100,
          height: 100,
          format: "jpg",
          bytes: 500,
          position: 0,
          isPrimary: true,
          altText: null,
          createdAt: now,
        },
      ],
    };
    api.products.list.mockResolvedValue([remote]);
    const row = await runPreparation(BIZ);
    const thumbs = row.tasks.find((t) => t.key === "media:thumbs");
    expect(thumbs?.status).toBe("done");
    expect(thumbs?.detail).toBe("1 de 1 fotos");
  });

  it("task list covers documents, catalogs and summaries", () => {
    const defs = prepTaskDefs();
    expect(defs.filter((d) => d.group === "app")).toHaveLength(22);
    expect(defs.filter((d) => d.group === "catalogos")).toHaveLength(3);
    expect(defs.filter((d) => d.group === "resumen")).toHaveLength(5);
    expect(defs).toHaveLength(30);
    const keys = defs.map((d) => d.key);
    expect(keys).toContain("doc:/apartados");
    expect(keys).toContain("doc:/inventario/proveedores/nuevo");
    expect(keys).not.toContain("doc:/inventario/proveedores");
    expect(keys).toContain("doc:/mas/estadisticas");
    expect(keys).toContain("doc:/mas/apariencia");
    expect(keys).toContain("doc:/mas/portal");
    expect(keys).toContain("doc:/mas/gastos/nuevo");
    expect(keys).toContain("doc:/mas/caja/aporte");
    expect(keys).toContain("doc:/mas/caja/retiro");
    expect(keys).toContain("doc:/mas/caja/cerrar");
    expect(keys).not.toContain("doc:/mas/datos");
    expect(keys.some((k) => k.includes("deuda-inicial"))).toBe(false);
    expect(keys).toContain("catalog:products");
    expect(keys).toContain("snapshot:dashboard");
    expect(keys).toContain("snapshot:layaways");
  });

  it("verifies static documents only and ignores entity HTML", async () => {
    const saleId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const now = Date.now();
    await getLocalDb().sales.put({
      id: saleId,
      businessId: BIZ,
      customerId: null,
      paymentKind: "paid",
      method: "Efectivo",
      saleTotal: 500,
      amountReceived: 500,
      credit: 0,
      requestId: "req-sale",
      note: null,
      occurredOn: "2026-09-27",
      createdAt: now,
      updatedAt: now,
    });
    await getLocalDb().products.put({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      businessId: BIZ,
      name: "Gomitas",
      category: "General",
      price: 500,
      avgCost: 100,
      stock: 5,
      lowStockAt: 5,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      images: [],
    });
    const stored = installCacheStubs();
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("ready");
    expect(row.prepVersion).toBe(PREP_VERSION);
    const declared = row.tasks
      .filter((task) => task.key.startsWith("doc:"))
      .map((task) => task.key.slice(4));
    expect(declared).not.toContain(`/ventas/${saleId}/devolver`);
    expect(declared).not.toContain("/inventario/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/perdido");
    expect(declared).toContain("/inventario");
    expect(declared).toContain("/ventas/nueva");
    expect(declared.some((path) => path.includes("deuda-inicial"))).toBe(false);
    expect(declared).not.toContain("/mas/datos");
    for (const path of declared) {
      expect(stored.has(path)).toBe(true);
    }
    const verify = row.tasks.find((task) => task.key === "sys:verify");
    expect(verify?.status).toBe("done");
    expect(verify?.detail).toBe(`${declared.length} pantallas revisadas`);
  });

  it("is not ready when a required static document is missing", async () => {
    const stored = installCacheStubs();
    await runPreparation(BIZ);
    expect((await checkReadiness(BIZ)).status).toBe("ready");
    stored.delete("/inventario");
    expect((await checkReadiness(BIZ)).status).toBe("stale");
  });

  it("is not ready when catalog meta is missing", async () => {
    await runPreparation(BIZ);
    await getLocalDb().cacheMeta.delete(`${BIZ}::customers`);
    expect((await checkReadiness(BIZ)).status).toBe("stale");
  });

  it("offline mid-run fails honestly instead of claiming ready", async () => {
    installCacheStubs(["/", "/ventas"]);
    api.products.list.mockRejectedValue(new NetworkError("offline"));
    const row = await runPreparation(BIZ);
    expect(row.status).toBe("failed");
    expect(row.tasks.some((t) => t.status === "failed")).toBe(true);
  });
});
