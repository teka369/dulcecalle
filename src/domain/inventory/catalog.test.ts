import { describe, expect, it } from "vitest";
import { adminSizeChips, availabilityLine, availableSizesOf, capChips, catalogViewKey, categoriesOf, customerSizes, customerStatus, filterCustomerProducts, shareCardFields, sizeGroups, stepperBounds, unitKind } from "./catalog";
import type { FashionProduct, FashionVariant } from "./fashion";

const v = (id: string, size: string, stock: number, extra: Partial<FashionVariant> = {}): FashionVariant => ({ id, size, color: null, stock, ...extra });
const shoe = (variants: FashionVariant[], extra: Partial<FashionProduct & { category: string }> = {}) => ({
  id: "p", name: "Tenis Runner", price: 189000, category: "Calzado",
  stock: variants.reduce((s, x) => s + x.stock, 0), variants, ...extra,
});

/** Juan's scenarios (B4.2): one data (size + stock), two ways to show it, never a range. */
describe("B4.2 catalog — Juan's scenarios", () => {
  const p = shoe([v("a", "39", 4), v("b", "40", 2), v("c", "41", 5)]);

  it("1–3: «39 - 4», «40 - 2», «41 - 5» in the admin view", () => {
    expect(adminSizeChips(p, 2).map((c) => c.label)).toEqual(["39 - 4", "40 - 2", "41 - 5"]);
  });

  it("4: size and quantity are separate data (size string, stock number)", () => {
    const g = sizeGroups(p);
    expect(g.map((x) => [x.size, x.physical])).toEqual([["39", 4], ["40", 2], ["41", 5]]);
    expect(typeof g[1]!.size).toBe("string");
    expect(typeof g[1]!.physical).toBe("number");
  });

  it("5: «40 - 2» is size 40 with 2 units, never a range 40→2 (no dash parsing anywhere)", () => {
    const odd = shoe([v("x", "39-4", 1), v("y", "40", 2)], { category: "Calzado" });
    const chips = adminSizeChips(odd, 2);
    // a size literally named «39-4» stays one size with its own stock; nothing is expanded
    expect(chips.map((c) => [c.size, c.physical])).toEqual([["40", 2], ["39-4", 1]]);
    expect(customerSizes(odd).shown.map((s) => s.size)).toEqual(["40", "39-4"]);
  });

  it("6: a sale lowers the stock → the same data shows the new availability", () => {
    const after = shoe([v("a", "39", 3), v("b", "40", 2), v("c", "41", 5)]);
    expect(customerSizes(after).shown[0]!.long).toBe("Talla 39 · 3 pares disponibles");
    expect(adminSizeChips(after, 2)[0]!.label).toBe("39 - 3");
  });

  it("7: an apartado subtracts from AVAILABLE (customer) but the admin sees physical + reserved", () => {
    const held = shoe([v("a", "39", 4), v("b", "40", 2, { reserved: 1 }), v("c", "41", 5)]);
    const admin = adminSizeChips(held, 2);
    expect(admin[1]).toMatchObject({ label: "40 - 2", reservedLabel: "(1 apartado)", state: "low" });
    expect(customerSizes(held).shown.map((s) => s.short)).toEqual(["39 · 4 pares", "40 · 1 par", "41 · 5 pares"]);
  });

  it("8: singular/plural and unit by category (pares for Calzado, unidades for Ropa)", () => {
    const one = shoe([v("a", "40", 1)]);
    expect(customerSizes(one).shown[0]).toMatchObject({ long: "Talla 40 · 1 par disponible", short: "40 · 1 par", ariaLabel: "Talla 40, 1 par disponible" });
    const shirt = { id: "s", name: "Blusa", price: 50000, category: "Ropa", stock: 4, variants: [v("m", "M", 3), v("l", "L", 1)] };
    expect(customerSizes(shirt).shown.map((s) => s.long)).toEqual(["Talla M · 3 unidades disponibles", "Talla L · 1 unidad disponible"]);
    // category missing → the preset its sizes belong to
    expect(unitKind({ category: "General", variants: [v("a", "38", 1)] })).toBe("par");
    expect(unitKind({ category: "General", variants: [v("a", "M", 1)] })).toBe("unidad");
  });

  it("9: sizes at 0 are hidden for the customer (Ver tallas agotadas) and struck in the admin", () => {
    const some = shoe([v("a", "39", 4), v("b", "42", 0), v("c", "43", 1, { reserved: 1 })]);
    const c = customerSizes(some);
    expect(c.shown.map((s) => s.size)).toEqual(["39"]);
    expect(c.soldOut.map((s) => s.long)).toEqual(["Talla 42 · Agotada", "Talla 43 · Agotada"]);
    const admin = adminSizeChips(some, 2);
    expect(admin.map((x) => [x.label, x.state])).toEqual([["39 - 4", "normal"], ["42 - 0", "out"], ["43 - 1", "held"]]);
  });

  it("10: colors of a size are added together (customer and admin)", () => {
    const colors = shoe([v("a", "39", 2, { color: "Negro" }), v("b", "39", 2, { color: "Blanco", reserved: 1 }), v("c", "40", 1, { color: "Negro" })]);
    expect(adminSizeChips(colors, 2).map((x) => [x.label, x.reservedLabel])).toEqual([["39 - 4", "(1 apartado)"], ["40 - 1", null]]);
    expect(customerSizes(colors).shown.map((s) => s.short)).toEqual(["39 · 3 pares", "40 · 1 par"]);
  });
});

