import { Injectable } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { copToJson } from "../shared/money";
import { dateKey, occurredOnKey } from "../shared/clock";
import { businessDocPrefix, formatNumber, nextNumber } from "../shared/sequences";
import { assertSamePayload, payloadHash } from "../shared/payload-hash";
import { dayColorIndex } from "../shared/day-color";
import { computeEntry, reverseAmounts, type EntryAmounts, type TaxMode } from "../shared/tax-math";
import { PAY_METHODS, type PayMethod } from "../shared/pay-methods";
import type { BusinessContext } from "../identity/auth.types";
import type { CreateTaxRateDto, IncomeEntryInputDto, IncomeFilterQuery, ReverseIncomeEntryDto, UpdateTaxRateDto } from "./income.dto";

type Tx = Prisma.TransactionClient;

const REF = { select: { id: true, number: true, docPrefix: true } } as const;
const INCLUDE = {
  taxes: { orderBy: [{ mode: "asc" as const }, { name: "asc" as const }, { id: "asc" as const }] },
  reversalOf: REF,
  reversedBy: REF,
  correctedBy: { ...REF, orderBy: { number: "asc" as const }, take: 1 },
  corrects: REF,
};
type EntryFull = Prisma.IncomeEntryGetPayload<{ include: typeof INCLUDE }>;

const DAY_MS = 86_400_000;
const MAX_LIST = 1000;
const MAX_CSV = 20_000;

const ref = (r: { id: string; number: number; docPrefix: string } | null | undefined) =>
  r ? { id: r.id, number: formatNumber("income", r.number, r.docPrefix) } : null;

/** «vigente», «reversado» (has a reversal) or «reverso» (is the reversal). */
export function entryStatus(e: { reversalOfId: string | null; reversedBy: unknown }): "vigente" | "reversado" | "reverso" {
  if (e.reversalOfId) return "reverso";
  return e.reversedBy ? "reversado" : "vigente";
}

export function entryJson(e: EntryFull) {
  return {
    id: e.id,
    number: formatNumber("income", e.number, e.docPrefix),
    date: e.date,
    businessDate: dateKey(e.businessDate),
    /** B6 palette index (0 = jueves), from businessDate. */
    colorIndex: dayColorIndex(e.businessDate),
    category: e.category,
    description: e.description,
    method: e.method,
    grossCOP: copToJson(e.grossCOP),
    taxCOP: copToJson(e.taxCOP),
    netCOP: copToJson(e.netCOP),
    status: entryStatus(e),
    reversalOfId: e.reversalOfId,
    reversalOf: ref(e.reversalOf),
    reversedBy: ref(e.reversedBy),
    correctsId: e.correctsId,
    corrects: ref(e.corrects),
    correctedBy: ref(e.correctedBy[0]),
    reason: e.reason,
    taxes: e.taxes.map((t) => ({ taxRateId: t.taxRateId, name: t.name, rateBp: t.rateBp, mode: t.mode, taxCOP: copToJson(t.taxCOP) })),
    createdAt: e.createdAt,
  };
}

function clean(v: string | null | undefined): string | null {
  const t = (v ?? "").replace(/\s+/g, " ").trim();
  return t ? t : null;
}

const asDate = (key: string) => new Date(key + "T00:00:00.000Z");
const isRealDate = (key: string) => {
  const d = asDate(key);
  return !Number.isNaN(d.getTime()) && dateKey(d) === key;
};
const addDays = (key: string, n: number) => dateKey(new Date(asDate(key).getTime() + n * DAY_MS));
const monthStart = (key: string) => key.slice(0, 7) + "-01";
const addMonths = (key: string, n: number) => {
  const d = asDate(monthStart(key));
  d.setUTCMonth(d.getUTCMonth() + n);
  return dateKey(d);
};
const monthEnd = (key: string) => addDays(addMonths(key, 1), -1);

type Normalized = { businessDate: string | null; category: string; description: string | null; method: PayMethod; amount: number; taxRateIds: string[] };

function normalize(dto: IncomeEntryInputDto): Normalized {
  const category = clean(dto.category);
  if (!category) throw new AppError(ERROR_CODES.VALIDATION, "Escribe la categoría.");
  return {
    businessDate: dto.businessDate ?? null,
    category,
    description: clean(dto.description),
    method: dto.method,
    amount: dto.amount,
    taxRateIds: [...new Set(dto.taxRateIds ?? [])].sort(),
  };
}

