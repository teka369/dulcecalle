import { describe, expect, it } from "vitest";
import { mapLayaway, mapProduct, mapVariant } from "./mappers";

const ID = "00000000-0000-4000-8000-000000000901";

describe("B5 mappers", () => {
  it("maps an apartado (money as integer COP, fixed day color)", () => {
    const l = mapLayaway({
      id: ID, number: "SG-AP-0001", status: "listo", customerId: null, customerName: "Laura", phone: null,
      createdBusinessDate: "2026-12-14", colorIndex: 4, dueDate: null, total: 100000, paid: 100000, balance: 0,
      refunded: 0, retained: null, retainReason: null, note: null, saleId: null, createdAt: "2026-12-14T15:00:00.000Z",
      lines: [{ id: "l1", productId: "p", variantId: "v", productName: "Camisa (S)", qty: 1, unitPrice: 100000, lineTotal: 100000 }],
      payments: [{ id: "x", kind: "deposit", amount: 100000, method: "Nequi", businessDate: "2026-12-14", paidAt: "2026-12-14T15:00:00.000Z" }],
      events: [{ id: "e", kind: "creado", amount: 100000, note: null, at: "2026-12-14T15:00:00.000Z" }],
    });
    expect(l).toMatchObject({ status: "listo", colorIndex: 4, balance: 0, lines: [{ variantId: "v" }], payments: [{ kind: "deposit", method: "Nequi" }] });
    expect(l).not.toHaveProperty("sale");
    expect(l).not.toHaveProperty("saleVoid");
  });
  it("maps the void reference of a delivered apartado (decision 9)", () => {
    const base = { id: ID, status: "entregado", customerName: "x", createdBusinessDate: "2026-12-14", total: 1, createdAt: 0, saleId: ID };
    expect(mapLayaway({ ...base, saleVoid: { reversalId: "r1", number: "SG-R-000001", occurredOn: "2026-12-14" } }).saleVoid).toEqual({ reversalId: "r1", number: "SG-R-000001" });
    expect(mapLayaway({ ...base, saleVoid: null })).not.toHaveProperty("saleVoid");
  });
  it("rejects unknown states and non-integer money", () => {
    const base = { id: ID, status: "activo", customerName: "x", createdBusinessDate: "2026-12-14", total: 1, createdAt: 0 };
    expect(() => mapLayaway({ ...base, status: "pendiente" })).toThrow();
    expect(() => mapLayaway({ ...base, total: 1.5 })).toThrow();
  });
  it("reserved appears only when > 0 (old payloads unchanged)", () => {
    const v = { id: ID, productId: ID, size: "S", color: null, sku: null, stock: 2 };
    expect(mapVariant(v)).not.toHaveProperty("reserved");
    expect(mapVariant({ ...v, reserved: 0 })).not.toHaveProperty("reserved");
    expect(mapVariant({ ...v, reserved: 2 }).reserved).toBe(2);
    const p = { id: ID, name: "C", category: "Ropa", price: 1, avgCost: 0, stock: 2, lowStockAt: 1, archivedAt: null, createdAt: 0, images: [] };
    expect(mapProduct({ ...p, reserved: 1 }).reserved).toBe(1);
    expect(mapProduct(p)).not.toHaveProperty("reserved");
  });
});
