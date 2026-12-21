import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PROD, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B4.2 catalog (fashion): admin chips «39 - 4» with inline editor, «Vista cliente»
 * (available units, photo-first cards), detail and «Compartir» (1080×1350 JPEG ≤ 1 MB).
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const iso = new Date().toISOString();
const TENIS = id(1001);
const BLUSA = id(1002);
const SOLO = id(1003);
const variant = (pid: string, n: number, size: string, stock: number, extra: Record<string, unknown> = {}) => ({ id: id(n), productId: pid, size, color: null, sku: null, stock, archivedAt: null, ...extra });
// a data: URL: same-origin for the canvas and not intercepted by the service worker (which Playwright cannot route)
const PHOTO = `data:image/png;base64,${makePng(64, 80).toString("base64")}`;
const PRODUCTS = [
  {
    ...PROD, id: TENIS, name: "Tenis Runner", category: "Calzado", price: 189000, avgCost: 90000, stock: 13, reserved: 1,
    images: [{ id: id(1101), productId: TENIS, createdAt: iso, secureUrl: PHOTO, publicId: "tenis", isPrimary: true, position: 0, width: 800, height: 1000 }],
    variants: [
      variant(TENIS, 1011, "39", 4),
      variant(TENIS, 1012, "40", 2, { reserved: 1 }),
      variant(TENIS, 1013, "41", 5),
      variant(TENIS, 1014, "42", 0),
      variant(TENIS, 1015, "38", 2, { color: "Negro" }),
      variant(TENIS, 1016, "38", 2, { color: "Blanco" }),
    ],
  },
  { ...PROD, id: BLUSA, name: "Blusa Lino", category: "Ropa", price: 50000, avgCost: 20000, stock: 4, variants: [variant(BLUSA, 1021, "M", 3), variant(BLUSA, 1022, "L", 1)] },
  { ...PROD, id: SOLO, name: "Sandalia Beach", category: "Calzado", price: 79000, avgCost: 30000, stock: 0, variants: [variant(SOLO, 1031, "37", 0)] },
];
// a small valid PNG (gradient) served with CORS so the canvas is not tainted
function makePng(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) rows.push(Buffer.from([0, ...Array.from({ length: w }, (_, x) => [60 + y, 90 + x * 2, 150]).flat()]));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

async function setup(context: BrowserContext, calls: Array<{ path: string; body: unknown }> = [], mode: "fashion" | "candy" = "fashion") {
  await installFakeApi(context, { mode });
  await context.route(/\/v1\/products(\?.*)?$/, (r) => (r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mode === "fashion" ? PRODUCTS : [PROD]) }) : r.fallback()));
  await context.route(new RegExp(`/v1/products/${TENIS}$`), (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PRODUCTS[0]) }));
  await context.route(/\/v1\/products\/[^/]+\/shrink$/, (r) => {
    calls.push({ path: new URL(r.request().url()).pathname.replace(/^.*\/v1/, ""), body: r.request().postDataJSON() });
    return r.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: id(990), productId: TENIS, variantId: id(1012), delta: -1, reason: "me_lo_comi", unitCost: 90000, supplierId: null, note: null, occurredOn: "2026-12-13", createdAt: iso }) });
  });
}