const createHash = (n: Normalized) => payloadHash({ kind: "income.create", ...n, taxRateIds: n.taxRateIds.join(",") });

/** Filter → Prisma where (business guard first: every query is scoped to ctx.businessId). */
function whereOf(businessId: string, f: IncomeFilterQuery): Prisma.IncomeEntryWhereInput {
  const where: Prisma.IncomeEntryWhereInput = { businessId };
  if (f.from || f.to) {
    where.businessDate = { ...(f.from ? { gte: asDate(f.from) } : {}), ...(f.to ? { lte: asDate(f.to) } : {}) };
  }
  if (f.category && clean(f.category)) where.category = { equals: clean(f.category)!, mode: "insensitive" };
  if (f.method) where.method = f.method;
  const q = clean(f.q);
  if (q) {
    where.OR = [{ description: { contains: q, mode: "insensitive" } }, { category: { contains: q, mode: "insensitive" } }];
  }
  return where;
}

/** «Asientos»: neither a reversal nor reversed (the pair adds 0 and is not an income). */
/** «Asientos» = entries as recorded (a reversed entry still counts on its own day); reversals are not asientos. */
const VALID: Prisma.IncomeEntryWhereInput = { reversalOfId: null };

/** CSV cell: ';' separated (Excel es-CO), quoted when needed, formula-safe text. */
function cell(v: string | number | null | undefined, text = true): string {
  if (v == null) return "";
  let s = String(v);
  if (text && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export const CSV_COLUMNS = [
  "Número",
  "Fecha",
  "Categoría",
  "Descripción",
  "Medio",
  "Bruto",
  "Impuesto",
  "Neto",
  "Impuestos aplicados",
  "Estado",
  "Reverso de",
  "Corrige a",
  "Motivo",
] as const;

const METHOD_LABEL: Record<PayMethod, string> = { Efectivo: "Efectivo", Nequi: "Nequi", Transferencia: "Transferencia" };
const STATUS_LABEL = { vigente: "Vigente", reversado: "Reversado", reverso: "Reverso" } as const;

type Sums = { grossCOP: number; taxCOP: number; netCOP: number; count: number };

/**
 * B7 — libreta de ingresos (ledger mode). Entries are never edited or deleted:
 * a correction is a reversal (negative amounts) plus, optionally, a new entry.
 * This is NOT ventas, dinero recibido, caja or fiado: it has its own totals.
 */
@Injectable()
export class IncomeService {
  constructor(private readonly prisma: PrismaService) {}

  private today(ctx: BusinessContext): string {
    return occurredOnKey(ctx.timezone, new Date());
  }

  private resolveDate(ctx: BusinessContext, key: string | null, fallback: string): string {
    const d = key ?? fallback;
    if (!isRealDate(d)) throw new AppError(ERROR_CODES.VALIDATION, "La fecha no es válida.");
    if (d > this.today(ctx)) throw new AppError(ERROR_CODES.VALIDATION, "La fecha no puede ser después de hoy.");
    return d;
  }

  private async load(db: Tx | PrismaService, businessId: string, id: string): Promise<EntryFull> {
    const e = await db.incomeEntry.findFirst({ where: { id, businessId }, include: INCLUDE });
    if (!e) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return e;
  }

  private async insert(
    tx: Tx,
    ctx: BusinessContext,
    args: {
      businessDate: string;
      category: string;
      description: string | null;
      method: PayMethod;
      amounts: EntryAmounts;
      requestId: string;
      payloadHash: string;
      reversalOfId?: string;
      correctsId?: string;
      reason?: string | null;
      now: Date;
    },
  ): Promise<string> {
    const id = randomUUID();
    const number = await nextNumber(tx, ctx.businessId, "income");
    const docPrefix = await businessDocPrefix(tx, ctx.businessId);
    await tx.incomeEntry.create({
      data: {
        id,
        businessId: ctx.businessId,
        number,
        docPrefix,
        date: args.now,
        businessDate: asDate(args.businessDate),
        category: args.category,
        description: args.description,
        method: args.method,
        grossCOP: BigInt(args.amounts.grossCOP),
        taxCOP: BigInt(args.amounts.taxCOP),
        netCOP: BigInt(args.amounts.netCOP),
        reversalOfId: args.reversalOfId ?? null,
        correctsId: args.correctsId ?? null,
        reason: args.reason ?? null,
        requestId: args.requestId,
        payloadHash: args.payloadHash,
        createdAt: args.now,
      },
    });
    for (const t of args.amounts.taxes) {
      await tx.incomeEntryTax.create({
        data: {
          id: randomUUID(),
          businessId: ctx.businessId,
          entryId: id,
          taxRateId: t.id,
          name: t.name,
          rateBp: t.rateBp,
          mode: t.mode,
          taxCOP: BigInt(t.taxCOP),
        },
      });
    }
    return id;
  }

  /** Active rates of THIS business, in a stable order; any unknown/inactive id is a 400. */
  private async amountsFor(tx: Tx, ctx: BusinessContext, n: Normalized): Promise<EntryAmounts> {
    if (n.taxRateIds.length === 0) return computeEntry(n.amount, []);
    const rates = await tx.taxRate.findMany({
      where: { businessId: ctx.businessId, id: { in: n.taxRateIds }, active: true },
      orderBy: [{ mode: "asc" }, { name: "asc" }, { id: "asc" }],
    });
    if (rates.length !== n.taxRateIds.length) {
      throw new AppError(ERROR_CODES.VALIDATION, "Ese impuesto no existe o está inactivo. Actualiza y vuelve a intentar.");
    }
    return computeEntry(
      n.amount,
      rates.map((r) => ({ id: r.id, name: r.name, rateBp: r.rateBp, mode: r.mode as TaxMode })),
    );
  }

  private isUniqueViolation(e: unknown): boolean {
    return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
  }

  async create(ctx: BusinessContext, dto: IncomeEntryInputDto, requestId: string) {
    const n = normalize(dto);
    const hash = createHash(n);
    const replay = async () => {
      const existing = await this.prisma.incomeEntry.findUnique({
        where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
        include: INCLUDE,
      });
      if (!existing) return null;
      assertSamePayload(existing.payloadHash, hash);
      return entryJson(existing);
    };
    const prior = await replay();
    if (prior) return prior;
    const businessDate = this.resolveDate(ctx, n.businessDate, this.today(ctx));
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const amounts = await this.amountsFor(tx, ctx, n);
        return this.insert(tx, ctx, {
          businessDate,
          category: n.category,
          description: n.description,
          method: n.method,
          amounts,
          requestId,
          payloadHash: hash,
          now: new Date(),
        });
      });
      return entryJson(await this.load(this.prisma, ctx.businessId, id));
    } catch (e) {
      if (this.isUniqueViolation(e)) {
        const again = await replay();
        if (again) return again;
      }
      throw e;
    }
  }

  async reverse(ctx: BusinessContext, id: string, dto: ReverseIncomeEntryDto, requestId: string) {
    const reason = clean(dto.reason);
    const replacement = dto.replacement ? normalize(dto.replacement) : null;
    const hash = payloadHash({
      kind: "income.reverse",
      target: id,
      reason,
      replacement: replacement ? createHash(replacement) : null,
    });
    const result = async (reversalId: string) => {
      const reversal = await this.load(this.prisma, ctx.businessId, reversalId);
      const original = await this.load(this.prisma, ctx.businessId, reversal.reversalOfId!);
      const repl = original.correctedBy[0] ? await this.load(this.prisma, ctx.businessId, original.correctedBy[0].id) : null;
      return { reversed: entryJson(original), reversal: entryJson(reversal), replacement: repl ? entryJson(repl) : null };
    };
    const replay = async () => {
      const existing = await this.prisma.incomeEntry.findUnique({
        where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
      });
      if (!existing) return null;
      assertSamePayload(existing.payloadHash, hash);
      if (!existing.reversalOfId) throw new AppError(ERROR_CODES.IDEMPOTENCY_MISMATCH, MESSAGES.notFound);
      return result(existing.id);
    };
    const prior = await replay();
    if (prior) return prior;

    try {
      const reversalId = await this.prisma.$transaction(async (tx) => {
        // Row lock on the original: concurrent reversals serialize (the unique
        // reversal_of_id index is the last guard).
        await tx.$queryRaw`SELECT id FROM income_entries WHERE id = ${id}::uuid AND business_id = ${ctx.businessId}::uuid FOR UPDATE`;
        const original = await this.load(tx, ctx.businessId, id);
        if (original.reversalOfId || original.reversedBy) {
          throw new AppError(ERROR_CODES.INCOME_ALREADY_REVERSED, MESSAGES.incomeAlreadyReversed);
        }
        const now = new Date();
        const back = reverseAmounts({
          grossCOP: Number(original.grossCOP),
          taxCOP: Number(original.taxCOP),
          netCOP: Number(original.netCOP),
          taxes: original.taxes.map((t) => ({ id: t.taxRateId, name: t.name, rateBp: t.rateBp, mode: t.mode as TaxMode, taxCOP: Number(t.taxCOP) })),
        });
        // Jefecito (B7 change 2): the reversal is booked on the business day it is made, so
        // past days never change; it carries reversalOfId and both entries link to each other.
        const today = this.today(ctx);
        const revId = await this.insert(tx, ctx, {
          businessDate: today,
          category: original.category,
          description: original.description,
          method: original.method as PayMethod,
          amounts: back,
          requestId,
          payloadHash: hash,
          reversalOfId: original.id,
          reason,
          now,
        });
        if (replacement) {
          // The replacement defaults to today too (an explicit past date is still allowed, like any entry).
          const businessDate = this.resolveDate(ctx, replacement.businessDate, today);
          const amounts = await this.amountsFor(tx, ctx, replacement);
          await this.insert(tx, ctx, {
            businessDate,
            category: replacement.category,
            description: replacement.description,
            method: replacement.method,
            amounts,
            requestId: randomUUID(),
            payloadHash: createHash(replacement),
            correctsId: original.id,
            reason,
            now,
          });
        }
        return revId;
      });
      return result(reversalId);
    } catch (e) {
      if (this.isUniqueViolation(e)) {
        const again = await replay();
        if (again) return again;
        throw new AppError(ERROR_CODES.INCOME_ALREADY_REVERSED, MESSAGES.incomeAlreadyReversed);
      }
      throw e;
    }
  }

  async get(ctx: BusinessContext, id: string) {
    return entryJson(await this.load(this.prisma, ctx.businessId, id));
  }

  private async sums(where: Prisma.IncomeEntryWhereInput): Promise<Sums> {
    const [agg, count] = await Promise.all([
      this.prisma.incomeEntry.aggregate({ where, _sum: { grossCOP: true, taxCOP: true, netCOP: true } }),
      this.prisma.incomeEntry.count({ where: { AND: [where, VALID] } }),
    ]);
    return {
      grossCOP: copToJson(agg._sum.grossCOP ?? 0n),
      taxCOP: copToJson(agg._sum.taxCOP ?? 0n),
      netCOP: copToJson(agg._sum.netCOP ?? 0n),
      count,
    };
  }

  async list(ctx: BusinessContext, f: IncomeFilterQuery) {
    const where = whereOf(ctx.businessId, f);
    const [rows, totals, total] = await Promise.all([
      this.prisma.incomeEntry.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ businessDate: "desc" }, { number: "desc" }],
        take: MAX_LIST,
      }),
      this.sums(where),
      this.prisma.incomeEntry.count({ where }),
    ]);
    return { entries: rows.map(entryJson), totals, rows: total, truncated: total > rows.length };
  }

  async categories(ctx: BusinessContext): Promise<string[]> {
    const rows = await this.prisma.incomeEntry.groupBy({
      by: ["category"],
      where: { businessId: ctx.businessId, reversalOfId: null },
      _count: { _all: true },
      orderBy: { _count: { category: "desc" } },
      take: 50,
    });
    return rows.map((r) => r.category);
  }

  /** UTF-8 with BOM (Excel), ';' separated, Spanish columns, integer COP, the list filters applied. */
  async csv(ctx: BusinessContext, f: IncomeFilterQuery): Promise<{ filename: string; body: string }> {
    const rows = await this.prisma.incomeEntry.findMany({
      where: whereOf(ctx.businessId, f),
      include: INCLUDE,
      orderBy: [{ businessDate: "asc" }, { number: "asc" }],
      take: MAX_CSV,
    });
    const lines = [CSV_COLUMNS.map((c) => cell(c)).join(";")];
    for (const r of rows) {
      const j = entryJson(r);
      lines.push(
        [
          cell(j.number),
          cell(j.businessDate),
          cell(j.category),
          cell(j.description),
          cell(METHOD_LABEL[j.method as PayMethod] ?? j.method),
          cell(j.grossCOP, false),
          cell(j.taxCOP, false),
          cell(j.netCOP, false),
          cell(j.taxes.map((t) => t.name + " " + (t.rateBp / 100).toString().replace(".", ",") + " % " + (t.mode === "included" ? "incluido" : "adicional") + ": " + t.taxCOP).join(" | ")),
          cell(STATUS_LABEL[j.status]),
          cell(j.reversalOf?.number ?? null),
          cell(j.corrects?.number ?? null),
          cell(j.reason),
        ].join(";"),
      );
    }
    const stamp = this.today(ctx);
    const span = f.from || f.to ? "-" + (f.from ?? "inicio") + "_" + (f.to ?? stamp) : "";
    return { filename: "ingresos" + span + ".csv", body: "\uFEFF" + lines.join("\r\n") + "\r\n" };
  }

  /**
   * Totals of a period (default: this month in the business TZ) and the series for
   * the 6 charts of DISENO §9.3. A reversal subtracts on ITS OWN business day (the day
   * it was made); «asientos» counts recorded entries, not reversals.
   */
  async stats(ctx: BusinessContext, q: { from?: string; to?: string }) {
    const today = this.today(ctx);
    const from = q.from ?? monthStart(today);
    const to = q.to ?? (q.from ? today : monthEnd(today));
    if (!isRealDate(from) || !isRealDate(to) || from > to) throw new AppError(ERROR_CODES.VALIDATION, "El rango de fechas no es válido.");
    const days = Math.round((asDate(to).getTime() - asDate(from).getTime()) / DAY_MS) + 1;
    if (days > 3660) throw new AppError(ERROR_CODES.VALIDATION, "El rango máximo es de 10 años.");
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(from, -days);
    const monthFrom = monthStart(to);
    const prevMonthFrom = addMonths(to, -1);
    const sixFrom = addMonths(to, -5);
    const scanFrom = [prevFrom, prevMonthFrom, sixFrom].sort()[0]!;
    const scanTo = monthEnd(to) > to ? monthEnd(to) : to;

    const rows = await this.prisma.incomeEntry.findMany({
      where: { businessId: ctx.businessId, businessDate: { gte: asDate(scanFrom), lte: asDate(scanTo) } },
      select: {
        id: true,
        businessDate: true,
        category: true,
        method: true,
        grossCOP: true,
        taxCOP: true,
        netCOP: true,
        reversalOfId: true,
        reversedBy: { select: { id: true } },
        taxes: { select: { taxRateId: true, name: true, rateBp: true, mode: true, taxCOP: true } },
      },
    });
    const keyed = rows.map((r) => ({ ...r, key: dateKey(r.businessDate), gross: Number(r.grossCOP), tax: Number(r.taxCOP), net: Number(r.netCOP) }));
    const inRange = (a: string, b: string) => keyed.filter((r) => r.key >= a && r.key <= b);
    const sumOf = (list: typeof keyed): Sums => ({
      grossCOP: list.reduce((s, r) => s + r.gross, 0),
      taxCOP: list.reduce((s, r) => s + r.tax, 0),
      netCOP: list.reduce((s, r) => s + r.net, 0),
      count: list.filter((r) => !r.reversalOfId).length,
    });
    const period = inRange(from, to);

    const byDay: Array<{ date: string; netCOP: number }> = [];
    if (days <= 400) {
      const m = new Map<string, number>();
      for (const r of period) m.set(r.key, (m.get(r.key) ?? 0) + r.net);
      for (let d = from; d <= to; d = addDays(d, 1)) byDay.push({ date: d, netCOP: m.get(d) ?? 0 });
    }
    const group = <K extends string>(list: typeof keyed, key: (r: (typeof keyed)[number]) => K) => {
      const m = new Map<K, { grossCOP: number; taxCOP: number; netCOP: number }>();
      for (const r of list) {
        const k = key(r);
        const g = m.get(k) ?? { grossCOP: 0, taxCOP: 0, netCOP: 0 };
        g.grossCOP += r.gross;
        g.taxCOP += r.tax;
        g.netCOP += r.net;
        m.set(k, g);
      }
      return m;
    };
    const byCategory = [...group(period, (r) => r.category)]
      .map(([category, v]) => ({ category, ...v }))
      .filter((x) => x.grossCOP !== 0 || x.netCOP !== 0)
      .sort((a, b) => b.netCOP - a.netCOP || a.category.localeCompare(b.category, "es"));
    const methods = group(period, (r) => r.method as PayMethod);
    const byMethod = PAY_METHODS.map((method) => ({ method, ...(methods.get(method) ?? { grossCOP: 0, taxCOP: 0, netCOP: 0 }) }));
    const taxMap = new Map<string, { taxRateId: string | null; name: string; rateBp: number; mode: string; taxCOP: number }>();
    for (const r of period) {
      for (const t of r.taxes) {
        const k = [t.taxRateId ?? "", t.name, t.rateBp, t.mode].join("|");
        const g = taxMap.get(k) ?? { taxRateId: t.taxRateId, name: t.name, rateBp: t.rateBp, mode: t.mode, taxCOP: 0 };
        g.taxCOP += Number(t.taxCOP);
        taxMap.set(k, g);
      }
    }
    const byTax = [...taxMap.values()].filter((t) => t.taxCOP !== 0).sort((a, b) => b.taxCOP - a.taxCOP);
    const cumulative = (start: string) => {
      const end = monthEnd(start);
      const out: number[] = [];
      let acc = 0;
      const m = new Map<string, number>();
      for (const r of inRange(start, end)) m.set(r.key, (m.get(r.key) ?? 0) + r.net);
      for (let d = start; d <= end; d = addDays(d, 1)) {
        if (start === monthStart(today) && d > today) break;
        acc += m.get(d) ?? 0;
        out.push(acc);
      }
      return out;
    };
    const byMonth = [];
    for (let i = 5; i >= 0; i -= 1) {
      const s = addMonths(to, -i);
      byMonth.push({ month: s.slice(0, 7), ...sumOf(inRange(s, monthEnd(s))) });
    }
    const activeTaxRates = await this.prisma.taxRate.count({ where: { businessId: ctx.businessId, active: true } });
    return {
      from,
      to,
      today,
      totals: sumOf(period),
      previous: { from: prevFrom, to: prevTo, totals: sumOf(inRange(prevFrom, prevTo)) },
      byDay,
      byCategory,
      byMethod,
      byTax,
      monthCumulative: { month: monthFrom.slice(0, 7), current: cumulative(monthFrom), previousMonth: prevMonthFrom.slice(0, 7), previous: cumulative(prevMonthFrom) },
      byMonth,
      hasTaxRates: activeTaxRates > 0,
    };
  }

  // --- tax rates -------------------------------------------------------------

  private taxJson(t: { id: string; name: string; rateBp: number; mode: string; active: boolean; createdAt: Date }) {
    return { id: t.id, name: t.name, rateBp: t.rateBp, mode: t.mode as TaxMode, active: t.active, createdAt: t.createdAt };
  }

  async listTaxRates(ctx: BusinessContext) {
    const rows = await this.prisma.taxRate.findMany({
      where: { businessId: ctx.businessId },
      orderBy: [{ active: "desc" }, { name: "asc" }, { createdAt: "asc" }],
    });
    return rows.map((t) => this.taxJson(t));
  }

  private async assertNameFree(businessId: string, name: string, exceptId?: string) {
    const clash = await this.prisma.taxRate.findFirst({
      where: { businessId, active: true, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (clash) throw new AppError(ERROR_CODES.CONFLICT, "Ya tienes un impuesto activo con ese nombre.");
  }

  async createTaxRate(ctx: BusinessContext, dto: CreateTaxRateDto) {
    const name = clean(dto.name);
    if (!name) throw new AppError(ERROR_CODES.VALIDATION, "Ponle un nombre al impuesto.");
    await this.assertNameFree(ctx.businessId, name);
    const now = new Date();
    const t = await this.prisma.taxRate.create({
      data: { id: randomUUID(), businessId: ctx.businessId, name, rateBp: dto.rateBp, mode: dto.mode, active: true, createdAt: now, updatedAt: now },
    });
    return this.taxJson(t);
  }

  async updateTaxRate(ctx: BusinessContext, id: string, dto: UpdateTaxRateDto) {
    const t = await this.prisma.taxRate.findFirst({ where: { id, businessId: ctx.businessId } });
    if (!t) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const name = dto.name === undefined ? t.name : clean(dto.name);
    if (!name) throw new AppError(ERROR_CODES.VALIDATION, "Ponle un nombre al impuesto.");
    const active = dto.active ?? t.active;
    if (active) await this.assertNameFree(ctx.businessId, name, id);
    const u = await this.prisma.taxRate.update({ where: { id }, data: { name, active } });
    return this.taxJson(u);
  }
}
