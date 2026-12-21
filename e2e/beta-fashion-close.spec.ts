import { expect, test } from "@playwright/test";
import { PROD, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P1 = id(5001);
const P2 = id(5002);

const FASHION_PRODUCTS = [
  {
    ...PROD,
    id: P1,
    name: "Tenis Runner",
    category: "Calzado",
    description: "Cuero liviano diario",
    price: 189_000,
    avgCost: 90_000,
    stock: 4,
    lowStockAt: 2,
    images: [],
    variants: [
      { id: id(5101), productId: P1, size: "39", color: "Negro", sku: null, stock: 4, archivedAt: null },
    ],
  },
  {
    ...PROD,
    id: P2,
    name: "Camisa Lino",
    category: "Ropa",
    description: "Fresca 100% lino",
    price: 95_000,
    avgCost: 40_000,
    stock: 3,
    lowStockAt: 2,
    images: [],
    variants: [
      { id: id(5102), productId: P2, size: "M", color: "Hueso", sku: null, stock: 3, archivedAt: null },
    ],
  },
];

test.describe("VENTIKA fashion beta close", () => {
  test("Phase 2, 3, 4, 5, 6: no combo/me-lo-comi in fashion, read-only card + Editar, live swatch + duplicate warning", async ({
    context,
    page,
  }) => {
    await installFakeApi(context, { mode: "fashion" });
    const products = structuredClone(FASHION_PRODUCTS);
    await context.route(/\/v1\/products/, async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "GET" && url.pathname === "/v1/products") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(products) });
      }
      if (route.request().method() === "GET" && url.pathname === `/v1/products/${P1}`) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(products[0]) });
      }
      if (route.request().method() === "PATCH" && url.pathname === `/v1/products/${P1}`) {
        const patch = route.request().postDataJSON() as Record<string, unknown>;
        Object.assign(products[0]!, patch);
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(products[0]) });
      }
      if (url.pathname.endsWith("/moves")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
      return route.fallback();
    });

    await warmUp(page);
    await page.goto("/inventario/nuevo");
    // Phase 2: no "Combo para preparar" in fashion
    await expect(page.getByText("Combo para preparar")).toHaveCount(0);
    // Phase 3: separated "Me lo regalaron" and "No conozco el costo todavía"
    await expect(page.getByTestId("prod-gifted")).toBeVisible();
    await expect(page.getByTestId("prod-unknown-cost")).toBeVisible();

    // Phase 5: product detail read-only + Editar -> Cancelar discard -> Guardar
    await page.goto(`/inventario/${P1}`);
    const card = page.getByTestId("product-info-card");
    await expect(card).toBeVisible();
    await expect(page.locator("#editar-nombre-prod")).toBeDisabled();
    await expect(page.locator("#editar-nombre-prod")).toHaveClass(/field-ro/);
    // Phase 4: no "Me lo comí" tile in fashion; "Ajuste" tile present
    await expect(page.getByRole("link", { name: "Me lo comí" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Ajuste" })).toBeVisible();

    // Enter edit mode -> focus moves to Nombre
    await page.getByTestId("product-info-edit").click();
    await expect(page.locator("#editar-nombre-prod")).toBeFocused();
    await page.locator("#editar-nombre-prod").fill("Tenis Runner Pro");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByText("¿Descartar los cambios?")).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(page.locator("#editar-nombre-prod")).toHaveValue("Tenis Runner");
    await expect(page.locator("#editar-nombre-prod")).toBeDisabled();

    // Save edit -> returns to read-only with updated name
    await page.getByTestId("product-info-edit").click();
    await page.locator("#editar-nombre-prod").fill("Tenis Runner V2");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.locator("#editar-nombre-prod")).toBeDisabled();
    await expect(page.locator("#editar-nombre-prod")).toHaveValue("Tenis Runner V2");

    // Phase 6: live swatch, unknown neutral without altering text, duplicate warning blocks Agregar
    await page.getByTestId("open-variant-add").click();
    const colorInput = page.locator("#var-color-input");
    await colorInput.fill("Tornasol galaxia");
    await expect(colorInput).toHaveValue("Tornasol galaxia");
    await expect(page.getByTestId("unknown-color-hint")).toBeVisible();

    await page.locator("#var-size-other").fill("39");
    await colorInput.fill("Negra"); // canonical match with existing 39 · Negro
    await expect(page.getByTestId("variant-duplicate")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ya existe" })).toBeDisabled();
  });

  test("Phase 7: unauthenticated /catalogo/[token] renders responsive grid, zero VENTIKA, no PIN, and handles 410/404", async ({
    page,
  }) => {
    const token = "pub-token-valid-1234567890abcdef";
    await page.route(`**/v1/public/catalog/${token}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          business: { name: "Moda Urbana", logoUrl: null, timezone: "America/Bogota" },
          generatedAt: "2026-12-21T12:00:00.000Z",
          timezone: "America/Bogota",
          products: [
            {
              id: P1,
              name: "Tenis Runner",
              category: "Calzado",
              description: "Cuero liviano diario",
              price: 189_000,
              available: 3,
              images: [],
              variants: [{ size: "39", color: "Negro", available: 3 }],
            },
            {
              id: P2,
              name: "Camisa Lino",
              category: "Ropa",
              description: "Fresca 100% lino",
              price: 95_000,
              available: 2,
              images: [],
              variants: [{ size: "M", color: "Hueso", available: 2 }],
            },
          ],
        }),
      }),
    );
    await page.route("**/v1/public/catalog/disabled-tok", (route) =>
      route.fulfill({ status: 410, contentType: "application/json", body: JSON.stringify({ error: { code: "LINK_REVOKED" } }) }),
    );
    await page.route("**/v1/public/catalog/missing-tok", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_FOUND" } }) }),
    );

    // No session at all -> loads directly
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/catalogo/${token}`);
    await expect(page.getByRole("heading", { level: 1, name: "Moda Urbana" })).toBeVisible();
    await expect(page.getByTestId("public-product-card")).toHaveCount(2);

    // Zero VENTIKA and zero PIN UI in DOM
    const bodyText = await page.locator("body").innerText();
    expect(bodyText.toUpperCase()).not.toContain("VENTIKA");
    expect(bodyText).not.toContain("PIN");
    const robots = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robots).toContain("noindex");

    // Open detail modal & verify description + available sizes
    await page.getByTestId("public-product-card").first().click();
    await expect(page.getByTestId("public-product-detail")).toBeVisible();
    await expect(page.getByText("Cuero liviano diario")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("public-product-detail")).toHaveCount(0);

    // 410 disabled & 404 invalid
    await page.goto("/catalogo/disabled-tok");
    await expect(page.getByTestId("public-catalog-disabled")).toBeVisible();
    await page.goto("/catalogo/missing-tok");
    await expect(page.getByTestId("public-catalog-not-found")).toBeVisible();
  });

  test("Phase 8: /mas/estados-whatsapp renders 1080x1920 preview, navigates consecutively, and downloads as fallback", async ({
    context,
    page,
  }) => {
    await installFakeApi(context, { mode: "fashion" });
    await context.route(/\/v1\/products$/, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(FASHION_PRODUCTS) }),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await warmUp(page);
    await page.goto("/mas/estados-whatsapp");

    const img = page.getByTestId("status-preview-img");
    await expect(img).toBeVisible();
    await expect(img).toHaveAttribute("data-width", "1080");
    await expect(img).toHaveAttribute("data-height", "1920");

    // Consecutive navigation stays on /mas/estados-whatsapp
    await page.getByRole("button", { name: "Siguiente ›" }).click();
    expect(page.url()).toContain("/mas/estados-whatsapp");
    await expect(page.getByTestId("status-preview-img")).toBeVisible();

    // Download fallback (no navigator.canShare in Chromium headless)
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("status-download-btn").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^estado-.*\.jpg$/);
  });
});
