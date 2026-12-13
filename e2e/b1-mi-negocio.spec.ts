import { expect, test } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** B1 (OBS-5, OBS-3): Inicio shows the business identity from GET /v1/business; Más → Mi negocio for the owner. */
test("inicio header: business initials + name (no logo yet), from GET /v1/business", async ({ context, page }) => {
  await installFakeApi(context);
  await warmUp(page);
  await page.goto("/");
  await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 15_000 });
  await expect(page.getByTestId("inicio-brand").getByTestId("brand-logo")).toHaveAttribute("data-brand-kind", "initials");
  await expect(page.getByTestId("inicio-brand")).toContainText("TQ");
});

test("owner: Más → Mi negocio shows the form, read-only mode and the logo-unavailable state", async ({ context, page }) => {
  await installFakeApi(context);
  await warmUp(page);
  await page.goto("/mas");
  const link = page.getByRole("link", { name: "Mi negocio" });
  await expect(link).toBeVisible({ timeout: 15_000 });
  await link.click();
  await expect(page.getByRole("heading", { name: "Mi negocio" })).toBeVisible();
  await expect(page.getByLabel("Nombre del negocio")).toHaveValue("Tienda QA");
  await expect(page.getByTestId("negocio-timezone")).toContainText("America/Bogota · no se puede cambiar");
  await expect(page.locator("select")).toHaveCount(0);
  await expect(page.getByTestId("negocio-mode")).toContainText("Dulcería");
  await expect(page.getByTestId("logo-unavailable")).toContainText("La subida de logo no está disponible");
});
