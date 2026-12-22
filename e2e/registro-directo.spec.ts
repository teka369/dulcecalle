import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

/**
 * Public registration is review-first in production. This regression protects
 * the visible approval requirement and the mobile layout at 390px.
 */
test("signup communicates mandatory approval and remains usable at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/register");

  await expect(page.getByRole("heading", { name: "Crear cuenta" })).toBeVisible();
  await expect(page.getByText(/el acceso se habilita cuando Ventika apruebe la solicitud/i)).toBeVisible();
  await expect(page.getByText(/Entras en cuanto termines\./i)).toHaveCount(0);
  await expect(page.locator("form")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
