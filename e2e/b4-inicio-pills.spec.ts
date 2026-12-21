import { expect, test, type Page } from "@playwright/test";
import { installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B4 fix: at 390px the floating offline-prep tab covered the section links («Ver …») on fashion's Inicio.
 * Polish: in the normal state Inicio shows no «Listo» / «En el servidor» chip at all (the header stays clean).
 * Chips appear only for real issues (here: no connection) and still never overlap a «Ver …» link.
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
  test("fashion Inicio: healthy state has no chips; an issue chip sits inline in the hero and never covers a «Ver …» link, at any scroll", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await warmUp(page);
    await page.goto("/");
    await expect(page.getByTestId("inicio-business-name")).toHaveText("Tienda QA", { timeout: 15_000 });
    // Healthy: nothing says «Listo» or «En el servidor».
    await expect(page.getByTestId("prep-tab-inline")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("sync-pill-inline")).toHaveCount(0);
    await expect(page.locator(".prep-tab")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("En el servidor");
    await expect(page.locator("main")).not.toContainText(/✓ Listo|Offline listo/);
    const first = await overlaps(page);
    expect(first.links).toBeGreaterThan(0);
    // Real issue: connection lost → the discreet chip appears inline and overlaps nothing.
    await context.setOffline(true);
    await expect(page.getByTestId("sync-pill-inline")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".sync-pill")).toHaveCount(0);
    for (const y of [0, 200, 400, 800, 2000]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await page.waitForTimeout(100);
      expect((await overlaps(page)).hits).toEqual([]);
    }
  });

  test("other screens: no floating chip when healthy, the floating sync pill when there is an issue", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await warmUp(page);
    await page.goto("/");
    await expect(page.getByTestId("prep-tab-inline")).toHaveCount(0, { timeout: 30_000 });
    await page.goto("/mas");
    await expect(page.getByRole("heading", { name: "Más" }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".prep-tab")).toHaveCount(0);
    await expect(page.locator(".sync-pill")).toHaveCount(0);
    await context.setOffline(true);
    await expect(page.locator(".sync-pill")).toHaveCount(1, { timeout: 15_000 });
  });
});
