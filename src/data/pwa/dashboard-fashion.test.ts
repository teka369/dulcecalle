import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadDashboardResult } from "./dashboard";

/** B5 — fashion's Inicio: «Apartados activos» (count + pending) and per-variant low stock. */
const BIZ = "11111111-1111-4111-8111-111111111111";
const api = {
  session: { businessId: BIZ, authenticated: true },
  products: { list: vi.fn() },
  customers: { list: vi.fn(), ledger: vi.fn() },
  sales: { list: vi.fn(), returns: vi.fn() },
  cash: { today: vi.fn() },
  business: { get: vi.fn() },
  auth: { businesses: vi.fn() },
  inventory: { moves: vi.fn() },
  layaways: { list: vi.fn() },
};
vi.mock("./api", () => ({ getPwaApi: () => api }));

const v = (size: string, stock: number) => ({ id: size, productId: "p", size, color: null, sku: null, stock });
const layaway = (balance: number) => ({ id: String(balance), balance });

describe("fashion dashboard", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.clearAllMocks();
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, val: string) => void store.set(k, val),
      removeItem: (k: string) => void store.delete(k),
    });
    api.products.list.mockResolvedValue([
      { id: "a", name: "M=3", stock: 3, lowStockAt: 5, price: 1, variants: [v("M", 3)] },
      { id: "b", name: "S=1", stock: 9, lowStockAt: 5, price: 1, variants: [v("S", 1), v("L", 8)] },
    ]);
    api.customers.list.mockResolvedValue([]);
    api.sales.list.mockResolvedValue([]);
    api.cash.today.mockResolvedValue({ moves: [], session: null });
    api.inventory.moves.mockResolvedValue([]);
    api.sales.returns.mockResolvedValue([]);
    api.layaways.list.mockImplementation(async (status: string) => (status === "activo" ? [layaway(70_000), layaway(20_000)] : [layaway(0)]));
  });

  it("fashion: active apartados = activo + listo with their pending balance; low stock by the threshold", async () => {
    api.business.get.mockResolvedValue({ id: BIZ, name: "Moda", mode: "fashion", modesConfig: {} });
    const { snapshot } = await loadDashboardResult(api as never);
    expect(snapshot.layaways).toEqual({ count: 3, pending: 90_000 });
    expect(api.layaways.list.mock.calls.map((c) => c[0]).sort()).toEqual(["activo", "listo"]);
    expect(snapshot.lowStock.map((r) => [r.name, r.lowStockAt])).toEqual([["S=1", 2]]);
  });

  it("candy: no apartados query, no card, candy low-stock rule", async () => {
    api.business.get.mockResolvedValue({ id: BIZ, name: "Dulces", mode: "candy", modesConfig: {} });
    const { snapshot } = await loadDashboardResult(api as never);
    expect(snapshot.layaways).toBeNull();
    expect(api.layaways.list).not.toHaveBeenCalled();
    expect(snapshot.lowStock.map((r) => r.name).sort()).toEqual(["M=3"]);
  });

  it("fashion: a failed apartados read leaves the card out (never a fake 0)", async () => {
    api.business.get.mockResolvedValue({ id: BIZ, name: "Moda", mode: "fashion", modesConfig: {} });
    api.layaways.list.mockRejectedValue(new Error("x"));
    const { snapshot, complete } = await loadDashboardResult(api as never);
    expect(snapshot.layaways).toBeNull();
    expect(complete).toBe(false);
  });
});
