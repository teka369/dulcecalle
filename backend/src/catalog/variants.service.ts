import { Injectable } from "@nestjs/common";
import { randomUUID } from "crypto";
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
import type { CreateVariantDto, PatchVariantDto } from "./variants.dto";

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
