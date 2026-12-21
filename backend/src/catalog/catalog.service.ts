import { Injectable } from "@nestjs/common";
import { formatNumber } from "../shared/sequences";
import { ledgerReceiptRefs } from "../receipts/receipt-acks";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import * as bcrypt from "bcrypt";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { assertModeAllows } from "../shared/mode-policy";
import type {
  CreateCustomerDto,
  CreateInitialDebtDto,
  CreatePreparationDto,
  CreateProductDto,
  CreateSupplierDto,
  PatchCustomerDto,
  PatchProductDto,
  PatchSupplierDto,
  ShrinkDto,
  SurtirDto,
} from "./catalog.dto";
import {
  nextAvgCostAfterSurtir,
  openingStoredAvgCost,
  reconcileSurtirCost,
  weightedAvgCost,
} from "../shared/inventory";
import { asCop, copToJson, mulCop } from "../shared/money";
import { occurredOnDate, dateKey } from "../shared/clock";
import { linkForNewMove } from "../cash/session-link";
import { assertDayEditable, lockAndAssertDayEditable } from "../shared/day-guard";
import type { BusinessContext, PortalLedgerScope } from "../identity/auth.types";
import { nextCodeFromExisting } from "../shared/customer-code";
import { reversalsByTarget, type ReversalRef } from "../shared/reversal-lookup";
import { afterCursor, NEWEST_FIRST, paged, pageProbe, type PageQuery } from "../shared/http/paging";
import { imageJson } from "./media.service";
import { isPayMethod } from "../shared/pay-methods";
import { fashionLowStockThreshold } from "../shared/fashion-config";
import { assertStockCoversReservations, reservedConflict, reservedStock, reservedUnits, reserveKey, type Reserved } from "../shared/layaway-reserve";
import { moveVariantStock, productsWithVariants, resolveVariant, variantJson, type VariantRow } from "../shared/variant-stock";

const VARIANTS_INCLUDE = {
  where: { archivedAt: null },
  orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
};

function productJson(p: {
  id: string;
  name: string;
  category: string;
  description?: string | null;
  price: bigint;
  avgCost: bigint;
  stock: number;
  lowStockAt: number;
  sellable: boolean;
  kind: "standard" | "combo";
  archivedAt: Date | null;
  createdAt: Date;
  images?: Array<{
    id: string;
    productId: string;
    publicId: string;
    secureUrl: string;
    version: number | null;
    width: number | null;
    height: number | null;
    format: string | null;
    bytes: number | null;
    position: number;
    isPrimary: boolean;
    altText: string | null;
    createdAt: Date;
  }>;
  variants?: VariantRow[];
}) {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    description: p.description ?? null,
    price: copToJson(p.price),
    avgCost: copToJson(p.avgCost),
    stock: p.stock,
    lowStockAt: p.lowStockAt,
    sellable: p.sellable,
    kind: p.kind,
    archivedAt: p.archivedAt,
    createdAt: p.createdAt,
    images: (p.images ?? []).map(imageJson),
    // B4 — active sizes/colors; [] for products without variants.
    variants: (p.variants ?? []).filter((v) => v.archivedAt == null).map(variantJson),
  };
}

/** B5 — units held by active apartados (computed). Available = stock − reserved. */
function withReserved(p: ReturnType<typeof productJson>, r: Reserved) {
  return {
    ...p,
    reserved: r.byProduct.get(p.id) ?? 0,
    variants: p.variants.map((v) => ({ ...v, reserved: r.byKey.get(reserveKey(p.id, v.id)) ?? 0 })),
  };
}

