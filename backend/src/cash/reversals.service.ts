import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { resolveLegacyVariantTargets, moveVariantStock } from "../shared/variant-stock";
import { AppError, ERROR_CODES, MESSAGES, type ErrorCode } from "../shared/errors";
import { assertSamePayload, IDEMPOTENCY_MISMATCH_MESSAGE, payloadHash } from "../shared/payload-hash";
import { asCop, copToJson, mulCop } from "../shared/money";
import { dateKey, occurredOnDate } from "../shared/clock";
import { resolveIdempotencyKey } from "../shared/idempotency";
import { loadObligations, moveCustomerBalances, planOrThrow, resolveTarget } from "../shared/debt-allocations";
import type { Obligation } from "../shared/allocation";
import {
  planPaymentReversal,
  planSaleVoid,
  ReversalPlanError,
  type AllocRow,
  type ReversalLine,
} from "../shared/reversal-plan";
import { afterCursor, NEWEST_FIRST, paged, pageProbe, type PageQuery } from "../shared/http/paging";
import type { BusinessContext } from "../identity/auth.types";
import { CashService } from "./cash.service";
import { businessDocPrefix, formatNumber, nextNumber } from "../shared/sequences";
import { copString, isoInZone } from "../shared/canonical";
import { collectAllocation, emitAllocationReceipt, emitReceipt, receiptRefs } from "../receipts/receipt-emit";
import { compensatesFor } from "../receipts/receipt-compensation";
import type { CorrectPaymentDto, ReverseDto } from "./reversals.dto";
import { asPayMethod, isPayMethod, type PayMethod } from "../shared/pay-methods";

type Tx = Prisma.TransactionClient;
type Blocker = "CLOSED_DAY" | "CONFIRM_OLD_REQUIRED" | "CASH_SESSION_REQUIRED";
// B3: Transferencia is kept as-is (it never touches expected Efectivo/Nequi).
type Method = PayMethod;

const BLOCKER_MESSAGE: Record<Blocker, string> = {
  CLOSED_DAY: MESSAGES.closedDayReversal,
  CONFIRM_OLD_REQUIRED: MESSAGES.confirmOldRequired,
  CASH_SESSION_REQUIRED: MESSAGES.cashSessionRequired,
};
/** Order of the error a real call answers when several blockers apply. */
const BLOCKER_ORDER: Blocker[] = ["CLOSED_DAY", "CONFIRM_OLD_REQUIRED", "CASH_SESSION_REQUIRED"];

const OLD_DAYS = 30;

type Snapshot = {
  customerId: string | null;
  debt: number | null;
  creditBalance: number | null;
  openBalances: Array<{ targetType: string; id: string; open: number }>;
  stock: Array<{ productId: string; stock: number }>;
  cash: { sessionId: string | null; expectedEfectivo: number | null; expectedNequi: number | null };
};

type Effects = {
  target: {
    type: "sale" | "customer_payment";
    id: string;
    customerId: string | null;
    amount: number;
    method: string | null;
    occurredOn: string;
  };
  cashMoves: Array<{ direction: "out"; kind: "reverso"; method: Method; amount: number; sessionId: string | null }>;
  stockMoves: Array<{ productId: string; delta: number; unitCost: number; reason: "anulacion" }>;
  allocations: Array<{
    kind: ReversalLine["kind"];
    targetType: string;
    saleId: string | null;
    initialDebtId: string | null;
    amount: number;
    originSourceType: string | null;
    originSourceId: string | null;
  }>;
  debtBefore: number | null;
  debtAfter: number | null;
  creditBefore: number | null;
  creditAfter: number | null;
  /** Money released from the target and re-imputed (FIFO / saldo a favor). */
  released: number;
  cashOut: number;
  /** Sale void only: value and margin of what was voided (stats on the reversal day). */
  voidedValue: number;
  voidedMargin: number;
};

type Prepared = {
  targetType: "sale" | "customer_payment";
  targetId: string;
  customerId: string | null;
  lines: ReversalLine[];
  debtDelta: bigint;
  creditDelta: bigint;
  cash: { amount: bigint; method: Method } | null;
  /** B5 (Jefecito Q1): layaway sale void refunds split by the original payments' methods. */
  cashParts?: Array<{ amount: bigint; method: Method }>;
  stock: Array<{ productId: string; variantId?: string | null; chosenTarget?: string | null; qty: number; unitCost: bigint }>;
  before: Snapshot;
  after: Snapshot;
  effects: Effects;
  warnings: string[];
  blockers: Blocker[];
  todaySessionId: string | null;
  today: Date;
  oldConfirmed: boolean;
  /** C07.1 — «corregir» dryRun only: what the replacement abono adds (caja in, its customer's debt). */
  replacementEffects?: ReplacementEffects;
};

type ReplacementEffects = {
  cashMove: { direction: "in"; kind: "debt_collect"; method: Method; amount: number; sessionId: string | null };
  debtBefore: number;
  debtAfter: number;
  creditBefore: number;
  creditAfter: number;
  /** Today's expected caja after the reverso AND the replacement (null without an open caja). */
  expectedEfectivoAfter: number | null;
  expectedNequiAfter: number | null;
};

function fail(code: ErrorCode, message: string): never {
  throw new AppError(code, message);
}

