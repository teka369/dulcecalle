import { expect, test, type BrowserContext } from "@playwright/test";
import { PROD, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/** B4 follow-up: spread existing stock over the first variants, and the per-cell stepper (Surtir link / Ajuste with confirmation). */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PID = id(801);
const V_M = id(811);
const V_L = id(812);

const PLAIN = { ...PROD, id: PID, name: "Blusa QA", category: "Ropa", price: 50000, avgCost: 20000, stock: 6, variants: [] as unknown[] };
const WITH = {
  ...PLAIN,
  variants: [
    { id: V_M, productId: PID, size: "M", color: "Azul", sku: null, stock: 2, archivedAt: null },
    { id: V_L, productId: PID, size: "L", color: "Azul", sku: null, stock: 4, archivedAt: null },
  ],
};

async function route(context: BrowserContext, current: { p: typeof PLAIN }, calls: Array<{ path: string; body: unknown; key: string | null }>) {
  await context.route(new RegExp(`/v1/products/${PID}$`), (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(current.p) }) : r.fallback(),
  );
  await context.route(/\/v1\/products\/[^/]+\/(variants\/distribute|shrink)$/, async (r) => {
    const req = r.request();
    const headers = await req.allHeaders();
    const body = req.postDataJSON();
    calls.push({ path: new URL(req.url()).pathname.replace(/^.*\/v1/, ""), body, key: headers["idempotency-key"] ?? null });
    if (req.url().endsWith("/distribute")) {
      current.p = WITH;
      return r.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ variants: WITH.variants }) });
    }
    current.p = { ...WITH, stock: 5, variants: [{ ...WITH.variants[0]!, stock: 1 }, WITH.variants[1]!] };
    return r.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: id(990), productId: PID, variantId: V_M, delta: -1, reason: "me_lo_comi", unitCost: 20000, supplierId: null, note: null, occurredOn: "2026-12-13", createdAt: new Date().toISOString() }) });
  });
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("distribute: the button stays disabled until the rows add up to the stock, then sends one request", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const calls: Array<{ path: string; body: unknown; key: string | null }> = [];
    await route(context, { p: PLAIN }, calls);
    await warmUp(page);
    await page.goto(`/inventario/${PID}`);
    const form = page.getByTestId("distribute-form");
    await expect(form).toBeVisible({ timeout: 15_000 });
    await expect(form).toContainText("Hay 6 unidades sin talla");
    const send = form.getByRole("button", { name: "Repartir stock" });
    await form.getByLabel("Talla 1").fill("M");
    await form.getByLabel("Color 1").fill("Azul");
    await form.getByLabel("Cantidad 1").fill("2");
    await expect(page.getByTestId("distribute-sum")).toContainText("Faltan 4 por repartir");
    await expect(send).toBeDisabled();
    await form.getByRole("button", { name: "Agregar fila" }).click();
    await form.getByLabel("Talla 2").fill("L");
    await form.getByLabel("Color 2").fill("Azul");
    await form.getByLabel("Cantidad 2").fill("9");
    await expect(page.getByTestId("distribute-sum")).toContainText("Te pasaste por 5");
    await expect(send).toBeDisabled();
    await form.getByLabel("Cantidad 2").fill("4");
    await expect(page.getByTestId("distribute-sum")).toContainText("Suma 6 de 6");
    await send.click();
    await expect(page.getByTestId("variant-matrix")).toBeVisible({ timeout: 15_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe(`/products/${PID}/variants/distribute`);
    expect(calls[0]!.body).toEqual({ variants: [{ size: "M", color: "Azul", stock: 2 }, { size: "L", color: "Azul", stock: 4 }] });
    expect(calls[0]!.key).toBeTruthy();
    // No horizontal overflow of the page at 390px.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("stepper: «+» opens Surtir with that variant; «−» asks for confirmation, then sends the existing shrink with variantId and reason", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const calls: Array<{ path: string; body: unknown; key: string | null }> = [];
    await route(context, { p: WITH as typeof PLAIN }, calls);
    await warmUp(page);
    await page.goto(`/inventario/${PID}`);
    const cell = page.locator(`[data-variant="${V_M}"]`);
    await expect(cell).toBeVisible({ timeout: 15_000 });
    // Touch targets ≥ 44px and no page overflow with the stepper.
    for (const name of ["Descontar de M · Azul", "Surtir M · Azul"]) {
      const box = await cell.getByLabel(name).boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // «−»: nothing is sent until the confirmation.
    await cell.getByLabel("Descontar de M · Azul").click();
    const dialog = page.getByRole("dialog", { name: "Confirmar descuento" });
    await expect(dialog).toContainText("¿Descontar 1 de Blusa QA (M · Azul)?");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    expect(calls).toHaveLength(0);
    await cell.getByLabel("Descontar de M · Azul").click();
    await dialog.getByRole("radio", { name: "Regalo" }).click();
    await dialog.getByRole("button", { name: "Descontar" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe(`/products/${PID}/shrink`);
    expect(calls[0]!.body).toEqual({ qty: 1, reason: "regalar", variantId: V_M });
    await expect(page.locator(`[data-variant="${V_M}"]`)).toContainText("1");
    // «+» → Surtir with the variant already chosen.
    await page.locator(`[data-variant="${V_L}"]`).getByLabel("Surtir L · Azul").click();
    await expect(page).toHaveURL(new RegExp(`/inventario/${PID}/surtir\\?variante=${V_L}`));
    await expect(page.getByRole("radio", { name: /L · Azul/ })).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
  });

  test("«perdido» needs a motivo before it can be confirmed", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const calls: Array<{ path: string; body: unknown; key: string | null }> = [];
    await route(context, { p: WITH as typeof PLAIN }, calls);
    await warmUp(page);
    await page.goto(`/inventario/${PID}`);
    await page.locator(`[data-variant="${V_L}"]`).getByLabel("Descontar de L · Azul").click();
    const dialog = page.getByRole("dialog", { name: "Confirmar descuento" });
    await dialog.getByRole("radio", { name: "Perdido / dañado" }).click();
    await dialog.getByRole("button", { name: "Descontar" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(calls).toHaveLength(0);
    await dialog.getByLabel("Motivo de la pérdida").fill("Se rompió");
    await dialog.getByRole("button", { name: "Descontar" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    expect(calls[0]!.body).toMatchObject({ qty: 1, reason: "perdido", variantId: V_L, note: "Se rompió" });
  });
});
