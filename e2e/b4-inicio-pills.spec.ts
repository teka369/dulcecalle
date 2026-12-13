import { expect, test, type Page } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B4 fix: at 390px the floating offline-prep tab («✓ Listo») covered the
 * section links («Ver …») on fashion's Inicio. On Inicio it now sits inline in
 * the hero; nothing fixed (other than the nav bar) may overlap a «Ver …» link.
 */
async function overlaps(page: Page) {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Navegación principal"]');
    const fixed = [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
      if (nav && (el === nav || nav.contains(el) || el.contains(nav))) return false;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" || cs.visibility === "hidden" || cs.display === "none") return false;
      const r = el.getBoundingClientRect();
      // Only real, interactive floating controls (pills/tabs), not full-screen layers.
      return r.width > 0 && r.height > 0 && r.width < window.innerWidth * 0.9 && el.matches("button, a, [role=button]");
    });
    const links = [...document.querySelectorAll<HTMLElement>("main a")].filter((a) => /^Ver /.test((a.textContent ?? "").trim()));
    const hits: string[] = [];
    for (const l of links) {
      const a = l.getBoundingClientRect();
      for (const f of fixed) {
        const b = f.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) hits.push(`${l.textContent?.trim()} × ${f.textContent?.trim()}`);
      }
    }
    return { links: links.length, hits };
  });
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });
  test("fashion Inicio: the «Listo» prep tab sits inline in the hero and never covers a «Ver …» link, at any scroll", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await warmUp(page);
    await page.goto("/");
    await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 15_000 });
    await expect(page.getByTestId("prep-tab-inline")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".prep-tab")).toHaveCount(0);
    const first = await overlaps(page);
    expect(first.links).toBeGreaterThan(0);
    for (const y of [0, 200, 400, 800, 2000]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await page.waitForTimeout(100);
      expect((await overlaps(page)).hits).toEqual([]);
    }
  });

  test("other screens keep the floating prep tab", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await warmUp(page);
    await page.goto("/");
    await expect(page.getByTestId("prep-tab-inline")).toBeVisible({ timeout: 20_000 });
    await page.goto("/mas");
    await expect(page.locator(".prep-tab")).toBeVisible({ timeout: 15_000 });
  });
});
