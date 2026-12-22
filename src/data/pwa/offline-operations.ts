import type { RemoteClientEventInput } from "@/data/http/repository";
import { formatCop } from "@/domain/money";
import { listUnresolvedFinancialOps, unresolvedTotals } from "./unresolved-financial";
import { deriveRequestId } from "@/domain/requestId";
import { ApiError, NetworkError } from "@/data/errors";
import { isPermanentDebtRejection, isSuppressedLocalEffect } from "./pending-debt";
import { cleanupOutboxLocalEffect } from "@/data/local/outbox-cleanup";
import { isFinancialOp } from "@/data/local/outbox-money";
import { getPwaApi } from "@/data/pwa/api";
import { getPwaAuthSession } from "@/data/http/session";
import { getLocalDb, type DulceCalleLocalDB } from "@/data/local/db";
import { getOutboxStore, getOutboxSyncEngine, ConnectivityMonitor } from "@/data/local/outbox";
import { newEntityId, assertUuid } from "@/data/local/ids";
import type { LocalCashMove, LocalCashSession, LocalExpense } from "@/data/local/types";
import type { RemoteExpense, RemoteStockMove, RemoteToday } from "@/data/http/mappers";
import type { DayCashSummary } from "@/store/cashStore";
import { addCop, subCop } from "@/domain/money";


/** C01.3 — POST /v1/audit/client-events body: DTO fields only. */
export function clientEventRecordBody(payload: unknown): RemoteClientEventInput {
  const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const body: RemoteClientEventInput = {
    operationId: String(raw.operationId ?? ""),
    entity: String(raw.entity ?? ""),
    operation: String(raw.operation ?? ""),
    kind: raw.kind as RemoteClientEventInput["kind"],
  };
  if (typeof raw.requestId === "string") body.requestId = raw.requestId;
  if (typeof raw.amount === "number") body.amount = raw.amount;
  if (typeof raw.customerId === "string") body.customerId = raw.customerId;
  if (typeof raw.rejectionCode === "string") body.rejectionCode = raw.rejectionCode;
  if (typeof raw.lastError === "string") body.lastError = raw.lastError;
  if (typeof raw.replacedBy === "string") body.replacedBy = raw.replacedBy;
  if (typeof raw.deviceCreatedAt === "string") body.deviceCreatedAt = raw.deviceCreatedAt;
  return body;
}

function businessId(): string {
  const id = getPwaAuthSession().businessId;
  if (!id) throw new Error("Selecciona un negocio.");
  assertUuid(id, "businessId");
  return id;
}