/** G2 / decision 14 — reasonText only with «otro» (5–280); trimmed. */
export function normalizeReason(dto: Pick<ReverseDto, "reasonCode" | "reasonText">): {
  reasonCode: ReverseDto["reasonCode"];
  reasonText: string | null;
} {
  if (!dto.reasonCode) fail(ERROR_CODES.VALIDATION, MESSAGES.reasonRequired);
  const text = dto.reasonText?.trim() ? dto.reasonText.trim() : null;
  if (text != null && (text.length < 5 || text.length > 280)) fail(ERROR_CODES.VALIDATION, MESSAGES.reasonTextRequired);
  if (dto.reasonCode === "otro" && text == null) fail(ERROR_CODES.VALIDATION, MESSAGES.reasonTextRequired);
  return { reasonCode: dto.reasonCode, reasonText: text };
}

function rowOf(r: {
  id: string;
  sourceType: string;
  sourceId: string;
  originSourceType: string | null;
  originSourceId: string | null;
  targetType: string;
  saleId: string | null;
  initialDebtId: string | null;
  amount: bigint;
  mode: string;
  createdAt: Date;
}): AllocRow {
  return { ...r, createdAt: r.createdAt.getTime() };
}

function n(v: bigint): number {
  return copToJson(v);
}

/**
 * C07 — anulaciones y reversos compensatorios (SPEC-C07 §4–§8). Owner only,
 * online only. Never UPDATE/DELETE of an original row: a reversal writes the
 * `reversals` row first (after the lock), then compensating cash moves,
 * stock moves, debt_allocations rows and the debt / saldo a favor caches.
 */
