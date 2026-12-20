import { expect, test } from "@playwright/test";
import { AUTH, BIZ, installFakeApi } from "./fixtures";

/**
 * Normal signup, no external services: email + password -> business active -> straight
 * into the app (Inicio). No «Revisa tu correo», no «pendiente de aprobación».
 * The API is faked: POST /v1/auth/register answers the ACTIVE session the backend returns.
 */
test("signup goes straight into the app at 390px, with no email/approval copy", async ({ context, page }) => {
  await installFakeApi(context);
  // Start signed out: drop the fixture session until the signup itself writes one.
  await context.addInitScript(() => {
    if (!sessionStorage.getItem("e2e-signup-started")) localStorage.removeItem("dulcecalle.auth");
  });
  let body: Record<string, unknown> | null = null;
  await context.route(/\/v1\/auth\/register$/, async (route) => {
    body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        status: "ACTIVE",
        user: AUTH.user,
        business: { id: BIZ, name: "Tienda QA", mode: "candy", timezone: "America/Bogota" },
        accessToken: AUTH.accessToken,
        refreshToken: AUTH.refreshToken,
      }),
    });
  });

  await page.goto("/register");
  await page.evaluate(() => sessionStorage.setItem("e2e-signup-started", "1"));
  await expect(page.getByText("Entras en cuanto termines.")).toBeVisible();
  await expect(page.getByText(/aprueba la cuenta|aprobación/i)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.locator("#reg-name").fill("Ana Prueba");
  await page.locator("#reg-email").fill("ana@example.invalid");
  await page.locator("#reg-password").fill("clave-segura-1");
  await page.locator("#reg-confirm").fill("clave-segura-1");
  await page.locator("#reg-store").fill("Tienda QA");
  await page.locator("#reg-mode").selectOption("candy");
  await page.getByRole("button", { name: "Crear cuenta" }).click();

  await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
  await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 30_000 });
  await expect(page.getByText(/Revisa tu correo|pendiente de aprobación/i)).toHaveCount(0);
  expect(body).toMatchObject({ email: "ana@example.invalid", storeName: "Tienda QA", mode: "candy" });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("dulcecalle.auth") ?? "{}"));
  expect(stored.accessToken).toBeTruthy();
  expect(stored.businessId).toBe(BIZ);
});
