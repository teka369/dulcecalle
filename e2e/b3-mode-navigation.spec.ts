import { expect, test, type Page } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** B3: navigation and Inicio per business mode; the sync pill never covers Fiados pendientes at 390px. */
const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });
const tabLabels = async (page: Page) => (await nav(page).getByRole("link").allInnerTexts()).map((t) => t.trim());

test("candy: the five tabs and the Nueva venta action, exactly as before", async ({ context, page }) => {
  await installFakeApi(context, { mode: "candy" });
  await warmUp(page);
  await page.goto("/");
  await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 15_000 });
  await expect(nav(page)).toHaveAttribute("data-mode", "candy");
  expect(await tabLabels(page)).toEqual(["Inicio", "Ventas", "Clientes", "Inventario", "Más"]);
  await expect(page.getByRole("link", { name: "Nueva venta" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Fiados pendientes" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Atención en inventario" })).toBeVisible();
});

test("fashion: Inicio / Inventario / Apartados / Más tabs; Vender action; customer credit is available; Apartados is an honest empty state", async ({ context, page }) => {
  await installFakeApi(context, { mode: "fashion" });
  await warmUp(page);
  await page.goto("/");
  await expect(nav(page)).toHaveAttribute("data-mode", "fashion", { timeout: 15_000 });
  expect(await tabLabels(page)).toEqual(["Inicio", "Inventario", "Apartados", "Más"]);
  // Vender is no longer a tab: it is the circular action beside the navigation.
  await expect(nav(page).getByRole("link", { name: "Vender" })).toHaveCount(0);
  const sell = page.getByRole("link", { name: "Vender ropa o calzado" });
  await expect(sell).toBeVisible();
  await expect(sell).toHaveAttribute("href", "/ventas/nueva");
  // Fashion now shares the credit dashboard with candy.
  await expect(page.getByText("Por cobrar")).toBeVisible();
  await sell.click();
  await expect(page).toHaveURL(/\/ventas\/nueva$/, { timeout: 15_000 });
  await page.goto("/");
  await nav(page).getByRole("link", { name: "Apartados" }).click();
  // B5: the real panel; with no apartados it is the honest empty state.
  await expect(page.getByTestId("layaways-empty")).toContainText("Aún no hay apartados", { timeout: 15_000 });
  await page.goto("/mas");
  await expect(page.getByRole("link", { name: "Clientes", exact: true })).toBeVisible({ timeout: 15_000 });
  await page.goto("/inventario");
  // B4: the variants empty state is gone; fashion shows the visual inventory instead.
  await expect(page.getByRole("heading", { name: "Inventario" }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="coming-soon"][data-kind="variantes"]')).toHaveCount(0);
  // Credit routes are no longer blocked by the fashion mode policy.
  await page.goto("/clientes/x/abono");
  await expect(page.getByTestId("mode-unavailable")).toHaveCount(0, { timeout: 15_000 });
});

test("ledger: Inicio / Ingresos / Estadísticas / Más; no caja or inventory in nav, Inicio or Más", async ({ context, page }) => {
  await installFakeApi(context, { mode: "ledger" });
  await warmUp(page);
  await page.goto("/");
  await expect(nav(page)).toHaveAttribute("data-mode", "ledger", { timeout: 15_000 });
  expect(await tabLabels(page)).toEqual(["Inicio", "Ingresos", "Estadísticas", "Más"]);
  await expect(page.getByRole("link", { name: "Nueva venta" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Atención en inventario" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Fiados pendientes" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /caja/i })).toHaveCount(0);
  await expect(page.locator('a[href="/inventario"], a[href^="/mas/caja"]')).toHaveCount(0);
  await nav(page).getByRole("link", { name: "Ingresos" }).click();
  await expect(page.getByTestId("ingresos-empty")).toBeVisible({ timeout: 15_000 }); // B7: the libreta is live
  await expect(page.getByTestId("coming-soon")).toHaveCount(0);
  await page.goto("/mas");
  await expect(page.getByRole("link", { name: "Mi negocio" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('a[href^="/mas/caja"], a[href="/inventario"]')).toHaveCount(0);
  await page.goto("/mas/estadisticas");
  await expect(nav(page).getByRole("link", { name: "Estadísticas" })).toHaveAttribute("aria-current", "page", { timeout: 15_000 });
  await page.goto("/inventario");
  await expect(page.getByTestId("mode-unavailable")).toHaveAttribute("data-feature", "inventory", { timeout: 15_000 });
  await page.goto("/mas/caja");
  await expect(page.getByTestId("mode-unavailable")).toHaveAttribute("data-feature", "caja", { timeout: 15_000 });
});

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Inicio: the sync pill sits inline in the hero and never overlaps Fiados pendientes, at any scroll", async ({ context, page }) => {
    await installFakeApi(context, { mode: "candy" });
    await warmUp(page);
    await page.goto("/");
    const fiados = page.getByRole("region", { name: "Fiados pendientes" });
    await expect(fiados.getByRole("link", { name: /Marta Cliente QA/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".sync-pill")).toHaveCount(0);
    // Healthy: no chip. With an issue (offline) the chip sits inline in the hero.
    await expect(page.getByTestId("sync-pill-inline")).toHaveCount(0);
    await context.setOffline(true);
    const pill = page.getByTestId("sync-pill-inline");
    await expect(pill).toBeVisible({ timeout: 15_000 });
    const overlaps = async () => {
      const a = await pill.boundingBox();
      const b = await fiados.boundingBox();
      if (!a || !b) return false;
      return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    };
    for (const y of [0, 200, 400, 10_000]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      expect(await overlaps()).toBe(false);
    }
    // Other screens keep the floating pill (for real issues).
    await context.setOffline(false);
    await page.goto("/mas");
    await expect(page.locator(".sync-pill")).toHaveCount(0);
    await context.setOffline(true);
    await expect(page.locator(".sync-pill")).toHaveCount(1, { timeout: 15_000 });
  });
});
