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
import { IDEMPOTENCY_MISMATCH_MESSAGE } from "../shared/payload-hash";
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
    const existing = await this.prisma.productVariant.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) {
      if (existing.productId !== productId) {
        throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
      }
      return variantJson(existing);
    }
    const size = clean(dto.size);
    const color = clean(dto.color);
    if (!size && !color) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.variantNeedsAxis);
    const sku = clean(dto.sku);
    const qty = dto.stock ?? 0;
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
          data: { id, businessId: ctx.businessId, productId, size, color, sku, stock: qty, requestId },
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
        if (again) return variantJson(again);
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
    const replay = async (db: Pick<PrismaService, "productVariant">) => {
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
              data: { id, businessId: ctx.businessId, productId, size: v.size, color: v.color, sku: v.sku, stock: v.stock, requestId: derived[i]! },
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

  /** Archive only at stock 0, so Σ variants never loses units. History keeps the row. */
  async archive(ctx: BusinessContext, productId: string, variantId: string) {
    const v = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, businessId: ctx.businessId },
    });
    if (!v) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    if (v.archivedAt) return variantJson(v);
    if (v.stock !== 0) {
      throw new AppError(ERROR_CODES.VALIDATION, "Deja esta talla en 0 (baja o venta) antes de quitarla.");
    }
    const updated = await this.prisma.productVariant.update({
      where: { id: v.id },
      data: { archivedAt: new Date() },
    });
    return variantJson(updated);
  }
}