async function open(page: Page) {
  await warmUp(page);
  await page.goto("/inventario");
  await expect(page.getByTestId("fashion-card").first()).toBeVisible({ timeout: 15_000 });
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Width/height of a JPEG from its SOF marker. */
function jpegSize(buf: Buffer): { w: number; h: number } {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error("bad jpeg");
    const m = buf[i + 1]!;
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  throw new Error("no SOF");
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("admin chips: «39 - 4», «40 - 2 (1 apartado)», «42 - 0»; colors of a size are added (38 = 4); never a range", async ({ context, page }) => {
    await setup(context);
    await open(page);
    const card = page.getByTestId("fashion-card").filter({ hasText: "Tenis Runner" });
    const chips = card.getByTestId("admin-size-chip");
    await expect(chips).toHaveText(["38 - 4", "39 - 4", "⚠ 40 - 2 (1 apartado)", "41 - 5", "42 - 0"]);
    await expect(chips.nth(4)).toHaveAttribute("data-state", "out");
    await expect(chips.nth(2)).toHaveAttribute("aria-label", "Talla 40, 2 en stock, 1 apartado, stock bajo");
    // tap target: the 32 px chip sits inside a 44 px button
    const box = (await chips.nth(1).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await noOverflow(page)).toBe(true);
  });

  test("inline editor: − stops at what is reserved, asks for confirmation and sends the existing shrink; + goes to Surtir with the variant", async ({ context, page }) => {
    const calls: Array<{ path: string; body: unknown }> = [];
    await setup(context, calls);
    await open(page);
    const card = page.getByTestId("fashion-card").filter({ hasText: "Tenis Runner" });
    await card.getByTestId("admin-size-chip").filter({ hasText: "40 - 2" }).click();
    const editor = card.getByTestId("inline-stock-editor");
    await expect(editor).toContainText("Talla 40 · hay 2");
    await editor.getByRole("button", { name: "Quitar uno" }).click();
    await expect(page.getByTestId("inline-stock-value")).toHaveText("1");
    // 1 is reserved: it cannot go lower
    await expect(editor.getByRole("button", { name: "Quitar uno" })).toBeDisabled();
    await expect(page.getByTestId("inline-held-note")).toContainText("Hay 1 apartado en esta talla");
    await editor.getByRole("button", { name: "Guardar" }).click();
    const dialog = page.getByRole("dialog", { name: "Confirmar descuento" });
    await expect(dialog).toContainText("¿Descontar 1 de Tenis Runner (40)?");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    expect(calls).toHaveLength(0);
    await editor.getByRole("button", { name: "Guardar" }).click();
    await dialog.getByRole("radio", { name: "Regalo" }).click();
    await dialog.getByRole("button", { name: "Descontar" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe(`/products/${TENIS}/shrink`);
    expect(calls[0]!.body).toEqual({ qty: 1, reason: "regalar", variantId: id(1012) });
    // + → Surtir with that variant and quantity already chosen; Escape closes the editor
    await card.getByTestId("admin-size-chip").filter({ hasText: "39 - 4" }).click();
    await page.getByRole("button", { name: "Agregar uno" }).click();
    await page.getByRole("button", { name: "Surtir", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/inventario/${TENIS}/surtir\\?variante=${id(1011)}&cantidad=1`));
  });

  test("a size with several colors asks for the color first", async ({ context, page }) => {
    await setup(context);
    await open(page);
    const card = page.getByTestId("fashion-card").filter({ hasText: "Tenis Runner" });
    await card.getByTestId("admin-size-chip").filter({ hasText: "38 - 4" }).click();
    const editor = card.getByTestId("inline-stock-editor");
    await expect(editor).toContainText("Elige el color");
    await editor.getByRole("button", { name: /Negro/ }).click();
    await expect(editor).toContainText("Talla 38 · Negro · hay 2");
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
  });

  test("Vista cliente: available units only, «par/pares» vs «unidad/unidades», zeros hidden, nothing internal; remembered after reload", async ({ context, page }) => {
    await setup(context);
    await open(page);
    await page.getByTestId("catalog-view-toggle").click();
    const grid = page.getByTestId("customer-grid");
    await expect(grid).toBeVisible();
    const tenis = grid.getByTestId("customer-card").filter({ hasText: "Tenis Runner" });
    await expect(tenis.getByLabel("Talla 39, 4 pares disponibles")).toHaveText("39 · 4 pares");
    await expect(tenis.getByLabel("Talla 40, 1 par disponible")).toHaveText("40 · 1 par"); // 2 physical − 1 apartado
    await expect(tenis.getByLabel("Talla 38, 4 pares disponibles")).toHaveText("38 · 4 pares"); // colors added
    await expect(tenis.getByLabel(/Talla 42/)).toHaveCount(0); // 0 is hidden
    await expect(tenis.getByTestId("customer-status")).toHaveText("⚠ Últimas");
    // the name and the price are never clipped by the chips
    for (const name of ["Tenis Runner", "Blusa Lino"]) {
      const el = grid.getByTestId("customer-card").filter({ hasText: name }).locator("span.line-clamp-2");
      expect((await el.boundingBox())!.height).toBeGreaterThan(12);
    }
    const blusa = grid.getByTestId("customer-card").filter({ hasText: "Blusa Lino" });
    await expect(blusa.getByLabel("Talla L, 1 unidad disponible")).toHaveText("L · 1 unidad");
    await expect(blusa.getByLabel("Talla M, 3 unidades disponibles")).toHaveText("M · 3 unidades");
    await expect(grid.getByTestId("customer-card").filter({ hasText: "Sandalia Beach" })).toContainText("Agotado");
    // no internal data in the whole grid
    const text = (await grid.innerText()) + (await grid.innerHTML());
    expect(text).not.toMatch(/apartad|Stock bajo|90\.?000|avgCost|Total |Disponible \d/);
    // two columns of ≈173 px, no horizontal scroll
    const a = (await grid.getByTestId("customer-card").nth(0).boundingBox())!;
    const b = (await grid.getByTestId("customer-card").nth(1).boundingBox())!;
    expect(Math.round(a.width)).toBeGreaterThanOrEqual(168);
    expect(Math.round(a.width)).toBeLessThanOrEqual(180);
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    // DISENO §3.1: the photo is a clean 4:5 and the text panel sits BELOW it (nothing covers the product)
    const photo = (await grid.getByTestId("customer-card").nth(0).locator("span.aspect-\\[4\\/5\\]").boundingBox())!;
    expect(Math.abs(photo.height / photo.width - 1.25)).toBeLessThan(0.05);
    const nameBox = (await grid.getByTestId("customer-card").nth(0).locator("span.line-clamp-2").boundingBox())!;
    expect(nameBox.y).toBeGreaterThanOrEqual(photo.y + photo.height - 1);
    expect(a.height).toBeGreaterThan(photo.height + 60);
    expect(await noOverflow(page)).toBe(true);
    // filters: category and size
    await page.getByRole("group", { name: "Filtros del catálogo" }).getByRole("button", { name: "Ropa" }).click();
    await expect(grid.getByTestId("customer-card")).toHaveCount(1);
    await page.getByRole("group", { name: "Filtros del catálogo" }).getByRole("button", { name: "Todas" }).click();
    await page.getByRole("group", { name: "Talla" }).getByRole("button", { name: "41", exact: true }).click();
    await expect(grid.getByTestId("customer-card")).toHaveCount(1);
    await expect(grid.getByTestId("customer-card")).toContainText("Tenis Runner");
    await page.getByRole("group", { name: "Talla" }).getByRole("button", { name: "41", exact: true }).click();
    // remembered per device and business
    await page.reload();
    await expect(page.getByTestId("customer-grid")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("catalog-view-toggle").click();
    await expect(page.getByTestId("fashion-card").first()).toBeVisible();
  });

  test("detail: long text, «Ver tallas agotadas», no internal data", async ({ context, page }) => {
    await setup(context);
    await open(page);
    await page.getByTestId("catalog-view-toggle").click();
    await page.getByTestId("customer-card").filter({ hasText: "Tenis Runner" }).click();
    const d = page.getByTestId("customer-detail");
    await expect(d).toContainText("Tenis Runner");
    await expect(d).toContainText("$ 189.000");
    await expect(d.getByText("Talla 39 · 4 pares disponibles")).toBeVisible();
    await expect(d.getByText("Talla 40 · 1 par disponible")).toBeVisible();
    await expect(d.getByText("Talla 42 · Agotada")).toHaveCount(0);
    await d.getByRole("button", { name: "Ver tallas agotadas" }).click();
    await expect(d.getByText("Talla 42 · Agotada")).toBeVisible();
    expect(await d.innerText()).not.toMatch(/apartad|90\.?000/);
    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
  });

  test("Compartir without Web Share: downloads catalogo-tenis-runner.jpg, 1080×1350, ≤ 1 MB, with the «Imagen descargada» notice", async ({ context, page }) => {
    await setup(context);
    await open(page);
    await page.getByTestId("catalog-view-toggle").click();
    await page.getByTestId("customer-card").filter({ hasText: "Tenis Runner" }).click();
    const dl = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByTestId("share-button").click();
    const download = await dl;
    expect(download.suggestedFilename()).toBe("catalogo-tenis-runner.jpg");
    const buf = readFileSync((await download.path())!);
    expect(buf.length).toBeLessThanOrEqual(1_000_000);
    expect(jpegSize(buf)).toEqual({ w: 1080, h: 1350 });
    await expect(page.getByTestId("share-message")).toContainText("Imagen descargada. Adjúntala en WhatsApp.");
    await expect(page.getByTestId("share-button")).toBeEnabled();
  });

  test("Compartir with Web Share: passes the JPEG file to navigator.share (cancelling is silent)", async ({ context, page }) => {
    await context.addInitScript(() => {
      const w = window as unknown as { __shared: Array<{ name: string; type: string; size: number; title?: string }>; __cancel: boolean };
      w.__shared = [];
      w.__cancel = false;
      Object.defineProperty(navigator, "canShare", { value: (d: { files?: File[] }) => !!d.files?.length, configurable: true });
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (d: { files: File[]; title?: string }) => {
          if (w.__cancel) throw new DOMException("cancelled", "AbortError");
          w.__shared.push({ name: d.files[0]!.name, type: d.files[0]!.type, size: d.files[0]!.size, title: d.title });
        },
      });
    });
    await setup(context);
    await open(page);
    await page.getByTestId("catalog-view-toggle").click();
    await page.getByTestId("card-share").nth(1).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length), { timeout: 30_000 }).toBe(1);
    const shared = await page.evaluate(() => (window as unknown as { __shared: Array<{ name: string; type: string; size: number }> }).__shared[0]!);
    expect(shared).toMatchObject({ name: "catalogo-blusa-lino.jpg", type: "image/jpeg" });
    expect(shared.size).toBeLessThanOrEqual(1_000_000);
    await page.evaluate(() => ((window as unknown as { __cancel: boolean }).__cancel = true));
    await page.getByTestId("card-share").nth(1).click();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("catalog-share-message")).toHaveCount(0);
  });

  test("offline: «Vista cliente» is disabled with its explanation", async ({ context, page }) => {
    await setup(context);
    await open(page);
    await context.setOffline(true);
    await expect(page.getByTestId("catalog-view-toggle")).toBeDisabled();
    await expect(page.getByText("La vista cliente necesita conexión")).toBeVisible();
    await context.setOffline(false);
  });

  test("candy is intact: no switch, no size chips", async ({ context, page }) => {
    await setup(context, [], "candy");
    await warmUp(page);
    await page.goto("/inventario");
    await expect(page.getByText("Gomitas Ácidas QA")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("catalog-view-toggle")).toHaveCount(0);
    await expect(page.getByTestId("admin-size-chip")).toHaveCount(0);
  });
});

test.describe("1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("customer grid: the wide column (1152 px) on desktop gives 4 photo-first columns (4:5); the detail is a 480 px side panel", async ({ context, page }) => {
    await setup(context);
    await open(page);
    await page.getByTestId("catalog-view-toggle").click();
    const grid = page.getByTestId("customer-grid");
    await expect(grid).toBeVisible();
    const cards = grid.getByTestId("customer-card");
    // The fixture has 3 visible products: all in the same row, each one a QUARTER of the grid (4 columns), not a third.
    const [a, b, c] = await Promise.all([0, 1, 2].map(async (i) => (await cards.nth(i).boundingBox())!));
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
    expect(Math.abs(a!.y - c!.y)).toBeLessThan(2);
    const gridBox = (await grid.boundingBox())!;
    expect(a!.width).toBeLessThanOrEqual(gridBox.width / 3.5);
    const photo = (await cards.first().locator("span.aspect-\\[4\\/5\\]").boundingBox())!;
    expect(Math.abs(photo.height / photo.width - 1.25)).toBeLessThan(0.05);
    expect(a!.width).toBeGreaterThanOrEqual(220);
    expect(((await grid.boundingBox())!).width).toBeLessThanOrEqual(1120);
    await cards.first().click();
    const d = page.getByTestId("customer-detail");
    await expect(d).toBeVisible();
    const db = (await d.boundingBox())!;
    expect(Math.round(db.width)).toBe(480);
    expect(Math.round(db.x + db.width)).toBe(1440);
    expect(await noOverflow(page)).toBe(true);
  });

  test("admin grid keeps the «39 - 4» chips", async ({ context, page }) => {
    await setup(context);
    await open(page);
    await expect(page.getByTestId("fashion-card").filter({ hasText: "Tenis Runner" }).getByTestId("admin-size-chip").nth(1)).toHaveText("39 - 4");
    expect(await noOverflow(page)).toBe(true);
  });
});
