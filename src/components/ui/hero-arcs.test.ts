import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Inicio header arcs: pure CSS, opt-in, decorative, nothing below the header. */

const css = readFileSync("src/app/globals.css", "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

function arcsBlock(): string {
  const start = css.indexOf(".hero-block--arcs { position");
  const end = css.indexOf("/* Closed themes");
  return css.slice(start, end);
}

describe("concentric arcs (Inicio header)", () => {
  it("has exactly one repeating-radial-gradient in all the CSS", () => {
    expect(css.match(/repeating-radial-gradient\(/g)?.length).toBe(1);
    expect(arcsBlock()).toContain("repeating-radial-gradient(");
  });

  it("is masked, never intercepts taps, and has no animation", () => {
    const block = arcsBlock();
    expect(block).toMatch(/-webkit-mask-image:/);
    expect(block).toMatch(/\bmask-image:/);
    expect(block).toMatch(/pointer-events:\s*none/);
    expect(block).toMatch(/z-index:\s*-1/);
    expect(block).not.toMatch(/animation|transition|@keyframes/);
    expect(block).not.toMatch(/url\(|<svg|data:image/);
  });

  it("uses white lines at 3% (dark) and 4% (light) opacity", () => {
    expect(css).toMatch(/--hero-arc-line:\s*rgb\(255 255 255 \/ 0\.04\)/);
    expect(css).toMatch(/\[data-mode="dark"\] \{ --hero-arc-line: rgb\(255 255 255 \/ 0\.03\)/);
  });

  it("falls back to nothing (no unmasked rings) and hides in high-contrast modes", () => {
    const block = arcsBlock();
    expect(block).toContain("@supports (mask-image:");
    expect(block).toMatch(/forced-colors: active/);
    expect(block).toMatch(/prefers-contrast: more/);
  });

  it("stays in the top-right corner of the header: bounded box, no bottom reach", () => {
    const block = arcsBlock();
    expect(block).toMatch(/top:\s*0;\s*right:\s*0/);
    expect(block).toMatch(/width:\s*min\(52%, 15rem\)/);
    expect(block).not.toMatch(/bottom:|height:\s*100%/);
  });

  it("HeroBlock only paints arcs when asked, and only Inicio asks", () => {
    const hero = readFileSync("src/components/ui/HeroBlock.tsx", "utf8");
    expect(hero).toMatch(/arcs\?: boolean/);
    expect(hero).toContain('arcs ? " hero-block--arcs" : ""');
    const users = walk("src").filter((f) => /<HeroBlock\b[^>]*\barcs\b/.test(readFileSync(f, "utf8")));
    expect(users).toEqual([join("src", "components", "dashboard", "InicioDashboard.tsx")]);
  });

  it("the arcs class is not used outside the header (no decoration below)", () => {
    const users = walk("src").filter((f) => !f.endsWith("globals.css") && readFileSync(f, "utf8").includes("hero-block--arcs"));
    expect(users).toEqual([join("src", "components", "ui", "HeroBlock.tsx")]);
  });
});

describe("Inicio header status chips", () => {
  const dash = readFileSync("src/components/dashboard/InicioDashboard.tsx", "utf8");
  it("the chip row takes no space when there is nothing to show", () => {
    expect(dash).toMatch(/mt-3 flex flex-wrap items-center gap-2 empty:hidden/);
    expect(dash).toContain("<SyncPill inline />");
    expect(dash).toContain("<PrepIndicator inline />");
  });
});
