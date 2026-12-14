import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { addCop, copToJson, mulCop, subCop } from "../shared/money";
import { dateKey, occurredOnDate } from "../shared/clock";
import type { BusinessContext } from "../identity/auth.types";
import { fashionLowStockThreshold } from "../shared/fashion-config";

type Period = "hoy" | "semana" | "mes";

@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  async forPeriod(ctx: BusinessContext, period: Period) {
    const today = occurredOnDate(ctx.timezone);
    const from = this.rangeStart(period, today);
    const to = today;

    const [
      sales,
      payments,
      expenses,
      moves,
      products,
      customers,
      returns,
      reversals,
      layawayPayments,
    ] = await Promise.all([
      this.prisma.sale.findMany({
        where: {
          businessId: ctx.businessId,
          occurredOn: { gte: from, lte: to },
        },
        include: { lines: true },
      }),
      this.prisma.customerPayment.findMany({
        where: {
          businessId: ctx.businessId,
          occurredOn: { gte: from, lte: to },
        },
      }),
      this.prisma.expense.findMany({
        where: {
          businessId: ctx.businessId,
          occurredOn: { gte: from, lte: to },
        },
      }),
      this.prisma.cashMove.findMany({
        where: {
          businessId: ctx.businessId,
          occurredOn: { gte: from, lte: to },
        },
      }),
      this.prisma.product.findMany({
        where: { businessId: ctx.businessId, archivedAt: null },
        include: { variants: { where: { archivedAt: null }, select: { stock: true } } },
      }),
      this.prisma.customer.findMany({
        where: { businessId: ctx.businessId, archivedAt: null },
      }),
      this.prisma.saleReturn.findMany({
        where: {
          businessId: ctx.businessId,
          occurredOn: { gte: from, lte: to },
        },
        include: { lines: true },
      }),
      // C07 / decision 10 — a reversal counts on ITS day; the original day's
      // figures never change (closed days are immutable, T24).
      this.prisma.reversal.findMany({
        where: {
          businessId: ctx.businessId,
          occurredOn: { gte: from, lte: to },
        },
      }),
      // B5 — deposit/abonos are dinero recibido on THEIR day; refunds subtract.
      this.prisma.layawayPayment.findMany({
        where: {
          businessId: ctx.businessId,
          businessDate: { gte: from, lte: to },
        },
      }),
    ]);

    // B5 — the sale created by Entregar counts in Ventas/Ganancia on its day,
    // but its money was already counted as abonos: never twice in Recibido.
    const fromLayaway = new Set(
      sales.length === 0
        ? []
        : (
            await this.prisma.layaway.findMany({
              where: { businessId: ctx.businessId, saleId: { in: sales.map((s) => s.id) } },
              select: { saleId: true },
            })
          ).map((l) => l.saleId),
    );

    let ventas = 0n;
    let recibidoSales = 0n;
    let ganancia = 0n;
    for (const s of sales) {
      ventas = addCop(ventas, s.saleTotal);
      if (!fromLayaway.has(s.id)) recibidoSales = addCop(recibidoSales, s.amountReceived);
      for (const line of s.lines) {
        ganancia = addCop(
          ganancia,
          subCop(line.lineTotal, mulCop(line.unitCost, line.qty)),
        );
      }
    }

    let recibidoAbonos = 0n;
    for (const p of payments) recibidoAbonos = addCop(recibidoAbonos, p.amount);

    let recibidoApartados = 0n;
    for (const p of layawayPayments) {
      recibidoApartados = p.kind === "refund" ? subCop(recibidoApartados, p.amount) : addCop(recibidoApartados, p.amount);
    }

    let recibidoEfectivo = 0n;
    let recibidoNequi = 0n;
    // B3: dinero recibido por transferencia (Bancolombia). Never caja.
    let recibidoTransferencia = 0n;
    let inverti = 0n;
    for (const m of moves) {
      if (m.kind === "compra") inverti = addCop(inverti, m.amount);
      if (m.kind !== "sale" && m.kind !== "debt_collect" && m.kind !== "apartado") continue;
      if (m.direction !== "in") continue;
      if (m.method === "Efectivo") recibidoEfectivo = addCop(recibidoEfectivo, m.amount);
      else if (m.method === "Nequi") recibidoNequi = addCop(recibidoNequi, m.amount);
      else if (m.method === "Transferencia") recibidoTransferencia = addCop(recibidoTransferencia, m.amount);
    }

    let porCobrar = 0n;
    for (const c of customers) porCobrar = addCop(porCobrar, c.debt);

    let devoluciones = 0n;
    for (const r of returns) {
      for (const rl of r.lines) {
        devoluciones = addCop(devoluciones, mulCop(rl.unitPrice, rl.qty));
        ganancia = subCop(
          ganancia,
          mulCop(subCop(rl.unitPrice, rl.unitCost), rl.qty),
        );
      }
    }

    // C07 T17 — «Anulado»: what was voided in the period leaves Ventas,
    // Recibido and Ganancia here, never on the original day.
    let anulado = 0n;
    let anuladoCount = 0;
    let recibidoAnulado = 0n;
    for (const r of reversals) {
      const eff = ((r.after ?? {}) as { effects?: { voidedValue?: number; voidedMargin?: number; cashOut?: number } }).effects ?? {};
      const cashOut = BigInt(eff.cashOut ?? 0);
      recibidoAnulado = addCop(recibidoAnulado, cashOut);
      if (r.targetType === "sale") {
        anulado = addCop(anulado, BigInt(eff.voidedValue ?? 0));
        anuladoCount += 1;
        ganancia = subCop(ganancia, BigInt(eff.voidedMargin ?? 0));
      }
    }
    for (const m of moves) {
      if ((m.kind !== "reverso" && m.kind !== "apartado_reembolso") || m.direction !== "out") continue;
      if (m.method === "Efectivo") recibidoEfectivo = subCop(recibidoEfectivo, m.amount);
      else if (m.method === "Nequi") recibidoNequi = subCop(recibidoNequi, m.amount);
      else if (m.method === "Transferencia") recibidoTransferencia = subCop(recibidoTransferencia, m.amount);
    }

    let gaste = 0n;
    for (const e of expenses) gaste = addCop(gaste, e.amount);

    // B5 — fashion counts «stock bajo» per variant with its threshold (default 2),
    // same rule as Inicio/inventario; candy keeps stock ≤ lowStockAt per product.
    const fashionThreshold =
      ctx.mode === "fashion"
        ? fashionLowStockThreshold(
            (await this.prisma.business.findUnique({ where: { id: ctx.businessId }, select: { modesConfig: true } }))?.modesConfig,
          )
        : null;
    let valorInventario = 0n;
    let stockBajo = 0;
    for (const p of products) {
      valorInventario = addCop(
        valorInventario,
        p.sellable === false ? p.avgCost : mulCop(p.avgCost, p.stock),
      );
      if (fashionThreshold == null) {
        if (p.stock <= p.lowStockAt) stockBajo += 1;
        continue;
      }
      if (p.sellable === false || p.kind === "combo") continue;
      const stocks = p.variants.length > 0 ? p.variants.map((v) => v.stock) : [p.stock];
      const out = stocks.every((s) => s <= 0);
      const low = stocks.some((s) => s > 0 && s <= fashionThreshold);
      if (out || low) stockBajo += 1;
    }

    const emptyPeriod =
      sales.length === 0 &&
      payments.length === 0 &&
      expenses.length === 0 &&
      moves.length === 0 &&
      returns.length === 0 &&
      reversals.length === 0 &&
      layawayPayments.length === 0;

    return {
      period,
      from: dateKey(from),
      to: dateKey(to),
      ventas: copToJson(subCop(ventas, anulado)),
      ventasCount: sales.length,
      anulado: copToJson(anulado),
      anuladoCount,
      reversosCount: reversals.length,
      devoluciones: copToJson(devoluciones),
      devolucionesCount: returns.length,
      recibido: copToJson(subCop(addCop(addCop(recibidoSales, recibidoAbonos), recibidoApartados), recibidoAnulado)),
      /** B5 — of «recibido»: apartado deposits/abonos minus refunds in the period. */
      recibidoApartados: copToJson(recibidoApartados),
      recibidoEfectivo: copToJson(recibidoEfectivo),
      recibidoNequi: copToJson(recibidoNequi),
      recibidoTransferencia: copToJson(recibidoTransferencia),
      porCobrar: copToJson(porCobrar),
      gaste: copToJson(gaste),
      inverti: copToJson(inverti),
      ganancia: copToJson(ganancia),
      valorInventario: copToJson(valorInventario),
      stockBajo,
      emptyPeriod,
    };
  }

  private rangeStart(period: Period, today: Date): Date {
    if (period === "hoy") return today;
    if (period === "semana") {
      const start = new Date(today);
      start.setUTCDate(start.getUTCDate() - 6);
      return start;
    }
    const key = dateKey(today);
    return new Date(`${key.slice(0, 7)}-01T00:00:00.000Z`);
  }
}
