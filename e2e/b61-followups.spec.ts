import { expect, test } from "@playwright/test";
import { SALE, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** #61 QA follow-ups (dc-pr61 REPORT): split refund on the sale detail, business-TZ grouping, group order. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const iso = new Date().toISOString();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("BUG-61-1: a split refund reads «Reembolso $ 45.000 Nequi + $ 5.000 Efectivo» on the sale detail", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const sale = {
      id: SALE, customerId: null, paymentKind: "paid", method: "Nequi", saleTotal: 100000, amountReceived: 100000, credit: 0, note: null,
      occurredOn: today, createdAt: iso,
      lines: [{ id: id(621), productId: id(821), productName: "Blusa QA", qty: 2, unitPrice: 50000, unitCost: 20000, lineTotal: 100000 }],
    };
    await context.route(new RegExp(`/v1/sales/${SALE}(\\?.*)?$`), (r) => (r.request().method() === "GET" ? r.fulfill(json(sale)) : r.fallback()));
    await context.route(new RegExp(`/v1/sales/${SALE}/returns$`), (r) =>
      r.fulfill(json([{
        id: id(901), saleId: SALE, refundAmount: 50000, debtReduced: 0, method: "Nequi", note: null, occurredOn: today, createdAt: iso,
        refunds: [{ method: "Nequi", amount: 45000 }, { method: "Efectivo", amount: 5000 }],
        lines: [{ id: id(902), saleLineId: id(621), productId: id(821), qty: 1, unitPrice: 50000, unitCost: 20000 }],
      }])),
    );
    await warmUp(page);
    await page.goto(`/ventas/${SALE}`);
    await expect(page.getByText("Reembolso $ 45.000 Nequi + $ 5.000 Efectivo")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Reembolso $ 50.000 de Nequi")).toHaveCount(0);
  });
});
