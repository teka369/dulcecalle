import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { asCop } from "../shared/money";
import { weightedAvgCost } from "../shared/inventory";
import { occurredOnDate } from "../shared/clock";
import { assertDayEditable, lockAndAssertDayEditable } from "../shared/day-guard";
import { variantJson } from "../shared/variant-stock";
import { reservedConflict, reservedUnits } from "../shared/layaway-reserve";
import { assertSamePayload, IDEMPOTENCY_MISMATCH_MESSAGE, payloadHash } from "../shared/payload-hash";
import type { BusinessContext } from "../identity/auth.types";
import type { CreateVariantDto, DistributeVariantsDto, PatchVariantDto } from "./variants.dto";

function clean(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t ? t : null;
}

/**
 * B4 — sizes/colors of a product (fashion). Invariant: once a product has
 * active variants, products.stock = Σ variant stock. Every write here moves
 * both in the same transaction under the business day lock.
 */
@Injectable()
export class VariantsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(ctx: BusinessContext, productId: string, dto: CreateVariantDto, requestId: string) {
    const size = clean(dto.size);
    const color = clean(dto.color);
    const sku = clean(dto.sku);
    const qty = dto.stock ?? 0;
    // Same key + other body → 422 IDEMPOTENCY_MISMATCH (never another variant silently).
    const hash = payloadHash({ productId, size, color, sku, stock: qty, unitCost: dto.unitCost ?? null });
    const existing = await this.prisma.productVariant.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) {
      if (existing.productId !== productId) {
        throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
      }
      assertSamePayload(existing.payloadHash, hash);
      return variantJson(existing);
    }
    if (!size && !color) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.variantNeedsAxis);
    const occurredOn = occurredOnDate(ctx.timezone, new Date());
    if (qty > 0) await assertDayEditable(this.prisma, ctx.businessId, occurredOn);

    try {
      const v = await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, occurredOn);
        const now = new Date();
        const product = await tx.product.findFirst({
          where: { id: productId, businessId: ctx.businessId, archivedAt: null },
        });
        if (!product) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        if (product.kind === "combo" || !product.sellable) {
          throw new AppError(ERROR_CODES.VALIDATION, "Los insumos y combos no llevan tallas ni colores.");
        }
        const active = await tx.productVariant.count({
          where: { businessId: ctx.businessId, productId, archivedAt: null },
        });
        // Stock without variants cannot be split silently between sizes.
        if (active === 0 && product.stock !== 0) {
          throw new AppError(ERROR_CODES.VARIANTS_NEED_ZERO_STOCK, MESSAGES.variantsNeedZeroStock);
        }
        const unitCost = dto.unitCost != null ? asCop(dto.unitCost) : product.avgCost;
        if (qty > 0 && unitCost <= 0n) {
          throw new AppError(ERROR_CODES.NEED_COST, MESSAGES.needCost);
        }
        const id = randomUUID();
        const created = await tx.productVariant.create({
          data: { id, businessId: ctx.businessId, productId, size, color, sku, stock: qty, requestId, payloadHash: hash },
        });
        if (qty > 0) {
          await tx.product.update({
            where: { id: productId },
            data: {
              stock: product.stock + qty,
              avgCost: weightedAvgCost(product.stock, product.avgCost, qty, unitCost),
            },
          });
          await tx.stockMove.create({
            data: {
              id: randomUUID(),
              businessId: ctx.businessId,
              productId,
              variantId: id,
              delta: qty,
              reason: "inicial",
              unitCost,
              refType: "variant",
              refId: id,
              occurredOn,
              createdAt: now,
            },
          });
        }
        return created;
      });
      return variantJson(v);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.productVariant.findUnique({
          where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
        });
        if (again) {
          if (again.productId !== productId) throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
          assertSamePayload(again.payloadHash, hash);
          return variantJson(again);
        }
        throw new AppError(ERROR_CODES.VARIANT_DUPLICATE, MESSAGES.variantDuplicate);
      }
      throw e;
    }
  }

  /**
   * First variants of a product that already has stock: its existing units are
   * spread across the new variants. All-or-nothing in one transaction under the
   * business lock; the sum must equal products.stock exactly (the product total
   * does not change, no cash moves). Moves keep the product's move history
   * summing to its stock: one «adjust» of -stock without variant («sin talla»)
   * and one «adjust» of +qty per variant (with variant_id).
   * Idempotent: each variant gets a request id derived from the key, so a retry
   * returns the same variants and never distributes twice.
   */
  async distribute(ctx: BusinessContext, productId: string, dto: DistributeVariantsDto, requestId: string) {
    const rows = dto.variants.map((v) => ({ size: clean(v.size), color: clean(v.color), sku: clean(v.sku), stock: v.stock }));
    if (rows.some((v) => !v.size && !v.color)) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.variantNeedsAxis);
    const combos = new Set(rows.map((v) => `${(v.size ?? "").toLowerCase()}|${(v.color ?? "").toLowerCase()}`));
    if (combos.size !== rows.length) throw new AppError(ERROR_CODES.VARIANT_DUPLICATE, MESSAGES.variantDuplicate);
    const derived = rows.map((v, i) => {
      const h = createHash("sha256").update(`distribute:${requestId}:${i}:${v.size ?? ""}:${v.color ?? ""}`).digest("hex");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
    });
    // OBS-59-3: the key is bound to the body (product + rows, in order).
    const hash = payloadHash({
      productId,
      variants: rows.map((v) => [v.size, v.color, v.sku, v.stock]),
    });
    const replay = async (db: Pick<PrismaService, "productVariant">) => {
      // Rows written since OBS-59-3 carry the client key: found whatever the body was.
      const keyed = await db.productVariant.findMany({
        where: { businessId: ctx.businessId, distributeKey: requestId },
        orderBy: { createdAt: "asc" },
      });
      if (keyed.length > 0) {
        if (keyed.some((v) => v.productId !== productId)) {
          throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
        }
        assertSamePayload(keyed[0]!.payloadHash, hash);
        return keyed;
      }
      // Older distributions (no key stored): matched by the derived ids only, i.e. same body.
      const found = await db.productVariant.findMany({
        where: { businessId: ctx.businessId, productId, requestId: { in: derived } },
        orderBy: { createdAt: "asc" },
      });
      return found.length === derived.length ? found : null;
    };
    const done = await replay(this.prisma);
    if (done) return { variants: done.map(variantJson) };

    const occurredOn = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, occurredOn);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, occurredOn);
        // A concurrent retry of the same key finished while we waited for the lock.
        const again = await replay(tx as unknown as PrismaService);
        if (again) return again;
        const now = new Date();
        const product = await tx.product.findFirst({
          where: { id: productId, businessId: ctx.businessId, archivedAt: null },
        });
        if (!product) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        if (product.kind === "combo" || !product.sellable) {
          throw new AppError(ERROR_CODES.VALIDATION, "Los insumos y combos no llevan tallas ni colores.");
        }
        const active = await tx.productVariant.count({ where: { businessId: ctx.businessId, productId, archivedAt: null } });
        if (active > 0) {
          throw new AppError(ERROR_CODES.VALIDATION, "Este producto ya tiene tallas o colores: agrega cada uno por separado.");
        }
        // B5 (decision 7): apartados of this product made before it had sizes hold
        // product-level units; spreading them over sizes would strand the reservation.
        const heldNoSize = await reservedUnits(tx, ctx.businessId, productId, null);
        if (heldNoSize > 0) {
          throw reservedConflict(product.name, heldNoSize, "Entrega o cancela esos apartados antes de repartir el stock por tallas.");
        }
        const sum = rows.reduce((a, v) => a + v.stock, 0);
        if (sum !== product.stock) {
          throw new AppError(
            ERROR_CODES.STOCK_DISTRIBUTION_MISMATCH,
            `La suma de las tallas (${sum}) tiene que ser igual al stock actual (${product.stock}).`,
          );
        }
        const out = [];
        for (let i = 0; i < rows.length; i += 1) {
          const v = rows[i]!;
          const id = randomUUID();
          out.push(
            await tx.productVariant.create({
              data: { id, businessId: ctx.businessId, productId, size: v.size, color: v.color, sku: v.sku, stock: v.stock, requestId: derived[i]!, distributeKey: requestId, payloadHash: hash },
            }),
          );
        }
        if (product.stock > 0) {
          await tx.stockMove.create({
            data: {
              id: randomUUID(),
              businessId: ctx.businessId,
              productId,
              variantId: null,
              delta: -product.stock,
              reason: "adjust",
              unitCost: product.avgCost,
              refType: "variant_distribute",
              refId: productId,
              note: "Reparto del stock en tallas y colores",
              occurredOn,
              createdAt: now,
            },
          });
          for (const v of out) {
            if (v.stock <= 0) continue;
            await tx.stockMove.create({
              data: {
                id: randomUUID(),
                businessId: ctx.businessId,
                productId,
                variantId: v.id,
                delta: v.stock,
                reason: "adjust",
                unitCost: product.avgCost,
                refType: "variant_distribute",
                refId: productId,
                note: "Reparto del stock en tallas y colores",
                occurredOn,
                createdAt: now,
              },
            });
          }
        }
        return out;
      });
      return { variants: created.map(variantJson) };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await replay(this.prisma);
        if (again) return { variants: again.map(variantJson) };
        throw new AppError(ERROR_CODES.VARIANT_DUPLICATE, MESSAGES.variantDuplicate);
      }
      throw e;
    }
  }

  async patch(ctx: BusinessContext, productId: string, variantId: string, dto: PatchVariantDto) {
    const v = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, businessId: ctx.businessId, archivedAt: null },
    });
    if (!v) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const size = dto.size !== undefined ? clean(dto.size) : v.size;
    const color = dto.color !== undefined ? clean(dto.color) : v.color;
    if (!size && !color) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.variantNeedsAxis);
    const sku = dto.sku !== undefined ? clean(dto.sku) : v.sku;
    try {
      const updated = await this.prisma.productVariant.update({
        where: { id: v.id },
        data: { size, color, sku },
      });
      return variantJson(updated);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new AppError(ERROR_CODES.VARIANT_DUPLICATE, MESSAGES.variantDuplicate);
      }
      throw e;
    }
  }

  /**
   * Archive only at stock 0 (409 VARIANT_HAS_STOCK), so Σ variants never loses
   * units. In a transaction with a row lock (FOR UPDATE): a concurrent surtir
   * either commits first (then this sees stock > 0 → 409) or waits and then finds
   * the variant archived (NOT_FOUND, nothing moves). Allowed even if sold lines
   * could still be returned: a return or void reactivates the variant. History keeps the row.
   */
  async archive(ctx: BusinessContext, productId: string, variantId: string) {
    const updated = await this.prisma.$transaction(async (tx) => {
      // B5 (decision 7): serialize with apartados/sales (business lock), then lock the row.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.businessId}))`;
      const rows = await tx.$queryRaw<Array<{ id: string; stock: number; archived_at: Date | null }>>`
        SELECT id::text, stock, archived_at
        FROM product_variants
        WHERE id = ${variantId}::uuid AND product_id = ${productId}::uuid AND business_id = ${ctx.businessId}::uuid
        FOR UPDATE
      `;
      const v = rows[0];
      if (!v) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
      if (v.archived_at) return tx.productVariant.findUniqueOrThrow({ where: { id: v.id } });
      const held = await reservedUnits(tx, ctx.businessId, productId, v.id);
      if (held > 0) throw reservedConflict("Esta talla", held, "Entrega o cancela esos apartados antes de quitarla.");
      if (Number(v.stock) !== 0) throw new AppError(ERROR_CODES.VARIANT_HAS_STOCK, MESSAGES.variantHasStock);
      return tx.productVariant.update({ where: { id: v.id }, data: { archivedAt: new Date() } });
    });
    return variantJson(updated);
  }
}
