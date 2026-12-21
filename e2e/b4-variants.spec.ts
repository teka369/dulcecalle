import { expect, test, type BrowserContext } from "@playwright/test";
import { BIZ, PROD, SALEO, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** B4: fashion visual inventory (sizes/colors, stock per size, low/out) and fast sale per variant. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHIRT_ID = id(901);
const V_S = id(911);
const V_M = id(912);
const V_L = id(913);
const SHIRT = {
  ...PROD,
  id: SHIRT_ID,
  name: "Camisa lino QA",
  category: "Ropa",
  price: 89000,
  avgCost: 40000,
  stock: 5,
  variants: [
    { id: V_S, productId: SHIRT_ID, size: "S", color: "Crudo", sku: "CAM-S", stock: 0, archivedAt: null },
    { id: V_M, productId: SHIRT_ID, size: "M", color: "Crudo", sku: "CAM-M", stock: 1, archivedAt: null },
    { id: V_L, productId: SHIRT_ID, size: "L", color: "Crudo", sku: null, stock: 4, archivedAt: null },
  ],
};
const JEAN = { ...PROD, id: id(902), name: "Jean QA", price: 120000, stock: 0, variants: [{ id: id(921), productId: id(902), size: "30", color: null, sku: null, stock: 0, archivedAt: null }] };

async function fashionCatalog(context: BrowserContext, posts: unknown[]) {
  await context.route(/\/v1\/products(\?.*)?$/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([SHIRT, JEAN]) })
      : route.fallback(),
  );
  await context.route(/\/v1\/sales$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as { lines: Array<{ productId: string; variantId?: string; qty: number }> };
    posts.push(body);
    const line = body.lines[0]!;
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ...SALEO,
        id: id(950),
        customerId: null,
        paymentKind: "paid",
        method: "Nequi",
        saleTotal: 89000,
        amountReceived: 89000,
        credit: 0,
        number: "SG-000123",
        lines: [{ id: id(951), productId: line.productId, variantId: line.variantId, productName: "Camisa lino QA (M · Crudo)", qty: 1, unitPrice: 89000, unitCost: 40000, lineTotal: 89000 }],
      }),
    });
  });
}

test("fashion inventory: grid cards with size chips, low/out badges and filters", async ({ context, page }) => {
  await installFakeApi(context, { mode: "fashion" });
  await fashionCatalog(context, []);
  await warmUp(page);
  await page.goto("/inventario");
  const grid = page.getByRole("region", { name: "Inventario visual" });
  await expect(grid).toBeVisible({ timeout: 15_000 });
  const shirt = grid.getByTestId("fashion-card").filter({ hasText: "Camisa lino QA" });
  await expect(shirt).toContainText("⚠ Bajo");
  await expect(shirt).toContainText("S - 0");
  await expect(shirt).toContainText("M - 1");
  await expect(shirt).toContainText("L - 4");
  await expect(shirt).toContainText("Total 5");
  await expect(grid.getByTestId("fashion-card").filter({ hasText: "Jean QA" })).toContainText("Agotado");
  await grid.getByRole("button", { name: "Agotados" }).click();
  await expect(grid.getByTestId("fashion-card")).toHaveCount(1);
  await expect(grid.getByTestId("fashion-card")).toContainText("Jean QA");
  await grid.getByRole("button", { name: "Stock bajo" }).click();
  await expect(grid.getByTestId("fashion-card")).toContainText("Camisa lino QA");
  void BIZ;
});

test("fashion fast sale at 390px: product → size → checkout → method → Registrar sends the variant and preserves credit options", async ({ context, page }) => {
  const posts: Array<Record<string, unknown>> = [];
  await installFakeApi(context, { mode: "fashion" });
  await fashionCatalog(context, posts);
  await warmUp(page);
  await page.goto("/ventas/nueva");
  await expect(page.getByRole("heading", { name: "Vender" })).toBeVisible({ timeout: 15_000 });
  // Sold-out products are not selectable.
  await expect(page.getByRole("button", { name: "Jean QA, agotado" })).toBeDisabled();
  await page.getByRole("button", { name: "Camisa lino QA" }).click();
  const sheet = page.getByRole("dialog", { name: "Camisa lino QA" });
  await expect(sheet.getByRole("radio", { name: "S·0" })).toBeDisabled();
  await sheet.getByRole("radio", { name: "M·1" }).click();
  // Single color for M is pre-selected; only 1 unit available.
  await expect(sheet.getByRole("radio", { name: "Crudo" })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("button", { name: "Más" })).toBeDisabled();
  await sheet.getByRole("button", { name: /Agregar · \$ 89\.000/ }).click();
  const cart = page.getByLabel("Carrito");
  await expect(cart).toContainText("1 × Camisa lino QA (M · Crudo)");
  await cart.getByRole("button", { name: /Continuar/ }).click();
  await expect(page).toHaveURL(/\/ventas\/cobrar$/, { timeout: 15_000 });
  await expect(page.getByRole("radio", { name: "Fiada" })).toBeVisible();
  await page.getByRole("radio", { name: "Nequi" }).click();
  await page.getByRole("button", { name: "Registrar" }).click();
  const success = page.getByRole("dialog", { name: "Listo · SG-000123" });
  await expect(success).toBeVisible({ timeout: 15_000 });
  await expect(success).toContainText("Camisa lino QA (M · Crudo)");
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({
    paymentKind: "paid",
    method: "Nequi",
    amountReceived: 89000,
    lines: [{ productId: SHIRT_ID, variantId: V_M, qty: 1, unitPrice: 89000 }],
  });
  expect(posts[0]).not.toHaveProperty("customerId");
});

test("candy keeps the current Nueva venta screen (no fashion fast sale)", async ({ context, page }) => {
  await installFakeApi(context, { mode: "candy" });
  await warmUp(page);
  await page.goto("/ventas/nueva");
  await expect(page.getByText(PROD.name).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByPlaceholder("Buscar camisa, SKU…")).toHaveCount(0);
});