export function todayLocal(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/**
 * Deterministic Idempotency-Key for "open today's caja" (one per business
 * and Bogotá day, via deriveRequestId). A double tap, an online timeout that
 * falls back offline, or a second offline open all carry the same key, so
 * the server creates exactly one session when the outbox syncs.
 */
export function cashOpenRequestId(business: string, localDate: string): Promise<string> {
  return deriveRequestId(business, `cash-open:${localDate}`);
}

export function todayCashOpenRequestId(): Promise<string> {
  return cashOpenRequestId(businessId(), todayLocal());
}

export function clean(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function assertNonNegativeMoney(value: number, message: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(message);
}

function assertPositiveMoney(value: number, message: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(message);
}

export async function openDependency(db: DulceCalleLocalDB, business: string): Promise<string[]> {
  const session = await db.cashSessions
    .where("[businessId+localDate]")
    .equals([business, todayLocal()])
    .first();
  if (!session || session.closedAt) return [];
  const item = await getOutboxStore().get(business, session.id);
  return item?.entity === "cashSession" && item.operation === "open"
    ? [item.operationId]
    : [];
}

function expectedLocal(session: LocalCashSession, moves: LocalCashMove[]) {
  let efectivo = addCop(session.openingFloat, session.carriedEfectivo ?? 0);
  const efectivoKnown = session.openingFloatKnown !== false;
  let nequi = 0;
  for (const move of moves) {
    const delta = move.direction === "in" ? move.amount : -move.amount;
    // B3: only Efectivo is caja; Nequi has its own bucket; Transferencia is in neither.
    if (move.method === "Efectivo") efectivo = addCop(efectivo, delta);
    else if (move.method === "Nequi") nequi = addCop(nequi, delta);
  }
  return { efectivo, efectivoKnown, nequi, total: efectivoKnown ? addCop(efectivo, nequi) : null };
}

function mapLocalExpenses(rows: LocalExpense[]): RemoteExpense[] {
  return rows.map((row) => ({
    id: row.id,
    amount: row.amount,
    category: row.category,
    method: row.method,
    note: row.note,
    occurredOn: row.occurredOn,
    createdAt: row.createdAt,
  }));
}

export async function getLocalCashSnapshot(): Promise<{
  summary: DayCashSummary;
  expenses: RemoteExpense[];
}> {
  const business = businessId();
  const db = getLocalDb();
  const date = todayLocal();
  const session = await db.cashSessions
    .where("[businessId+localDate]")
    .equals([business, date])
    .first();
  const openRows = (await db.cashSessions.where("businessId").equals(business).toArray())
    .filter((row) => row.closedAt == null);
  const pendingRows = openRows.filter((row) => row.localDate < date || openRows.length > 1);
  const moves = (await db.cashMoves.where("businessId").equals(business).toArray())
    .filter((row) => row.occurredOn === date)
    .sort((a, b) => a.createdAt - b.createdAt);
  const expenses = mapLocalExpenses(
    (await db.expenses.where("businessId").equals(business).toArray())
      .sort((a, b) => b.createdAt - a.createdAt),
  );
  const base =
    session ??
    ({
      id: newEntityId(),
      businessId: business,
      localDate: date,
      openedAt: Date.now(),
      closedAt: null,
      openingFloat: 0,
      openingFloatKnown: false,
      openedAutomatically: false,
      closingCount: null,
      expectedEfectivo: null,
      expectedNequi: null,
      difference: null,
      note: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } satisfies LocalCashSession);
  const expected = expectedLocal(base, moves);
  const entradas = moves
    .filter((move) => move.direction === "in")
    .reduce((total, move) => addCop(total, move.amount), 0);
  const salidas = moves
    .filter((move) => move.direction === "out")
    .reduce((total, move) => addCop(total, move.amount), 0);
  return {
    summary: {
      localDate: date,
      session: session
        ? {
            id: session.id,
            localDate: session.localDate,
            openedAt: session.openedAt,
            closedAt: session.closedAt,
            openingFloat: session.openingFloat,
            openingFloatKnown: session.openingFloatKnown !== false,
            openedAutomatically: session.openedAutomatically ?? false,
            carriedEfectivo: session.carriedEfectivo ?? 0,
            closingCount: session.closingCount,
            expectedEfectivo: session.expectedEfectivo,
            expectedNequi: session.expectedNequi,
            difference: session.difference,
          }
        : null,
      expected: {
        efectivo: expected.efectivoKnown ? expected.efectivo : null,
        nequi: expected.nequi,
        total: expected.total,
      },
      closed: session?.closedAt != null,
      pendingCount: pendingRows.length,
      pendingSessions: pendingRows.map((row) => ({
        id: row.id,
        localDate: row.localDate,
        openedAt: row.openedAt,
        openingFloat: row.openingFloat,
        openingFloatKnown: row.openingFloatKnown !== false,
        carriedEfectivo: row.carriedEfectivo ?? 0,
      })),
      needsReviewCount: 0,
      conflict: false,
      // If offline sales/moves already exist without a local session, let sync
      // create today's session atomically on the server instead of opening a
      // second local session that could race that automatic opening.
      canOpen: openRows.length === 0 && session?.closedAt == null && moves.length === 0,
      moves: moves.map((move) => ({
        id: move.id,
        amount: move.amount,
        direction: move.direction,
        method: move.method,
        kind: move.kind,
        refType: move.refType,
        refId: move.refId,
        occurredOn: move.occurredOn,
        createdAt: move.createdAt,
      })),
      counted: session?.closingCount ?? null,
      difference: session?.difference ?? null,
      entradas,
      salidas,
    },
    expenses,
  };
}

export async function ensureOpenDayEditable(business: string) {
  const session = await getLocalDb().cashSessions
    .where("[businessId+localDate]")
    .equals([business, todayLocal()])
    .first();
  if (session?.closedAt) throw new Error("La caja de hoy ya está cerrada.");
}

export type OfflineOperationResult<T> =
  | { mode: "online"; value: T }
  | { mode: "offline"; id: string };

export async function openCashWithOfflineFallback(
  openingFloat: number | undefined,
  requestId: string,
): Promise<OfflineOperationResult<Awaited<ReturnType<ReturnType<typeof getPwaApi>["cash"]["open"]>>>> {
  if (openingFloat != null) assertNonNegativeMoney(openingFloat, "El monto no puede ser negativo.");
  try {
    const value = await getPwaApi().cash.open(openingFloat, requestId);
    const business = businessId();
    const now = Date.now();
    await getLocalDb().cashSessions.put({
      id: value.id,
      businessId: business,
      localDate: value.localDate,
      openedAt: value.openedAt,
      closedAt: value.closedAt,
      openingFloat: value.openingFloat,
      openingFloatKnown: value.openingFloatKnown,
      openedAutomatically: value.openedAutomatically,
      closingCount: value.closingCount,
      expectedEfectivo: value.expectedEfectivo,
      expectedNequi: value.expectedNequi,
      difference: value.difference,
      note: null,
      createdAt: now,
      updatedAt: now,
      requestId,
    });
    return { mode: "online", value };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    const business = businessId();
    const db = getLocalDb();
    const now = Date.now();
    const date = todayLocal();
    const id = await db.transaction("rw", [db.cashSessions, db.outbox], async () => {
      const rows = await db.cashSessions.where("businessId").equals(business).toArray();
      const existing = rows.find((row) => row.localDate === date);
      if (existing) {
        if (existing.closedAt) throw new Error("La caja de hoy ya está cerrada.");
        return existing.id;
      }
      const olderOpen = rows.find((row) => row.closedAt == null && row.localDate < date);
      if (olderOpen) throw new Error("Tienes una caja anterior pendiente de gestionar.");
      const previous = rows
        .filter((row) => row.closedAt != null && row.localDate < date)
        .sort((a, b) => b.localDate.localeCompare(a.localDate))[0];
      let derivedFloat = 0;
      let derivedCarry = 0;
      let derivedKnown = false;
      if (previous?.closeMode === "counted" && previous.closingCount != null) {
        derivedFloat = previous.closingCount;
        derivedKnown = true;
      } else if (
        previous?.closeMode === "assumed" &&
        previous.openingFloatKnown !== false &&
        previous.expectedEfectivo != null
      ) {
        // An assumed close is calculated continuity, not a physical float.
        derivedCarry = previous.expectedEfectivo;
        derivedKnown = true;
      } else if (previous && previous.closeMode == null && previous.closingCount != null) {
        // Legacy sessions without closeMode still carry a real closing count.
        derivedFloat = previous.closingCount;
        derivedKnown = true;
      }
      const sessionId = newEntityId();
      const opening = openingFloat ?? derivedFloat;
      const openingKnown = openingFloat != null ? true : derivedKnown;
      const carriedEfectivo = openingFloat != null ? 0 : derivedCarry;
      await db.cashSessions.put({
        id: sessionId,
        businessId: business,
        localDate: date,
        openedAt: now,
        closedAt: null,
        openingFloat: opening,
        openingFloatKnown: openingKnown,
        carriedEfectivo,
        openedAutomatically: false,
        closingCount: null,
        expectedEfectivo: null,
        expectedNequi: null,
        difference: null,
        note: null,
        createdAt: now,
        updatedAt: now,
        requestId,
      });
      await getOutboxStore().enqueue({
        operationId: sessionId,
        businessId: business,
        entity: "cashSession",
        operation: "open",
        requestId,
        payload: openingFloat == null ? {} : { openingFloat },
        dependsOn: [],
        localCreatedAt: now,
      });
      return sessionId;
    });
    return { mode: "offline", id };
  }
}

/** C01 — the close was stopped because rejected money operations are unresolved. */
export class UnresolvedCloseError extends Error {
  constructor(
    public readonly count: number,
    public readonly amount: number,
  ) {
    super(
      count === 1
        ? `Hay 1 operación de dinero rechazada sin resolver (${formatCop(amount)}). Resuélvela o cierra igual.`
        : `Hay ${count} operaciones de dinero rechazadas sin resolver (${formatCop(amount)}). Resuélvelas o cierra igual.`,
    );
    this.name = "UnresolvedCloseError";
  }
}

export async function closeCashWithOfflineFallback(
  sessionId: string,
  countedEfectivo: number,
  requestId: string,
  opts: { closeAnyway?: boolean } = {},
): Promise<OfflineOperationResult<Awaited<ReturnType<ReturnType<typeof getPwaApi>["cash"]["close"]>>>> {
  assertNonNegativeMoney(countedEfectivo, "Revisa el monto contado.");
  const business = businessId();
  // C01 — pending money ops only warn (UI). Rejected ones need an explicit
  // «Cerrar igual», and the close then carries a traceable mark.
  const totals = unresolvedTotals(await listUnresolvedFinancialOps(business));
  if (totals.rejectedCount > 0 && !opts.closeAnyway) {
    throw new UnresolvedCloseError(totals.rejectedCount, totals.rejectedAmount);
  }
  const mark = totals.rejectedCount > 0 ? { count: totals.rejectedCount, amount: totals.rejectedAmount } : undefined;
  // D5 — An offline-opened session is known to the server under a different
  // id once its open operation syncs (operationId === local session id).
  // Resolve it for online calls; when the open is still unsynced, queue the
  // close offline with its dependency instead of hitting a guaranteed 404.
  const openOp = await getOutboxStore().get(business, sessionId);
  const openSynced =
    openOp?.entity === "cashSession" && openOp.operation === "open"
      ? openOp.status === "synced" && openOp.remoteId
        ? openOp.remoteId
        : false
      : null;
  if (openSynced === false) {
    return closeCashOffline(business, sessionId, countedEfectivo, requestId, mark);
  }
  try {
    const value = await getPwaApi().cash.close(openSynced ?? sessionId, countedEfectivo, requestId, ...(mark ? [mark] : []));
    const local = await getLocalDb().cashSessions.get(sessionId);
    // D8 — No local row (e.g. session opened on another device) is not a
    // block: the server is the authority and already scoped the close by
    // business. Only a row from another business is rejected.
    if (local && local.businessId !== business) throw new Error("La caja no pertenece al negocio seleccionado.");
    if (local) {
      await getLocalDb().cashSessions.put({
        ...local,
        closedAt: value.closedAt,
        closingCount: value.closingCount,
        expectedEfectivo: value.expectedEfectivo,
        expectedNequi: value.expectedNequi,
        difference: value.difference,
        unresolvedCount: mark?.count ?? null,
        unresolvedAmount: mark?.amount ?? null,
        updatedAt: Date.now(),
      });
    }
    return { mode: "online", value };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    return closeCashOffline(business, sessionId, countedEfectivo, requestId, mark);
  }
}

async function closeCashOffline(
  business: string,
  sessionId: string,
  countedEfectivo: number,
  requestId: string,
  mark?: { count: number; amount: number },
): Promise<OfflineOperationResult<Awaited<ReturnType<ReturnType<typeof getPwaApi>["cash"]["close"]>>>> {
    const db = getLocalDb();
    const now = Date.now();
    const id = await db.transaction("rw", [db.cashSessions, db.cashMoves, db.outbox], async () => {
      const session = await db.cashSessions.get(sessionId);
      if (session?.businessId !== business) throw new Error("La caja no pertenece al negocio seleccionado.");
      if (!session) throw new Error("No hay una caja abierta.");
      if (session.closedAt) throw new Error("La caja ya está cerrada.");
      const moves = await db.cashMoves.where("businessId").equals(business).toArray();
      const expected = expectedLocal(
        session,
        moves.filter(
          (move) =>
            move.sessionId === session.id ||
            move.pendingForSessionId === session.id ||
            (move.sessionId == null &&
              move.pendingForSessionId == null &&
              move.occurredOn === session.localDate),
        ),
      );
      const difference = expected.efectivoKnown ? subCop(countedEfectivo, expected.efectivo) : null;
      const dependsOn = await openDependency(db, business);
      await db.cashSessions.put({
        ...session,
        closedAt: now,
        closeMode: "counted",
        closingCount: countedEfectivo,
        expectedEfectivo: expected.efectivoKnown ? expected.efectivo : null,
        expectedNequi: expected.nequi,
        difference,
        unresolvedCount: mark?.count ?? null,
        unresolvedAmount: mark?.amount ?? null,
        updatedAt: now,
      });
      const operationId = newEntityId();
      await getOutboxStore().enqueue({
        operationId,
        businessId: business,
        entity: "cashSession",
        operation: "close",
        requestId,
        payload: { sessionId, countedEfectivo, ...(mark ? { unresolved: mark } : {}) },
        dependsOn,
        localCreatedAt: now,
      });
      return operationId;
    });
    return { mode: "offline", id };
}


export async function carryCashWithOfflineFallback(
  sessionId: string,
  input: { mode: "counted" | "assumed"; countedEfectivo?: number },
  requestId: string = newEntityId(),
): Promise<OfflineOperationResult<Record<string, unknown>>> {
  const business = businessId();
  try {
    const value = await getPwaApi().cash.carry(sessionId, input, requestId);
    return { mode: "online", value };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    return carryCashOffline(business, sessionId, input, requestId);
  }
}

async function carryCashOffline(
  business: string,
  sessionId: string,
  input: { mode: "counted" | "assumed"; countedEfectivo?: number },
  requestId: string,
): Promise<OfflineOperationResult<Record<string, unknown>>> {
  const db = getLocalDb();
  const now = Date.now();
  const id = await db.transaction("rw", [db.cashSessions, db.cashMoves, db.outbox], async () => {
    const session = await db.cashSessions.get(sessionId);
    if (session?.businessId !== business) throw new Error("La caja no pertenece al negocio seleccionado.");
    if (!session || session.closedAt) throw new Error("Esa caja ya fue regularizada.");
    const rows = await db.cashMoves.where("businessId").equals(business).toArray();
    const ownedMoves = rows.filter((move) => move.sessionId === sessionId || move.pendingForSessionId === sessionId);
    const expected = expectedLocal(session, ownedMoves);
    const counted = input.mode === "counted" ? input.countedEfectivo ?? 0 : null;
    const expectedSnapshot = expected.efectivoKnown ? expected.efectivo : null;
    const difference =
      input.mode === "counted" && expected.efectivoKnown
        ? subCop(counted!, expected.efectivo)
        : null;
    const opens = (await db.cashSessions.where("businessId").equals(business).toArray())
      .filter((row) => row.closedAt == null && row.id !== sessionId)
      .sort((a, b) => a.localDate.localeCompare(b.localDate));
    const destination = opens[0];
    await db.cashSessions.put({
      ...session,
      closedAt: now,
      closeMode: input.mode,
      closingCount: counted,
      expectedEfectivo: expectedSnapshot,
      expectedNequi: expected.nequi,
      difference,
      updatedAt: now,
    });
    if (destination) {
      const continuity = input.mode === "counted" ? counted! : expected.efectivo;
      const continuityKnown = input.mode === "counted" || expected.efectivoKnown;
      await db.cashSessions.put({
        ...destination,
        carriedEfectivo: (destination.carriedEfectivo ?? 0) + continuity,
        openingFloatKnown: input.mode === "counted" || continuityKnown,
        updatedAt: now,
      });
    }
    const operationId = newEntityId();
    await getOutboxStore().enqueue({
      operationId,
      businessId: business,
      entity: "cashSession",
      operation: "carry",
      requestId,
      payload: { sessionId, ...input },
      dependsOn: [],
      localCreatedAt: now,
    });
    return operationId;
  });
  return { mode: "offline", id };
}

const ASSIGN_NO_CONNECTION = "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";

export async function assignMoveWithOfflineFallback(
  moveId: string,
  sessionId: string,
  requestId: string = newEntityId(),
): Promise<OfflineOperationResult<Record<string, unknown>>> {
  const business = businessId();
  try {
    const value = await getPwaApi().cash.assignMove(moveId, sessionId, requestId);
    return { mode: "online", value };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    const db = getLocalDb();
    const now = Date.now();
    const id = await db.transaction("rw", [db.cashMoves, db.cashSessions, db.outbox], async () => {
      const move = await db.cashMoves.get(moveId);
      const session = await db.cashSessions.get(sessionId);
      // Not cached on this phone: the real problem is the failed connection, not the move.
      if (!move) throw new NetworkError(ASSIGN_NO_CONNECTION);
      if (move.businessId !== business) throw new Error("Ese movimiento no está en este negocio.");
      if (move.sessionId) throw new Error("Ese movimiento ya tiene caja.");
      if (!session || session.businessId !== business || session.closedAt) throw new Error("La caja destino no está abierta.");
      await db.cashMoves.put({ ...move, sessionId, pendingForSessionId: null });
      const operationId = newEntityId();
      await getOutboxStore().enqueue({
        operationId,
        businessId: business,
        entity: "cashMove",
        operation: "assign",
        requestId,
        payload: { moveId, sessionId },
        dependsOn: [],
        localCreatedAt: now,
      });
      return operationId;
    });
    return { mode: "offline", id };
  }
}

async function ownerMove(
  kind: "aporte" | "retiro",
  amount: number,
  method: "Efectivo" | "Nequi" | "Transferencia",
  note: string | undefined,
  requestId: string,
) {
  assertPositiveMoney(amount, "El monto tiene que ser mayor a 0.");
  try {
    const value =
      kind === "aporte"
        ? await getPwaApi().cash.aporte({ amount, method, note: clean(note) }, requestId)
        : await getPwaApi().cash.retiro({ amount, method, note: clean(note) }, requestId);
    return { mode: "online" as const, value };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    const business = businessId();
    const db = getLocalDb();
    const now = Date.now();
    await ensureOpenDayEditable(business);
    const dependsOn = await openDependency(db, business);
    const id = newEntityId();
    await db.transaction("rw", [db.cashMoves, db.outbox], async () => {
      await db.cashMoves.put({
        id,
        businessId: business,
        amount,
        direction: kind === "aporte" ? "in" : "out",
        method,
        kind,
        sessionId: null,
        refType: null,
        refId: null,
        requestId,
        note: clean(note) ?? null,
        occurredOn: todayLocal(),
        createdAt: now,
      });
      await getOutboxStore().enqueue({
        operationId: id,
        businessId: business,
        entity: "cashMove",
        operation: "create",
        requestId,
        payload: { kind, amount, method, note: clean(note) },
        dependsOn,
        localCreatedAt: now,
      });
    });
    return { mode: "offline" as const, id };
  }
}

export function recordAporteOffline(
  input: { amount: number; method: "Efectivo" | "Nequi" | "Transferencia"; note?: string },
  requestId: string,
) {
  return ownerMove("aporte", input.amount, input.method, input.note, requestId);
}

export function recordRetiroOffline(
  input: { amount: number; method: "Efectivo" | "Nequi" | "Transferencia"; note?: string },
  requestId: string,
) {
  return ownerMove("retiro", input.amount, input.method, input.note, requestId);
}

export async function recordExpenseWithOfflineFallback(
  input: { amount: number; category: string; method: "Efectivo" | "Nequi" | "Transferencia"; note?: string },
  requestId: string,
) {
  assertPositiveMoney(input.amount, "El monto tiene que ser mayor a 0.");
  const category = input.category.trim();
  if (!category) throw new Error("Di en qué se gastó.");
  try {
    return {
      mode: "online" as const,
      value: await getPwaApi().cash.recordExpense(input, requestId),
    };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    const business = businessId();
    const db = getLocalDb();
    const now = Date.now();
    await ensureOpenDayEditable(business);
    const dependsOn = await openDependency(db, business);
    const id = newEntityId();
    await db.transaction("rw", [db.expenses, db.cashMoves, db.outbox], async () => {
      await db.expenses.put({
        id,
        businessId: business,
        amount: input.amount,
        category: input.category,
        note: clean(input.note) ?? null,
        method: input.method,
        requestId,
        occurredOn: todayLocal(),
        createdAt: now,
      });
      await db.cashMoves.put({
        id: newEntityId(),
        businessId: business,
        amount: input.amount,
        direction: "out",
        method: input.method,
        kind: "expense",
        sessionId: null,
        refType: "expense",
        refId: id,
        requestId,
        note: category,
        occurredOn: todayLocal(),
        createdAt: now,
      });
      await getOutboxStore().enqueue({
        operationId: id,
        businessId: business,
        entity: "expense",
        operation: "create",
        requestId,
        payload: { ...input, category, note: clean(input.note) },
        dependsOn,
        localCreatedAt: now,
      });
    });
    return { mode: "offline" as const, id };
  }
}

export function roundedAvg(oldStock: number, oldAvg: number, qty: number, unitCost: number) {
  const next = oldStock + qty;
  return next <= 0 ? oldAvg : Math.round((oldAvg * oldStock + unitCost * qty) / next);
}

export function nextAvgCostAfterSurtir(input: {
  sellable: boolean;
  stock: number;
  avgCost: number;
  qty: number;
  unitCost: number;
  totalCost: number;
}): number {
  if (!input.sellable) return input.avgCost + input.totalCost;
  return roundedAvg(input.stock, input.avgCost, input.qty, input.unitCost);
}

function reconcileCost(qty: number, unitCost: number, totalCost: number) {
  if (unitCost * qty === totalCost) return { unitCost, totalCost };
  if (totalCost > 0) return { unitCost: Math.round(totalCost / qty), totalCost };
  return { unitCost, totalCost: 0 };
}

/** B4 — honest message: per-size stock changes other than sales need a connection. */
export const VARIANT_NEEDS_CONNECTION = "Para cambiar el stock de una talla o color necesitas conexión.";

export async function surtirWithOfflineFallback(
  input: {
    productId: string;
    qty: number;
    unitCost: number;
    totalCost: number;
    method: "Efectivo" | "Nequi" | "Transferencia";
    supplierId?: string | null;
    note?: string;
    variantId?: string;
  },
  requestId: string,
) {
  try {
    return {
      mode: "online" as const,
      value: await getPwaApi().inventory.surtir(input.productId, input, requestId),
    };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    // B4 — per-size restock needs the server (variant stock is not mirrored for writes).
    if (input.variantId) throw new Error(VARIANT_NEEDS_CONNECTION);
    const business = businessId();
    const db = getLocalDb();
    const now = Date.now();
    await ensureOpenDayEditable(business);
    const product = await db.products
      .where("[businessId+id]")
      .equals([business, input.productId])
      .first();
    if (!product) throw new Error("El producto no está disponible sin conexión.");
    if (product.archivedAt) throw new Error("El producto está archivado.");
    if (!Number.isInteger(input.qty) || input.qty <= 0) {
      throw new Error("La cantidad tiene que ser mayor a 0.");
    }
    if (
      !Number.isInteger(input.unitCost) ||
      input.unitCost < 0 ||
      !Number.isInteger(input.totalCost) ||
      input.totalCost < 0
    ) {
      throw new Error("Revisa el costo.");
    }
    const cost = reconcileCost(input.qty, input.unitCost, input.totalCost);
    const dependsOn = await openDependency(db, business);
    if (input.supplierId) {
      const supplier = await db.suppliers
        .where("[businessId+id]")
        .equals([business, input.supplierId])
        .first();
      if (!supplier) throw new Error("El proveedor no está disponible sin conexión.");
      if (supplier.requestId) {
        const dependency = await getOutboxStore().getByRequestId(business, supplier.requestId);
        if (dependency?.entity === "supplier" && dependency.operation === "create") {
          // Pending supplier:create → queue behind it (dependsOn). On sync the
          // supplierId is remapped local → server (reconcileSupplier rewrites
          // the payload; the handler below also resolves it from remoteId).
          dependsOn.push(dependency.operationId);
        }
      }
    }
    const moveId = newEntityId();
    await db.transaction("rw", [db.products, db.stockMoves, db.cashMoves, db.outbox], async () => {
      await db.products.put({
        ...product,
        stock: product.stock + input.qty,
        avgCost: nextAvgCostAfterSurtir({
          sellable: product.sellable !== false && product.kind !== "combo",
          stock: product.stock,
          avgCost: product.avgCost,
          qty: input.qty,
          unitCost: cost.unitCost,
          totalCost: cost.totalCost,
        }),
        updatedAt: now,
      });
      await db.stockMoves.put({
        id: moveId,
        businessId: business,
        productId: product.id,
        delta: input.qty,
        reason: "surtir",
        unitCost: cost.unitCost,
        supplierId: input.supplierId ?? null,
        refType: "purchase",
        refId: null,
        note: clean(input.note) ?? null,
        requestId,
        occurredOn: todayLocal(),
        createdAt: now,
      });
      if (cost.totalCost > 0) {
        await db.cashMoves.put({
          id: newEntityId(),
          businessId: business,
          amount: cost.totalCost,
          direction: "out",
          method: input.method,
          kind: "compra",
          sessionId: null,
          refType: "stockMove",
          refId: moveId,
          requestId: null,
          note: clean(input.note) ?? null,
          occurredOn: todayLocal(),
          createdAt: now,
        });
      }
      await getOutboxStore().enqueue({
        operationId: moveId,
        businessId: business,
        entity: "stockMove",
        operation: "surtir",
        requestId,
        payload: { ...input, prevAvgCost: product.avgCost },
        dependsOn: [...new Set(dependsOn)],
        localCreatedAt: now,
      });
    });
    return { mode: "offline" as const, id: moveId };
  }
}

export async function shrinkWithOfflineFallback(
  input: {
    productId: string;
    qty: number;
    reason: "me_lo_comi" | "regalar" | "perdido" | "adjust";
    note?: string;
    variantId?: string;
  },
  requestId: string,
) {
  try {
    return {
      mode: "online" as const,
      value: await getPwaApi().inventory.shrink(
        input.productId,
        { qty: input.qty, reason: input.reason, note: input.note, variantId: input.variantId },
        requestId,
      ),
    };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    if (input.variantId) throw new Error(VARIANT_NEEDS_CONNECTION);
    const business = businessId();
    const db = getLocalDb();
    const now = Date.now();
    await ensureOpenDayEditable(business);
    const product = await db.products
      .where("[businessId+id]")
      .equals([business, input.productId])
      .first();
    if (!product) throw new Error("El producto no está disponible sin conexión.");
    if (product.archivedAt) throw new Error("El producto está archivado.");
    if (!Number.isInteger(input.qty) || input.qty <= 0 || product.stock < input.qty) {
      throw new Error("Stock insuficiente.");
    }
    const id = newEntityId();
    await db.transaction("rw", [db.products, db.stockMoves, db.outbox], async () => {
      await db.products.put({
        ...product,
        stock: product.stock - input.qty,
        updatedAt: now,
      });
      await db.stockMoves.put({
        id,
        businessId: business,
        productId: product.id,
        delta: -input.qty,
        reason: input.reason,
        unitCost: product.avgCost,
        supplierId: null,
        refType: "shrink",
        refId: null,
        note: clean(input.note) ?? null,
        requestId,
        occurredOn: todayLocal(),
        createdAt: now,
      });
      await getOutboxStore().enqueue({
        operationId: id,
        businessId: business,
        entity: "stockMove",
        operation: "shrink",
        requestId,
        payload: {
          productId: input.productId,
          qty: input.qty,
          reason: input.reason,
          note: clean(input.note),
        },
        dependsOn: [],
        localCreatedAt: now,
      });
    });
    return { mode: "offline" as const, id };
  }
}

export async function listLocalStockMoves(productId: string): Promise<RemoteStockMove[]> {
  const business = businessId();
  const rows = await getLocalDb().stockMoves.where("businessId").equals(business).toArray();
  return rows
    .filter((row) => row.productId === productId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((row) => ({
      id: row.id,
      productId: row.productId,
      delta: row.delta,
      reason: row.reason,
      unitCost: row.unitCost,
      supplierId: row.supplierId,
      note: row.note,
      occurredOn: row.occurredOn,
      createdAt: row.createdAt,
    }));
}

export type LocalSurtida = {
  moveId: string;
  createdAt: number;
  productId: string;
  productName: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  method: string | null;
};

/**
 * Supplier surtidas from Dexie, mirroring the server computation: surtir
 * stock moves joined with their compra cash move (when it exists) for the
 * cash total and method; otherwise unitCost x qty. Newest first, like the
 * server (which caps at 50; local history is already bounded by device).
 */
export async function listLocalSurtidas(supplierId: string): Promise<LocalSurtida[]> {
  const business = businessId();
  const db = getLocalDb();
  const moves = (await db.stockMoves.where("businessId").equals(business).toArray())
    .filter((row) => row.supplierId === supplierId && row.reason === "surtir")
    .sort((a, b) => b.createdAt - a.createdAt);
  const cashMoves = await db.cashMoves.where("businessId").equals(business).toArray();
  const compraByRef = new Map(
    cashMoves
      .filter((m) => m.kind === "compra" && m.refType === "stockMove" && m.refId)
      .map((m) => [m.refId as string, m]),
  );
  const products = await db.products.where("businessId").equals(business).toArray();
  const names = new Map(products.map((p) => [p.id, p.name]));
  return moves.map((m) => {
    const cash = compraByRef.get(m.id);
    return {
      moveId: m.id,
      createdAt: m.createdAt,
      productId: m.productId,
      productName: names.get(m.productId) ?? "",
      qty: m.delta,
      unitCost: m.unitCost,
      totalCost: cash ? cash.amount : m.unitCost * m.delta,
      method: cash ? cash.method : null,
    };
  });
}

export async function syncPendingOperations(business: string) {
  return getOutboxSyncEngine().flush(
    business,
    async (item) => {
      try {
      if (item.entity === "cashSession" && item.operation === "open") {
        const payload = item.payload as { openingFloat?: number };
        const remote = await getPwaApi().cash.open(payload.openingFloat, item.requestId);
        return { remoteId: remote.id };
      }
      if (item.entity === "cashSession" && item.operation === "carry") {
        const payload = item.payload as { sessionId: string; mode: "counted" | "assumed"; countedEfectivo?: number };
        try {
          const remote = await getPwaApi().cash.carry(payload.sessionId, payload, item.requestId);
          return { remoteId: String(remote.current && (remote.current as { id?: string }).id || payload.sessionId) };
        } catch (error) {
          if (error instanceof ApiError && error.code === "ALREADY_CARRIED") return { remoteId: payload.sessionId };
          throw error;
        }
      }
      if (item.entity === "cashMove" && item.operation === "assign") {
        const payload = item.payload as { moveId: string; sessionId: string };
        try {
          await getPwaApi().cash.assignMove(payload.moveId, payload.sessionId, item.requestId);
          return { remoteId: payload.moveId };
        } catch (error) {
          if (error instanceof ApiError && error.code === "ALREADY_CARRIED") return { remoteId: payload.moveId };
          throw error;
        }
      }
      if (item.entity === "clientEvent" && item.operation === "record") {
        // C01.1 / C01-INV-04 — idempotent on the server per (operationId, kind).
        // C01.3 — never send client-only metadata (optimisticApplied). The
        // backend DTO forbids unknown fields, so a retry after cleanup would
        // otherwise 400 VALIDATION («property optimisticApplied should not exist»).
        const remote = await getPwaApi().audit.record(
          clientEventRecordBody(item.payload),
          item.requestId,
        );
        return { remoteId: remote.id };
      }
      if (item.entity === "cashSession" && item.operation === "close") {
        const payload = item.payload as {
          sessionId: string;
          countedEfectivo: number;
          unresolved?: { count: number; amount: number };
        };
        const dependency = item.dependsOn[0]
          ? await getOutboxStore().get(business, item.dependsOn[0])
          : undefined;
        const sessionId = dependency?.remoteId ?? payload.sessionId;
        const remote = await getPwaApi().cash.close(
          sessionId,
          payload.countedEfectivo,
          item.requestId,
          ...(payload.unresolved ? [payload.unresolved] : []),
        );
        return { remoteId: remote.id };
      }
      if (item.entity === "cashMove" && item.operation === "create") {
        const payload = item.payload as {
          kind: "aporte" | "retiro";
          amount: number;
          method: "Efectivo" | "Nequi" | "Transferencia";
          note?: string;
        };
        const remote =
          payload.kind === "aporte"
            ? await getPwaApi().cash.aporte(payload, item.requestId)
            : await getPwaApi().cash.retiro(payload, item.requestId);
        return { remoteId: remote.id };
      }
      if (item.entity === "expense" && item.operation === "create") {
        const payload = item.payload as {
          amount: number;
          category: string;
          method: "Efectivo" | "Nequi" | "Transferencia";
          note?: string;
        };
        const remote = await getPwaApi().cash.recordExpense(payload, item.requestId);
        return { remoteId: remote.id };
      }
      if (item.entity === "stockMove" && item.operation === "surtir") {
        const payload = item.payload as {
          productId: string;
          qty: number;
          unitCost: number;
          totalCost: number;
          method: "Efectivo" | "Nequi" | "Transferencia";
          supplierId?: string | null;
          note?: string;
        };
        let supplierId = payload.supplierId;
        for (const depId of item.dependsOn) {
          const dependency = await getOutboxStore().get(business, depId);
          if (
            dependency?.entity === "supplier" &&
            dependency.operation === "create" &&
            dependency.remoteId
          ) {
            // Same remap as cashSession:close — never send a local supplier id.
            supplierId = dependency.remoteId;
          }
        }
        const { prevAvgCost: _prev, optimisticApplied: _opt, ...cleanPayload } = payload as Record<string, unknown>;
        void _prev;
        void _opt;
        const surtirBody = (supplierId === payload.supplierId ? cleanPayload : { ...cleanPayload, supplierId }) as typeof payload;
        const remote = await getPwaApi().inventory.surtir(
          payload.productId,
          surtirBody,
          item.requestId,
        );
        return { remoteId: remote.id };
      }
      if (item.entity === "stockMove" && item.operation === "shrink") {
        const rawPayload = item.payload as {
          productId: string;
          qty: number;
          reason: "me_lo_comi" | "regalar" | "perdido" | "adjust";
          note?: string;
          optimisticApplied?: unknown;
        };
        const { optimisticApplied: _opt, ...payload } = rawPayload;
        void _opt;
        const remote = await getPwaApi().inventory.shrink(
          payload.productId,
          payload,
          item.requestId,
        );
        return { remoteId: remote.id };
      }
      throw new Error("Operación de outbox no compatible con M6.8.");
      } catch (error) {
        // C01 / DC-01 — a permanent rejection of a MONEY op keeps the local record
        // and its effect («Rechazada») until the owner retries, corrects or
        // discards it. Non-money ops (e.g. a caja open) keep the old revert so
        // «Corregir» can redo them.
        if (isPermanentDebtRejection(error)) {
          const current = (await getLocalDb().outbox.get(item.operationId)) ?? item;
          if (!isFinancialOp(current)) {
            await cleanupOutboxLocalEffect(getLocalDb(), business, current, "reject");
          }
        }
        throw error;
      }
    },
    (item) =>
      item.entity === "cashSession" ||
      item.entity === "cashMove" ||
      item.entity === "expense" ||
      item.entity === "stockMove" ||
      item.entity === "clientEvent",
  );
}

export function startOperationsSync() {
  const monitor = new ConnectivityMonitor();
  const run = () => {
    const business = getPwaAuthSession().businessId;
    if (business && monitor.online) void syncPendingOperations(business);
  };
  monitor.start();
  monitor.refresh();
  if (monitor.online) run();
  const unsubscribe = monitor.subscribe((online) => {
    if (online) run();
  });
  return () => {
    unsubscribe();
    monitor.stop();
  };
}

/**
 * R2-A A3: When online, preserve an unsynced local open cash session and
 * pending cash moves / expenses until their outbox operations finish syncing.
 */
export async function mergePendingCashIntoServer(
  today: RemoteToday,
  serverExpenses: RemoteExpense[],
): Promise<{ today: RemoteToday; expenses: RemoteExpense[] }> {
  const business = getPwaAuthSession().businessId;
  if (!business) return { today, expenses: serverExpenses };
  const db = getLocalDb();
  const ops = await db.outbox.where("businessId").equals(business).toArray();
  const activeOps = ops.filter((op) => op.status !== "synced" && !isSuppressedLocalEffect(op));
  if (activeOps.length === 0) return { today, expenses: serverExpenses };

  const activeOpIds = new Set(activeOps.map((op) => op.operationId));
  const activeReqIds = new Set(activeOps.map((op) => op.requestId));

  let session = today.session;
  let localSessionUsed = false;
  let localSessionCarriedEfectivo = 0;
  if (!session) {
    const localSession = await db.cashSessions
      .where("[businessId+localDate]")
      .equals([business, today.localDate])
      .first();
    if (localSession && activeOpIds.has(localSession.id)) {
      localSessionUsed = true;
      localSessionCarriedEfectivo = localSession.carriedEfectivo ?? 0;
      session = {
        id: localSession.id,
        localDate: localSession.localDate,
        openedAt: localSession.openedAt,
        closedAt: localSession.closedAt,
        openingFloat: localSession.openingFloat,
        openingFloatKnown: localSession.openingFloatKnown !== false,
        openedAutomatically: localSession.openedAutomatically ?? false,
        carriedEfectivo: localSession.carriedEfectivo ?? 0,
        closingCount: localSession.closingCount,
        expectedEfectivo: localSession.expectedEfectivo,
        expectedNequi: localSession.expectedNequi,
        difference: localSession.difference,
      };
    }
  }

  const serverMoveIds = new Set(today.moves.map((m) => m.id));
  const serverRefIds = new Set(
    today.moves.map((m) => m.refId).filter((id): id is string => typeof id === "string"),
  );
  const localMoves = (await db.cashMoves.where("businessId").equals(business).toArray()).filter(
    (m) =>
      m.occurredOn === today.localDate &&
      !serverMoveIds.has(m.id) &&
      !(m.refId && serverRefIds.has(m.refId)) &&
      (activeOpIds.has(m.id) ||
        (m.refId != null && activeOpIds.has(m.refId)) ||
        (m.requestId != null && activeReqIds.has(m.requestId))),
  );

  const serverExpIds = new Set(serverExpenses.map((e) => e.id));
  const localExpenses = (await db.expenses.where("businessId").equals(business).toArray()).filter(
    (e) => activeOpIds.has(e.id) && !serverExpIds.has(e.id),
  );

  if (!localSessionUsed && localMoves.length === 0 && localExpenses.length === 0) {
    return { today, expenses: serverExpenses };
  }

  const pendingRemoteMoves = localMoves.map((move) => ({
    id: move.id,
    amount: move.amount,
    direction: move.direction,
    method: move.method,
    kind: move.kind,
    refType: move.refType,
    refId: move.refId,
    occurredOn: move.occurredOn,
    createdAt: move.createdAt,
  }));
  const mergedMoves = [...today.moves, ...pendingRemoteMoves].sort((a, b) => a.createdAt - b.createdAt);

  const efectivoKnown = localSessionUsed
    ? session?.openingFloatKnown !== false
    : today.expected.efectivo != null;
  let efectivo = localSessionUsed
    ? addCop(session?.openingFloat ?? 0, session?.carriedEfectivo ?? localSessionCarriedEfectivo)
    : today.expected.efectivo ?? 0;
  let nequi = localSessionUsed ? 0 : today.expected.nequi;
  const movesToSum = localSessionUsed ? mergedMoves : pendingRemoteMoves;
  for (const move of movesToSum) {
    const delta = move.direction === "in" ? move.amount : -move.amount;
    if (move.method === "Efectivo") efectivo = addCop(efectivo, delta);
    else if (move.method === "Nequi") nequi = addCop(nequi, delta);
  }

  const closed = session?.closedAt != null;
  return {
    today: {
      ...today,
      session,
      closed,
      // Local pending money moves will create today's session during their
      // ordered server replay. Do not enqueue a second manual open behind them.
      canOpen: session == null && !closed && mergedMoves.length === 0,
      expected: {
        efectivo: efectivoKnown ? efectivo : null,
        nequi,
        total: efectivoKnown ? addCop(efectivo, nequi) : null,
      },
      moves: mergedMoves,
    },
    expenses: [...mapLocalExpenses(localExpenses), ...serverExpenses].sort((a, b) => b.createdAt - a.createdAt),
  };
}
