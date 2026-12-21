import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * Visual + responsive matrix (390 / 768 / 1280 / 1920 × candy, fashion, ledger):
 * no horizontal scroll, the Sheet paints above the hero, hero and Sheet are full-bleed while the
 * content column measures 512 / 768 / 1152 px, the arcs exist only in Inicio, and the ledger shows
 * cards on mobile and the spreadsheet-style table from tablet up.
 */
const WIDTHS = [390, 768, 1280, 1920] as const;
const MODES = ["candy", "fashion", "ledger"] as const;
const COLUMN = (w: number) => Math.min(w, w >= 1280 ? 1152 : w >= 768 ? 768 : 512);

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const entry = (n: number) => ({
  id: id(n), number: `DC-IN-${String(n).padStart(4, "0")}`, businessDate: today, category: "Servicios", description: "Arreglo de pantalón", method: "Nequi",
  grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000, status: "vigente", reversalOfId: null, reversalOf: null, reversedBy: null,
  correctsId: null, corrects: null, correctedBy: null, reason: null, taxes: [], createdAt: new Date().toISOString(),
});

async function ledgerEntries(context: BrowserContext) {
  const entries = [entry(1), entry(2)];
  await context.route(/\/v1\/income-entries(\?.*)?$/, (r) =>
    r.request().method() === "GET"
      ? r.fulfill(json({ entries, totals: { grossCOP: 238_000, taxCOP: 38_000, netCOP: 200_000, count: 2 }, rows: 2, truncated: false }))
      : r.fallback(),
  );
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

for (const width of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 780 : 900 } });

    for (const mode of MODES) {
      test(`${mode}: Inicio is full-bleed over a ${COLUMN(width)}px column, the Sheet sits above the hero and the arcs paint`, async ({ context, page }) => {
        await installFakeApi(context, { mode });
        await warmUp(page);
        await page.goto("/");
        await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 15_000 });
        await noOverflow(page);

        const m = await page.evaluate(() => {
          const hero = document.querySelector<HTMLElement>("section.hero-block--arcs")!;
          const sheet = hero.nextElementSibling as HTMLElement;
          const main = document.querySelector("main")!.getBoundingClientRect();
          const h = hero.getBoundingClientRect();
          const s = sheet.getBoundingClientRect();
          const first = sheet.firstElementChild!.getBoundingClientRect();
          // The point just under the Sheet's top edge, in the middle of the column, must belong to the Sheet.
          const hit = document.elementFromPoint(main.left + main.width / 2, s.top + 4);
          const pseudo = getComputedStyle(hero, "::before");
          return {
            vw: document.documentElement.clientWidth,
            main: main.width,
            heroLeft: h.left,
            heroRight: h.right,
            sheetLeft: s.left,
            sheetRight: s.right,
            gap: first.top - h.bottom,
            sheetAbove: sheet.contains(hit),
            mask: pseudo.maskImage || pseudo.getPropertyValue("-webkit-mask-image"),
            content: pseudo.content,
            pointer: pseudo.pointerEvents,
          };
        });
        expect(Math.round(m.main)).toBe(Math.round(Math.min(m.vw, COLUMN(width))));
        expect(m.heroLeft).toBeLessThanOrEqual(0.5);
        expect(m.heroRight).toBeGreaterThanOrEqual(m.vw - 0.5);
        expect(m.sheetLeft).toBeLessThanOrEqual(0.5);
        expect(m.sheetRight).toBeGreaterThanOrEqual(m.vw - 0.5);
        expect(m.sheetAbove, "the Sheet paints above the hero").toBe(true);
        expect(m.gap, "first card starts below the hero edge").toBeGreaterThanOrEqual(8);
        expect(m.content).not.toBe("none");
        expect(m.mask).not.toBe("none");
        expect(m.pointer).toBe("none");
      });

      test(`${mode}: a screen without arcs keeps its plain hero and has no horizontal scroll`, async ({ context, page }) => {
        await installFakeApi(context, { mode });
        await warmUp(page);
        await page.goto(mode === "ledger" ? "/mas/datos" : "/ventas");
        await expect(page.locator("h1").first()).toBeVisible({ timeout: 15_000 });
        await expect(page.locator("section.hero-block--arcs")).toHaveCount(0);
        const before = await page.evaluate(() => getComputedStyle(document.querySelector("section.hero-block")!, "::before").content);
        expect(before).toBe("none");
        await noOverflow(page);
      });
    }

    test(`ledger: ${width < 768 ? "cards on mobile, no table" : "table from tablet up, no cards"}`, async ({ context, page }) => {
      await installFakeApi(context, { mode: "ledger" });
      await ledgerEntries(context);
      await warmUp(page);
      await page.goto("/ingresos");
      if (width < 768) {
        await expect(page.getByTestId("income-card")).toHaveCount(2, { timeout: 15_000 });
        await expect(page.getByTestId("income-table")).toHaveCount(0);
      } else {
        await expect(page.getByTestId("income-table")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("income-row")).toHaveCount(2);
        await expect(page.getByTestId("income-card")).toHaveCount(0);
        // OBS-71-1: all 8 columns (plus the ⓘ legend button) fit without internal horizontal scroll,
        // and «Día · N°» stays on a single line.
        const fit = await page.evaluate(() => {
          const table = document.querySelector<HTMLTableElement>("[data-testid=income-table]")!;
          const wrap = document.querySelector<HTMLElement>("[data-testid=income-table-wrap]")!;
          const wrapRight = wrap.getBoundingClientRect().right;
          const lastCells = [...table.querySelectorAll<HTMLElement>("thead th:last-child, [data-testid=income-row] > td:last-child")];
          const dayLines = [...table.querySelectorAll<HTMLElement>("[data-testid=income-row] > td:first-child button")].map((btn) => {
            const range = document.createRange();
            range.selectNodeContents(btn);
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
          });
          return {
            tableScroll: table.scrollWidth,
            wrapClient: wrap.clientWidth,
            wrapScroll: wrap.scrollWidth,
            lastCellRight: Math.max(...lastCells.map((c) => c.getBoundingClientRect().right)),
            wrapRight,
            legendVisible: !!table.querySelector("[data-testid=day-legend-button]"),
            columns: table.querySelectorAll("thead th").length,
            dayLines,
          };
        });
        expect(fit.columns).toBe(8);
        expect(fit.legendVisible, "the ⓘ legend button is rendered").toBe(true);
        expect(fit.tableScroll, "table fits its container").toBeLessThanOrEqual(fit.wrapClient);
        expect(fit.wrapScroll, "no internal horizontal scroll").toBeLessThanOrEqual(fit.wrapClient);
        expect(fit.lastCellRight, "ESTADO is fully visible").toBeLessThanOrEqual(fit.wrapRight + 0.5);
        expect(fit.dayLines.length).toBeGreaterThan(0);
        for (const lines of fit.dayLines) expect(lines, "Día · N° stays on one line").toBe(1);
        await page.getByTestId("income-row").first().click();
        await expect(page.getByRole("dialog").first()).toBeVisible();
      }
      await noOverflow(page);
    });
  });
}

