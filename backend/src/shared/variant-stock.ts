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
 * Moves one ACTIVE variant's stock by delta and returns the variant that moved.
 * A negative delta needs enough stock (INSUFFICIENT_STOCK otherwise). An archived
 * variant never moves (NOT_FOUND), except with `reactivate` on a restock
 * (returns and voids, delta > 0): the archived variant is reactivated
 * (archived_at = NULL) in this same transaction so the units are sellable again;
 * if an active variant with the same size+color was created meanwhile, the units
 * go to that one instead (its id is returned). The caller moves products.stock by
 * the same delta and writes the returned id on the stock_move / return line.
 */
export async function moveVariantStock(
  tx: Tx,
  businessId: string,
  variantId: string,
  delta: number,
  lineName?: string,
  opts: { reactivate?: boolean } = {},
): Promise<string> {
  let target = variantId;
  if (opts.reactivate && delta > 0) {
    // Row lock: serializes with archive() (SELECT … FOR UPDATE there too).
    const rows = await tx.$queryRaw<Array<{ id: string; product_id: string; size: string | null; color: string | null; archived_at: Date | null }>>`
      SELECT id::text, product_id::text, size, color, archived_at
      FROM product_variants
      WHERE id = ${variantId}::uuid AND business_id = ${businessId}::uuid
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    if (row.archived_at) {
      const twin = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text FROM product_variants
        WHERE business_id = ${businessId}::uuid
          AND product_id = ${row.product_id}::uuid
          AND archived_at IS NULL
          AND lower(coalesce(size, '')) = lower(coalesce(${row.size}::text, ''))
          AND lower(coalesce(color, '')) = lower(coalesce(${row.color}::text, ''))
        LIMIT 1
      `;
      if (twin[0]) {
        target = twin[0].id;
      } else {
        await tx.$executeRaw`
          UPDATE product_variants SET archived_at = NULL, updated_at = NOW()
          WHERE id = ${variantId}::uuid AND business_id = ${businessId}::uuid
        `;
      }
    }
  }
  if (delta === 0) return target;
  const n = await tx.$executeRaw`
    UPDATE product_variants
    SET stock = stock + ${delta}, updated_at = NOW()
    WHERE id = ${target}::uuid
      AND business_id = ${businessId}::uuid
      AND archived_at IS NULL
      AND stock + ${delta} >= 0
  `;
  if (Number(n) !== 1) {
    const left = await tx.productVariant.findFirst({ where: { id: target, businessId }, select: { stock: true, archivedAt: true } });
    if (!left || left.archivedAt) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.variantArchived);
    if (!lineName) throw new AppError(ERROR_CODES.INSUFFICIENT_STOCK, MESSAGES.insufficientStock);
    throw new AppError(
      ERROR_CODES.INSUFFICIENT_STOCK,
      `${lineName} ya no tiene stock suficiente. Quedó ${left.stock}.`,
    );
  }
  return target;
}

/**
 * Returning/voiding a line sold BEFORE its product got variants (variant_id NULL)
 * would add units to the product without a variant and break «stock = Σ variants».
 * So a sale must always be correctable: the request names the target variant
 * per line (chosenTarget). Without it, refuse with 409 LEGACY_LINE_HAS_VARIANTS
 * and the UI asks for the size/color. The chosen variant must belong to that
 * product and business (NOT_FOUND otherwise); an archived one is allowed and is
 * reactivated by moveVariantStock({ reactivate: true }) in the same transaction. The chosen target is
 * written into variantId, so the caller restocks the variant and the product
 * together and the stock_move carries the variantId. Lines sold WITH a variant
 * keep their own variant (a target on them is ignored).
 */
export async function resolveLegacyVariantTargets<
  T extends { productId: string; variantId?: string | null; chosenTarget?: string | null },
>(tx: Tx, businessId: string, lines: T[]): Promise<void> {
  const legacy = [...new Set(lines.filter((l) => !l.variantId).map((l) => l.productId))];
  if (legacy.length === 0) return;
  const withVariants = await productsWithVariants(tx, businessId, legacy);
  if (withVariants.size === 0) return;
  for (const l of lines) {
    if (l.variantId || !withVariants.has(l.productId)) continue;
    if (!l.chosenTarget) {
      throw new AppError(ERROR_CODES.LEGACY_LINE_HAS_VARIANTS, MESSAGES.legacyLineHasVariants);
    }
    const v = await tx.productVariant.findFirst({
      where: { id: l.chosenTarget, productId: l.productId, businessId },
      select: { id: true },
    });
    if (!v) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    l.variantId = v.id;
  }
}
