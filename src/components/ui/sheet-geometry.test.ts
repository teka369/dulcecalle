import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** One owner for the hero/Sheet overlap, and loading screens that share the loaded geometry. */

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

const OWNERS = [join("src", "components", "ui", "Sheet.tsx"), join("src", "components", "ui", "HeroBlock.tsx"), join("src", "components", "shell", "PrepModal.tsx")];

describe("Sheet geometry", () => {
  it("only Sheet, HeroBlock and PrepModal own the overlap (no -mt-6, no hand-made sheet)", () => {
    const offenders = walk("src").filter((f) => {
      if (OWNERS.includes(f)) return false;
      const t = readFileSync(f, "utf8");
      return t.includes("-mt-6") || t.includes("rounded-t-[28px] bg-bg px-4");
    });
    expect(offenders).toEqual([]);
  });

  it("Sheet is full-bleed, positioned, overlaps 16px and keeps 28px of air", () => {
    const sheet = readFileSync("src/components/ui/Sheet.tsx", "utf8");
    for (const c of ["bleed-x", "relative", "-mt-4", "pt-7", "rounded-t-[28px]"]) expect(sheet).toContain(c);
  });

  it("HeroBlock is full-bleed, keeps its bottom padding and narrows its body in md+", () => {
    const hero = readFileSync("src/components/ui/HeroBlock.tsx", "utf8");
    expect(hero).toContain("bleed-x -mt-4 bg-hero");
    expect(hero).toContain("md:[&>:not(header)]:max-w-xl");
    expect(hero).toMatch(/tall: "pb-10"/);
    expect(hero).toMatch(/medium: "pb-10"/);
    expect(hero).toMatch(/compact: "pb-9"/);
    expect(hero).not.toContain("lg:rounded-t-[28px]");
  });

  const LOADING = [
    "src/app/mas/gastos/page.tsx",
    "src/app/mas/caja/page.tsx",
    "src/app/mas/caja/gestionar/[id]/page.tsx",
    "src/app/inventario/proveedores/[id]/page.tsx",
    "src/app/inventario/[id]/page.tsx",
    "src/app/inventario/[id]/surtir/page.tsx",
    "src/app/clientes/[id]/deuda-inicial/page.tsx",
    "src/app/clientes/[id]/abono/page.tsx",
    "src/app/clientes/[id]/page.tsx",
    "src/components/inventory/ShrinkForm.tsx",
  ];

  it.each(LOADING)("%s: the loading screen uses SkeletonSheet (same Sheet as the loaded screen)", (file) => {
    const t = readFileSync(file, "utf8");
    expect(t).toContain("<SkeletonSheet");
    expect(t).not.toMatch(/<SkeletonHero[^\n]*\/>\s*<SkeletonRows/);
    expect(t).not.toContain('<div className="flex flex-col gap-4">\n        <SkeletonHero');
  });

  it("InicioSkeleton uses the shared Sheet, not a hand-made one", () => {
    const t = readFileSync("src/components/dashboard/InicioDashboard.tsx", "utf8");
    const sk = t.slice(t.indexOf("export function InicioSkeleton"));
    expect(sk).toContain("<Sheet cols={2}>");
    expect(sk).not.toContain("-mt-6");
    expect(sk).toContain('<div className="-mb-2 h-11" aria-hidden />');
  });
});
