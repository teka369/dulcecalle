import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B6 daily colors: 4 px stripe + 2-letter chip + «Lun 14 dic» headers on sales and
 * apartados, the legend (Más → «Colores del día», ⓘ in lists), «Hoy» in the business
 * time zone. Color never alone: the letters are always there.
 */
const PALETTE = ["#B4572A", "#3F73C8", "#3D8B4F", "#C2467C", "#9E7D1F", "#1E8E8E", "#7A5BC4"];
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dayKey = (offset: number, tz = "America/Bogota") =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(Date.now() + offset * 86_400_000));
const index = (key: string) => (((Math.floor(Date.parse(key + "T00:00:00Z") / 86_400_000) % 7) + 7) % 7);

const sale = (n: number, occurredOn: string) => ({
  id: id(n), customerId: null, paymentKind: "paid", method: "Efectivo", saleTotal: 5000 * n, amountReceived: 5000 * n, credit: 0, note: null,
  occurredOn, createdAt: new Date().toISOString(), lines: [],
});

async function sales(context: BrowserContext, rows: unknown[]) {
  await context.route(/\/v1\/sales(\?.*)?$/, (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows) }) : r.fallback(),
  );
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  for (const mode of ["candy", "fashion"] as const) {
    test(`${mode}: sales rows carry the day stripe; group headers «Hoy · Lun 14 dic» style; no overflow`, async ({ context, page }) => {
      await installFakeApi(context, { mode });
      const [d0, d1, d2] = [dayKey(0), dayKey(-1), dayKey(-2)];
      await sales(context, [sale(1, d0), sale(2, d0), sale(3, d1), sale(4, d2)]);
      await warmUp(page);
      await page.goto("/ventas");
      const stripes = page.getByTestId("day-stripe");
      await expect(stripes).toHaveCount(4, { timeout: 15_000 });
      const widths = await stripes.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
      expect(widths).toEqual([4, 4, 4, 4]);
      const colors = await stripes.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
      expect(colors).toEqual([d0, d0, d1, d2].map((k) => rgb(PALETTE[index(k)]!)));
      expect(new Set(colors).size).toBe(3);
      const heads = page.getByTestId("day-group-head");
      await expect(heads).toHaveCount(3);
      await expect(heads.first()).toContainText(/^(Lu|Ma|Mi|Ju|Vi|Sá|Do)Hoy · (Lun|Mar|Mié|Jue|Vie|Sáb|Dom) \d{1,2} (ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)/);
      // the 2-letter chip sits in the group header only (decision after #61 QA), never on the rows
      await expect(heads.first().getByTestId("day-chip")).toHaveCount(1);
      await expect(page.getByTestId("day-chip")).toHaveCount(3);
      await expect(heads.nth(1)).not.toContainText("Hoy");
      // the ⓘ sits in the header of the list (once)
      await expect(page.getByTestId("day-legend-button")).toHaveCount(1);
      await expect(heads.first().getByTestId("day-legend-button")).toBeVisible();
      await noOverflow(page);
    });
  }

  test("legend from the ⓘ: 7 rows Lun–Dom, today marked «Hoy», closes with Escape; also under Más → «Colores del día»", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await sales(context, [sale(1, dayKey(0))]);
    await warmUp(page);
    await page.goto("/ventas");
    await page.getByTestId("day-legend-button").click({ timeout: 15_000 });
    const legend = page.getByRole("dialog", { name: "Colores del día" });
    await expect(legend).toBeVisible();
    const rows = legend.getByTestId("day-legend-row");
    await expect(rows).toHaveCount(7);
    await expect(rows.first()).toContainText("Lunes");
    await expect(rows.last()).toContainText("Domingo");
    await expect(legend.locator('[data-today="true"]')).toHaveCount(1);
    await expect(legend.locator('[data-today="true"]')).toContainText("Hoy");
    const todayName = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"][new Date(dayKey(0) + "T00:00:00Z").getUTCDay()]!;
    await expect(legend.locator('[data-today="true"]')).toContainText(todayName);
    await expect(legend).toContainText("el color es el del día en que se creó");
    await noOverflow(page);
    await page.keyboard.press("Escape");
    await expect(legend).toHaveCount(0);

    await page.goto("/mas");
    await page.getByRole("button", { name: /Colores del día/ }).click({ timeout: 15_000 });
    await expect(page.getByTestId("day-legend-row")).toHaveCount(7);
  });

  test("«Hoy» in the legend follows the business time zone, not the device", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    // Pacific/Kiritimati is UTC+14: its calendar day is never Bogotá's for 14/24 of the day.
    const tz = "Pacific/Kiritimati";
    await context.route(/\/v1\/business$/, (r) =>
      r.request().method() === "GET"
        ? r.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ id: "00000000-0000-4000-8000-0000000000b1", name: "Tienda QA", displayName: null, mode: "fashion", timezone: tz, logoUrl: null, logoPublicId: null, contactPhone: null, docPrefix: "DC", modesConfig: {}, configuredAt: null, createdAt: new Date().toISOString(), role: "owner", logoUploadAvailable: false }),
          })
        : r.fallback(),
    );
    await warmUp(page);
    await page.goto("/mas");
    await page.waitForFunction(() => /Kiritimati/.test(localStorage.getItem("dulcecalle.branding") ?? ""), null, { timeout: 15_000 });
    await page.reload();
    await page.getByRole("button", { name: /Colores del día/ }).click({ timeout: 15_000 });
    const names = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
    const expected = names[new Date(dayKey(0, tz) + "T00:00:00Z").getUTCDay()]!;
    await expect(page.locator('[data-today="true"]')).toContainText(expected);
  });

  test("apartados: stripe and chip use createdBusinessDate (not today); never recolored by later days", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const created = "2026-12-11"; // viernes → index 1 (azul)
    const lay = {
      id: id(500), number: "SG-AP-0001", status: "activo", customerId: null, customerName: "Laura Gómez", phone: null,
      createdBusinessDate: created, colorIndex: 1, dueDate: null, total: 100000, paid: 30000, balance: 70000, refunded: 0, retained: null,
      retainReason: null, note: null, saleId: null, createdAt: new Date().toISOString(),
      lines: [], payments: [], events: [],
    };
    const lay2 = { ...lay, id: id(501), number: "SG-AP-0002", customerName: "Ana Ruiz", createdBusinessDate: "2026-12-10", colorIndex: 0 };
    await context.route(/\/v1\/layaways(\/.*)?(\?.*)?$/, (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(new URL(r.request().url()).pathname.endsWith("/layaways") ? [lay, lay2] : lay) }),
    );
    await warmUp(page);
    await page.goto("/apartados");
    await expect(page.getByTestId("layaway-card")).toHaveCount(2, { timeout: 15_000 });
    const card = page.getByTestId("layaway-card").first();
    await expect(page.getByTestId("layaway-card").nth(1).getByTestId("day-stripe")).toHaveCSS("background-color", rgb("#B4572A"));
    // one group header per creation day; the ⓘ only in the first one
    const heads = page.getByTestId("day-group-head");
    await expect(heads).toHaveCount(2);
    await expect(heads.first()).toContainText("Vie 11 dic");
    await expect(heads.nth(1)).toContainText("Jue 10 dic");
    await expect(page.getByTestId("day-legend-button")).toHaveCount(1);
    await expect(heads.first().getByTestId("day-legend-button")).toBeVisible();
    await expect(card.getByTestId("day-stripe")).toHaveCSS("background-color", rgb("#3F73C8"));
    await expect(card.getByTestId("day-stripe")).toHaveCSS("width", "4px");
    // Decision (#61 QA): the 2-letter chip lives only in the group header, never on each row.
    await expect(card.getByTestId("day-chip")).toHaveCount(0);
    await expect(heads.first().getByTestId("day-chip")).toHaveText("Vi");
    await expect(heads.nth(1).getByTestId("day-chip")).toHaveText("Ju");
    await expect(card).toContainText("Creado Vie 11 dic");
    await expect(page.getByTestId("day-legend-button")).toBeVisible();
    await noOverflow(page);
    await card.click();
    await expect(page.getByTestId("layaway-detail").getByTestId("day-chip")).toHaveText("Vi");
  });

  test("chip text is --ink on --surface-2 (never text on the color)", async ({ context, page }) => {
    await installFakeApi(context, { mode: "candy" });
    await sales(context, [sale(1, dayKey(0))]);
    await warmUp(page);
    await page.goto("/ventas");
    await page.getByTestId("day-legend-button").click({ timeout: 15_000 });
    const chip = page.getByTestId("day-legend-row").first().locator("span.rounded-full").first();
    const [fg, bg, ink, surface2] = await chip.evaluate((el) => {
      const probe = (v: string) => {
        const s = document.createElement("span");
        s.style.color = `var(${v})`;
        document.body.appendChild(s);
        const c = getComputedStyle(s).color;
        s.remove();
        return c;
      };
      const cs = getComputedStyle(el);
      return [cs.color, cs.backgroundColor, probe("--ink"), probe("--surface-2")];
    });
    expect(fg).toBe(ink);
    expect(bg).toBe(surface2);
  });
});
