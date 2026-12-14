import { Injectable } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { addCop, asCop, copToJson, mulCop, subCop } from "../shared/money";
import { dateKey, occurredOnDate } from "../shared/clock";
import { assertDayEditable, lockAndAssertDayEditable } from "../shared/day-guard";
import { linkForNewMove } from "../cash/session-link";
import { resolveUnitPrice } from "../shared/sale-math";
import { moveVariantStock, productsWithVariants, resolveVariant, variantLabel } from "../shared/variant-stock";
import { assertReservationsFit, reserveKey, reservedStock } from "../shared/layaway-reserve";
import { businessDocPrefix, formatNumber, nextNumber } from "../shared/sequences";
import { assertSamePayload, IDEMPOTENCY_MISMATCH_MESSAGE, payloadHash } from "../shared/payload-hash";
import { copString, isoInZone } from "../shared/canonical";
import { emitReceipt } from "../receipts/receipt-emit";
import { dayColorIndex } from "../shared/day-color";
import type { PayMethod } from "../shared/pay-methods";
import type { BusinessContext } from "../identity/auth.types";
import type { CancelLayawayDto, CreateLayawayDto, LayawayPaymentDto } from "./layaways.dto";

type Tx = Prisma.TransactionClient;
type Status = "activo" | "listo" | "entregado" | "cancelado";

const INCLUDE = {
  lines: { orderBy: [{ productName: "asc" as const }, { id: "asc" as const }] },
  payments: { orderBy: [{ paidAt: "asc" as const }, { id: "asc" as const }] },
  events: { orderBy: [{ at: "asc" as const }, { id: "asc" as const }] },
};

type LayawayFull = Prisma.LayawayGetPayload<{ include: typeof INCLUDE }>;