describe("B4.2 catalog helpers", () => {
  it("status: «Últimas» when some size has ≤ threshold available, «Agotado» when nothing", () => {
    expect(customerStatus(shoe([v("a", "39", 4), v("b", "40", 2)]), 2)).toBe("low");
    expect(customerStatus(shoe([v("a", "39", 4)]), 2)).toBe("ok");
    expect(customerStatus(shoe([v("a", "39", 1, { reserved: 1 })]), 2)).toBe("out");
  });
  it("availability date and «+N» capping", () => {
    expect(availabilityLine("2026-12-13")).toBe("Disponibilidad al 13/12/2026");
    expect(capChips([1, 2, 3, 4, 5, 6], 6)).toEqual({ visible: [1, 2, 3, 4, 5, 6], more: 0 });
    expect(capChips([1, 2, 3, 4, 5, 6, 7, 8], 6)).toEqual({ visible: [1, 2, 3, 4, 5], more: 3 });
  });
  it("admin stepper never goes below what is reserved", () => {
    expect(stepperBounds({ stock: 2, reserved: 1 })).toEqual({ min: 1 });
    expect(stepperBounds({ stock: 2 })).toEqual({ min: 0 });
  });
  it("admin aria-label says stock, apartados and state", () => {
    const held = shoe([v("b", "40", 2, { reserved: 1 })]);
    expect(adminSizeChips(held, 2)[0]!.ariaLabel).toBe("Talla 40, 2 en stock, 1 apartado, stock bajo");
  });
});

describe("B4.2 customer filters, view key and the shared card data", () => {
  const a = shoe([v("a", "39", 4), v("b", "40", 0)], { id: "a", name: "Tenis Runner" });
  const b = shoe([v("c", "38", 1, { reserved: 1 }), v("d", "41", 3)], { id: "b", name: "Bota Cuero" });
  const blusa = { id: "s", name: "Blusa Lino", price: 50000, category: "Ropa", stock: 3, variants: [v("m", "M", 3)] };
  const all = [a, b, blusa];

  it("filters by search, category and a size that still has AVAILABLE units", () => {
    expect(filterCustomerProducts(all, { query: "bota", category: null, size: null }).map((p) => p.id)).toEqual(["b"]);
    expect(filterCustomerProducts(all, { query: "", category: "ropa", size: null }).map((p) => p.id)).toEqual(["s"]);
    expect(filterCustomerProducts(all, { query: "", category: null, size: "39" }).map((p) => p.id)).toEqual(["a"]);
    // 40 has 0 and 38 is fully reserved: neither is offered to the customer
    expect(filterCustomerProducts(all, { query: "", category: null, size: "40" })).toEqual([]);
    expect(filterCustomerProducts(all, { query: "", category: null, size: "38" })).toEqual([]);
  });
  it("categories and available sizes come out in a stable order (preset order: Ropa, then Calzado)", () => {
    expect(categoriesOf(all)).toEqual(["Calzado", "Ropa"]);
    expect(availableSizesOf(all)).toEqual(["M", "39", "41"]);
  });
  it("the switch is remembered per business", () => {
    expect(catalogViewKey("biz-1")).not.toBe(catalogViewKey("biz-2"));
  });
  it("the shared image only carries public fields and AVAILABLE sizes (no cost, physical, reserved, sku)", () => {
    const held = { ...shoe([v("a", "39", 4, { sku: "SKU-1", reserved: 1 }), v("b", "40", 2)], { id: "z", name: "Tenis Runner" }), avgCost: 90000 };
    const f = shareCardFields(held, undefined, { name: "Boutique Ana", logoUrl: null, businessInitials: "BA", dateKey: "2026-12-13" }, null);
    expect(f.sizes).toEqual(["Talla 39 · 3 pares", "Talla 40 · 2 pares"]);
    expect(f.availability).toBe("Disponibilidad al 13/12/2026");
    expect(f.soldOut).toBe(false);
    expect(Object.keys(f).sort()).toEqual(["availability", "businessInitials", "businessName", "logoUrl", "photoUrl", "price", "productInitials", "productName", "sizes", "soldOut"]);
    expect(JSON.stringify(f)).not.toMatch(/SKU-1|90000|avgCost|reserved|physical/);
    expect(shareCardFields(shoe([v("a", "39", 1, { reserved: 1 })]), undefined, { name: null, logoUrl: null, businessInitials: "", dateKey: "2026-12-13" }, null).soldOut).toBe(true);
  });
});