// OBS-71-1: tablet portrait and landscape, the ledger table fits its container without internal scroll.
for (const [width, height] of [
  [768, 1024],
  [1024, 768],
  [1440, 900],
] as const) {
  test(`ledger: ${width}x${height} the IncomeEntryTable shows all columns without internal horizontal scroll`, async ({ context, page }) => {
    await page.setViewportSize({ width, height });
    await installFakeApi(context, { mode: "ledger" });
    await ledgerEntries(context);
    await warmUp(page);
    await page.goto("/ingresos");
    await expect(page.getByTestId("income-table")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("income-row")).toHaveCount(2);
    const fit = await page.evaluate(() => {
      const table = document.querySelector<HTMLTableElement>("[data-testid=income-table]")!;
      const wrap = document.querySelector<HTMLElement>("[data-testid=income-table-wrap]")!;
      const last = table.querySelector<HTMLElement>("thead th:last-child")!;
      const dayLines = [...table.querySelectorAll<HTMLElement>("[data-testid=income-row] > td:first-child button")].map((btn) => {
        const range = document.createRange();
        range.selectNodeContents(btn);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
      return {
        tableScroll: table.scrollWidth,
        wrapClient: wrap.clientWidth,
        wrapScroll: wrap.scrollWidth,
        lastRight: last.getBoundingClientRect().right,
        wrapRight: wrap.getBoundingClientRect().right,
        dayLines,
      };
    });
    expect(fit.tableScroll).toBeLessThanOrEqual(fit.wrapClient);
    expect(fit.wrapScroll).toBeLessThanOrEqual(fit.wrapClient);
    expect(fit.lastRight).toBeLessThanOrEqual(fit.wrapRight + 0.5);
    for (const lines of fit.dayLines) expect(lines).toBe(1);
    await noOverflow(page);
  });
}
