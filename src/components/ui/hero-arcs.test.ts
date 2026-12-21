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

  it("uses white lines at 12% (light) and 10% (dark) opacity, 1.5px stroke, 28/30/32px step", () => {
    expect(css).toMatch(/--hero-arc-line:\s*rgb\(255 255 255 \/ 0\.12\)/);
    expect(css).toMatch(/\[data-mode="dark"\] \{ --hero-arc-line: rgb\(255 255 255 \/ 0\.10\)/);
    const block = arcsBlock();
    expect(block).toContain("var(--hero-arc-step) - 1.5px");
    expect(css).toMatch(/--hero-arc-step:\s*28px/);
    expect(css).toMatch(/min-width: 48rem\) \{ :root \{ --hero-arc-step: 30px/);
    expect(css).toMatch(/min-width: 80rem\) \{ :root \{ --hero-arc-step: 32px/);
  });

  it("fades smoothly to nothing (mask reaches transparent) and never reaches the cream zone", () => {
    const block = arcsBlock();
    expect(block).toMatch(/#000 0, rgb\(0 0 0 \/ \.85\) 18%, rgb\(0 0 0 \/ \.45\) 38%, rgb\(0 0 0 \/ \.12\) 58%, transparent 76%/);
    expect(block).toMatch(/height:\s*var\(--hero-arc-size\)/);
  });

  it("falls back to nothing (no unmasked rings) and hides in high-contrast modes", () => {
    const block = arcsBlock();
    expect(block).toContain("@supports (mask-image:");
    expect(block).toMatch(/forced-colors: active/);
    expect(block).toMatch(/prefers-contrast: more/);
  });

  it("is hidden in the high-contrast theme", () => {
    expect(arcsBlock()).toMatch(/\[data-theme="contraste"\] \.hero-block--arcs::before \{ display: none; \}/);
  });

  it("anchors the origin to the corner of the column (full-bleed hero), not to the viewport", () => {
    const block = arcsBlock();
    expect(block).toMatch(/--arc-x:\s*max\(0px, calc\(\(100vw - var\(--col-w/);
    expect(block).toContain("circle at calc(100% - var(--arc-x)) 0");
    expect(css).toMatch(/\.bleed-x \{ margin-inline: calc\(50% - 50vw\); padding-inline: calc\(50vw - 50%\); \}/);
  });

  it("stays in the top-right corner of the header: bounded box, no bottom reach", () => {
    const block = arcsBlock();
    expect(block).toMatch(/top:\s*0;\s*right:\s*0/);
    expect(block).toMatch(/width:\s*calc\(var\(--hero-arc-size\) \+ var\(--arc-x\)\)/);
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
