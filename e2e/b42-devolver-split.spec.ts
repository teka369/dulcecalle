import { expect, test } from "@playwright/test";
import { SALE, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** B4.2 (B7 Q4): before confirming, Devolver shows the real refund split per method (server preview). */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const iso = new Date().toISOString();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const PID = id(841);
const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const PRODUCT = { id: PID, name: "Tenis Runner", category: "Calzado", price: 50000, avgCost: 20000, stock: 3, lowStockAt: 2, sellable: true, archivedAt: null, createdAt: iso, images: [], variants: [] };
const SALE_ROW = {
  id: SALE, customerId: null, paymentKind: "paid", method: "Nequi", saleTotal: 100000, amountReceived: 100000, credit: 0, note: null, occurredOn: today, createdAt: iso,
  lines: [{ id: id(641), productId: PID, productName: "Tenis Runner", qty: 2, unitPrice: 50000, unitCost: 20000, lineTotal: 100000 }],
};

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("mixed apartado sale: «Reembolso por método» shows $ 45.000 Nequi + $ 5.000 Efectivo before confirming", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const asked: string[] = [];
    await context.route(/\/v1\/products(\?.*)?$/, (r) => (r.request().method() === "GET" ? r.fulfill(json([PRODUCT])) : r.fallback()));
    await context.route(new RegExp(`/v1/products/${PID}(\\?.*)?$`), (r) => r.fulfill(json(PRODUCT)));
    await context.route(new RegExp(`/v1/sales/${SALE}(\\?.*)?$`), (r) => (r.request().method() === "GET" ? r.fulfill(json(SALE_ROW)) : r.fallback()));
    await context.route(new RegExp(`/v1/sales/${SALE}/returns$`), (r) => r.fulfill(json([])));
    await context.route(new RegExp(`/v1/sales/${SALE}/refund-preview`), (r) => {
      asked.push(new URL(r.request().url()).searchParams.get("amount") ?? "");
      return r.fulfill(json({ amount: 50000, method: "Nequi", parts: [{ method: "Nequi", amount: 45000 }, { method: "Efectivo", amount: 5000 }] }));
    });
    await warmUp(page);
    await page.goto(`/ventas/${SALE}/devolver`);
    await expect(page.getByText("Tenis Runner").first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Agregar uno de Tenis Runner" }).click();
    await expect(page.getByText(/Reembolso \$\s45\.000 Nequi \+ \$\s5\.000 Efectivo/)).toBeVisible();
    expect(asked).toContain("50000");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