function customerJson(c: {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  debt: bigint;
  creditBalance?: bigint;
  archivedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    phone: c.phone,
    debt: copToJson(c.debt),
    /** C04 — saldo a favor. */
    creditBalance: copToJson(c.creditBalance ?? 0n),
    archivedAt: c.archivedAt,
    createdAt: c.createdAt,
  };
}

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async createProduct(
    ctx: BusinessContext,
    dto: CreateProductDto,
    requestId: string,
  ) {
    const existing = await this.prisma.product.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
      include: { images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] }, variants: VARIANTS_INCLUDE },
    });
    if (existing) return productJson(existing);

    const name = dto.name.trim();
    if (!name) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.emptyName);
    const stock = dto.stock ?? 0;
    const gifted = Boolean(dto.gifted);
    const unitCost = gifted ? 0n : asCop(dto.avgCost ?? 0);
    const kind = dto.kind ?? "standard";
    if (kind === "combo") assertModeAllows(ctx.mode, "preparations");
    const category = dto.category?.trim() || "General";
    const description = dto.description?.trim() || null;
    // AC1: a combo is never sellable, whatever the client sent.
    const sellable = kind === "combo" ? false : (dto.sellable ?? true);
    const avgCost = openingStoredAvgCost({ sellable, stock, unitCost });
    if (stock > 0 && avgCost <= 0n && !gifted) {
      throw new AppError(ERROR_CODES.NEED_COST, MESSAGES.needCost);
    }
    const price = asCop(dto.price);
    const id = randomUUID();
    const now = new Date();
    const occurredOn = occurredOnDate(ctx.timezone, now);
    // B4 — fashion's default per-variant low-stock threshold (2, configurable); candy keeps 5.
    const lowStockAt =
      dto.lowStockAt ??
      (ctx.mode === "fashion"
        ? fashionLowStockThreshold(
            (await this.prisma.business.findUnique({ where: { id: ctx.businessId }, select: { modesConfig: true } }))?.modesConfig,
          )
        : 5);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: {
            id,
            businessId: ctx.businessId,
            name,
            category,
            description,
            price,
            avgCost,
            stock,
            lowStockAt,
            sellable,
            kind,
            requestId,
          },
        });
        if (stock > 0) {
          await tx.stockMove.create({
            data: {
              id: randomUUID(),
              businessId: ctx.businessId,
              productId: id,
              delta: stock,
              reason: "inicial",
              unitCost,
              refType: "product",
              refId: id,
              note: gifted ? MESSAGES.giftedNote : null,
              requestId,
              occurredOn,
              createdAt: now,
            },
          });
        }
        return product;
      });
      return productJson(created);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.product.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
          include: { images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] }, variants: VARIANTS_INCLUDE },
        });
        if (again) return productJson(again);
      }
      throw e;
    }
  }

  async listProducts(ctx: BusinessContext) {
    const rows = await this.prisma.product.findMany({
      where: { businessId: ctx.businessId, archivedAt: null },
      orderBy: { name: "asc" },
      include: { images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] }, variants: VARIANTS_INCLUDE },
    });
    const reserved = await reservedStock(this.prisma, ctx.businessId);
    return rows.map((p) => withReserved(productJson(p), reserved));
  }

  async getProduct(ctx: BusinessContext, id: string) {
    const p = await this.prisma.product.findFirst({
      where: { id, businessId: ctx.businessId },
      include: { images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] }, variants: VARIANTS_INCLUDE },
    });
    if (!p) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return withReserved(productJson(p), await reservedStock(this.prisma, ctx.businessId, [p.id]));
  }

  async listProductMoves(ctx: BusinessContext, productId: string, page: PageQuery = {}) {
    const p = await this.prisma.product.findFirst({
      where: { id: productId, businessId: ctx.businessId },
    });
    if (!p) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const base = { businessId: ctx.businessId, productId };
    const after = await afterCursor(page.cursor, (id) =>
      this.prisma.stockMove.findFirst({ where: { id, ...base }, select: { id: true, createdAt: true } }),
    );
    const rows = await this.prisma.stockMove.findMany({
      where: after ? { AND: [base, after] } : base,
      orderBy: NEWEST_FIRST,
      take: pageProbe(page.limit),
    });
    return paged(rows, page.limit, (m) => this.stockMoveJson(m));
  }

  async patchProduct(ctx: BusinessContext, id: string, dto: PatchProductDto) {
    const p = await this.prisma.product.findFirst({
      where: { id, businessId: ctx.businessId },
    });
    if (!p) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    if (dto.stock !== undefined || dto.avgCost !== undefined) {
      throw new AppError(ERROR_CODES.STOCK_VIA_MOVES, MESSAGES.stockViaMoves);
    }
    const nextKind = dto.kind ?? p.kind;
    if (dto.kind === "combo" && p.kind !== "combo") {
      assertModeAllows(ctx.mode, "preparations");
    }
    if (dto.kind != null && dto.kind !== p.kind) {
      // AC3: kind changes cost semantics (lot value vs unit average), so it is
      // only allowed on a product with no stock and no history at all.
      const moves = await this.prisma.stockMove.count({
        where: { businessId: ctx.businessId, productId: id },
      });
      if (p.stock > 0 || moves > 0) {
        throw new AppError(
          ERROR_CODES.KIND_LOCKED,
          "No se puede cambiar el tipo: el producto ya tiene stock o movimientos.",
        );
      }
    }
    if (nextKind === "combo" && dto.sellable === true) {
      throw new AppError(ERROR_CODES.VALIDATION, "Un combo no se puede vender.");
    }
    const updated = await this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.kind != null ? { kind: dto.kind } : {}),
        ...(dto.name != null ? { name: dto.name.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category.trim() || "General" } : {}),
        ...(dto.description !== undefined ? { description: dto.description == null ? null : (dto.description.trim() || null) } : {}),
        ...(dto.price != null ? { price: asCop(dto.price) } : {}),
        ...(dto.lowStockAt != null ? { lowStockAt: dto.lowStockAt } : {}),
        ...(dto.sellable != null ? { sellable: dto.sellable } : {}),
        ...(nextKind === "combo" ? { sellable: false } : {}),
      },
      include: { images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] }, variants: VARIANTS_INCLUDE },
    });
    return productJson(updated);
  }

  async archiveProduct(ctx: BusinessContext, id: string) {
    const p = await this.prisma.product.findFirst({
      where: { id, businessId: ctx.businessId },
    });
    if (!p) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const updated = await this.prisma.$transaction(async (tx) => {
      // B5 (decision 7): same lock as apartados/sales, so a reservation cannot slip in meanwhile.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.businessId}))`;
      const held = await reservedUnits(tx, ctx.businessId, id);
      if (held > 0 && !p.archivedAt) throw reservedConflict(p.name, held, "Entrega o cancela esos apartados antes de archivar el producto.");
      return tx.product.update({
        where: { id },
        data: { archivedAt: new Date() },
        include: { images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] }, variants: VARIANTS_INCLUDE },
      });
    });
    return productJson(updated);
  }

  private preparationJson(p: {
    id: string;
    sourceId: string;
    targetId: string;
    qty: number;
    unitCost: bigint | null;
    note: string | null;
    occurredOn: Date;
    createdAt: Date;
    source: { name: string };
    target: { name: string };
  }) {
    return {
      id: p.id,
      sourceId: p.sourceId,
      targetId: p.targetId,
      sourceName: p.source.name,
      targetName: p.target.name,
      qty: p.qty,
      unitCost: p.unitCost === null ? null : copToJson(p.unitCost),
      note: p.note,
      occurredOn: dateKey(p.occurredOn),
      createdAt: p.createdAt,
    };
  }

  /**
   * Preparation (Producción): transform a supply/combo product into finished
   * units of another product. Atomic: target stock/avg + preparation row +
   * both trace moves commit together. The source lot is NOT decremented
   * (its total yield is unknown); the record is the consumption trace.
   * Assigned cost is explicit per preparation (0 = pending, gifted
   * semantics); no auto-proration of the lot value. No cash moves: money
   * left the business at purchase (surtir). Idempotent on
   * (businessId, requestId).
   */
  async createPreparation(
    ctx: BusinessContext,
    dto: CreatePreparationDto,
    requestId: string,
  ) {
    const existing = await this.prisma.preparation.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
      include: { source: { select: { name: true } }, target: { select: { name: true } } },
    });
    if (existing) return this.preparationJson(existing);

    if (dto.sourceId === dto.targetId) {
      throw new AppError(
        ERROR_CODES.VALIDATION,
        "El origen y el producto deben ser distintos.",
      );
    }
    // Assigned cost is explicit per preparation. null = pending/unknown:
    // the finished average is left untouched. 0 = real zero (gifted batch).
    // NEVER an auto-proration of the lot value.
    const unitCost = dto.unitCost == null ? null : asCop(dto.unitCost);
    const occurredOn = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, occurredOn);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, occurredOn);
        // C09-PR3.3 (BL-02) — the instant is taken AFTER the business lock, so
        // createdAt follows the order of the business's serialized writes.
        const now = new Date();
        const source = await tx.product.findFirst({
          where: { id: dto.sourceId, businessId: ctx.businessId, archivedAt: null },
        });
        if (!source) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        // J-A3: preparation only from combos.
        if (source.kind !== "combo") {
          throw new AppError(ERROR_CODES.VALIDATION, "Solo se prepara desde un combo.");
        }
        const target = await tx.product.findFirst({
          where: { id: dto.targetId, businessId: ctx.businessId, archivedAt: null },
        });
        if (!target) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        // B4 — preparations are a candy (combo) flow; products with sizes/colors stay out.
        if ((await productsWithVariants(tx, ctx.businessId, [source.id, target.id])).size > 0) {
          throw new AppError(ERROR_CODES.VALIDATION, "No se prepara con productos que tienen tallas o colores.");
        }
        if (source.stock <= 0) {
          throw new AppError(
            ERROR_CODES.INSUFFICIENT_STOCK,
            "El combo no tiene material disponible. Súrtelo primero.",
          );
        }

        // Value conservation as a hard rule: the assigned cost TRANSFERS
        // from the lot, and it can never exceed what remains. Overflow is
        // REJECTED (never clamped): requested == transferred == received,
        // so no route can mint inventory value from a transformation.
        const assignedTotal =
          unitCost === null ? 0n : unitCost * BigInt(dto.qty);
        if (assignedTotal > source.avgCost) {
          throw new AppError(
            ERROR_CODES.VALIDATION,
            `Este costo supera el valor restante del lote ($${source.avgCost.toLocaleString("es-CO")}).`,
          );
        }
        const nextSourceAvg = source.avgCost - assignedTotal;
        const nextAvg =
          unitCost === null
            ? target.avgCost
            : weightedAvgCost(target.stock, target.avgCost, dto.qty, unitCost);
        await tx.product.update({
          where: { id: target.id },
          data: { stock: target.stock + dto.qty, avgCost: nextAvg },
        });
        await tx.product.update({
          where: { id: source.id },
          data: { avgCost: nextSourceAvg },
        });

        const preparationId = randomUUID();
        const note = dto.note?.trim() || null;
        const preparation = await tx.preparation.create({
          data: {
            id: preparationId,
            businessId: ctx.businessId,
            sourceId: source.id,
            targetId: target.id,
            qty: dto.qty,
            unitCost,
            note,
            requestId,
            occurredOn,
            createdAt: now,
          },
          include: {
            source: { select: { name: true } },
            target: { select: { name: true } },
          },
        });
        await tx.stockMove.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            productId: target.id,
            delta: dto.qty,
            reason: "preparacion",
            unitCost: unitCost ?? 0n,
            refType: "preparation",
            refId: preparationId,
            note: unitCost === null ? `Costo pendiente. ${note ?? ""}`.trim() || null : note,
            requestId: null,
            occurredOn,
            createdAt: now,
          },
        });
        return preparation;
      });
      return this.preparationJson(created);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.preparation.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
          include: {
            source: { select: { name: true } },
            target: { select: { name: true } },
          },
        });
        if (again) return this.preparationJson(again);
      }
      throw e;
    }
  }

  /**
   * Preparation history, newest first. Optional owner-scoped filters; a
   * foreign id simply matches nothing, never another tenant's rows.
   */
  async listPreparations(
    ctx: BusinessContext,
    filter: { sourceId?: string; targetId?: string },
    page: PageQuery = {},
  ) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const value of [filter.sourceId, filter.targetId]) {
      if (value !== undefined && !uuid.test(value)) {
        throw new AppError(ERROR_CODES.VALIDATION, "Revisa el producto.");
      }
    }
    const base = {
      businessId: ctx.businessId,
      ...(filter.sourceId ? { sourceId: filter.sourceId } : {}),
      ...(filter.targetId ? { targetId: filter.targetId } : {}),
    };
    const after = await afterCursor(page.cursor, (id) =>
      this.prisma.preparation.findFirst({ where: { id, ...base }, select: { id: true, createdAt: true } }),
    );
    const rows = await this.prisma.preparation.findMany({
      where: after ? { AND: [base, after] } : base,
      take: pageProbe(page.limit),
      include: {
        source: { select: { name: true } },
        target: { select: { name: true } },
      },
      orderBy: NEWEST_FIRST,
    });
    return paged(rows, page.limit, (p) => this.preparationJson(p));
  }

  async createCustomer(
    ctx: BusinessContext,
    dto: CreateCustomerDto,
    requestId: string,
  ) {
    const existing = await this.prisma.customer.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) return customerJson(existing);

    const name = dto.name.trim();
    if (!name) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.emptyName);

    try {
      const c = await this.prisma.$transaction(async (tx) => {
        const existingCodes = await tx.customer.findMany({
          where: { businessId: ctx.businessId },
          select: { code: true },
        });
        // B2: new codes take the business docPrefix (SG-0001 for new businesses); old codes never change.
        const { docPrefix } = await tx.business.findUniqueOrThrow({
          where: { id: ctx.businessId },
          select: { docPrefix: true },
        });
        const code = nextCodeFromExisting(existingCodes.map((row) => row.code), docPrefix);
        return tx.customer.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            code,
            name,
            phone: dto.phone,
            debt: 0n,
            requestId,
          },
        });
      });
      return customerJson(c);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.customer.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
        });
        if (again) return customerJson(again);
      }
      throw e;
    }
  }

  async listCustomers(ctx: BusinessContext) {
    const rows = await this.prisma.customer.findMany({
      where: { businessId: ctx.businessId, archivedAt: null },
      orderBy: { name: "asc" },
    });
    return rows.map(customerJson);
  }

  async getCustomer(ctx: BusinessContext, id: string) {
    const c = await this.prisma.customer.findFirst({
      where: { id, businessId: ctx.businessId },
    });
    if (!c) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return customerJson(c);
  }

  async setCustomerPin(ctx: BusinessContext, id: string, pin: string) {
    if (!/^\d{6}$/.test(pin)) {
      throw new AppError(ERROR_CODES.VALIDATION, "El PIN debe tener 6 dígitos.");
    }
    const existing = await this.prisma.customer.findFirst({
      where: { id, businessId: ctx.businessId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const pinHash = await bcrypt.hash(pin, 12);
    await this.prisma.$transaction([
      this.prisma.customer.update({
        where: { id: existing.id },
        data: { pinHash },
      }),
      this.prisma.authSession.updateMany({
        where: { kind: "customer", subjectId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { ok: true as const };
  }

  async customerLedger(ctx: BusinessContext, customerId: string) {
    return this.ledgerFor({ businessId: ctx.businessId }, customerId);
  }

  /**
   * Customer portal ledger. Explicit portal scope: no staff/owner role is
   * borrowed, and business + customer both come from the verified customer
   * token. Timezone is the fixed portal zone (decision J-B1); stored
   * occurredOn values are already business-local date keys.
   */
  async portalCustomerLedger(scope: PortalLedgerScope) {
    return this.ledgerFor({ businessId: scope.businessId }, scope.customerId);
  }

  private async ledgerFor(ctx: { businessId: string }, customerId: string) {
    const c = await this.prisma.customer.findFirst({
      where: { id: customerId, businessId: ctx.businessId },
    });
    if (!c) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);

    const [initials, sales, payments, allocationRows] = await Promise.all([
      this.prisma.initialDebt.findMany({
        where: { businessId: ctx.businessId, customerId },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.sale.findMany({
        where: { businessId: ctx.businessId, customerId },
        include: { lines: true, returns: { include: { lines: true } } },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.customerPayment.findMany({
        where: { businessId: ctx.businessId, customerId },
        orderBy: { createdAt: "asc" },
      }),
      // C04 — every allocation row of this customer (immutable history).
      this.prisma.debtAllocation.findMany({
        where: { businessId: ctx.businessId, customerId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    ]);
    const allocJson = (r: (typeof allocationRows)[number]) => ({
      id: r.id,
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      targetType: r.targetType,
      saleId: r.saleId,
      initialDebtId: r.initialDebtId,
      amount: copToJson(r.amount),
      mode: r.mode,
      groupId: r.groupId,
      createdAt: r.createdAt,
      createdBy: r.createdBy,
      originSourceType: r.originSourceType ?? null,
      originSourceId: r.originSourceId ?? null,
    });
    const toSale = new Map<string, typeof allocationRows>();
    const toInitial = new Map<string, typeof allocationRows>();
    const fromSource = new Map<string, typeof allocationRows>();
    for (const r of allocationRows) {
      if (r.saleId) toSale.set(r.saleId, [...(toSale.get(r.saleId) ?? []), r]);
      if (r.initialDebtId) toInitial.set(r.initialDebtId, [...(toInitial.get(r.initialDebtId) ?? []), r]);
      // The source's own distribution; credit_apply pairs belong to their group.
      if (r.mode !== "credit_apply") {
        const k = `${r.sourceType}:${r.sourceId}`;
        fromSource.set(k, [...(fromSource.get(k) ?? []), r]);
      }
    }
    const applied = (rows: typeof allocationRows | undefined) =>
      (rows ?? []).reduce((a, r) => a + r.amount, 0n);
    // C01.1 — «De otro día»: the caja day each abono entered (session local_date).
    const moves = payments.length
      ? await this.prisma.cashMove.findMany({
          where: { businessId: ctx.businessId, refType: "payment", refId: { in: payments.map((p) => p.id) } },
          select: { refId: true, sessionId: true, pendingForSessionId: true },
        })
      : [];
    const sessionIds = [...new Set(moves.map((m) => m.sessionId ?? m.pendingForSessionId).filter((v): v is string => !!v))];
    const sessions = sessionIds.length
      ? await this.prisma.cashSession.findMany({ where: { id: { in: sessionIds } }, select: { id: true, localDate: true } })
      : [];
    const dayBySession = new Map(sessions.map((s) => [s.id, dateKey(s.localDate)]));
    // C07 §3.3 — derived «anulado» state per sale and per abono.
    const [saleReversals, paymentReversals] = await Promise.all([
      reversalsByTarget(this.prisma, ctx.businessId, "sale", sales.map((s) => s.id)),
      reversalsByTarget(this.prisma, ctx.businessId, "customer_payment", payments.map((p) => p.id)),
    ]);
    const reversalJson = (r: ReversalRef | undefined) =>
      r ? { id: r.id, number: r.number, reasonCode: r.reasonCode, reasonText: r.reasonText, createdAt: r.createdAt } : null;
    // Decision 21 — «Reemplaza a / Reemplazada por» (replacedBy is derived).
    // The replacement may belong to ANOTHER customer (cliente equivocado).
    const replacements = payments.length
      ? await this.prisma.customerPayment.findMany({
          where: { businessId: ctx.businessId, replacesPaymentId: { in: payments.map((p) => p.id) } },
          select: { id: true, replacesPaymentId: true },
        })
      : [];
    const replacedBy = new Map(replacements.map((p) => [p.replacesPaymentId as string, p.id]));
    // C09 §7 — receiptId, number and ackState per movement (sale, abono, devolución).
    const receiptRefs = await ledgerReceiptRefs(this.prisma, ctx.businessId, [
      ...sales.map((s) => s.id),
      ...sales.flatMap((s) => s.returns.map((r) => r.id)),
      ...payments.map((p) => p.id),
    ]);
    const receiptOf = (id: string) => {
      const r = receiptRefs.get(id);
      return { receiptId: r?.receiptId ?? null, ackState: r?.ackState ?? null };
    };
    const cajaDayByPayment = new Map(
      moves.map((m) => [m.refId, dayBySession.get(m.sessionId ?? m.pendingForSessionId ?? "") ?? null]),
    );

    return {
      customer: customerJson(c),
      initials: initials.map((d) => ({
        id: d.id,
        customerId: d.customerId,
        amount: copToJson(d.amount),
        note: d.note,
        occurredOn: dateKey(d.occurredOn),
        createdAt: d.createdAt,
        // C04 — saldo abierto = original − Σ imputaciones.
        openBalance: copToJson(d.amount - applied(toInitial.get(d.id))),
        allocations: (toInitial.get(d.id) ?? []).map(allocJson),
      })),
      sales: sales.map((s) => ({
        id: s.id,
        number: formatNumber("sale", s.number, s.docPrefix),
        ...receiptOf(s.id),
        customerId: s.customerId,
        paymentKind: s.paymentKind,
        method: s.method,
        saleTotal: copToJson(s.saleTotal),
        amountReceived: copToJson(s.amountReceived),
        credit: copToJson(s.credit),
        note: s.note,
        occurredOn: dateKey(s.occurredOn),
        occurredAt: s.occurredAt ?? s.createdAt,
        syncedAt: s.syncedAt ?? s.createdAt,
        createdAt: s.createdAt,
        // C04 — «Saldada» when 0, «Pendiente $X» otherwise (T1/T22).
        openBalance: s.credit > 0n ? copToJson(s.credit - applied(toSale.get(s.id))) : 0,
        allocations: (toSale.get(s.id) ?? []).map(allocJson),
        reversal: reversalJson(saleReversals.get(s.id)),
        lines: s.lines.map((l) => ({
          id: l.id,
          productId: l.productId,
          productName: l.productName,
          qty: l.qty,
          unitPrice: copToJson(l.unitPrice),
          unitCost: copToJson(l.unitCost),
          lineTotal: copToJson(l.lineTotal),
        })),
        returns: s.returns.map((r) => ({
          id: r.id,
          // C09 — DC-D- lives on the return receipt (no column on sale_returns).
          number: receiptRefs.get(r.id)?.number ?? null,
          ...receiptOf(r.id),
          saleId: r.saleId,
          refundAmount: copToJson(r.refundAmount),
          debtReduced: copToJson(r.debtReduced),
          toCredit: copToJson(
            (fromSource.get(`sale_return:${r.id}`) ?? [])
              .filter((x) => x.targetType === "credit")
              .reduce((a, x) => a + x.amount, 0n),
          ),
          remainderMode: r.remainderMode,
          needsReview: r.needsReview,
          method: r.method,
          note: r.note,
          occurredOn: dateKey(r.occurredOn),
          createdAt: r.createdAt,
          allocations: (fromSource.get(`sale_return:${r.id}`) ?? []).map(allocJson),
          lines: r.lines.map((l) => ({
            id: l.id,
            saleLineId: l.saleLineId,
            productId: l.productId,
            qty: l.qty,
            unitPrice: copToJson(l.unitPrice),
            unitCost: copToJson(l.unitCost),
          })),
        })),
      })),
      payments: payments.map((p) => ({
        id: p.id,
        number: formatNumber("payment", p.number, p.docPrefix),
        ...receiptOf(p.id),
        customerId: p.customerId,
        amount: copToJson(p.amount),
        method: p.method,
        note: p.note,
        occurredOn: dateKey(p.occurredOn),
        occurredAt: p.occurredAt ?? p.createdAt,
        syncedAt: p.syncedAt ?? p.createdAt,
        cajaDay: cajaDayByPayment.get(p.id) ?? null,
        needsReview: p.needsReview,
        createdAt: p.createdAt,
        // C04 — distribution of this abono and §6.3 adjusted notice (W4).
        allocations: (fromSource.get(`payment:${p.id}`) ?? []).map(allocJson),
        requestedTarget: p.requestedTarget ?? null,
        adjusted: p.allocationAdjusted,
        adjustedReviewedAt: p.adjustedReviewedAt,
        adjustedReviewedBy: p.adjustedReviewedBy,
        reversal: reversalJson(paymentReversals.get(p.id)),
        replacesPaymentId: p.replacesPaymentId ?? null,
        replacedByPaymentId: replacedBy.get(p.id) ?? null,
      })),
      /** C04 — saldo a favor movements (credit_apply pairs, refunds) for the statement. */
      creditMoves: allocationRows
        .filter((r) => r.targetType === "credit")
        .map(allocJson),
    };
  }

  async patchCustomer(ctx: BusinessContext, id: string, dto: PatchCustomerDto) {
    const c = await this.prisma.customer.findFirst({
      where: { id, businessId: ctx.businessId },
    });
    if (!c) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    if (dto.debt !== undefined) {
      throw new AppError(ERROR_CODES.VALIDATION, "La deuda no se edita a mano.");
    }
    const updated = await this.prisma.customer.update({
      where: { id },
      data: {
        ...(dto.name != null ? { name: dto.name.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      },
    });
    return customerJson(updated);
  }

  async recordInitialDebt(
    ctx: BusinessContext,
    customerId: string,
    dto: CreateInitialDebtDto,
    requestId: string,
  ) {
    const existing = await this.prisma.initialDebt.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) {
      return {
        id: existing.id,
        customerId: existing.customerId,
        amount: copToJson(existing.amount),
        note: existing.note,
        occurredOn: dateKey(existing.occurredOn),
        createdAt: existing.createdAt,
      };
    }

    const amount = asCop(dto.amount);
    if (amount <= 0n) {
      throw new AppError(ERROR_CODES.VALIDATION, "La deuda tiene que ser mayor a 0.");
    }
    const occurredOn = occurredOnDate(ctx.timezone, new Date());

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // C01 / DC-16 — serialized with every other debt write of the
        // business. Still allowed on a closed day (no cash involved), now
        // consistent with abonos, which are also accepted after the close.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.businessId}))`;
        // C09-PR3.3 (BL-02) — the instant is taken AFTER the business lock, so
        // createdAt follows the order of the customer's debt writes.
        const now = new Date();
        const customer = await tx.customer.findFirst({
          where: { id: customerId, businessId: ctx.businessId },
        });
        if (!customer) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        const id = randomUUID();
        const created = await tx.initialDebt.create({
          data: {
            id,
            businessId: ctx.businessId,
            customerId,
            amount,
            note: dto.note,
            requestId,
            occurredOn,
            createdAt: now,
          },
        });
        await tx.customer.update({
          where: { id: customerId },
          data: { debt: { increment: amount } },
        });
        return created;
      });
      return {
        id: row.id,
        customerId: row.customerId,
        amount: copToJson(row.amount),
        note: row.note,
        occurredOn: dateKey(row.occurredOn),
        createdAt: row.createdAt,
      };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.initialDebt.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
        });
        if (again) {
          return {
            id: again.id,
            customerId: again.customerId,
            amount: copToJson(again.amount),
            note: again.note,
            occurredOn: dateKey(again.occurredOn),
            createdAt: again.createdAt,
          };
        }
      }
      throw e;
    }
  }

  async surtir(
    ctx: BusinessContext,
    productId: string,
    dto: SurtirDto,
    requestId: string,
  ) {
    const existing = await this.prisma.stockMove.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) return this.stockMoveJson(existing);

    if (!Number.isInteger(dto.qty) || dto.qty <= 0) {
      throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.badQty);
    }
    if (!isPayMethod(dto.method)) {
      throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.noMethod);
    }
    const rawUnit = asCop(dto.unitCost);
    const rawTotal = asCop(dto.totalCost);
    if (rawUnit < 0n || rawTotal < 0n) {
      throw new AppError(ERROR_CODES.VALIDATION, "Revisa el costo.");
    }
    const { unitCost, totalCost } = reconcileSurtirCost(dto.qty, rawUnit, rawTotal);

    const occurredOn = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, occurredOn);

    try {
      const move = await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, occurredOn);
        // C09-PR3.3 (BL-02) — the instant is taken AFTER the business lock, so
        // createdAt follows the order of the business's serialized writes.
        const now = new Date();
        if (dto.supplierId) {
          const supplier = await tx.supplier.findFirst({
            where: { id: dto.supplierId, businessId: ctx.businessId },
          });
          if (!supplier) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        }
        const product = await tx.product.findFirst({
          where: { id: productId, businessId: ctx.businessId, archivedAt: null },
        });
        if (!product) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        // B4 — a product with sizes/colors is restocked per variant.
        const variant = await resolveVariant(tx, ctx.businessId, productId, dto.variantId);
        if (variant) await moveVariantStock(tx, ctx.businessId, variant.id, dto.qty);

        const nextAvg = nextAvgCostAfterSurtir({
          sellable: product.sellable,
          stock: product.stock,
          avgCost: product.avgCost,
          qty: dto.qty,
          unitCost,
          totalCost,
        });
        const nextStock = product.stock + dto.qty;
        await tx.product.update({
          where: { id: productId },
          data: { stock: nextStock, avgCost: nextAvg },
        });

        const id = randomUUID();
        const created = await tx.stockMove.create({
          data: {
            id,
            businessId: ctx.businessId,
            productId,
            variantId: variant?.id ?? null,
            delta: dto.qty,
            reason: "surtir",
            unitCost,
            supplierId: dto.supplierId ?? null,
            refType: "purchase",
            note: dto.note,
            requestId,
            occurredOn,
            createdAt: now,
          },
        });

        if (totalCost > 0n) {
          const opens = await tx.cashSession.findMany({
            where: { businessId: ctx.businessId, closedAt: null },
          });
          const link = linkForNewMove(opens, occurredOn);
          await tx.cashMove.create({
            data: {
              id: randomUUID(),
              businessId: ctx.businessId,
              amount: totalCost,
              direction: "out",
              method: dto.method,
              kind: "compra",
              sessionId: link.sessionId,
              pendingForSessionId: link.pendingForSessionId,
              refType: "stockMove",
              refId: id,
              note: dto.note,
              occurredOn,
              createdAt: now,
            },
          });
        }
        return created;
      });
      return this.stockMoveJson(move);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.stockMove.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
        });
        if (again) return this.stockMoveJson(again);
      }
      throw e;
    }
  }

  async shrink(
    ctx: BusinessContext,
    productId: string,
    dto: ShrinkDto,
    requestId: string,
  ) {
    const existing = await this.prisma.stockMove.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) return this.stockMoveJson(existing);

    if (!Number.isInteger(dto.qty) || dto.qty <= 0) {
      throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.badQty);
    }
    if (dto.reason === "me_lo_comi" && ctx.mode !== "candy") {
      throw new AppError(ERROR_CODES.VALIDATION, "El motivo «Me lo comí» solo aplica en modo Dulcería.");
    }
    const trimmedNote = dto.note?.trim() || null;
    if (dto.reason === "adjust" && !trimmedNote) {
      throw new AppError(ERROR_CODES.VALIDATION, "Escribe una nota explicando el ajuste.");
    }

    const occurredOn = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, occurredOn);

    try {
      const move = await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, occurredOn);
        // C09-PR3.3 (BL-02) — the instant is taken AFTER the business lock, so
        // createdAt follows the order of the business's serialized writes.
        const now = new Date();
        const product = await tx.product.findFirst({
          where: { id: productId, businessId: ctx.businessId, archivedAt: null },
        });
        if (!product) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        const variant = await resolveVariant(tx, ctx.businessId, productId, dto.variantId);
        if (variant) await moveVariantStock(tx, ctx.businessId, variant.id, -dto.qty);

        const decremented = await tx.$executeRaw`
          UPDATE products
          SET stock = stock - ${dto.qty},
              updated_at = NOW()
          WHERE id = ${productId}::uuid
            AND business_id = ${ctx.businessId}::uuid
            AND stock >= ${dto.qty}
            AND archived_at IS NULL
        `;
        if (Number(decremented) !== 1) {
          throw new AppError(
            ERROR_CODES.INSUFFICIENT_STOCK,
            MESSAGES.insufficientStock,
          );
        }
        // B5 (decision 7): a shrink/ajuste can never leave available (stock − apartadas) < 0.
        await assertStockCoversReservations(tx, ctx.businessId, productId, variant?.id ?? null, product.name);

        return tx.stockMove.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            productId,
            variantId: variant?.id ?? null,
            delta: -dto.qty,
            reason: dto.reason,
            unitCost: product.avgCost,
            refType: "shrink",
            note: trimmedNote,
            requestId,
            occurredOn,
            createdAt: now,
          },
        });
      });
      return this.stockMoveJson(move);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.stockMove.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
        });
        if (again) return this.stockMoveJson(again);
      }
      throw e;
    }
  }

  private stockMoveJson(m: {
    id: string;
    productId: string;
    variantId?: string | null;
    delta: number;
    reason: string;
    unitCost: bigint;
    supplierId: string | null;
    note: string | null;
    occurredOn: Date;
    createdAt: Date;
  }) {
    return {
      id: m.id,
      productId: m.productId,
      ...(m.variantId ? { variantId: m.variantId } : {}),
      delta: m.delta,
      reason: m.reason,
      unitCost: copToJson(m.unitCost),
      supplierId: m.supplierId,
      note: m.note,
      occurredOn: dateKey(m.occurredOn),
      createdAt: m.createdAt,
    };
  }

  async listSuppliers(ctx: BusinessContext) {
    const rows = await this.prisma.supplier.findMany({
      where: { businessId: ctx.businessId },
      orderBy: { name: "asc" },
    });
    return rows.map((row) => this.supplierJson(row));
  }

  async getSupplier(ctx: BusinessContext, id: string) {
    const s = await this.prisma.supplier.findFirst({
      where: { id, businessId: ctx.businessId },
    });
    if (!s) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return this.supplierJson(s);
  }

  async listSupplierSurtidas(ctx: BusinessContext, supplierId: string) {
    const s = await this.prisma.supplier.findFirst({
      where: { id: supplierId, businessId: ctx.businessId },
    });
    if (!s) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const moves = await this.prisma.stockMove.findMany({
      where: {
        businessId: ctx.businessId,
        supplierId,
        reason: "surtir",
      },
      include: { product: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const compras = await this.prisma.cashMove.findMany({
      where: {
        businessId: ctx.businessId,
        kind: "compra",
        refId: { in: moves.map((m) => m.id) },
      },
    });
    const compraByRef = new Map(compras.map((row) => [row.refId, row]));
    return moves.map((m) => {
      const cash = compraByRef.get(m.id);
      return {
        moveId: m.id,
        createdAt: m.createdAt,
        productId: m.productId,
        productName: m.product.name,
        qty: m.delta,
        unitCost: copToJson(m.unitCost),
        totalCost: cash
          ? copToJson(cash.amount)
          : copToJson(mulCop(m.unitCost, m.delta)),
        method: cash?.method ?? null,
      };
    });
  }

  async createSupplier(
    ctx: BusinessContext,
    dto: CreateSupplierDto,
    requestId: string,
  ) {
    const existing = await this.prisma.supplier.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) return this.supplierJson(existing);

    const name = dto.name.trim();
    if (!name) throw new AppError(ERROR_CODES.VALIDATION, "Ponle un nombre al proveedor.");

    try {
      const s = await this.prisma.supplier.create({
        data: {
          id: randomUUID(),
          businessId: ctx.businessId,
          name,
          phone: dto.phone?.trim() || null,
          notes: dto.notes?.trim() || null,
          requestId,
        },
      });
      return this.supplierJson(s);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.supplier.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId },
          },
        });
        if (again) return this.supplierJson(again);
      }
      throw e;
    }
  }

  async patchSupplier(ctx: BusinessContext, id: string, dto: PatchSupplierDto) {
    const s = await this.prisma.supplier.findFirst({
      where: { id, businessId: ctx.businessId },
    });
    if (!s) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    if (dto.name !== undefined && !dto.name.trim()) {
      throw new AppError(ERROR_CODES.VALIDATION, "Ponle un nombre al proveedor.");
    }
    const updated = await this.prisma.supplier.update({
      where: { id },
      data: {
        ...(dto.name != null ? { name: dto.name.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });
    return this.supplierJson(updated);
  }

  private supplierJson(s: {
    id: string;
    name: string;
    phone: string | null;
    notes: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: s.id,
      name: s.name,
      phone: s.phone,
      notes: s.notes,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }
}
