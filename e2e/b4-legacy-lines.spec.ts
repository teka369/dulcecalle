import { expect, test, type BrowserContext } from "@playwright/test";
import { SALE, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B4 follow-up: a sale line sold BEFORE its product had sizes/colors can still be returned or voided.
 * The UI asks for the target size/color per line (pre-shown when known, or after 409
 * LEGACY_LINE_HAS_VARIANTS) and resends with variantId. Money is unchanged.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PID = id(821);
const LINE = id(621);
const V_M = id(831);
const V_L = id(832);
const iso = new Date().toISOString();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const VARIANTS = [
  { id: V_M, productId: PID, size: "M", color: "Azul", sku: null, stock: 2, archivedAt: null },
  { id: V_L, productId: PID, size: "L", color: "Azul", sku: null, stock: 3, archivedAt: null },
];
const PRODUCT = { id: PID, name: "Blusa QA", category: "Ropa", price: 50000, avgCost: 20000, stock: 5, lowStockAt: 2, sellable: true, archivedAt: null, createdAt: iso, images: [], variants: VARIANTS };
/** Sold without variantId: a legacy line. */
const LEGACY_SALE = {
  id: SALE, customerId: null, paymentKind: "paid", method: "Efectivo", saleTotal: 100000, amountReceived: 100000, credit: 0, note: null,
  occurredOn: today, createdAt: iso,
  lines: [{ id: LINE, productId: PID, productName: "Blusa QA", qty: 2, unitPrice: 50000, unitCost: 20000, lineTotal: 100000 }],
};
const legacyErr = { status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "LEGACY_LINE_HAS_VARIANTS", message: "Elige a qué talla o color vuelven las unidades." } }) };

type Call = { path: string; body: Record<string, unknown>; dryRun: boolean };

async function routes(context: BrowserContext, calls: Call[]) {
  await context.route(/\/v1\/products(\?.*)?$/, (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([PRODUCT]) }) : r.fallback(),
  );
  await context.route(new RegExp(`/v1/products/${PID}(\\?.*)?$`), (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PRODUCT) }) : r.fallback(),
  );
  await context.route(new RegExp(`/v1/sales/${SALE}(\\?.*)?$`), (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(LEGACY_SALE) }) : r.fallback(),
  );
  await context.route(new RegExp(`/v1/sales/${SALE}/returns$`), async (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    const body = r.request().postDataJSON();
    calls.push({ path: "returns", body, dryRun: false });
    const line = body.lines[0];
    if (!line.variantId) return r.fulfill(legacyErr);
    return r.fulfill({
      status: 201, contentType: "application/json",
      body: JSON.stringify({ id: id(901), saleId: SALE, refundAmount: 50000, debtReduced: 0, method: "Efectivo", note: null, occurredOn: today, createdAt: iso, lines: [{ id: id(902), saleLineId: LINE, productId: PID, variantId: line.variantId, qty: line.qty, unitPrice: 50000, unitCost: 20000 }] }),
    });
  });
  await context.route(new RegExp(`/v1/sales/${SALE}/void(\\?.*)?$`), async (r) => {
    const body = r.request().postDataJSON();
    const dryRun = new URL(r.request().url()).searchParams.get("dryRun") === "true";
    calls.push({ path: "void", body, dryRun });
    if (!Array.isArray(body.lines) || !body.lines[0]?.variantId) return r.fulfill(legacyErr);
    return r.fulfill({
      status: dryRun ? 200 : 201, contentType: "application/json",
      body: JSON.stringify({ ...(dryRun ? { dryRun: true } : { id: id(903), number: "DC-R-000001" }), reasonCode: body.reasonCode, effects: { cashMoves: [], stockMoves: [{ productId: PID, delta: 2 }], debtBefore: null, debtAfter: null, creditBefore: null, creditAfter: null, cashOut: 100000 }, warnings: [], blockers: [] }),
    });
  });
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("return: legacy line shows the size/color picker and resends with the chosen variant", async ({ context, page }) => {
    const calls: Call[] = [];
    await installFakeApi(context, { mode: "fashion" });
    await routes(context, calls);
    await warmUp(page);
    await page.goto(`/ventas/${SALE}/devolver`);
    await expect(page.getByText("Blusa QA").first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Agregar uno de Blusa QA" }).click();
    const picker = page.getByTestId("legacy-targets");
    await expect(picker).toBeVisible();
    await expect(page.getByRole("button", { name: /Devolver \$/ })).toBeDisabled();
    await picker.locator(`[data-variant="${V_L}"]`).click();
    await page.getByRole("button", { name: /Devolver \$/ }).click();
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]!.body.lines).toEqual([{ saleLineId: LINE, qty: 1, variantId: V_L }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test("return: when the picker was not pre-shown, the 409 shows it instead of an error, then resends", async ({ context, page }) => {
    const calls: Call[] = [];
    await installFakeApi(context, { mode: "fashion" });
    await routes(context, calls);
    // Stale catalog on this phone: the first product read has no variants yet (no pre-show); later reads know them.
    let productReads = 0;
    await context.route(new RegExp(`/v1/products/${PID}(\\?.*)?$`), (r) => {
      if (r.request().method() !== "GET") return r.fallback();
      productReads += 1;
      const body = productReads <= 1 ? { ...PRODUCT, variants: [] } : PRODUCT;
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await context.route(/\/v1\/products(\?.*)?$/, (r) =>
      r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ ...PRODUCT, variants: [] }]) }) : r.fallback(),
    );
    await warmUp(page);
    await page.goto(`/ventas/${SALE}/devolver`);
    await expect(page.getByText("Blusa QA").first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Agregar uno de Blusa QA" }).click();
    await expect(page.getByTestId("legacy-targets")).toHaveCount(0);
    await page.getByRole("button", { name: /Devolver \$/ }).click();
    await expect.poll(() => calls.length).toBe(1);
    expect((calls[0]!.body.lines as Array<{ variantId?: string }>)[0]!.variantId).toBeUndefined();
    const picker = page.getByTestId("legacy-targets");
    await expect(picker).toBeVisible();
    await picker.locator(`[data-variant="${V_M}"]`).click();
    await page.getByRole("button", { name: /Devolver \$/ }).click();
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[1]!.body.lines).toEqual([{ saleLineId: LINE, qty: 1, variantId: V_M }]);
  });

  test("void: legacy line asks the size/color in the sheet and voids with it", async ({ context, page }) => {
    const calls: Call[] = [];
    await installFakeApi(context, { mode: "fashion" });
    await routes(context, calls);
    await warmUp(page);
    await page.goto(`/ventas/${SALE}`);
    await page.getByRole("button", { name: "Anular venta" }).click({ timeout: 15_000 });
    const dialog = page.getByRole("dialog");
    const picker = dialog.getByTestId("legacy-targets");
    await expect(picker).toBeVisible();
    await dialog.getByRole("radio", { name: "Duplicado" }).check();
    await expect(dialog.getByRole("button", { name: "Anular venta" })).toBeDisabled();
    await picker.locator(`[data-variant="${V_M}"]`).click();
    await expect.poll(() => calls.filter((c) => c.dryRun && Array.isArray(c.body.lines)).length).toBeGreaterThan(0);
    await dialog.getByRole("button", { name: "Anular venta" }).click();
    await expect.poll(() => calls.filter((c) => !c.dryRun).length).toBe(1);
    const real = calls.find((c) => !c.dryRun)!;
    expect(real.body.lines).toEqual([{ saleLineId: LINE, variantId: V_M }]);
  });
});
