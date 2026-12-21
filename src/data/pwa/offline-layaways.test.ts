import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetLocalDbForTests, getLocalDb } from "../local/db";
import { NetworkError } from "../errors";

const BUSINESS_A = "11111111-1111-4111-8111-111111111111";
const BUSINESS_B = "22222222-2222-4222-8222-222222222222";
let businessId = BUSINESS_A;

vi.mock("../http/session", () => ({
  getPwaAuthSession: () => ({ businessId }),
}));
vi.mock("./api", () => ({
  getPwaApi: () => ({ layaways: { list: vi.fn() } }),
}));

import {
  LAYAWAYS_SNAPSHOT_KIND,
  loadLayawaysWithOfflineFallback,
  saveLayawaysSnapshot,
} from "./offline-layaways";

const row = {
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

beforeEach(async () => {
  businessId = BUSINESS_A;
  await __resetLocalDbForTests();
});

describe("layaways offline snapshot", () => {
  it("caches a complete server response for the current business", async () => {
    const result = await loadLayawaysWithOfflineFallback({
      online: true,
      fetchRows: async () => [row],
    });
    expect(result).toMatchObject({ data: [row], source: "server" });
    const saved = await getLocalDb().snapshots.get(`${BUSINESS_A}::${LAYAWAYS_SNAPSHOT_KIND}`);
    expect(saved?.payload).toEqual([row]);
  });

  it("reads the last list without making a request when offline", async () => {
    await saveLayawaysSnapshot([row], BUSINESS_A, 1234);
    const fetchRows = vi.fn(async () => [row]);
    const result = await loadLayawaysWithOfflineFallback({ online: false, fetchRows });
    expect(result).toEqual({ data: [row], source: "cache", capturedAt: 1234 });
    expect(fetchRows).not.toHaveBeenCalled();
  });

  it("never exposes another business' snapshot", async () => {
    await saveLayawaysSnapshot([row], BUSINESS_A, 1234);
    businessId = BUSINESS_B;
    const result = await loadLayawaysWithOfflineFallback({ online: false });
    expect(result).toEqual({ data: [], source: "none", capturedAt: null });
  });

  it("returns a truthful empty offline state when there is no prior snapshot", async () => {
    const result = await loadLayawaysWithOfflineFallback({ online: false });
    expect(result).toEqual({ data: [], source: "none", capturedAt: null });
  });

  it("falls back only on transport failure, not on business or permission errors", async () => {
    await saveLayawaysSnapshot([row], BUSINESS_A, 1234);
    await expect(
      loadLayawaysWithOfflineFallback({ online: true, fetchRows: async () => { throw new Error("403"); } }),
    ).rejects.toThrow("403");
    const cached = await loadLayawaysWithOfflineFallback({
      online: true,
      fetchRows: async () => { throw new NetworkError("offline"); },
    });
    expect(cached.source).toBe("cache");
  });
});
