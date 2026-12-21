import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetDbForTests } from "@/storage/db";
import { DEFAULT_PALETTE, PALETTE_IDS, PALETTE_META, isClosedPalette } from "./palettes";
import { applyPalette, loadMode, loadPalette, readCachedPalette, savePalette } from "./storage";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

function fakeLocalStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
  return map;
}

describe("B1.1 default theme is the neutral palette", () => {
  beforeEach(async () => {
    await __resetDbForTests();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a user with nothing saved (no Dexie row, no cache) gets neutral + light", async () => {
    fakeLocalStorage();
    expect(DEFAULT_PALETTE).toBe("neutral");
    expect(readCachedPalette()).toBe("neutral");
    expect(await loadPalette()).toBe("neutral");
    expect(await loadMode()).toBe("light");
  });

  it("the server-rendered <html> ships data-theme=neutral (no amber flash)", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toContain('data-theme="neutral"');
    expect(layout).not.toContain('data-theme="amber"');
    expect(layout).not.toMatch(/fontshare|Plus_Jakarta/);
  });

  it("CSS: unthemed :root and data-theme=neutral resolve to the neutral tokens, not amber", () => {
    const css = read("src/app/globals.css");
    expect(css).toMatch(/\[data-theme="neutral"\],\s*:root:not\(\[data-theme\]\)\s*\{/);
    expect(css).not.toMatch(/:root,\s*\[data-theme="amber"\]/);
    // VENTIKA brand tokens (VENTIKA-BRAND.md): petrol CTA, ivory background.
    expect(css).toContain("--cta: #173f3a");
    expect(css).toContain("--bg: #f4f1ea");
    expect(css).toContain("--border-strong");
  });

  it("neutral is open (supports light/dark) and has a swatch + label", () => {
    expect(PALETTE_META.neutral.label).toBe("VENTIKA");
    expect(isClosedPalette("neutral")).toBe(false);
  });
});

describe("B1.1 theme selection still works", () => {
  beforeEach(async () => {
    await __resetDbForTests();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a previously saved choice (amber included) is kept, not reset to neutral", async () => {
    fakeLocalStorage({ "dulcecalle.palette": "amber", "dulcecalle.mode": "dark" });
    expect(readCachedPalette()).toBe("amber");
    expect(await loadPalette()).toBe("amber");
    expect(await loadMode()).toBe("dark");
  });

  it("every palette can be saved and reloaded, storage keys unchanged", async () => {
    const map = fakeLocalStorage();
    vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelector: () => null });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    for (const id of PALETTE_IDS) {
      await savePalette(id);
      expect(await loadPalette()).toBe(id);
      expect(map.get("dulcecalle.palette")).toBe(id);
    }
  });

  it("applyPalette sets data-theme/data-mode on <html> for neutral and amber", () => {
    fakeLocalStorage({ "dulcecalle.mode": "dark" });
    const root = { dataset: {} as Record<string, string>, };
    vi.stubGlobal("document", { documentElement: root, querySelector: () => null });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    applyPalette("neutral");
    expect(root.dataset.theme).toBe("neutral");
    expect(root.dataset.mode).toBe("dark");
    applyPalette("amber");
    expect(root.dataset.theme).toBe("amber");
    applyPalette("contraste");
    expect(root.dataset.mode).toBe("light");
  });
});

describe("B1.1 fonts are self-hosted and within budget", () => {
  it("woff2 sources are in the repo, ≤ 100 KB together, with OFL licenses", () => {
    const files = ["inter-latin-wght-normal.woff2", "manrope-latin-600-normal.woff2"];
    const total = files.reduce((n, f) => n + readFileSync(join(ROOT, "src/app/fonts", f)).length, 0);
    expect(total).toBeLessThanOrEqual(100 * 1024);
    expect(read("src/app/fonts/LICENSE-Inter.txt")).toContain("SIL Open Font License");
    expect(read("src/app/fonts/LICENSE-Manrope.txt")).toContain("SIL Open Font License");
    expect(read("src/app/layout.tsx")).toContain("next/font/local");
  });
});
