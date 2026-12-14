import { expect, test, type BrowserContext } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B5 follow-ups (Jefecito): «Apartados activos» on fashion's Inicio (count +
 * pending balance), and a delivered apartado whose sale was voided stays
 * «Entregado» and shows the void.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const iso = new Date().toISOString();
const row = (n: number, status: string, balance: number, extra: Record<string, unknown> = {}) => ({
  id: id(n), number: `SG-AP-000${n % 10}`, status, customerId: null, customerName: `Clienta ${n}`, phone: null,
  createdBusinessDate: "2026-12-14", colorIndex: 4, dueDate: null, total: 100000, paid: 100000 - balance, balance,
  refunded: 0, retained: null, retainReason: null, note: null, saleId: null, createdAt: iso,
  lines: [], payments: [], events: [{ id: id(n + 50), kind: "creado", amount: null, note: null, at: iso }], ...extra,
});

async function layaways(context: BrowserContext, rows: ReturnType<typeof row>[]) {
  await context.route(/\/v1\/layaways(\/.*)?(\?.*)?$/, (r) => {
    const url = new URL(r.request().url());
    const status = url.searchParams.get("status") ?? "all";
    const p = url.pathname.replace(/^.*\/v1/, "");
    const body = p === "/layaways" ? rows.filter((x) => status === "all" || x.status === status) : rows.find((x) => p.endsWith(x.id));
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("fashion Inicio: «Apartados activos» shows the pending balance and the count (activo + listo), links to /apartados", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await layaways(context, [row(1, "activo", 70000), row(2, "activo", 20000), row(3, "listo", 0), row(4, "entregado", 0), row(5, "cancelado", 0)]);
    await warmUp(page);
    await page.goto("/");
    const card = page.getByRole("link", { name: /Apartados activos/ });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText(/\$\s?90\.000/);
    await expect(card).toContainText("3 apartados");
    await card.click();
    await expect(page).toHaveURL(/\/apartados$/);
  });

  test("candy Inicio has no apartados card", async ({ context, page }) => {
    await installFakeApi(context, { mode: "candy" });
    await warmUp(page);
    await page.goto("/");
    await expect(page.getByText("Stock bajo").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Apartados activos")).toHaveCount(0);
  });

  test("a delivered apartado whose sale was voided stays «Entregado» and shows the void", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await layaways(context, [row(6, "entregado", 0, { saleId: id(99), saleVoid: { reversalId: id(98), number: "SG-R-000007", occurredOn: "2026-12-14" } })]);
    await warmUp(page);
    await page.goto("/apartados");
    await page.getByRole("button", { name: "Entregados", exact: true }).click();
    await page.getByTestId("layaway-card").first().click();
    const detail = page.getByTestId("layaway-detail");
    await expect(detail).toBeVisible({ timeout: 15_000 });
    await expect(detail).toContainText("Entregado");
    await expect(detail.getByTestId("layaway-sale-void")).toHaveText("Venta anulada · SG-R-000007");
  });
});
