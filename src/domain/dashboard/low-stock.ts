/**
 * #59 (BUG-59-2) — which products Inicio lists under «Atención en inventario».
 * Candy keeps its per-product rule (stock ≤ lowStockAt, default 5). Fashion uses
 * the business threshold (modesConfig.fashion.lowStockThreshold, default 2) per
 * variant, the same rule as the fashion inventory: listed when any variant is
 * ≤ threshold or all are out (productStockStatus ≠ "ok").
 */
import { DEFAULT_LOW_STOCK_THRESHOLD, productStockStatus, type FashionVariant } from "../inventory/fashion";

export type LowStockRule = { kind: "candy" } | { kind: "fashion"; threshold: number };

export type LowStockInput<Id> = {
  id: Id;
  name: string;
  stock: number;
  lowStockAt: number;
  price?: number;
  variants?: FashionVariant[];
};

export type LowStockRow<Id> = { id: Id; name: string; stock: number; lowStockAt: number };

export function lowStockRule(mode: string | null | undefined, threshold?: number | null): LowStockRule {
  if (mode !== "fashion") return { kind: "candy" };
  const t = typeof threshold === "number" && Number.isInteger(threshold) && threshold >= 0 ? threshold : DEFAULT_LOW_STOCK_THRESHOLD;
  return { kind: "fashion", threshold: t };
}

export function lowStockRows<Id>(products: Array<LowStockInput<Id>>, rule: LowStockRule = { kind: "candy" }): Array<LowStockRow<Id>> {
  const rows: Array<LowStockRow<Id>> = [];
  for (const p of products) {
    if (rule.kind === "candy") {
      if (p.stock <= p.lowStockAt) rows.push({ id: p.id, name: p.name, stock: p.stock, lowStockAt: p.lowStockAt });
      continue;
    }
    const status = productStockStatus({ id: String(p.id), name: p.name, price: p.price ?? 0, stock: p.stock, variants: p.variants }, rule.threshold);
    if (status !== "ok") rows.push({ id: p.id, name: p.name, stock: p.stock, lowStockAt: rule.threshold });
  }
  return rows.sort((a, b) => a.stock - b.stock);
}
