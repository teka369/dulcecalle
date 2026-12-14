/**
 * B4 — fashion inventory rules (pure). Mirrors backend/src/shared/fashion-config.ts:
 * low-stock threshold per variant (default 2) and size presets, both read from
 * business.modesConfig.fashion. A product is «Bajo» if any variant is ≤ threshold
 * and > 0, «Agotado» if all are 0 (spec §6.1).
 */
export type FashionVariant = {
  id: string;
  size: string | null;
  color: string | null;
  sku?: string | null;
  stock: number;
  /** B5 — units held by active apartados. */
  reserved?: number;
};

export type FashionProduct = {
  id: string;
  name: string;
  price: number;
  stock: number;
  variants?: FashionVariant[];
  /** B5 — units held by active apartados. */
  reserved?: number;
};

export const DEFAULT_LOW_STOCK_THRESHOLD = 2;
export const DEFAULT_SIZE_PRESETS: Record<string, string[]> = {
  Ropa: ["XS", "S", "M", "L", "XL"],
  Calzado: ["35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "Única"],
};

export type FashionConfig = { lowStockThreshold: number; sizePresets: Record<string, string[]> };

/** Reads modesConfig.fashion; anything missing or malformed falls back to the approved defaults. */
export function fashionConfig(modesConfig: Record<string, unknown> | null | undefined): FashionConfig {
  const f = modesConfig?.fashion;
  const obj = f && typeof f === "object" && !Array.isArray(f) ? (f as Record<string, unknown>) : {};
  const t = obj.lowStockThreshold;
  const lowStockThreshold = typeof t === "number" && Number.isInteger(t) && t >= 0 && t <= 999 ? t : DEFAULT_LOW_STOCK_THRESHOLD;
  const p = obj.sizePresets;
  let sizePresets = DEFAULT_SIZE_PRESETS;
  if (p && typeof p === "object" && !Array.isArray(p)) {
    const entries = Object.entries(p as Record<string, unknown>).filter(
      ([, v]) => Array.isArray(v) && v.every((s) => typeof s === "string" && s.trim()),
    ) as Array<[string, string[]]>;
    if (entries.length > 0) sizePresets = Object.fromEntries(entries);
  }
  return { lowStockThreshold, sizePresets };
}

/** New modesConfig with the fashion threshold changed; other keys kept (PATCH replaces the whole object). */
export function withLowStockThreshold(modesConfig: Record<string, unknown> | null | undefined, threshold: number) {
  const base = modesConfig ?? {};
  const f = base.fashion && typeof base.fashion === "object" && !Array.isArray(base.fashion) ? (base.fashion as Record<string, unknown>) : {};
  return { ...base, fashion: { ...f, lowStockThreshold: threshold } };
}

export function variantLabel(v: Pick<FashionVariant, "size" | "color">): string {
  return [v.size, v.color].filter((x) => x != null && x !== "").join(" · ");
}

export type ChipState = "available" | "low" | "out";

export function chipState(stock: number, threshold: number): ChipState {
  if (stock <= 0) return "out";
  if (stock <= threshold) return "low";
  return "available";
}

export type StockStatus = "ok" | "low" | "out";

/** Product badge. Without variants it uses the product total with the same threshold. */
export function productStockStatus(p: FashionProduct, threshold: number): StockStatus {
  const vs = p.variants ?? [];
  const stocks = vs.length > 0 ? vs.map((v) => v.stock) : [p.stock];
  if (stocks.every((s) => s <= 0)) return "out";
  if (stocks.some((s) => s > 0 && s <= threshold)) return "low";
  return "ok";
}

/** Size chips «M·1» in preset order when the size is in a preset, then the rest by first appearance. */
export function sizeChips(p: FashionProduct, threshold: number, presets: Record<string, string[]> = DEFAULT_SIZE_PRESETS) {
  const order = Object.values(presets).flat();
  const bySize = new Map<string, number>();
  for (const v of p.variants ?? []) {
    if (!v.size) continue;
    bySize.set(v.size, (bySize.get(v.size) ?? 0) + v.stock);
  }
  const rank = (s: string) => {
    const i = order.indexOf(s);
    return i < 0 ? order.length : i;
  };
  return [...bySize.entries()]
    .map(([size, stock], i) => ({ size, stock, state: chipState(stock, threshold), i }))
    .sort((a, b) => rank(a.size) - rank(b.size) || a.i - b.i)
    .map(({ size, stock, state }) => ({ size, stock, state, label: `${size}·${stock}` }));
}

export function colorsOf(p: FashionProduct): string[] {
  const out: string[] = [];
  for (const v of p.variants ?? []) if (v.color && !out.includes(v.color)) out.push(v.color);
  return out;
}

/** Common color names → swatch; unknown names get a neutral swatch (the name is always shown too). */
const SWATCH: Record<string, string> = {
  negro: "#111111", blanco: "#f5f5f5", crudo: "#e8dcc4", beige: "#d9c4a3", gris: "#8a8a8a",
  azul: "#2f5aa8", rojo: "#c0392b", verde: "#2e7d4f", amarillo: "#e6c229", rosado: "#e58fb0",
  rosa: "#e58fb0", morado: "#7d4fa8", cafe: "#6f4e37", café: "#6f4e37", naranja: "#e67e22",
};
export function swatchFor(color: string): string {
  return SWATCH[color.trim().toLowerCase()] ?? "#bdbdbd";
}

export type FashionFilter = "all" | "low" | "out";

export function filterFashionProducts<T extends FashionProduct>(
  products: ReadonlyArray<T>,
  query: string,
  filter: FashionFilter,
  threshold: number,
): T[] {
  const q = query.trim().toLowerCase();
  return products.filter((p) => {
    if (q) {
      const hit = p.name.toLowerCase().includes(q) || (p.variants ?? []).some((v) => (v.sku ?? "").toLowerCase().includes(q));
      if (!hit) return false;
    }
    if (filter === "all") return true;
    return productStockStatus(p, threshold) === filter;
  });
}

/** Variants a quick sale can offer for the chosen size (color list) — only with stock. */
export function sellableVariants(p: FashionProduct): FashionVariant[] {
  return (p.variants ?? []).filter((v) => v.stock > 0);
}

/** Exactly one variant matches the chosen size+color (null axes match null). */
export function pickVariant(p: FashionProduct, size: string | null, color: string | null): FashionVariant | null {
  return (p.variants ?? []).find((v) => (v.size ?? null) === size && (v.color ?? null) === color) ?? null;
}

/** Initials for a product without image (spec: placeholder with initials). */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

export type DistributionRow = { size: string; color: string; qty: string };

/** Live check of the «Repartir stock» form: the rows must add up to the product's stock exactly. */
export function distributionState(rows: ReadonlyArray<DistributionRow>, stock: number) {
  const parsed = rows.map((r) => ({
    size: r.size.trim(),
    color: r.color.trim(),
    qty: /^\d{1,6}$/.test(r.qty.trim()) ? Number.parseInt(r.qty.trim(), 10) : Number.NaN,
  }));
  const sum = parsed.reduce((a, r) => a + (Number.isNaN(r.qty) ? 0 : r.qty), 0);
  const combos = new Set(parsed.map((r) => `${r.size.toLowerCase()}|${r.color.toLowerCase()}`));
  const error =
    parsed.length === 0
      ? "Agrega al menos una talla o color."
      : parsed.some((r) => !r.size && !r.color)
        ? "Cada fila necesita talla, color o ambos."
        : parsed.some((r) => Number.isNaN(r.qty))
          ? "Escribe la cantidad de cada fila (0 o más)."
          : combos.size !== parsed.length
            ? "Hay dos filas con la misma talla y color."
            : sum !== stock
              ? sum > stock
                ? `Te pasaste por ${sum - stock}.`
                : `Faltan ${stock - sum} por repartir.`
              : null;
  return { sum, left: stock - sum, valid: error === null, error, rows: parsed };
}