/** "$ 120.000" — integer COP for messages. */
function cop(n: bigint): string {
  const s = (n < 0n ? -n : n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${n < 0n ? "−" : ""}$ ${s}`;
}

function clean(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t ? t : null;
}

/** Deposit + abonos (refunds are separate: they only exist after a cancel). */
export function paidOf(payments: ReadonlyArray<{ kind: string; amount: bigint }>): bigint {
  let paid = 0n;
  for (const p of payments) if (p.kind === "deposit" || p.kind === "payment") paid = addCop(paid, p.amount);
  return paid;
}

function refundedOf(payments: ReadonlyArray<{ kind: string; amount: bigint }>): bigint {
  let r = 0n;
  for (const p of payments) if (p.kind === "refund") r = addCop(r, p.amount);
  return r;
}

/** Method recorded on the delivery sale: the one that brought the most money (deposit wins ties). */
function dominantMethod(payments: ReadonlyArray<{ kind: string; amount: bigint; method: PayMethod | null }>): PayMethod | null {
  const sum = new Map<PayMethod, bigint>();
  const order: PayMethod[] = [];
  for (const p of payments) {
    if ((p.kind !== "deposit" && p.kind !== "payment") || !p.method) continue;
    if (!sum.has(p.method)) order.push(p.method);
    sum.set(p.method, (sum.get(p.method) ?? 0n) + p.amount);
  }
  let best: PayMethod | null = null;
  for (const m of order) if (best == null || (sum.get(m) ?? 0n) > (sum.get(best) ?? 0n)) best = m;
  return best;
}

export function layawayJson(l: LayawayFull) {
  const paid = paidOf(l.payments);
  const refunded = refundedOf(l.payments);
  const balance = l.total > paid ? l.total - paid : 0n;
  return {
    id: l.id,
    number: formatNumber("layaway", l.number, l.docPrefix),
    status: l.status as Status,
    customerId: l.customerId,
    customerName: l.customerName,
    phone: l.phone,
    createdBusinessDate: dateKey(l.createdBusinessDate),
    /** B6 palette index (0 = jueves). Fixed by createdBusinessDate. */
    colorIndex: dayColorIndex(l.createdBusinessDate),
    dueDate: l.dueDate ? dateKey(l.dueDate) : null,
    total: copToJson(l.total),
    paid: copToJson(paid),
    balance: copToJson(balance),
    refunded: copToJson(refunded),
    retained: l.retainedAmount == null ? null : copToJson(l.retainedAmount),
    retainReason: l.retainReason,
    note: l.note,
    saleId: l.saleId,
    readyAt: l.readyAt,
    deliveredAt: l.deliveredAt,
    canceledAt: l.canceledAt,
    createdAt: l.createdAt,
    lines: l.lines.map((x) => ({
      id: x.id,
      productId: x.productId,
      variantId: x.variantId,
      productName: x.productName,
      qty: x.qty,
      unitPrice: copToJson(x.unitPrice),
      lineTotal: copToJson(x.lineTotal),
    })),
    payments: l.payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      amount: copToJson(p.amount),
      method: p.method,
      businessDate: dateKey(p.businessDate),
      paidAt: p.paidAt,
    })),
    events: l.events.map((e) => ({
      id: e.id,
      kind: e.kind,
      amount: e.amount == null ? null : copToJson(e.amount),
      note: e.note,
      at: e.at,
    })),
  };
}

/**
 * B5 — apartados (fashion). Money in (deposit/abonos) is dinero recibido and
 * goes to the caja by method the day it is received; it is NOT a sale. Units
 * are reserved (computed) and only leave stock at Entregar, which creates the
 * sale atomically and idempotently without a second cash move. Never a debt.
 */
@Injectable()
export class LayawaysService {
  constructor(private readonly prisma: PrismaService) {}

  private async load(db: Tx | PrismaService, businessId: string, id: string): Promise<LayawayFull> {
    const l = await db.layaway.findFirst({ where: { id, businessId }, include: INCLUDE });
    if (!l) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return l;
  }

  async list(ctx: BusinessContext, status: Status | "all") {
    const rows = await this.prisma.layaway.findMany({
      where: { businessId: ctx.businessId, ...(status === "all" ? {} : { status }) },
      include: INCLUDE,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 300,
    });
    const voids = await this.saleVoids(ctx.businessId, rows.map((r) => r.saleId));
    return rows.map((r) => ({ ...layawayJson(r), saleVoid: (r.saleId && voids.get(r.saleId)) || null }));
  }

  async get(ctx: BusinessContext, id: string) {
    const l = await this.load(this.prisma, ctx.businessId, id);
    const voids = await this.saleVoids(ctx.businessId, [l.saleId]);
    return { ...layawayJson(l), saleVoid: (l.saleId && voids.get(l.saleId)) || null };
  }

  /**
   * B5 (decision 9) — a delivered apartado whose sale was voided stays «entregado»;
   * it points at the void (reversal id + number) so the history reads right.
   */
  private async saleVoids(businessId: string, saleIds: Array<string | null>) {
    const ids = saleIds.filter((x): x is string => !!x);
    const out = new Map<string, { reversalId: string; number: string; occurredOn: string }>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.reversal.findMany({
      where: { businessId, targetType: "sale", targetId: { in: ids } },
      select: { id: true, number: true, targetId: true, occurredOn: true },
    });
    for (const r of rows) out.set(r.targetId, { reversalId: r.id, number: r.number, occurredOn: dateKey(r.occurredOn) });
    return out;
  }

  /** One cash move per money row (in for deposit/abono, out for a refund > 0). */
  private async cashMove(
    tx: Tx,
    ctx: BusinessContext,
    args: { amount: bigint; method: PayMethod; direction: "in" | "out"; layawayId: string; occurredOn: Date; now: Date },
  ): Promise<string> {
    const opens = await tx.cashSession.findMany({ where: { businessId: ctx.businessId, closedAt: null } });
    const link = linkForNewMove(opens, args.occurredOn);
    const id = randomUUID();
    await tx.cashMove.create({
      data: {
        id,
        businessId: ctx.businessId,
        amount: args.amount,
        direction: args.direction,
        method: args.method,
        kind: args.direction === "in" ? "apartado" : "apartado_reembolso",
        sessionId: link.sessionId,
        pendingForSessionId: link.pendingForSessionId,
        refType: "layaway",
        refId: args.layawayId,
        occurredOn: args.occurredOn,
        createdAt: args.now,
      },
    });
    return id;
  }

  async create(ctx: BusinessContext, dto: CreateLayawayDto, requestId: string) {
    const customerName = clean(dto.customerName);
    const phone = clean(dto.phone);
    const note = clean(dto.note);
    const dueDate = dto.dueDate ?? null;
    const hash = payloadHash({
      customerName,
      phone,
      customerId: dto.customerId ?? null,
      dueDate,
      note,
      lines: dto.lines.map((l) => [l.productId, l.variantId ?? null, l.qty, l.unitPrice ?? null]),
      deposit: [String(dto.deposit.amount), dto.deposit.method],
    });
    const existing = await this.prisma.layaway.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
      include: INCLUDE,
    });
    if (existing) {
      assertSamePayload(existing.payloadHash, hash);
      return layawayJson(existing);
    }
    if (!customerName) throw new AppError(ERROR_CODES.VALIDATION, "Escribe el nombre de quien aparta.");
    const today = occurredOnDate(ctx.timezone, new Date());
    if (dueDate) {
      if (Number.isNaN(Date.parse(`${dueDate}T00:00:00.000Z`))) {
        throw new AppError(ERROR_CODES.VALIDATION, "La fecha límite no es válida.");
      }
      if (dueDate < dateKey(today)) throw new AppError(ERROR_CODES.VALIDATION, "La fecha límite no puede ser antes de hoy.");
    }
    const deposit = asCop(dto.deposit.amount);
    await assertDayEditable(this.prisma, ctx.businessId, today);
    const productIds = [...new Set(dto.lines.map((l) => l.productId))].sort();

    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, today);
        const now = new Date();
        if (dto.customerId) {
          const c = await tx.customer.findFirst({ where: { id: dto.customerId, businessId: ctx.businessId } });
          if (!c) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        }
        const products = await tx.product.findMany({
          where: { id: { in: productIds }, businessId: ctx.businessId, archivedAt: null },
        });
        const byId = new Map(products.map((p) => [p.id, p]));
        const withVariants = await productsWithVariants(tx, ctx.businessId, products.map((p) => p.id));
        const reserved = await reservedStock(tx, ctx.businessId, productIds);

        let total = 0n;
        const prepared: Array<{ productId: string; variantId: string | null; productName: string; qty: number; unitPrice: bigint; lineTotal: bigint }> = [];
        const need = new Map<string, { qty: number; stock: number; name: string }>();
        for (const line of dto.lines) {
          const product = byId.get(line.productId);
          if (!product) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
          if (product.sellable === false || product.kind === "combo") {
            throw new AppError(ERROR_CODES.VALIDATION, `El producto "${product.name}" no se puede apartar.`);
          }
          const variant = await resolveVariant(tx, ctx.businessId, product.id, line.variantId, {
            hasVariants: withVariants.has(product.id),
          });
          const unitPrice = resolveUnitPrice(product.price, line.unitPrice);
          const lineTotal = mulCop(unitPrice, line.qty);
          total = addCop(total, lineTotal);
          const label = variant ? variantLabel(variant) : "";
          const productName = label ? `${product.name} (${label})` : product.name;
          prepared.push({ productId: product.id, variantId: variant?.id ?? null, productName, qty: line.qty, unitPrice, lineTotal });
          const k = reserveKey(product.id, variant?.id);
          const prev = need.get(k);
          need.set(k, { qty: (prev?.qty ?? 0) + line.qty, stock: variant ? variant.stock : product.stock, name: productName });
        }
        for (const [k, n] of need) {
          const available = n.stock - (reserved.byKey.get(k) ?? 0);
          if (available < n.qty) {
            throw new AppError(ERROR_CODES.INSUFFICIENT_STOCK, `Solo hay ${Math.max(0, available)} disponibles de ${n.name}.`);
          }
        }
        if (total <= 0n) throw new AppError(ERROR_CODES.VALIDATION, "El total del apartado tiene que ser mayor a 0.");
        if (deposit > total) {
          throw new AppError(ERROR_CODES.LAYAWAY_AMOUNT_INVALID, `El abono inicial no puede ser mayor al total (${cop(total)}).`);
        }

        const layawayId = randomUUID();
        const number = await nextNumber(tx, ctx.businessId, "layaway");
        const docPrefix = await businessDocPrefix(tx, ctx.businessId);
        await tx.layaway.create({
          data: {
            id: layawayId,
            businessId: ctx.businessId,
            number,
            docPrefix,
            customerId: dto.customerId ?? null,
            customerName,
            phone,
            status: "activo",
            createdBusinessDate: today,
            dueDate: dueDate ? new Date(`${dueDate}T00:00:00.000Z`) : null,
            total,
            note,
            requestId,
            payloadHash: hash,
            createdAt: now,
            updatedAt: now,
          },
        });
        for (const l of prepared) {
          await tx.layawayLine.create({ data: { id: randomUUID(), businessId: ctx.businessId, layawayId, ...l } });
        }
        const cashMoveId = await this.cashMove(tx, ctx, {
          amount: deposit,
          method: dto.deposit.method,
          direction: "in",
          layawayId,
          occurredOn: today,
          now,
        });
        await tx.layawayPayment.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            layawayId,
            kind: "deposit",
            amount: deposit,
            method: dto.deposit.method,
            businessDate: today,
            requestId,
            cashMoveId,
            paidAt: now,
          },
        });
        await tx.layawayEvent.create({
          data: { id: randomUUID(), businessId: ctx.businessId, layawayId, kind: "creado", amount: deposit, at: now },
        });
        return layawayId;
      });
      return layawayJson(await this.load(this.prisma, ctx.businessId, id));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.layaway.findUnique({
          where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
          include: INCLUDE,
        });
        if (again) {
          assertSamePayload(again.payloadHash, hash);
          return layawayJson(again);
        }
      }
      throw e;
    }
  }

  async pay(ctx: BusinessContext, id: string, dto: LayawayPaymentDto, requestId: string) {
    const amount = asCop(dto.amount);
    const replay = async () => {
      const p = await this.prisma.layawayPayment.findUnique({
        where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
      });
      if (!p) return null;
      if (p.layawayId !== id || p.kind !== "payment" || p.amount !== amount || p.method !== dto.method) {
        throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
      }
      return layawayJson(await this.load(this.prisma, ctx.businessId, id));
    };
    const first = await replay();
    if (first) return first;
    const today = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, today);
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockAndAssertDayEditable(tx, ctx.businessId, today);
        const now = new Date();
        const l = await this.load(tx, ctx.businessId, id);
        this.assertOpen(l.status);
        const balance = subCop(l.total, paidOf(l.payments));
        if (balance <= 0n) {
          throw new AppError(ERROR_CODES.LAYAWAY_AMOUNT_INVALID, "Este apartado ya está pagado. Puedes entregarlo.");
        }
        if (amount > balance) {
          throw new AppError(ERROR_CODES.LAYAWAY_AMOUNT_INVALID, `El abono no puede ser mayor al saldo (${cop(balance)}).`);
        }
        const cashMoveId = await this.cashMove(tx, ctx, { amount, method: dto.method, direction: "in", layawayId: id, occurredOn: today, now });
        await tx.layawayPayment.create({
          data: { id: randomUUID(), businessId: ctx.businessId, layawayId: id, kind: "payment", amount, method: dto.method, businessDate: today, requestId, cashMoveId, paidAt: now },
        });
        await tx.layawayEvent.create({ data: { id: randomUUID(), businessId: ctx.businessId, layawayId: id, kind: "abono", amount, at: now } });
        await tx.layaway.update({ where: { id }, data: { updatedAt: now } });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await replay();
        if (again) return again;
      }
      throw e;
    }
    return layawayJson(await this.load(this.prisma, ctx.businessId, id));
  }

  private assertOpen(status: string) {
    if (status === "entregado") throw new AppError(ERROR_CODES.LAYAWAY_NOT_OPEN, MESSAGES.layawayDelivered);
    if (status === "cancelado") throw new AppError(ERROR_CODES.LAYAWAY_NOT_OPEN, MESSAGES.layawayCancelled);
  }

  /** Marcar listo: no money, no balance requirement. Idempotent (already listo → same). */
  async ready(ctx: BusinessContext, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.businessId}))`;
      const l = await this.load(tx, ctx.businessId, id);
      if (l.status === "listo") return;
      this.assertOpen(l.status);
      const now = new Date();
      await tx.layaway.update({ where: { id }, data: { status: "listo", readyAt: now, updatedAt: now } });
      await tx.layawayEvent.create({ data: { id: randomUUID(), businessId: ctx.businessId, layawayId: id, kind: "listo", at: now } });
    });
    return layawayJson(await this.load(this.prisma, ctx.businessId, id));
  }

  /**
   * Entregar: balance must be 0. Creates the sale (lines + variants, stock out)
   * in one transaction. No cash move: the money already came in as abonos.
   * Same key → same result; another key after delivery → 409.
   */
  async deliver(ctx: BusinessContext, id: string, requestId: string) {
    const replayed = async (l: LayawayFull) => {
      if (l.status !== "entregado") return null;
      if (l.deliverRequestId !== requestId) throw new AppError(ERROR_CODES.LAYAWAY_NOT_OPEN, MESSAGES.layawayDelivered);
      return this.deliveredJson(l);
    };
    const before = await this.load(this.prisma, ctx.businessId, id);
    const early = await replayed(before);
    if (early) return early;
    const today = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, today);

    const out = await this.prisma.$transaction(async (tx) => {
      await lockAndAssertDayEditable(tx, ctx.businessId, today);
      const now = new Date();
      const l = await this.load(tx, ctx.businessId, id);
      if (l.status === "entregado") return { replay: l };
      this.assertOpen(l.status);
      const paid = paidOf(l.payments);
      const balance = subCop(l.total, paid);
      if (balance > 0n) {
        throw new AppError(ERROR_CODES.LAYAWAY_BALANCE_DUE, `Falta ${cop(balance)} · Abona el saldo para entregar.`);
      }
      // Leave the active set first: the reservation check below then only sees the others.
      await tx.layaway.update({
        where: { id },
        data: { status: "entregado", deliveredAt: now, deliverRequestId: requestId, updatedAt: now },
      });

      const products = await tx.product.findMany({
        where: { id: { in: [...new Set(l.lines.map((x) => x.productId))] }, businessId: ctx.businessId },
      });
      const byId = new Map(products.map((p) => [p.id, p]));
      const saleId = randomUUID();
      const number = await nextNumber(tx, ctx.businessId, "sale");
      const docPrefix = await businessDocPrefix(tx, ctx.businessId);
      const layawayNumber = formatNumber("layaway", l.number, l.docPrefix)!;
      const method = dominantMethod(l.payments);
      await tx.sale.create({
        data: {
          id: saleId,
          number,
          docPrefix,
          businessId: ctx.businessId,
          customerId: l.customerId,
          paymentKind: "paid",
          method,
          saleTotal: l.total,
          amountReceived: l.total,
          credit: 0n,
          note: `Apartado ${layawayNumber}`,
          occurredOn: today,
          occurredAt: now,
          syncedAt: now,
          createdAt: now,
        },
      });
      for (const line of l.lines) {
        const product = byId.get(line.productId);
        const unitCost = asCop(product?.avgCost ?? 0n);
        await tx.saleLine.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            saleId,
            productId: line.productId,
            variantId: line.variantId,
            productName: line.productName,
            qty: line.qty,
            unitPrice: line.unitPrice,
            unitCost,
            lineTotal: line.lineTotal,
          },
        });
        const decremented = await tx.$executeRaw`
          UPDATE products
          SET stock = stock - ${line.qty},
              updated_at = NOW()
          WHERE id = ${line.productId}::uuid
            AND business_id = ${ctx.businessId}::uuid
            AND stock >= ${line.qty}
            AND archived_at IS NULL
        `;
        if (Number(decremented) !== 1) {
          throw new AppError(ERROR_CODES.INSUFFICIENT_STOCK, `${line.productName}: ya no hay unidades para entregar. Revisa el inventario.`);
        }
        if (line.variantId) await moveVariantStock(tx, ctx.businessId, line.variantId, -line.qty, line.productName);
        await tx.stockMove.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            productId: line.productId,
            variantId: line.variantId,
            delta: -line.qty,
            reason: "sale",
            unitCost,
            refType: "sale",
            refId: saleId,
            occurredOn: today,
            createdAt: now,
          },
        });
      }
      await assertReservationsFit(tx, ctx.businessId, l.lines);

      const customer = l.customerId
        ? await tx.customer.findUnique({ where: { id: l.customerId }, select: { id: true, code: true, name: true } })
        : null;
      const business = await tx.business.findUniqueOrThrow({ where: { id: ctx.businessId }, select: { id: true, name: true } });
      const saleNumber = formatNumber("sale", number, docPrefix)!;
      await emitReceipt(tx, {
        businessId: ctx.businessId,
        customerId: customer?.id ?? null,
        kind: "sale",
        sourceType: "sale",
        sourceId: saleId,
        number: saleNumber,
        createdAt: now,
        snapshot: {
          kind: "sale",
          number: saleNumber,
          business: { id: business.id, name: business.name },
          createdAt: isoInZone(now, ctx.timezone),
          occurredOn: dateKey(today),
          customer: customer ? { id: customer.id, code: customer.code, name: customer.name } : null,
          internal: !customer,
          paymentKind: "paid",
          lines: l.lines.map((x) => ({
            productName: x.productName,
            qty: x.qty,
            unitPrice: copString(x.unitPrice),
            lineTotal: copString(x.lineTotal),
          })),
          total: copString(l.total),
          received: null,
          layaway: { number: layawayNumber, paid: copString(paid) },
          credit: copString(0n),
          creditApplied: copString(0n),
          debtBefore: null,
          debtAfter: null,
          creditBefore: null,
          creditAfter: null,
        },
      });
      await tx.layaway.update({ where: { id }, data: { saleId } });
      await tx.layawayEvent.create({ data: { id: randomUUID(), businessId: ctx.businessId, layawayId: id, kind: "entregado", at: now } });
      return { replay: null };
    });
    if (out.replay) {
      const again = await replayed(out.replay);
      if (again) return again;
    }
    return this.deliveredJson(await this.load(this.prisma, ctx.businessId, id));
  }

  private async deliveredJson(l: LayawayFull) {
    const sale = l.saleId
      ? await this.prisma.sale.findUnique({ where: { id: l.saleId }, select: { id: true, number: true, docPrefix: true } })
      : null;
    const voids = await this.saleVoids(l.businessId, [l.saleId]);
    return {
      ...layawayJson(l),
      saleVoid: (l.saleId && voids.get(l.saleId)) || null,
      sale: sale ? { id: sale.id, number: formatNumber("sale", sale.number, sale.docPrefix) } : null,
    };
  }

  /**
   * Cancelar: explicit refund 0..paid (+ method when > 0) → exactly one refund
   * row and at most one cash move. Whatever is kept needs a reason. Payments
   * are never deleted; reserved units are released.
   */
  async cancel(ctx: BusinessContext, id: string, dto: CancelLayawayDto, requestId: string) {
    const refund = asCop(dto.refundAmount);
    const method = refund > 0n ? dto.refundMethod ?? null : dto.refundMethod ?? null;
    const reason = clean(dto.retainReason);
    // BUG-60-2: every body field is part of the idempotency hash (requestId is the key itself).
    const cancelHash = payloadHash({
      kind: "layaway.cancel",
      refundAmount: refund.toString(),
      refundMethod: dto.refundMethod ?? null,
      retainReason: reason ?? null,
    });
    const replayed = (l: LayawayFull) => {
      if (l.status !== "cancelado") return null;
      if (l.cancelRequestId !== requestId) throw new AppError(ERROR_CODES.LAYAWAY_NOT_OPEN, MESSAGES.layawayCancelled);
      if (l.cancelPayloadHash) {
        assertSamePayload(l.cancelPayloadHash, cancelHash);
        return layawayJson(l);
      }
      // Legacy cancels (before cancel_payload_hash): compare what was stored.
      const row = l.payments.find((p) => p.kind === "refund");
      if (!row || row.amount !== refund || (refund > 0n && row.method !== method)) {
        throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
      }
      return layawayJson(l);
    };
    const early = replayed(await this.load(this.prisma, ctx.businessId, id));
    if (early) return early;
    if (refund > 0n && !method) throw new AppError(ERROR_CODES.VALIDATION, "Elige cómo devuelves el dinero.");
    const today = occurredOnDate(ctx.timezone, new Date());
    await assertDayEditable(this.prisma, ctx.businessId, today);

    const out = await this.prisma.$transaction(async (tx) => {
      await lockAndAssertDayEditable(tx, ctx.businessId, today);
      const now = new Date();
      const l = await this.load(tx, ctx.businessId, id);
      if (l.status === "cancelado") return l;
      this.assertOpen(l.status);
      const paid = paidOf(l.payments);
      if (refund > paid) {
        throw new AppError(ERROR_CODES.LAYAWAY_AMOUNT_INVALID, `El reembolso no puede ser mayor a lo pagado (${cop(paid)}).`);
      }
      const retained = paid - refund;
      if (retained > 0n && (!reason || reason.length < 3)) {
        throw new AppError(ERROR_CODES.VALIDATION, `Escribe por qué se retienen ${cop(retained)}.`);
      }
      const cashMoveId =
        refund > 0n && method
          ? await this.cashMove(tx, ctx, { amount: refund, method, direction: "out", layawayId: id, occurredOn: today, now })
          : null;
      await tx.layawayPayment.create({
        data: {
          id: randomUUID(),
          businessId: ctx.businessId,
          layawayId: id,
          kind: "refund",
          amount: refund,
          method: refund > 0n ? method : null,
          businessDate: today,
          requestId,
          cashMoveId,
          paidAt: now,
        },
      });
      await tx.layaway.update({
        where: { id },
        data: {
          status: "cancelado",
          canceledAt: now,
          cancelRequestId: requestId,
          cancelPayloadHash: cancelHash,
          retainedAmount: retained,
          retainReason: retained > 0n ? reason : null,
          updatedAt: now,
        },
      });
      await tx.layawayEvent.create({
        data: {
          id: randomUUID(),
          businessId: ctx.businessId,
          layawayId: id,
          kind: "cancelado",
          amount: refund,
          note: `Reembolso ${cop(refund)} · Retenido ${cop(retained)}${retained > 0n && reason ? ` · ${reason}` : ""}`,
          at: now,
        },
      });
      return null;
    });
    if (out) {
      const again = replayed(out);
      if (again) return again;
    }
    return layawayJson(await this.load(this.prisma, ctx.businessId, id));
  }
}
