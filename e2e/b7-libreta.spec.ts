import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { emptyIncomeStats, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B7 ledger mode (libreta de ingresos) at 390 px: list + totals, register with an
 * included tax (preview = server math), reversal pair, Estadísticas with «Ver tabla»,
 * Inicio ledger cards, Impuestos only in ledger. No horizontal overflow.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const IVA = { id: id(900), name: "IVA", rateBp: 1900, mode: "included", active: true };

const entry = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n), number: `DC-IN-${String(n).padStart(4, "0")}`, businessDate: today, category: "Servicios", description: null, method: "Nequi",
  grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000, status: "vigente", reversalOfId: null, reversalOf: null, reversedBy: null,
  correctsId: null, corrects: null, correctedBy: null, reason: null,
  taxes: [{ taxRateId: IVA.id, name: "IVA", rateBp: 1900, mode: "included", taxCOP: 19_000 }], createdAt: new Date().toISOString(), ...over,
});

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

async function ledgerApi(context: BrowserContext, entries: unknown[], posted: unknown[] = []) {
  await installFakeApi(context, { mode: "ledger" });
  await context.route(/\/v1\/tax-rates(\?.*)?$/, (r) => (r.request().method() === "GET" ? r.fulfill(json([IVA])) : r.fallback()));
  await context.route(/\/v1\/income-entries\/categories(\?.*)?$/, (r) => r.fulfill(json(["Servicios", "Arreglos"])));
  await context.route(/\/v1\/income-entries(\?.*)?$/, (r) => {
    if (r.request().method() === "POST") {
      posted.push(r.request().postDataJSON());
      return r.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(entry(50)) });
    }
    const list = entries as Array<{ status: string; grossCOP: number; taxCOP: number; netCOP: number }>;
    const sum = (k: "grossCOP" | "taxCOP" | "netCOP") => list.reduce((s, e) => s + e[k], 0);
    return r.fulfill(json({ entries, totals: { grossCOP: sum("grossCOP"), taxCOP: sum("taxCOP"), netCOP: sum("netCOP"), count: list.length }, rows: list.length, truncated: false }));
  });
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("Ingresos: entries, reversal pair nets to 0 in the totals, no overflow", async ({ context, page }) => {
    await ledgerApi(context, [
      entry(1),
      entry(2, { category: "Arreglos", method: "Efectivo", grossCOP: 50_000, taxCOP: 0, netCOP: 50_000, taxes: [], status: "reversado", reversedBy: { id: id(3), number: "DC-IN-0003" } }),
      entry(3, { category: "Arreglos", method: "Efectivo", grossCOP: -50_000, taxCOP: 0, netCOP: -50_000, taxes: [], status: "reverso", reversalOfId: id(2), reversalOf: { id: id(2), number: "DC-IN-0002" } }),
    ]);
    await warmUp(page);
    await page.goto("/ingresos");
    await expect(page.getByTestId("income-card")).toHaveCount(3, { timeout: 15_000 });
    const totals = page.getByTestId("income-totals");
    await expect(totals).toContainText("$ 119.000");
    await expect(totals).toContainText("$ 100.000");
    await expect(page.getByTestId("income-card").nth(1)).toContainText("Reversado");
    // both entries of the pair show the link to each other
    await expect(page.getByTestId("income-card").nth(1).getByTestId("income-link")).toHaveText("Reversado por DC-IN-0003");
    await expect(page.getByTestId("income-card").nth(2).getByTestId("income-link")).toHaveText("Reverso de DC-IN-0002");
    await expect(page.getByTestId("income-card").first().getByTestId("income-link")).toHaveCount(0);
    await noOverflow(page);
  });

  test("Registrar ingreso with IVA 19 % incluido: preview 100.000 + 19.000, POST carries amount and tax ids", async ({ context, page }) => {
    const posted: unknown[] = [];
    await ledgerApi(context, [], posted);
    await warmUp(page);
    await page.goto("/ingresos");
    await expect(page.getByTestId("ingresos-empty")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: /Registrar ingreso/ }).click();
    const form = page.getByTestId("income-form");
    await expect(form).toBeVisible();
    await form.getByLabel("Monto").fill("119000");
    await form.getByPlaceholder(/Servicios/).fill("Servicios");
    await form.getByRole("button", { name: "Nequi" }).click();
    await form.getByRole("checkbox", { name: /IVA 19/ }).check();
    const preview = page.getByTestId("income-preview");
    await expect(preview).toContainText("$ 119.000");
    await expect(preview).toContainText("$ 19.000");
    await expect(preview).toContainText("$ 100.000");
    await noOverflow(page);
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ amount: 119_000, category: "Servicios", method: "Nequi", taxRateIds: [IVA.id] });
  });

  test("Estadísticas (ledger): totals + charts with «Ver tabla»; Inicio shows the ledger cards, not the sales hero", async ({ context, page }) => {
    await ledgerApi(context, [entry(1)]);
    const stats = {
      ...emptyIncomeStats(today, today),
      totals: { grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000, count: 1 },
      byDay: [{ date: today, netCOP: 100_000 }],
      byCategory: [{ category: "Servicios", grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000 }],
      byMethod: [
        { method: "Efectivo", grossCOP: 0, taxCOP: 0, netCOP: 0 },
        { method: "Nequi", grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000 },
        { method: "Transferencia", grossCOP: 0, taxCOP: 0, netCOP: 0 },
      ],
      byTax: [{ taxRateId: IVA.id, name: "IVA", rateBp: 1900, mode: "included", taxCOP: 19_000 }],
      byMonth: [{ month: today.slice(0, 7), grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000, count: 1 }],
      hasTaxRates: true,
    };
    await context.route(/\/v1\/income\/stats(\?.*)?$/, (r) => r.fulfill(json(stats)));
    await warmUp(page);
    await page.goto("/mas/estadisticas");
    const box = page.getByTestId("ledger-stats");
    await expect(box).toBeVisible({ timeout: 15_000 });
    await expect(box).toContainText("$ 100.000");
    const toggle = page.getByRole("button", { name: "Ver tabla" }).first();
    await toggle.click();
    await expect(page.getByTestId("chart-table").first()).toBeVisible();
    await noOverflow(page);

    await page.goto("/");
    await expect(page.getByTestId("ledger-inicio")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("ledger-card-hoy")).toContainText("$ 100.000");
    await expect(page.getByLabel("Ventas de hoy")).toHaveCount(0);
    await noOverflow(page);
  });

  test("ledger: /mas/impuestos lists the tax rates", async ({ context, page }) => {
    await ledgerApi(context, []);
    await warmUp(page);
    await page.goto("/mas/impuestos");
    await expect(page.getByTestId("tax-rate-row")).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByTestId("tax-rate-row").first()).toContainText("IVA");
    await noOverflow(page);
  });

  test("fashion: /mas/impuestos is not available", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await warmUp(page);
    await page.goto("/mas/impuestos");
    await expect(page.getByTestId("mode-unavailable")).toHaveAttribute("data-feature", "ingresos", { timeout: 15_000 });
  });
});
