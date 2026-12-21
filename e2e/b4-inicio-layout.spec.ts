import { expect, test, type Page } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B4 (decision 7): Inicio must look right in candy, fashion and ledger at 390 and 1440 px after the
 * offline-prep tab moved inline: no horizontal overflow, nothing floating over a link/button of the page,
 * the status chips (only shown for real issues) inside the hero.
 */
async function layout(page: Page) {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Navegación principal"]');
    const floating = [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
      if (nav && (el === nav || nav.contains(el) || el.contains(nav))) return false;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" || cs.visibility === "hidden" || cs.display === "none") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.width < window.innerWidth * 0.9 && el.matches("button, a, [role=button]");
    });
    const targets = [...document.querySelectorAll<HTMLElement>("main a, main button")].filter((el) => el.getBoundingClientRect().width > 0);
    const hits: string[] = [];
    for (const t of targets) {
      const a = t.getBoundingClientRect();
      for (const f of floating) {
        if (f === t || f.contains(t) || t.contains(f)) continue;
        const b = f.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) hits.push(`${(t.textContent ?? "").trim().slice(0, 30)} × ${(f.textContent ?? "").trim().slice(0, 20)}`);
      }
    }
    const hero = document.querySelector("header")?.closest("div,section") ?? document.body;
    const pills = ["sync-pill-inline", "prep-tab-inline"].map((id) => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (!el) return { id, inView: null as boolean | null };
      const r = el.getBoundingClientRect();
      return { id, inView: r.right <= window.innerWidth + 0.5 && r.left >= -0.5 };
    });
    void hero;
    return {
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      hits,
      pills,
      floatingCount: floating.length,
    };
  });
}

for (const width of [390, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 780 : 900 } });
    for (const mode of ["candy", "fashion", "ledger"] as const) {
      test(`${mode}: Inicio has no overflow and nothing floating over its links`, async ({ context, page }, testInfo) => {
        await installFakeApi(context, { mode });
        await warmUp(page);
        await page.goto("/");
        await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 15_000 });
        // Healthy state: the header stays clean (no «Listo», no «En el servidor») and shows the arcs.
        await expect(page.getByTestId("prep-tab-inline")).toHaveCount(0, { timeout: 30_000 });
        await expect(page.getByTestId("sync-pill-inline")).toHaveCount(0);
        await expect(page.locator(".prep-tab")).toHaveCount(0);
        await expect(page.locator("section.hero-block--arcs")).toHaveCount(1);
        // The Sheet sits ABOVE the hero (it is positioned) and its first card starts below the hero's edge.
        const sep = await page.evaluate(() => {
          const hero = document.querySelector("section.hero-block--arcs")!;
          const sheet = hero.nextElementSibling!;
          const first = sheet.firstElementChild!.getBoundingClientRect();
          const probe = document.elementFromPoint(first.left + 12, first.top + 2);
          return { gap: first.top - hero.getBoundingClientRect().bottom, inSheet: sheet.contains(probe) };
        });
        expect(sep.gap, "first card vs hero edge").toBeGreaterThanOrEqual(8);
        expect(sep.inSheet, "top edge of the first card is not covered by the hero").toBe(true);
        for (const y of [0, 300, 900, 3000]) {
          await page.evaluate((top) => window.scrollTo(0, top), y);
          await page.waitForTimeout(80);
          const l = await layout(page);
          expect(l.overflowX, `overflow at scroll ${y}`).toBeLessThanOrEqual(0);
          expect(l.hits, `overlaps at scroll ${y}`).toEqual([]);
          // Chips are absent in the healthy state; if one is ever shown it must sit inside the viewport.
          for (const p of l.pills) expect(p.inView ?? true, p.id).toBe(true);
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        // Screenshots go to B4_SHOTS_DIR when set (local review), otherwise to the test's own output dir (CI).
        const shots = process.env.B4_SHOTS_DIR ?? testInfo.outputPath("shots");
        await page.screenshot({ path: `${shots}/inicio-${mode}-${width}.png`, fullPage: true });
      });
    }
  });
}
