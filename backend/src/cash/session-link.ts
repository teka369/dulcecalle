import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { dateKey } from "../shared/clock";

type OpenSession = { id: string; localDate: Date };

export type CashSessionLink = {
  sessionId: string | null;
  pendingForSessionId: string | null;
  openedAutomatically?: boolean;
};

/**
 * Attach a new cash move without guessing among several open sessions.
 * Historical rows are never updated here.
 */
export function linkForNewMove(
  opens: OpenSession[],
  occurredOn: Date,
): { sessionId: string | null; pendingForSessionId: string | null } {
  const day = dateKey(occurredOn);
  const sameDay = opens.find((session) => dateKey(session.localDate) === day);
  if (sameDay) return { sessionId: sameDay.id, pendingForSessionId: null };
  if (opens.length === 1 && dateKey(opens[0].localDate) < day) {
    return { sessionId: null, pendingForSessionId: opens[0].id };
  }
  return { sessionId: null, pendingForSessionId: null };
}

export const ASSUMED_CLOSE_NOTE =
  "Cierre asumido por paso de saldo, sin conteo físico";

type OpeningSource = {
  closeMode: string | null;
  closingCount: bigint | null;
  expectedEfectivo: bigint | null;
  openingFloatKnown?: boolean;
};

export function openingBasisFromPrevious(
  previous: OpeningSource | null,
): { openingFloat: bigint; openingFloatKnown: boolean; carriedEfectivo: bigint } {
  if (!previous) return { openingFloat: 0n, openingFloatKnown: false, carriedEfectivo: 0n };

  // A physical count establishes a new reliable base even if the prior day began unknown.
  if ((previous.closeMode === "counted" || previous.closeMode == null) && previous.closingCount != null) {
    return { openingFloat: previous.closingCount, openingFloatKnown: true, carriedEfectivo: 0n };
  }

  // An assumed close can carry forward a calculated balance only when its origin was known.
  if (
    previous.closeMode === "assumed" &&
    previous.openingFloatKnown !== false &&
    previous.expectedEfectivo != null
  ) {
    // An assumed amount is continuity, not a physical opening float. Keep it in
    // carriedEfectivo so it may be negative without violating opening_float >= 0.
    return { openingFloat: 0n, openingFloatKnown: true, carriedEfectivo: previous.expectedEfectivo };
  }

  return { openingFloat: 0n, openingFloatKnown: false, carriedEfectivo: 0n };
}

/** Caller must hold the per-business advisory lock and have checked the business day. */
export async function createCashSession(
  tx: Prisma.TransactionClient,
  businessId: string,
  localDate: Date,
  options: {
    openingFloat?: bigint;
    openingFloatKnown?: boolean;
    openedAutomatically: boolean;
    requestId?: string;
    carriedEfectivo?: bigint;
  },
) {
  const previous = await tx.cashSession.findFirst({
    where: { businessId, closedAt: { not: null }, localDate: { lt: localDate } },
    orderBy: [{ localDate: "desc" }, { closedAt: "desc" }],
  });
  const derived = openingBasisFromPrevious(previous);
  const openingFloat = options.openingFloat ?? derived.openingFloat;
  const openingFloatKnown = options.openingFloatKnown ?? (options.openingFloat !== undefined ? true : derived.openingFloatKnown);
  const carriedEfectivo =
    options.carriedEfectivo ?? (options.openingFloat !== undefined ? 0n : derived.carriedEfectivo);

  return tx.cashSession.create({
    data: {
      id: randomUUID(),
      businessId,
      localDate,
      openedAt: new Date(),
      closedAt: null,
      openingFloat,
      openingFloatKnown,
      carriedEfectivo,
      openedAutomatically: options.openedAutomatically,
      requestId: options.requestId ?? randomUUID(),
    },
  });
}

/**
 * Resolve a money move's session inside the same database transaction that writes the move.
 * If there is no session and no older open session to regularize, create today's session
 * automatically. A closed session is never reopened, and an older open session is never
 * bypassed by creating a second open row.
 *
 * Caller must already hold the per-business advisory lock and apply the day guard as required
 * by the operation (abonos may intentionally become unassigned on a closed day).
 */
export async function linkOrOpenCashSessionForMove(
  tx: Prisma.TransactionClient,
  businessId: string,
  occurredOn: Date,
  allowAutomaticOpening = true,
): Promise<CashSessionLink> {
  const today = await tx.cashSession.findUnique({
    where: { businessId_localDate: { businessId, localDate: occurredOn } },
  });

  if (today) {
    if (today.closedAt) return { sessionId: null, pendingForSessionId: null };
    return { sessionId: today.id, pendingForSessionId: null };
  }

  const opens = await tx.cashSession.findMany({
    where: { businessId, closedAt: null },
    orderBy: { localDate: "asc" },
  });

  if (opens.length > 0) {
    return { ...linkForNewMove(opens, occurredOn), openedAutomatically: false };
  }

  // Backdated/offline-replayed movements must not manufacture an open session
  // for a past business day. Leave them unassigned so the owner can review them.
  if (!allowAutomaticOpening) {
    return { sessionId: null, pendingForSessionId: null, openedAutomatically: false };
  }

  const created = await createCashSession(tx, businessId, occurredOn, {
    openedAutomatically: true,
  });

  return {
    sessionId: created.id,
    pendingForSessionId: null,
    openedAutomatically: true,
  };
}