@Injectable()
export class ReversalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashService,
  ) {}

  voidSale(ctx: BusinessContext, saleId: string, dto: ReverseDto, key: string | undefined, dryRun: boolean) {
    return this.run(ctx, { targetType: "sale", targetId: saleId, dto, key, dryRun }, (tx, forUpdate, requestedAt) =>
      this.prepareSale(tx, ctx, saleId, dto, forUpdate, requestedAt),
    );
  }

  reversePayment(
    ctx: BusinessContext,
    customerId: string,
    paymentId: string,
    dto: ReverseDto,
    key: string | undefined,
    dryRun: boolean,
  ) {
    return this.run(ctx, { targetType: "customer_payment", targetId: paymentId, dto, key, dryRun }, (tx, forUpdate, requestedAt) =>
      this.preparePayment(tx, ctx, customerId, paymentId, dto, forUpdate, requestedAt),
    );
  }

  correctPayment(
    ctx: BusinessContext,
    customerId: string,
    paymentId: string,
    dto: CorrectPaymentDto,
    key: string | undefined,
    dryRun: boolean,
  ) {
    const r = dto.replacement;
    this.cash.assertPaymentInput(r);
    const replacementHash = this.cash.paymentHash(r.customerId, r);
    return this.run(
      ctx,
      {
        targetType: "customer_payment",
        targetId: paymentId,
        dto,
        key,
        dryRun,
        replacement: {
          dto: r,
          ...replacementHash,
          hashFields: {
            customerId: r.customerId,
            amount: String(r.amount),
            method: r.method,
            note: r.note ?? null,
            requestId: r.requestId,
            payment: replacementHash.hash,
          },
        },
      },
      async (tx, forUpdate, requestedAt) => {
        const p = await this.preparePayment(tx, ctx, customerId, paymentId, dto, forUpdate, requestedAt);
        const other = await tx.customer.findFirst({ where: { id: r.customerId, businessId: ctx.businessId }, select: { id: true } });
        if (!other) fail(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
        if (dryRun) {
          p.replacementEffects = await this.previewReplacement(tx, ctx, p, r, replacementHash.target, replacementHash.overflow);
        }
        return p;
      },
    );
  }

  private async run(
    ctx: BusinessContext,
    op: {
      targetType: "sale" | "customer_payment";
      targetId: string;
      dto: ReverseDto;
      key: string | undefined;
      dryRun: boolean;
      replacement?: {
        dto: CorrectPaymentDto["replacement"];
        target: ReturnType<CashService["paymentHash"]>["target"];
        overflow: "fifo" | "credit";
        hash: string;
        hashFields: Record<string, unknown>;
      };
    },
    prepare: (tx: Tx, forUpdate: boolean, requestedAt: Date) => Promise<Prepared>,
  ) {
    // C09-PR3.4 (C09-INV-01) — the business day (`p.today`, the replacement
    // abono's day) is the day the request ARRIVED, taken before the lock;
    // the post-lock `now` is only createdAt (BL-02).
    const requestedAt = new Date();
    const reason = normalizeReason(op.dto);
    if (op.dryRun) {
      // §8 dryRun: same validations, no writes, no sequence, the key is
      // neither read nor registered (T30). Effects = those of the real call.
      const p = await this.prisma.$transaction((tx) => prepare(tx, false, requestedAt));
      return {
        dryRun: true as const,
        targetType: p.targetType,
        targetId: p.targetId,
        reasonCode: reason.reasonCode,
        oldConfirmed: p.oldConfirmed,
        before: p.before,
        after: p.after,
        effects: p.effects,
        warnings: p.warnings,
        blockers: p.blockers,
        ...(op.replacement
          ? {
              replacementPreview: {
                customerId: op.replacement.dto.customerId,
                amount: op.replacement.dto.amount,
                method: op.replacement.dto.method,
                ...(p.replacementEffects ?? {}),
              },
            }
          : {}),
      };
    }
    const requestId = resolveIdempotencyKey(op.key, op.dto.requestId);
    if (op.replacement && op.replacement.dto.requestId.toLowerCase() === requestId.toLowerCase()) {
      // Decision 21 — the replacement abono carries a NEW requestId.
      fail(ERROR_CODES.VALIDATION, "El abono nuevo necesita su propio requestId.");
    }
    const hash = payloadHash({
      targetType: op.targetType,
      targetId: op.targetId,
      reasonCode: reason.reasonCode,
      reasonText: reason.reasonText,
      confirmOld: op.dto.confirmOld === true,
      // B4: legacy-line targets only when present, so older void hashes stay byte-identical.
      ...(op.dto.lines?.length
        ? {
            variantTargets: op.dto.lines
              .map((x) => [x.saleLineId.toLowerCase(), x.variantId.toLowerCase()])
              .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
          }
        : {}),
      ...(op.replacement ? { replacement: op.replacement.hashFields } : {}),
    });
    const existing = await this.prisma.reversal.findUnique({
      where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
    });
    if (existing) {
      assertSamePayload(existing.payloadHash, hash);
      return this.respond(ctx.businessId, existing);
    }
    let id: string;
    try {
      id = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.businessId}))`;
          const again = await tx.reversal.findUnique({
            where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
          });
          if (again) {
            assertSamePayload(again.payloadHash, hash);
            return again.id;
          }
          const p = await prepare(tx, true, requestedAt);
          const blocker = BLOCKER_ORDER.find((b) => p.blockers.includes(b));
          if (blocker) fail(blocker, BLOCKER_MESSAGE[blocker]);
          if (op.replacement) {
            const clash = await tx.customerPayment.findUnique({
              where: { businessId_requestId: { businessId: ctx.businessId, requestId: op.replacement.dto.requestId } },
              select: { id: true },
            });
            if (clash) fail(ERROR_CODES.IDEMPOTENCY_MISMATCH, IDEMPOTENCY_MISMATCH_MESSAGE);
          }
          const now = new Date();
          const reversalId = randomUUID();
          const replacementId = op.replacement ? randomUUID() : null;
          // C09 §3.1 — DC-R- from the per-business sequence (never reused, even after a wipe).
          const number = formatNumber(
            "reversal",
            await nextNumber(tx, ctx.businessId, "reversal"),
            await businessDocPrefix(tx, ctx.businessId),
          )!;
          // G5 — the reversals row is the first write after the lock: a retry
          // or a second reversal of the same target hits its unique indexes.
          await tx.reversal.create({
            data: {
              id: reversalId,
              businessId: ctx.businessId,
              number,
              targetType: p.targetType,
              targetId: p.targetId,
              reasonCode: reason.reasonCode,
              reasonText: reason.reasonText,
              oldConfirmed: p.oldConfirmed,
              requestedBy: ctx.userId,
              occurredOn: p.today,
              createdAt: now,
              requestId,
              payloadHash: hash,
              before: p.before as unknown as Prisma.InputJsonValue,
              after: {
                ...p.after,
                effects: p.effects,
                warnings: p.warnings,
                source: op.dto.source ?? "manual",
                ...(op.replacement
                  ? {
                      replacement: {
                        id: replacementId,
                        customerId: op.replacement.dto.customerId,
                        amount: op.replacement.dto.amount,
                        method: op.replacement.dto.method,
                        requestId: op.replacement.dto.requestId,
                      },
                    }
                  : {}),
              } as unknown as Prisma.InputJsonValue,
              replacementId,
            },
          });
          await this.applyEffects(tx, ctx, reversalId, number, p, now);
          // C09-PR3 — the reversal's distribution is read before the
          // replacement abono can touch the same customer's obligations.
          const allocationLines = p.customerId ? await collectAllocation(tx, ctx.businessId, p.customerId, reversalId) : [];
          if (op.replacement && replacementId) {
            await this.cash.createPaymentInTx(tx, ctx, op.replacement.dto.customerId, {
              id: replacementId,
              dto: op.replacement.dto,
              target: op.replacement.target,
              overflow: op.replacement.overflow,
              hash: op.replacement.hash,
              requestId: op.replacement.dto.requestId,
              now: new Date(now.getTime() + 1),
              requestedAt,
              occurredAt: requestedAt,
              replacesPaymentId: p.targetId,
            });
          }
          await this.emitReversalReceipts(tx, ctx, {
            reversalId,
            number,
            p,
            reasonCode: reason.reasonCode,
            replacementId,
            allocationLines,
            now,
          });
          return reversalId;
        },
        { timeout: 20000 },
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const byKey = await this.prisma.reversal.findUnique({
          where: { businessId_requestId: { businessId: ctx.businessId, requestId } },
        });
        if (byKey) {
          assertSamePayload(byKey.payloadHash, hash);
          return this.respond(ctx.businessId, byKey);
        }
        fail(ERROR_CODES.ALREADY_REVERSED, MESSAGES.alreadyReversed);
      }
      throw e;
    }
    const row = await this.prisma.reversal.findUniqueOrThrow({ where: { id } });
    return this.respond(ctx.businessId, row);
  }

  /**
   * C09-PR3 — `reversal` receipt (SPEC §2: original, motivo, efectos, antes y
   * después) + its allocation annex DC-R-…/D1. The reason goes as the
   * enumerated label only (no free text, WIRES J5). It does not set
   * prevReceiptId on the original: the original reads «anulado» by
   * derivation and is never edited (T9).
   */
  private async emitReversalReceipts(
    tx: Tx,
    ctx: BusinessContext,
    args: {
      reversalId: string;
      number: string;
      p: Prepared;
      reasonCode: string;
      replacementId: string | null;
      allocationLines: Awaited<ReturnType<typeof collectAllocation>>;
      now: Date;
    },
  ) {
    const { p, now } = args;
    const targetRow =
      p.targetType === "sale"
        ? await tx.sale.findUniqueOrThrow({ where: { id: p.targetId }, select: { number: true, docPrefix: true } })
        : await tx.customerPayment.findUniqueOrThrow({ where: { id: p.targetId }, select: { number: true, docPrefix: true } });
    const original = formatNumber(p.targetType === "sale" ? "sale" : "payment", targetRow.number, targetRow.docPrefix);
    const originalReceipt = await tx.receipt.findFirst({
      where: { businessId: ctx.businessId, sourceId: p.targetId, kind: p.targetType === "sale" ? "sale" : "payment" },
      select: { id: true },
    });
    const replacement = args.replacementId
      ? await tx.customerPayment.findUnique({ where: { id: args.replacementId }, select: { number: true, docPrefix: true } })
      : null;
    const customer = p.customerId
      ? await tx.customer.findFirstOrThrow({ where: { id: p.customerId, businessId: ctx.businessId }, select: { id: true, code: true, name: true } })
      : null;
    const business = await tx.business.findUniqueOrThrow({ where: { id: ctx.businessId }, select: { id: true, name: true } });
    const names = new Map(
      (await tx.product.findMany({ where: { businessId: ctx.businessId, id: { in: p.stock.map((x) => x.productId) } }, select: { id: true, name: true } })).map(
        (x) => [x.id, x.name],
      ),
    );
    const money = (n: number | null | undefined) => (n == null ? null : copString(BigInt(n)));
    const ref = await emitReceipt(tx, {
      businessId: ctx.businessId,
      customerId: p.customerId,
      kind: "reversal",
      sourceType: "reversal",
      sourceId: args.reversalId,
      number: args.number,
      createdAt: now,
      snapshot: {
        kind: "reversal",
        number: args.number,
        business: { id: business.id, name: business.name },
        createdAt: isoInZone(now, ctx.timezone),
        occurredOn: dateKey(p.today),
        customer: customer ? { id: customer.id, code: customer.code, name: customer.name } : null,
        internal: !customer,
        original: { type: p.targetType, id: p.targetId, number: original, receiptId: originalReceipt?.id ?? null },
        reasonCode: args.reasonCode,
        debtBefore: customer ? money(p.before.debt) : null,
        debtAfter: customer ? money(p.after.debt) : null,
        creditBefore: customer ? money(p.before.creditBalance) : null,
        creditAfter: customer ? money(p.after.creditBalance) : null,
        cashOut: p.cash ? { method: p.cash.method, amount: copString(p.cash.amount) } : null,
        stock: p.stock.map((x) => ({ productName: names.get(x.productId) ?? "", qty: x.qty })),
        replacementPaymentNumber: replacement ? formatNumber("payment", replacement.number, replacement.docPrefix) : null,
        // C09-PR5.2 (T01) — DC-I- this reversal compensated (frozen; survives the wipe).
        compensates: p.customerId ? await compensatesFor(tx, ctx.businessId, p.customerId, args.reversalId) : [],
      },
    });
    if (p.customerId) {
      await emitAllocationReceipt(tx, {
        businessId: ctx.businessId,
        customerId: p.customerId,
        groupId: args.reversalId,
        parent: ref,
        createdAt: now,
        timeZone: ctx.timezone,
        occurredOn: dateKey(p.today),
        lines: args.allocationLines,
      });
    }
  }

  private async applyEffects(tx: Tx, ctx: BusinessContext, reversalId: string, number: string, p: Prepared, now: Date) {
    const outs = p.cashParts && p.cashParts.length > 0 ? p.cashParts : p.cash ? [p.cash] : [];
    for (const out of outs) {
      await tx.cashMove.create({
        data: {
          id: randomUUID(),
          businessId: ctx.businessId,
          amount: out.amount,
          direction: "out",
          method: out.method,
          kind: "reverso",
          // G4 / I-R10 — always today's open caja, never «sin asignar».
          sessionId: p.todaySessionId,
          pendingForSessionId: null,
          refType: "reversal",
          refId: reversalId,
          note: `Reverso ${number}`,
          occurredOn: p.today,
          createdAt: now,
        },
      });
    }
    for (const s of p.stock) {
      await tx.$executeRaw`
        UPDATE products SET stock = stock + ${s.qty}, updated_at = NOW()
        WHERE id = ${s.productId}::uuid AND business_id = ${ctx.businessId}::uuid
      `;
      // B4: a variant line gives the units back to the same variant.
      // An archived variant is reactivated (or its active twin gets the units).
      const variantId = s.variantId ? await moveVariantStock(tx, ctx.businessId, s.variantId, s.qty, undefined, { reactivate: true }) : null;
      await tx.stockMove.create({
        data: {
          id: randomUUID(),
          businessId: ctx.businessId,
          productId: s.productId,
          variantId,
          delta: s.qty,
          reason: "anulacion",
          unitCost: s.unitCost,
          refType: "reversal",
          refId: reversalId,
          occurredOn: p.today,
          createdAt: now,
        },
      });
    }
    if (p.customerId && p.lines.length > 0) {
      // debt_allocations stays insert-only: new signed rows, never an update.
      await tx.debtAllocation.createMany({
        data: p.lines.map((l, i) => ({
          id: randomUUID(),
          businessId: ctx.businessId,
          customerId: p.customerId!,
          sourceType: "reversal" as const,
          sourceId: reversalId,
          targetType: l.targetType,
          saleId: l.targetType === "sale" ? l.id : null,
          initialDebtId: l.targetType === "initial_debt" ? l.id : null,
          amount: l.amount,
          mode: "reversal" as const,
          groupId: reversalId,
          createdAt: new Date(now.getTime() + i),
          createdBy: ctx.userId,
          originSourceType: (l.originSourceType ?? null) as Prisma.DebtAllocationCreateManyInput["originSourceType"],
          originSourceId: l.originSourceId,
        })),
      });
    }
    if (p.customerId) {
      await moveCustomerBalances(tx, ctx.businessId, p.customerId, { debt: p.debtDelta, credit: p.creditDelta });
    }
  }

  /** G4 / G4b — today's day, caja and the >30 days confirmation. */
  private async dayAndCaja(
    tx: Tx,
    ctx: BusinessContext,
    args: {
      originalOccurredOn: Date;
      cash: { amount: bigint; method: Method } | null;
      /** Split refund (layaway sale): expected cash per method after each part. */
      cashParts?: Array<{ amount: bigint; method: Method }>;
      confirmOld: boolean;
      forUpdate: boolean;
      requestedAt: Date;
    },
  ) {
    const today = occurredOnDate(ctx.timezone, args.requestedAt);
    const blockers: Blocker[] = [];
    const warnings: string[] = [];
    const rows = args.forUpdate
      ? ((await tx.$queryRaw`
          SELECT id, closed_at FROM cash_sessions
          WHERE business_id = ${ctx.businessId}::uuid AND local_date = ${dateKey(today)}::date FOR UPDATE
        `) as Array<{ id: string; closed_at: Date | null }>)
      : ((await tx.$queryRaw`
          SELECT id, closed_at FROM cash_sessions
          WHERE business_id = ${ctx.businessId}::uuid AND local_date = ${dateKey(today)}::date
        `) as Array<{ id: string; closed_at: Date | null }>);
    const todayRow = rows[0] ?? null;
    if (todayRow?.closed_at) blockers.push("CLOSED_DAY");
    const limit = new Date(today.getTime() - OLD_DAYS * 86_400_000);
    const old = args.originalOccurredOn.getTime() < limit.getTime();
    if (old && !args.confirmOld) blockers.push("CONFIRM_OLD_REQUIRED");
    const openToday = todayRow && !todayRow.closed_at ? todayRow.id : null;
    let cashBefore: Snapshot["cash"] = { sessionId: openToday, expectedEfectivo: null, expectedNequi: null };
    let cashAfter: Snapshot["cash"] = cashBefore;
    if (openToday) {
      const session = await tx.cashSession.findUniqueOrThrow({ where: { id: openToday } });
      const exp = await this.cash.expectedForSession(session, tx as unknown as PrismaService);
      const parts = args.cashParts ?? (args.cash ? [args.cash] : []);
      const outOf = (m: Method) => parts.filter((c) => c.method === m).reduce((a, c) => a + c.amount, 0n);
      const efAfter = exp.efectivo - outOf("Efectivo");
      const nqAfter = exp.nequi - outOf("Nequi");
      cashBefore = { sessionId: openToday, expectedEfectivo: n(exp.efectivo), expectedNequi: n(exp.nequi) };
      cashAfter = { sessionId: openToday, expectedEfectivo: n(efAfter), expectedNequi: n(nqAfter) };
      // Decision 10 — allowed with a warning; the cierre difference shows it.
      if (args.cash?.method === "Efectivo" && efAfter < 0n) warnings.push("EXPECTED_CASH_NEGATIVE");
    }
    if (args.cash && args.cash.amount > 0n && !openToday && !todayRow?.closed_at) blockers.push("CASH_SESSION_REQUIRED");
    return { today, blockers, warnings, todaySessionId: openToday, oldConfirmed: old && args.confirmOld, cashBefore, cashAfter };
  }

  private async assertNotReversed(tx: Tx, businessId: string, targetType: "sale" | "customer_payment", targetId: string) {
    const prior = await tx.reversal.findUnique({
      where: { businessId_targetType_targetId: { businessId, targetType, targetId } },
      select: { id: true },
    });
    if (prior) fail(ERROR_CODES.ALREADY_REVERSED, MESSAGES.alreadyReversed);
  }

  /**
   * C07.1 (C07-QA-01) — «corregir» dryRun: the replacement abono as C04 would
   * apply it right after the reverso (same customer → from the post-reverso
   * obligations and balances). Read only; mirrors `createPaymentInTx`.
   */
  private async previewReplacement(
    tx: Tx,
    ctx: BusinessContext,
    p: Prepared,
    r: CorrectPaymentDto["replacement"],
    target: ReturnType<CashService["paymentHash"]>["target"],
    overflow: "fifo" | "credit",
  ): Promise<ReplacementEffects> {
    const amount = asCop(r.amount);
    const same = r.customerId === p.customerId;
    const c = await tx.customer.findFirstOrThrow({ where: { id: r.customerId, businessId: ctx.businessId } });
    let obligations = await loadObligations(tx, ctx.businessId, r.customerId);
    let debt = c.debt;
    let credit = c.creditBalance;
    if (same) {
      obligations = obligations.map((o) => {
        const delta = p.lines
          .filter((l) => l.targetType === o.kind && l.id === o.id)
          .reduce((a, l) => a + l.amount, 0n);
        return delta === 0n ? o : { ...o, open: o.open - delta };
      });
      debt += p.debtDelta;
      credit += p.creditDelta;
    }
    const resolved = await resolveTarget(tx, ctx.businessId, r.customerId, target, obligations);
    const plan = planOrThrow({ amount, obligations: resolved.obligations, target: resolved.input, overflow, cap: debt });
    const method: Method = asPayMethod(r.method);
    const cash = p.after.cash;
    return {
      cashMove: { direction: "in", kind: "debt_collect", method, amount: n(amount), sessionId: p.todaySessionId },
      debtBefore: n(debt),
      debtAfter: n(debt - plan.toObligations),
      creditBefore: n(credit),
      creditAfter: n(credit + plan.toCredit),
      expectedEfectivoAfter:
        cash.expectedEfectivo == null ? null : cash.expectedEfectivo + (method === "Efectivo" ? n(amount) : 0),
      expectedNequiAfter: cash.expectedNequi == null ? null : cash.expectedNequi + (method === "Nequi" ? n(amount) : 0),
    };
  }

  private async customerState(tx: Tx, businessId: string, customerId: string) {
    const [customer, rows, obligations] = await Promise.all([
      tx.customer.findFirstOrThrow({ where: { id: customerId, businessId } }),
      tx.debtAllocation.findMany({ where: { businessId, customerId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      loadObligations(tx, businessId, customerId),
    ]);
    return { customer, rows: rows.map(rowOf), obligations };
  }

  private balances(obligations: Obligation[], lines: ReversalLine[]) {
    const touched = new Set(lines.filter((l) => l.targetType !== "credit").map((l) => `${l.targetType}:${l.id}`));
    const before = obligations
      .filter((o) => touched.has(`${o.kind}:${o.id}`))
      .map((o) => ({ targetType: o.kind as string, id: o.id, open: n(o.open) }));
    const after = before.map((b) => {
      const delta = lines
        .filter((l) => l.targetType === b.targetType && l.id === b.id)
        .reduce((a, l) => a + l.amount, 0n);
      return { ...b, open: n(BigInt(b.open) - delta) };
    });
    return { before, after };
  }

  private allocJson(lines: ReversalLine[]): Effects["allocations"] {
    return lines.map((l) => ({
      kind: l.kind,
      targetType: l.targetType,
      saleId: l.targetType === "sale" ? l.id : null,
      initialDebtId: l.targetType === "initial_debt" ? l.id : null,
      amount: n(l.amount),
      originSourceType: l.originSourceType,
      originSourceId: l.originSourceId,
    }));
  }

  /** §5.1 — void what is left of a sale (I-R11). */
  private async prepareSale(tx: Tx, ctx: BusinessContext, saleId: string, dto: ReverseDto, forUpdate: boolean, requestedAt: Date): Promise<Prepared> {
    const sale = await tx.sale.findFirst({
      where: { id: saleId, businessId: ctx.businessId },
      include: { lines: true, returns: { include: { lines: true } } },
    });
    if (!sale) fail(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    await this.assertNotReversed(tx, ctx.businessId, "sale", saleId);

    const returned = new Map<string, number>();
    let refunded = 0n;
    for (const r of sale.returns) {
      refunded += r.refundAmount;
      for (const rl of r.lines) returned.set(rl.saleLineId, (returned.get(rl.saleLineId) ?? 0) + rl.qty);
    }
    let remainingValue = 0n;
    let voidedMargin = 0n;
    const perProduct = new Map<string, { qty: number; unitCost: bigint }>();
    const stockItems: Prepared["stock"] = [];
    for (const l of sale.lines) {
      const rem = l.qty - (returned.get(l.id) ?? 0);
      if (rem <= 0) continue;
      remainingValue += mulCop(l.unitPrice, rem);
      voidedMargin += mulCop(l.unitPrice - l.unitCost, rem);
      const chosenTarget = l.variantId ? null : (dto.lines?.find((x) => x.saleLineId === l.id)?.variantId ?? null);
      stockItems.push({ productId: l.productId, variantId: l.variantId, chosenTarget, qty: rem, unitCost: l.unitCost });
      const cur = perProduct.get(l.productId) ?? { qty: 0, unitCost: l.unitCost };
      cur.qty += rem;
      perProduct.set(l.productId, cur);
    }

    await resolveLegacyVariantTargets(tx, ctx.businessId, stockItems);

    const state = sale.customerId ? await this.customerState(tx, ctx.businessId, sale.customerId) : null;
    let plan: ReturnType<typeof planSaleVoid>;
    try {
      plan = planSaleVoid({
        saleId,
        hasCustomer: !!sale.customerId,
        remainingValue,
        cashNet: sale.amountReceived - refunded,
        rows: state?.rows ?? [],
        obligations: state?.obligations ?? [],
        ownReturnIds: new Set(sale.returns.map((r) => r.id)),
      });
    } catch (e) {
      if (e instanceof ReversalPlanError) fail(ERROR_CODES.NOTHING_TO_VOID, e.message);
      throw e;
    }
    const method: Method | null = isPayMethod(sale.method) ? sale.method : null;
    let cash = plan.cashOut > 0n ? { amount: plan.cashOut, method: method ?? "Efectivo" } : null;
    // B5 (Jefecito Q1) — a delivered apartado's sale: each method gets back exactly
    // the net it brought in (abonos − refunds by method). If earlier returns already
    // refunded part (with the sale's method), only what is left goes out, taken from
    // the sale's method first and then the others, never more than each method's net.
    let cashParts: Array<{ amount: bigint; method: Method }> | undefined;
    const layaway = cash
      ? await tx.layaway.findFirst({ where: { businessId: ctx.businessId, saleId }, select: { id: true } })
      : null;
    if (cash && layaway) {
      const pays = await tx.layawayPayment.findMany({ where: { businessId: ctx.businessId, layawayId: layaway.id } });
      const order: Method[] = ["Efectivo", "Nequi", "Transferencia"];
      const net = new Map<Method, bigint>();
      for (const p of pays) {
        if (!p.method || !isPayMethod(p.method)) continue;
        const m = asPayMethod(p.method);
        net.set(m, (net.get(m) ?? 0n) + (p.kind === "refund" ? -p.amount : p.amount));
      }
      for (const r of sale.returns) {
        if (r.refundAmount <= 0n || !r.method || !isPayMethod(r.method)) continue;
        const m = asPayMethod(r.method);
        net.set(m, (net.get(m) ?? 0n) - r.refundAmount);
      }
      const total = order.reduce((a, m) => a + ((net.get(m) ?? 0n) > 0n ? net.get(m)! : 0n), 0n);
      if (total === plan.cashOut) {
        cashParts = order.filter((m) => (net.get(m) ?? 0n) > 0n).map((m) => ({ method: m, amount: net.get(m)! }));
      } else if (total > plan.cashOut) {
        let left = plan.cashOut;
        cashParts = [];
        const pref = [cash.method, ...order.filter((m) => m !== cash!.method)];
        for (const m of pref) {
          const avail = net.get(m) ?? 0n;
          if (left <= 0n || avail <= 0n) continue;
          const take = avail < left ? avail : left;
          cashParts.push({ method: m, amount: take });
          left -= take;
        }
      }
      if (cashParts && cashParts.length > 0) cash = { amount: plan.cashOut, method: cashParts[0]!.method };
    }
    const day = await this.dayAndCaja(tx, ctx, {
      originalOccurredOn: sale.occurredOn,
      cash,
      cashParts,
      confirmOld: dto.confirmOld === true,
      forUpdate,
      requestedAt,
    });

    const products = perProduct.size
      ? await tx.product.findMany({ where: { id: { in: [...perProduct.keys()] }, businessId: ctx.businessId }, select: { id: true, stock: true } })
      : [];
    const stockBefore = products.map((p) => ({ productId: p.id, stock: p.stock })).sort((a, b) => (a.productId < b.productId ? -1 : 1));
    const stockAfter = stockBefore.map((s) => ({ productId: s.productId, stock: s.stock + (perProduct.get(s.productId)?.qty ?? 0) }));
    const bal = this.balances(state?.obligations ?? [], plan.lines);
    const c = state?.customer ?? null;
    const before: Snapshot = {
      customerId: sale.customerId,
      debt: c ? n(c.debt) : null,
      creditBalance: c ? n(c.creditBalance) : null,
      openBalances: bal.before,
      stock: stockBefore,
      cash: day.cashBefore,
    };
    const after: Snapshot = {
      customerId: sale.customerId,
      debt: c ? n(c.debt + plan.debtDelta) : null,
      creditBalance: c ? n(c.creditBalance + plan.creditDelta) : null,
      openBalances: bal.after,
      stock: stockAfter,
      cash: day.cashAfter,
    };
    return {
      targetType: "sale",
      targetId: saleId,
      customerId: sale.customerId,
      lines: plan.lines,
      debtDelta: plan.debtDelta,
      creditDelta: plan.creditDelta,
      cash,
      ...(cashParts ? { cashParts } : {}),
      stock: stockItems,
      before,
      after,
      effects: {
        target: {
          type: "sale",
          id: saleId,
          customerId: sale.customerId,
          amount: n(sale.saleTotal),
          method: sale.method,
          occurredOn: dateKey(sale.occurredOn),
        },
        cashMoves: cashParts
          ? cashParts.map((c) => ({ direction: "out" as const, kind: "reverso" as const, method: c.method, amount: n(c.amount), sessionId: day.todaySessionId }))
          : cash
            ? [{ direction: "out", kind: "reverso", method: cash.method, amount: n(cash.amount), sessionId: day.todaySessionId }]
            : [],
        stockMoves: stockItems.map((s) => ({ productId: s.productId, delta: s.qty, unitCost: n(s.unitCost), reason: "anulacion" as const })),
        allocations: this.allocJson(plan.lines),
        debtBefore: before.debt,
        debtAfter: after.debt,
        creditBefore: before.creditBalance,
        creditAfter: after.creditBalance,
        released: n(plan.released),
        cashOut: n(plan.cashOut),
        voidedValue: n(remainingValue),
        voidedMargin: n(voidedMargin),
      },
      warnings: day.warnings,
      blockers: day.blockers,
      todaySessionId: day.todaySessionId,
      today: day.today,
      oldConfirmed: day.oldConfirmed,
    };
  }

  /** §5.2 — reverse an abono. */
  private async preparePayment(
    tx: Tx,
    ctx: BusinessContext,
    customerId: string,
    paymentId: string,
    dto: ReverseDto,
    forUpdate: boolean,
    requestedAt: Date,
  ): Promise<Prepared> {
    const payment = await tx.customerPayment.findFirst({
      where: { id: paymentId, customerId, businessId: ctx.businessId },
    });
    if (!payment) fail(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    await this.assertNotReversed(tx, ctx.businessId, "customer_payment", paymentId);
    const state = await this.customerState(tx, ctx.businessId, customerId);
    let plan: ReturnType<typeof planPaymentReversal>;
    try {
      plan = planPaymentReversal({
        paymentId,
        rows: state.rows,
        obligations: state.obligations,
        creditBalance: state.customer.creditBalance,
      });
    } catch (e) {
      if (e instanceof ReversalPlanError) fail(ERROR_CODES.CREDIT_ALREADY_REFUNDED, e.message);
      throw e;
    }
    const method: Method = asPayMethod(payment.method);
    const cash = { amount: payment.amount, method };
    const day = await this.dayAndCaja(tx, ctx, {
      originalOccurredOn: payment.occurredOn,
      cash,
      confirmOld: dto.confirmOld === true,
      forUpdate,
      requestedAt,
    });
    const bal = this.balances(state.obligations, plan.lines);
    const c = state.customer;
    const before: Snapshot = {
      customerId,
      debt: n(c.debt),
      creditBalance: n(c.creditBalance),
      openBalances: bal.before,
      stock: [],
      cash: day.cashBefore,
    };
    const after: Snapshot = {
      customerId,
      debt: n(c.debt + plan.debtDelta),
      creditBalance: n(c.creditBalance + plan.creditDelta),
      openBalances: bal.after,
      stock: [],
      cash: day.cashAfter,
    };
    const released = plan.lines.filter((l) => l.amount < 0n && l.kind !== "unapply").reduce((a, l) => a - l.amount, 0n);
    return {
      targetType: "customer_payment",
      targetId: paymentId,
      customerId,
      lines: plan.lines,
      debtDelta: plan.debtDelta,
      creditDelta: plan.creditDelta,
      cash,
      stock: [],
      before,
      after,
      effects: {
        target: {
          type: "customer_payment",
          id: paymentId,
          customerId,
          amount: n(payment.amount),
          method: payment.method,
          occurredOn: dateKey(payment.occurredOn),
        },
        cashMoves: [{ direction: "out", kind: "reverso", method, amount: n(payment.amount), sessionId: day.todaySessionId }],
        stockMoves: [],
        allocations: this.allocJson(plan.lines),
        debtBefore: before.debt,
        debtAfter: after.debt,
        creditBefore: before.creditBalance,
        creditAfter: after.creditBalance,
        released: n(released),
        cashOut: n(payment.amount),
        voidedValue: 0,
        voidedMargin: 0,
      },
      warnings: day.warnings,
      blockers: day.blockers,
      todaySessionId: day.todaySessionId,
      today: day.today,
      oldConfirmed: day.oldConfirmed,
    };
  }

  private summaryJson(r: {
    id: string;
    number: string;
    targetType: string;
    targetId: string;
    reasonCode: string;
    reasonText: string | null;
    oldConfirmed: boolean;
    requestedBy: string;
    occurredOn: Date;
    createdAt: Date;
    replacementId: string | null;
  }) {
    return {
      id: r.id,
      number: r.number,
      targetType: r.targetType,
      targetId: r.targetId,
      reasonCode: r.reasonCode,
      reasonText: r.reasonText,
      oldConfirmed: r.oldConfirmed,
      requestedBy: r.requestedBy,
      occurredOn: dateKey(r.occurredOn),
      createdAt: r.createdAt,
      replacementId: r.replacementId,
    };
  }

  /** 201 body (also the idempotent replay): Reversal + effects + warnings. */
  private async respond(businessId: string, row: Prisma.ReversalGetPayload<object>) {
    const after = (row.after ?? {}) as Record<string, unknown>;
    const { effects, warnings, source, replacement: _replacement, ...afterSnap } = after;
    const replacementPayment = row.replacementId
      ? await this.prisma.customerPayment.findFirst({ where: { id: row.replacementId, businessId } })
      : null;
    return {
      ...this.summaryJson(row),
      source: source ?? "manual",
      before: row.before,
      after: afterSnap,
      effects,
      warnings: warnings ?? [],
      receipts: await receiptRefs(this.prisma, businessId, row.id),
      ...(replacementPayment ? { replacementPayment: await this.cash.paymentWithAllocations(replacementPayment) } : {}),
    };
  }

  async list(ctx: BusinessContext, from?: string, to?: string, page: PageQuery = {}) {
    const where: Prisma.ReversalWhereInput = { businessId: ctx.businessId };
    if (from || to) {
      where.occurredOn = {
        ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
        ...(to ? { lte: new Date(`${to}T00:00:00.000Z`) } : {}),
      };
    }
    const after = await afterCursor(page.cursor, (id) =>
      this.prisma.reversal.findFirst({ where: { id, businessId: ctx.businessId }, select: { id: true, createdAt: true } }),
    );
    const rows = await this.prisma.reversal.findMany({
      where: after ? { AND: [where, after] } : where,
      orderBy: NEWEST_FIRST,
      take: pageProbe(page.limit),
    });
    return paged(rows, page.limit, (r) => {
      const eff = ((r.after as Record<string, unknown>)?.effects ?? {}) as Partial<Effects>;
      return { ...this.summaryJson(r), amount: eff.target?.amount ?? null, cashOut: eff.cashOut ?? 0, method: eff.target?.method ?? null };
    });
  }

  /** §6 — data of the reversal voucher (template in C09). */
  async get(ctx: BusinessContext, id: string) {
    const r = await this.prisma.reversal.findFirst({ where: { id, businessId: ctx.businessId } });
    if (!r) fail(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const body = await this.respond(ctx.businessId, r);
    const eff = (body.effects ?? {}) as Partial<Effects>;
    const voucher = {
      kind: "reversal" as const,
      number: r.number,
      original: { type: r.targetType, id: r.targetId, amount: eff.target?.amount ?? null, method: eff.target?.method ?? null, occurredOn: eff.target?.occurredOn ?? null },
      createdAt: r.createdAt,
      occurredOn: dateKey(r.occurredOn),
      requestedBy: r.requestedBy,
      reasonCode: r.reasonCode,
      reasonText: r.reasonText,
      cashOut: eff.cashOut ?? 0,
      method: eff.cashMoves?.[0]?.method ?? null,
      cashSessionId: eff.cashMoves?.[0]?.sessionId ?? null,
      debtBefore: eff.debtBefore ?? null,
      debtAfter: eff.debtAfter ?? null,
      creditBefore: eff.creditBefore ?? null,
      creditAfter: eff.creditAfter ?? null,
      allocations: eff.allocations ?? [],
      stock: eff.stockMoves ?? [],
    };
    const contentHash = createHash("sha256").update(JSON.stringify(voucher)).digest("hex");
    return { ...body, voucher: { ...voucher, contentHash } };
  }
}
