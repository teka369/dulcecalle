import { expect, test, type BrowserContext } from "@playwright/test";
import { BIZ, PROD, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * #59 BUG-59-2: fashion's Inicio lists «Poco stock» by the configured threshold
 * (modesConfig.fashion.lowStockThreshold, default 2) per variant — not by 5.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const variant = (pid: string, n: number, size: string, stock: number) => ({ id: id(n), productId: pid, size, color: null, sku: null, stock, archivedAt: null });
const FALDA = { ...PROD, id: id(901), name: "Falda M3", category: "Ropa", lowStockAt: 5, stock: 3, variants: [variant(id(901), 911, "M", 3)] };
const BLUSA = { ...PROD, id: id(902), name: "Blusa S1", category: "Ropa", lowStockAt: 5, stock: 9, variants: [variant(id(902), 912, "S", 1), variant(id(902), 913, "L", 8)] };
const TOP = { ...PROD, id: id(903), name: "Top L9", category: "Ropa", lowStockAt: 5, stock: 9, variants: [variant(id(903), 914, "L", 9)] };

async function fashion(context: BrowserContext, modesConfig: Record<string, unknown>) {
  await installFakeApi(context, { mode: "fashion" });
  await context.route(/\/v1\/products(\?.*)?$/, (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([FALDA, BLUSA, TOP]) }) : r.fallback(),
  );
  await context.route(/\/v1\/business$/, async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const body = { id: BIZ, name: "Tienda QA", displayName: null, mode: "fashion", timezone: "America/Bogota", logoUrl: null, logoPublicId: null, contactPhone: null, docPrefix: "DC", modesConfig, configuredAt: null, createdAt: new Date().toISOString(), role: "owner", logoUploadAvailable: false };
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("default threshold 2: a product with M=3 is not listed; S=1 is, with «umbral 2»", async ({ context, page }) => {
    await fashion(context, {});
    await warmUp(page);
    await page.goto("/");
    const section = page.getByRole("region", { name: "Atención en inventario" });
    await expect(section.getByText("Blusa S1")).toBeVisible({ timeout: 15_000 });
    await expect(section).toContainText("Poco stock · umbral 2");
    await expect(section.getByText("Falda M3")).toHaveCount(0);
    await expect(section.getByText("Top L9")).toHaveCount(0);
    await expect(section.getByRole("listitem")).toHaveCount(1);
  });

  test("configured threshold 3: M=3 is listed too, with «umbral 3»", async ({ context, page }) => {
    await fashion(context, { fashion: { lowStockThreshold: 3 } });
    await warmUp(page);
    await page.goto("/");
    const section = page.getByRole("region", { name: "Atención en inventario" });
    await expect(section.getByText("Falda M3")).toBeVisible({ timeout: 15_000 });
    await expect(section.getByText("Blusa S1")).toBeVisible();
    await expect(section.getByText("Top L9")).toHaveCount(0);
    await expect(section).toContainText("Poco stock · umbral 3");
    await expect(section).not.toContainText("umbral 5");
  });
});
