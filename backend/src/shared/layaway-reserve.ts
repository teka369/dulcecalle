import { Prisma } from "@prisma/client";
import { AppError, ERROR_CODES } from "./errors";

type Tx = Prisma.TransactionClient | { $queryRaw: Prisma.TransactionClient["$queryRaw"] };

/** Key of a reservation bucket: the variant, or the product when the line has no variant. */
export function reserveKey(productId: string, variantId: string | null | undefined): string {
  return variantId ? `v:${variantId}` : `p:${productId}`;
}

export type Reserved = {
  /** reserveKey → units held by active (activo/listo) apartados. */
  byKey: Map<string, number>;
  /** productId → all units held (variants included). */
  byProduct: Map<string, number>;
};

/**
 * B5 — reserved stock is COMPUTED (never stored): Σ qty of the lines of the
 * business' active apartados. Stock itself only moves at Entregar.
 */
export async function reservedStock(tx: Tx, businessId: string, productIds?: string[]): Promise<Reserved> {
  const filter =
    productIds && productIds.length > 0 ? Prisma.sql`AND l.product_id = ANY(${productIds}::uuid[])` : Prisma.empty;
  if (productIds && productIds.length === 0) return { byKey: new Map(), byProduct: new Map() };
  const rows = await tx.$queryRaw<Array<{ product_id: string; variant_id: string | null; qty: number }>>`
    SELECT l.product_id::text AS product_id, l.variant_id::text AS variant_id, SUM(l.qty)::int AS qty
    FROM layaway_lines l
    JOIN layaways a ON a.id = l.layaway_id
    WHERE a.business_id = ${businessId}::uuid
      AND a.status IN ('activo', 'listo')
      ${filter}
    GROUP BY l.product_id, l.variant_id
  `;
  const byKey = new Map<string, number>();
  const byProduct = new Map<string, number>();
  for (const r of rows) {
    const q = Number(r.qty);
    byKey.set(reserveKey(r.product_id, r.variant_id), q);
    byProduct.set(r.product_id, (byProduct.get(r.product_id) ?? 0) + q);
  }
  return { byKey, byProduct };
}

/**
 * Call AFTER decrementing stock, inside the transaction that holds the business
 * lock: what is left must still cover every active reservation. Used by the
 * sale check and by Entregar (whose own apartado is no longer active then).
 */
export async function assertReservationsFit(
  tx: Prisma.TransactionClient,
  businessId: string,
  lines: ReadonlyArray<{ productId: string; variantId: string | null; productName: string; qty: number }>,
): Promise<void> {
  if (lines.length === 0) return;
  const reserved = await reservedStock(tx, businessId, [...new Set(lines.map((l) => l.productId))]);
  if (reserved.byKey.size === 0) return;
  const sold = new Map<string, { productId: string; variantId: string | null; productName: string; qty: number }>();
  for (const l of lines) {
    const k = reserveKey(l.productId, l.variantId);
    const prev = sold.get(k);
    sold.set(k, prev ? { ...prev, qty: prev.qty + l.qty } : { ...l });
  }
  for (const [k, l] of sold) {
    const held = reserved.byKey.get(k) ?? 0;
    if (held <= 0) continue;
    const left = l.variantId
      ? (await tx.productVariant.findUniqueOrThrow({ where: { id: l.variantId }, select: { stock: true } })).stock
      : (await tx.product.findUniqueOrThrow({ where: { id: l.productId }, select: { stock: true } })).stock;
    if (left < held) {
      const available = Math.max(0, left + l.qty - held);
      throw new AppError(
        ERROR_CODES.INSUFFICIENT_STOCK,
        `${l.productName}: hay ${held} apartada${held === 1 ? "" : "s"}. Disponible para vender: ${available}.`,
      );
    }
  }
}

function heldMessage(name: string, held: number, available: number): string {
  return `${name}: hay ${held} apartada${held === 1 ? "" : "s"}. Disponible: ${Math.max(0, available)}.`;
}

/**
 * B5 (decision 7) — call AFTER lowering stock (shrink/ajuste), inside the
 * transaction that holds the business lock: available = stock − reserved can
 * never go below 0, for the variant and for the product as a whole.
 * 409 STOCK_RESERVED otherwise.
 */
export async function assertStockCoversReservations(
  tx: Prisma.TransactionClient,
  businessId: string,
  productId: string,
  variantId: string | null,
  productName: string,
): Promise<void> {
  const reserved = await reservedStock(tx, businessId, [productId]);
  const total = reserved.byProduct.get(productId) ?? 0;
  if (total <= 0) return;
  if (variantId) {
    const held = reserved.byKey.get(reserveKey(productId, variantId)) ?? 0;
    if (held > 0) {
      const v = await tx.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { stock: true } });
      if (v.stock < held) throw new AppError(ERROR_CODES.STOCK_RESERVED, heldMessage(productName, held, v.stock - held));
    }
  }
  const p = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { stock: true } });
  if (p.stock < total) throw new AppError(ERROR_CODES.STOCK_RESERVED, heldMessage(productName, total, p.stock - total));
}

/** B5 (decision 7) — units held by active apartados for a product or one variant. */
export async function reservedUnits(tx: Tx, businessId: string, productId: string, variantId?: string | null): Promise<number> {
  const reserved = await reservedStock(tx, businessId, [productId]);
  if (variantId === undefined) return reserved.byProduct.get(productId) ?? 0;
  return reserved.byKey.get(reserveKey(productId, variantId)) ?? 0;
}

export function reservedConflict(productName: string, held: number, what: string): AppError {
  return new AppError(
    ERROR_CODES.STOCK_RESERVED,
    `${productName}: hay ${held} apartada${held === 1 ? "" : "s"}. ${what}`,
  );
}
