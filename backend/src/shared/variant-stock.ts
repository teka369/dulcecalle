/**
 * B4 — product variants (size/color with their own stock).
 *
 * Invariant: when a product has active variants, products.stock equals the
 * sum of its variants' stock. Every stock change on such a product moves the
 * variant and the product by the same delta in the same transaction, and the
 * stock_move carries variant_id. Products without variants are untouched
 * (variant_id NULL, exactly as before B4).
 */
import type { Prisma } from "@prisma/client";
import { AppError, ERROR_CODES, MESSAGES } from "./errors";

type Tx = Prisma.TransactionClient;

export type VariantRow = {
  id: string;
  productId: string;
  size: string | null;
  color: string | null;
  sku: string | null;
  stock: number;
  archivedAt: Date | null;
};

export function variantJson(v: VariantRow & { createdAt?: Date }) {
  return {
    id: v.id,
    productId: v.productId,
    size: v.size,
    color: v.color,
    sku: v.sku,
    stock: v.stock,
    archivedAt: v.archivedAt,
  };
}

export function variantLabel(v: Pick<VariantRow, "size" | "color">): string {
  return [v.size, v.color].filter((x) => x != null && x !== "").join(" · ");
}

/** Products (of this business) that have at least one active variant. */
export async function productsWithVariants(tx: Tx, businessId: string, productIds: string[]): Promise<Set<string>> {
  if (productIds.length === 0) return new Set();
  const rows = await tx.productVariant.findMany({
    where: { businessId, productId: { in: productIds }, archivedAt: null },
    select: { productId: true },
    distinct: ["productId"],
  });
  return new Set(rows.map((r) => r.productId));
}

/**
 * The variant a stock operation targets. With variantId: it must belong to the
 * product and business (archived only when allowArchived, e.g. returns). Without
 * variantId: null, unless the product has active variants → VARIANT_REQUIRED.
 */
export async function resolveVariant(
  tx: Tx,
  businessId: string,
  productId: string,
  variantId: string | null | undefined,
  opts: { allowArchived?: boolean; hasVariants?: boolean } = {},
): Promise<VariantRow | null> {
  if (variantId) {
    const v = await tx.productVariant.findFirst({
      where: { id: variantId, productId, businessId, ...(opts.allowArchived ? {} : { archivedAt: null }) },
    });
    if (!v) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return v;
  }
  const has =
    opts.hasVariants ??
    (await tx.productVariant.count({ where: { businessId, productId, archivedAt: null } })) > 0;
  if (has) throw new AppError(ERROR_CODES.VARIANT_REQUIRED, MESSAGES.variantRequired);
  return null;
}

/**
 * Moves one variant's stock by delta. A negative delta needs enough stock
 * (INSUFFICIENT_STOCK otherwise). The caller moves products.stock by the same delta.
 */
export async function moveVariantStock(
  tx: Tx,
  businessId: string,
  variantId: string,
  delta: number,
  lineName?: string,
): Promise<void> {
  if (delta === 0) return;
  const n = await tx.$executeRaw`
    UPDATE product_variants
    SET stock = stock + ${delta}, updated_at = NOW()
    WHERE id = ${variantId}::uuid
      AND business_id = ${businessId}::uuid
      AND stock + ${delta} >= 0
  `;
  if (Number(n) !== 1) {
    if (!lineName) throw new AppError(ERROR_CODES.INSUFFICIENT_STOCK, MESSAGES.insufficientStock);
    const left = await tx.productVariant.findFirst({ where: { id: variantId, businessId }, select: { stock: true } });
    throw new AppError(
      ERROR_CODES.INSUFFICIENT_STOCK,
      `${lineName} ya no tiene stock suficiente. Quedó ${left?.stock ?? 0}.`,
    );
  }
}

/**
 * Returning/voiding a line sold BEFORE its product got variants (variant_id NULL)
 * would add units to the product without a variant and break «stock = Σ variants».
 * Refuse it with a clear message instead (fashion shops that distributed stock).
 */
export async function assertNoLegacyVariantLines(
  tx: Tx,
  businessId: string,
  lines: ReadonlyArray<{ productId: string; variantId?: string | null }>,
): Promise<void> {
  const legacy = [...new Set(lines.filter((l) => !l.variantId).map((l) => l.productId))];
  if (legacy.length === 0) return;
  const withVariants = await productsWithVariants(tx, businessId, legacy);
  if (withVariants.size > 0) {
    throw new AppError(ERROR_CODES.LEGACY_LINE_HAS_VARIANTS, MESSAGES.legacyLineHasVariants);
  }
}
