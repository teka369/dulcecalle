import { expect, test } from "@playwright/test";

/** Hidden Super Admin shortcut: seven deliberate taps on the Ventika logo. */
test("login: 7 quick taps on the Ventika logo open the protected Super Admin portal; 6 do not", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  const logo = page.getByRole("button", { name: "VENTIKA", exact: true });
  await expect(logo).toBeVisible();
  for (let i = 0; i < 6; i++) await logo.click();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/login$/);
  await logo.click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Súper administrador" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar al panel" })).toBeVisible();
});
