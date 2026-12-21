/**
 * B4.2 — catalog (fashion only). ONE source of data: ProductVariant.size + stock
 * (+ reserved, computed by the server from active apartados). «40 - 2» is only a
 * way of SHOWING size 40 with 2 units: nothing here parses a dash or a range.
 *
 * - Admin: physical stock per size, reserved in parentheses.
 * - Customer / share image: AVAILABLE = physical − reserved; sizes at 0 hidden.
 * - Colors of a size are added together.
 */
import { DEFAULT_SIZE_PRESETS, type FashionProduct, type FashionVariant } from "./fashion";
import { colorSwatch, normalizeColorText } from "./colors";

export type SizeGroup = {
  size: string;
  physical: number;
  reserved: number;
  available: number;
  variants: FashionVariant[];
};

/** Sizes in preset order (calzado 35→44, ropa XS→XL), then the rest by first appearance. Colors summed. */
export function sizeGroups(p: FashionProduct, presets: Record<string, string[]> = DEFAULT_SIZE_PRESETS): SizeGroup[] {
  const order = Object.values(presets).flat();
  const by = new Map<string, SizeGroup & { i: number }>();
  for (const v of p.variants ?? []) {
    if (!v.size) continue;
    const g = by.get(v.size) ?? { size: v.size, physical: 0, reserved: 0, available: 0, variants: [], i: by.size };
    g.physical += Math.max(0, v.stock);
    g.reserved += Math.max(0, v.reserved ?? 0);
    g.available += Math.max(0, v.stock - (v.reserved ?? 0));
    g.variants.push(v);
    by.set(v.size, g);
  }
  const rank = (s: string) => {
    const i = order.indexOf(s);
    return i < 0 ? order.length : i;
  };
  return [...by.values()].sort((a, b) => rank(a.size) - rank(b.size) || a.i - b.i).map(({ size, physical, reserved, available, variants }) => ({ size, physical, reserved, available, variants }));
}

export type AdminChipState = "normal" | "low" | "out" | "held";

export type AdminChip = SizeGroup & { state: AdminChipState; label: string; reservedLabel: string | null; ariaLabel: string };

/** Admin chips «39 - 4», «40 - 2 (1 apartado)», «⚠ 41 - 2», «42 - 0», «40 - 2 (2 apartados) · sin disponible». */
export function adminSizeChips(p: FashionProduct, threshold: number, presets?: Record<string, string[]>): AdminChip[] {
  return sizeGroups(p, presets).map((g) => {
    const state: AdminChipState =
      g.physical <= 0 ? "out" : g.available <= 0 ? "held" : g.available <= threshold ? "low" : "normal";
    const reservedLabel = g.reserved > 0 ? `(${g.reserved} apartado${g.reserved === 1 ? "" : "s"})` : null;
    const aria = [
      `Talla ${g.size}`,
      `${g.physical} en stock`,
      g.reserved > 0 ? `${g.reserved} apartado${g.reserved === 1 ? "" : "s"}` : null,
      state === "low" ? "stock bajo" : state === "held" ? "sin disponible" : state === "out" ? "agotada" : null,
    ]
      .filter(Boolean)
      .join(", ");
    return { ...g, state, label: `${g.size} - ${g.physical}`, reservedLabel, ariaLabel: aria };
  });
}

export type UnitKind = "par" | "unidad";

/** «par/pares» only for Calzado (product category, else the preset its sizes belong to); otherwise «unidad/unidades». */
export function unitKind(p: { category?: string | null; variants?: FashionVariant[] }, presets: Record<string, string[]> = DEFAULT_SIZE_PRESETS): UnitKind {
  const cat = (p.category ?? "").trim().toLowerCase();
  if (cat === "calzado") return "par";
  if (cat && Object.keys(presets).some((k) => k.toLowerCase() === cat)) return "unidad";
  const shoes = presets.Calzado ?? presets.calzado ?? [];
  const sizes = (p.variants ?? []).map((v) => v.size).filter((s): s is string => !!s);
  if (sizes.length > 0 && sizes.every((s) => shoes.includes(s))) return "par";
  return "unidad";
}

export function unitWord(kind: UnitKind, n: number): string {
  if (kind === "par") return n === 1 ? "par" : "pares";
  return n === 1 ? "unidad" : "unidades";
}

export type CustomerSize = { size: string; available: number; short: string; long: string; share: string; ariaLabel: string };

function customerSize(size: string, available: number, kind: UnitKind): CustomerSize {
  const u = unitWord(kind, available);
  const disp = available === 1 ? "disponible" : "disponibles";
  return {
    size,
    available,
    short: `${size} · ${available} ${u}`,
    long: `Talla ${size} · ${available} ${u} ${disp}`,
    share: `Talla ${size} · ${available} ${u}`,
    ariaLabel: `Talla ${size}, ${available} ${u} ${disp}`,
  };
}

/** Customer view: available per size (colors summed); sizes at 0 go to soldOut (hidden by default). */
export function customerSizes(
  p: FashionProduct & { category?: string | null },
  presets?: Record<string, string[]>,
): { shown: CustomerSize[]; soldOut: Array<{ size: string; long: string }>; kind: UnitKind } {
  const kind = unitKind(p, presets);
  const groups = sizeGroups(p, presets);
  return {
    kind,
    shown: groups.filter((g) => g.available > 0).map((g) => customerSize(g.size, g.available, kind)),
    soldOut: groups.filter((g) => g.available <= 0).map((g) => ({ size: g.size, long: `Talla ${g.size} · Agotada` })),
  };
}

export type CustomerStatus = "ok" | "low" | "out";

