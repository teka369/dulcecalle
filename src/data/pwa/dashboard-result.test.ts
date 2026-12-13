import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "@/data/errors";
import { loadDashboardResult } from "./dashboard";

const api = {
  session: { businessId: "11111111-1111-4111-8111-111111111111", authenticated: false },
  products: { list: vi.fn() },
  customers: {
    list: vi.fn(),
    ledger: vi.fn(),
  },
  sales: {
    list: vi.fn(),
    returns: vi.fn(),
  },
  cash: { today: vi.fn() },
  business: { get: vi.fn() },
  auth: { businesses: vi.fn() },
  inventory: { moves: vi.fn() },
};

vi.mock("./api", () => ({ getPwaApi: () => api }));

function seedAllOk() {
  api.products.list.mockResolvedValue([]);
  api.customers.list.mockResolvedValue([]);
  api.sales.list.mockResolvedValue([]);
  api.cash.today.mockResolvedValue({ moves: [], session: null });
  api.customers.ledger.mockResolvedValue({ customer: {}, initials: [], sales: [], payments: [] });
  api.inventory.moves.mockResolvedValue([]);
  api.sales.returns.mockResolvedValue([]);
}

describe("loadDashboardResult completeness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedAllOk();
  });

  it("marks complete when every subquery succeeds", async () => {
    const result = await loadDashboardResult();
    expect(result.complete).toBe(true);
    expect(result.networkFailure).toBe(false);
    expect(result.snapshot.emptyDb).toBe(true);
  });

  it("marks partial without network cause on a server subquery failure", async () => {
    api.customers.list.mockResolvedValue([{ id: "c1", name: "Rosa", debt: 0 }]);
    api.customers.ledger.mockRejectedValue(new ApiError("INTERNAL", "Falla.", 500));
    const result = await loadDashboardResult();
    expect(result.complete).toBe(false);
    expect(result.networkFailure).toBe(false);
  });

  it("marks partial with network cause when a subquery loses transport", async () => {
    api.customers.list.mockResolvedValue([{ id: "c1", name: "Rosa", debt: 0 }]);
    api.customers.ledger.mockRejectedValue(new NetworkError("offline"));
    const result = await loadDashboardResult();
    expect(result.complete).toBe(false);
    expect(result.networkFailure).toBe(true);
  });

  it("lets core query failures propagate", async () => {
    const err = new ApiError("INTERNAL", "Falla.", 500);
    api.sales.list.mockRejectedValue(err);
    await expect(loadDashboardResult()).rejects.toBe(err);
  });
});

describe("OBS-5 businessLabel comes from GET /v1/business (displayName → name), not /v1/me", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.clearAllMocks();
    seedAllOk();
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    api.session.authenticated = true;
  });
  afterEach(() => {
    api.session.authenticated = false;
    vi.unstubAllGlobals();
  });

  it("uses displayName when set", async () => {
    api.business.get.mockResolvedValue({ id: ID, name: "Dulces Ana", displayName: "Ana Sweet", logoUrl: null });
    const { snapshot } = await loadDashboardResult();
    expect(snapshot.businessLabel).toBe("Ana Sweet");
    expect(api.business.get).toHaveBeenCalledTimes(1);
  });

  it("falls back to name, and reuses the device cache without asking again", async () => {
    api.business.get.mockResolvedValue({ id: ID, name: "Dulces Ana", displayName: null, logoUrl: null });
    expect((await loadDashboardResult()).snapshot.businessLabel).toBe("Dulces Ana");
    expect((await loadDashboardResult()).snapshot.businessLabel).toBe("Dulces Ana");
    expect(api.business.get).toHaveBeenCalledTimes(1);
  });

  it("GET /v1/business fails and no cache: falls back to the name from the session's businesses list", async () => {
    api.business.get.mockRejectedValue(new NetworkError("offline"));
    api.auth.businesses.mockResolvedValue([
      { id: "other", name: "Otra", timezone: "America/Bogota", role: "owner" },
      { id: ID, name: "Dulces Ana", timezone: "America/Bogota", role: "owner" },
    ]);
    expect((await loadDashboardResult()).snapshot.businessLabel).toBe("Dulces Ana");
    expect(api.auth.businesses).toHaveBeenCalledTimes(1);
    // Offline afterwards: the remembered name keeps the header from going blank.
    api.auth.businesses.mockRejectedValue(new NetworkError("offline"));
    expect((await loadDashboardResult()).snapshot.businessLabel).toBe("Dulces Ana");
  });

  it("is null only when neither the business nor the businesses list can be read and nothing is remembered", async () => {
    api.business.get.mockRejectedValue(new NetworkError("offline"));
    api.auth.businesses.mockRejectedValue(new NetworkError("offline"));
    expect((await loadDashboardResult()).snapshot.businessLabel).toBeNull();
  });
});
