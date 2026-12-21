import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NetworkError } from "@/data/errors";
import { __resetLocalDbForTests, getLocalDb } from "@/data/local/db";
import { cleanupOutboxLocalEffect } from "@/data/local/outbox-cleanup";
import {
  resetOutboxStoreSingleton,
  resetOutboxSyncEngineSingleton,
} from "@/data/local/outbox";
import { resetLocalStoreSingleton } from "@/data/local/store";
import { paymentValues, createSaleWithOfflineFallback } from "./offline-sales";

const BIZ = "11111111-1111-4111-8111-111111111111";
const COMBO = "33333333-3333-4333-8333-333333333333";

const api = {
  session: { businessId: BIZ },
  sales: { create: vi.fn() },
};

vi.mock("./api", () => ({ getPwaApi: () => api }));
vi.mock("@/data/http/session", () => ({ getPwaAuthSession: () => api.session }));

describe("M6.5 offline sales validation", () => {
  it("accepts a fully paid cash sale", () => {
    expect(paymentValues({
      lines: [{ productId: "p", qty: 1 }],
      paymentKind: "paid",
      amountReceived: 500,
      method: "Efectivo",
    }, 500)).toEqual({ received: 500, credit: 0 });
  });

  it("calculates credit for a partial sale", () => {
    expect(paymentValues({
      lines: [{ productId: "p", qty: 1 }],
      paymentKind: "partial",
      customerId: "c",
      amountReceived: 300,
      method: "Nequi",
    }, 500)).toEqual({ received: 300, credit: 200 });
  });

  it("rejects a credit sale with received money", () => {
    expect(() => paymentValues({
      lines: [{ productId: "p", qty: 1 }],
      paymentKind: "credit",
      customerId: "c",
      amountReceived: 1,
    }, 500)).toThrow("La venta fiada no recibe dinero.");
  });
});

describe("insumo sale guard (offline mirror)", () => {
  beforeEach(async () => {
    resetOutboxStoreSingleton();
    resetOutboxSyncEngineSingleton();
    resetLocalStoreSingleton();
    await __resetLocalDbForTests();
    vi.clearAllMocks();
    api.session.businessId = BIZ;
  });

  it("keeps variant stock and customer debt consistent for an offline fashion fiado, including rejection rollback", async () => {
    const now = Date.now();
    const productId = "44444444-4444-4444-8444-444444444444";
    const customerId = "55555555-5555-4555-8555-555555555555";
    const variantId = "66666666-6666-4666-8666-666666666666";
    await getLocalDb().products.put({
      id: productId, businessId: BIZ, name: "Tenis negros", category: "Zapatos",
      price: 100000, avgCost: 50000, stock: 5, lowStockAt: 1, sellable: true, kind: "single",
      archivedAt: null, createdAt: now, updatedAt: now, images: [],
      variants: [{ id: variantId, productId, size: "39", color: "Negro", sku: null, stock: 3 }],
    } as never);
    await getLocalDb().customers.put({
      id: customerId, businessId: BIZ, code: null, name: "Cliente Ropa", phone: null,
      debt: 0, creditBalance: 0, archivedAt: null, createdAt: now, updatedAt: now,
    } as never);
    api.sales.create.mockRejectedValue(new NetworkError("offline"));
    const result = await createSaleWithOfflineFallback({
      lines: [{ productId, variantId, qty: 2, unitPrice: 90000 }],
      paymentKind: "credit", customerId, amountReceived: 0,
    }, "77777777-7777-4777-8777-777777777777");
    expect(result.mode).toBe("offline");
    const saleId = result.mode === "offline" ? result.saleId : "";
    const sale = await getLocalDb().sales.get(saleId);
    expect(sale).toMatchObject({ paymentKind: "credit", saleTotal: 180000, credit: 180000, amountReceived: 0 });
    const localLines = await getLocalDb().saleLines.toArray();
    expect(localLines.find((line) => line.saleId === saleId)).toMatchObject({ variantId, qty: 2, unitPrice: 90000 });
    let product = await getLocalDb().products.get(productId);
    expect(product?.stock).toBe(3);
    expect(product?.variants?.[0]?.stock).toBe(1);
    expect((await getLocalDb().customers.get(customerId))?.debt).toBe(180000);
    const outbox = await getLocalDb().outbox.get(saleId);
    expect((outbox?.payload as { lines: Array<{ variantId?: string }> }).lines[0]?.variantId).toBe(variantId);

    await cleanupOutboxLocalEffect(getLocalDb(), BIZ, outbox!, "reject");
    product = await getLocalDb().products.get(productId);
    expect(product?.stock).toBe(5);
    expect(product?.variants?.[0]?.stock).toBe(3);
    expect((await getLocalDb().customers.get(customerId))?.debt).toBe(0);
    expect(await getLocalDb().stockMoves.count()).toBe(0);
  });
  it("refuses to sell a combo offline without writing anything", async () => {
    const now = Date.now();
    await getLocalDb().products.put({
      id: COMBO,
      businessId: BIZ,
      name: "Combo enchiladas",
      category: "General",
      price: 105000,
      avgCost: 105000,
      stock: 1,
      lowStockAt: 5,
      sellable: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      images: [],
    } as never);
    api.sales.create.mockRejectedValue(new NetworkError("offline"));
    await expect(
      createSaleWithOfflineFallback(
        {
          lines: [{ productId: COMBO, qty: 1 }],
          paymentKind: "paid",
          amountReceived: 105000,
          method: "Efectivo",
        },
        "55555555-5555-4555-8555-555555555555",
      ),
    ).rejects.toThrow("insumo");
    expect(await getLocalDb().sales.count()).toBe(0);
    expect(await getLocalDb().stockMoves.count()).toBe(0);
  });
});