/** «⚠ Últimas» when some size has available ≤ threshold; «Agotado» when nothing is available. */
export function customerStatus(p: FashionProduct, threshold: number): CustomerStatus {
  const groups = sizeGroups(p);
  const avail = groups.length > 0 ? groups.map((g) => g.available) : [Math.max(0, p.stock - (p.reserved ?? 0))];
  if (avail.every((a) => a <= 0)) return "out";
  if (avail.some((a) => a > 0 && a <= threshold)) return "low";
  return "ok";
}

/** «Disponibilidad al 13/12/2026» from a business date key (yyyy-mm-dd). */
export function availabilityLine(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  return `Disponibilidad al ${d}/${m}/${y}`;
}

/** Visible chips on a card: up to max; the rest as «+N». */
export function capChips<T>(list: T[], max: number): { visible: T[]; more: number } {
  if (list.length <= max) return { visible: list, more: 0 };
  return { visible: list.slice(0, max - 1), more: list.length - (max - 1) };
}

/** Admin inline editor: the stepper never goes below what is reserved for that variant. */
export function stepperBounds(v: { stock: number; reserved?: number }): { min: number } {
  return { min: Math.max(0, v.reserved ?? 0) };
}

export type CustomerFilter = { query: string; category: string | null; size: string | null };

/** Customer-view filters: search (name), category and a size that still has AVAILABLE units. Nothing parses a dash. */
export function filterCustomerProducts<T extends FashionProduct & { category?: string | null }>(
  products: ReadonlyArray<T>,
  f: CustomerFilter,
  presets?: Record<string, string[]>,
): T[] {
  const q = f.query.trim().toLowerCase();
  return products.filter((p) => {
    if (q && !p.name.toLowerCase().includes(q)) return false;
    if (f.category && (p.category ?? "").trim().toLowerCase() !== f.category.trim().toLowerCase()) return false;
    if (f.size && !sizeGroups(p, presets).some((g) => g.size === f.size && g.available > 0)) return false;
    return true;
  });
}

/** Distinct categories, in order of first appearance. */
export function categoriesOf(products: ReadonlyArray<{ category?: string | null }>): string[] {
  const out: string[] = [];
  for (const p of products) {
    const c = (p.category ?? "").trim();
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out;
}

/** Distinct sizes with available units across products, in preset order. */
export function availableSizesOf(products: ReadonlyArray<FashionProduct>, presets: Record<string, string[]> = DEFAULT_SIZE_PRESETS): string[] {
  const order = Object.values(presets).flat();
  const seen: string[] = [];
  for (const p of products) for (const g of sizeGroups(p, presets)) if (g.available > 0 && !seen.includes(g.size)) seen.push(g.size);
  const rank = (s: string) => {
    const i = order.indexOf(s);
    return i < 0 ? order.length : i;
  };
  return seen.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
}

/** Per device AND business, so two businesses on one phone do not share the switch. */
export function catalogViewKey(businessId: string | null | undefined): string {
  return `dulcecalle.catalogView.${businessId ?? "none"}`;
}

/**
 * ONLY public fields reach the shared image: name, price, AVAILABLE sizes, date and business identity.
 * Cost, physical stock, apartados, SKU and customers are not part of the type.
 */
export function shareCardFields(
  p: FashionProduct & { category?: string | null; images?: ReadonlyArray<{ isPrimary: boolean; position: number; secureUrl: string }> },
  presets: Record<string, string[]> | undefined,
  business: { name: string | null; logoUrl: string | null; businessInitials: string; dateKey: string },
  photoUrl: string | null,
) {
  const c = customerSizes(p, presets);
  return {
    productName: p.name,
    price: p.price,
    sizes: c.shown.map((s) => s.share),
    soldOut: customerStatus(p, 0) === "out",
    availability: availabilityLine(business.dateKey),
    businessName: business.name,
    logoUrl: business.logoUrl,
    photoUrl,
    productInitials: p.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join(""),
    businessInitials: business.businessInitials,
  };
}

/** Phase 6 — canonical key for duplicate detection (Negra == negro, null == ""). */
export function variantKey(size: string | null | undefined, color: string | null | undefined): string {
  const s = (size ?? "").trim().toLowerCase();
  const cNorm = normalizeColorText(color ?? "");
  const cKey = cNorm ? (colorSwatch(cNorm).key ?? cNorm) : "";
  return `${s}::${cKey}`;
}

/** Phase 8 — ONLY public fields for 9:16 WhatsApp Status image. Zero internal data or platform brand. */
export function statusCardFields(
  p: FashionProduct & { category?: string | null },
  threshold: number,
  presets: Record<string, string[]> | undefined,
  business: { name: string | null; logoUrl: string | null; businessInitials: string; dateKey: string },
  photoUrl: string | null,
) {
  const c = customerSizes(p, presets);
  const status = customerStatus(p, threshold);
  const colorSet = new Map<string, { label: string; css: string; known: boolean }>();
  for (const v of p.variants ?? []) {
    const avail = Math.max(0, v.stock - (v.reserved ?? 0));
    if (avail <= 0 || !v.color?.trim()) continue;
    const sw = colorSwatch(v.color);
    const k = sw.key ?? normalizeColorText(v.color);
    if (!colorSet.has(k)) {
      colorSet.set(k, { label: v.color.trim(), css: sw.css, known: sw.known });
    }
  }
  return {
    productName: p.name,
    price: p.price,
    unitKind: c.kind,
    sizes: c.shown.map((s) => s.short),
    colors: [...colorSet.values()],
    lowStock: status === "low",
    soldOut: status === "out",
    availability: availabilityLine(business.dateKey),
    businessName: business.name,
    logoUrl: business.logoUrl,
    photoUrl,
    productInitials: p.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join(""),
    businessInitials: business.businessInitials,
  };
}
