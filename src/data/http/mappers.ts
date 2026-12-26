import type { ProductKind } from "../../domain/types";
/** Transport mappers only. No stock/debt/total/caja math. */
import { ContractError } from "../errors";
import { mapReceiptRefs, type ReceiptRef } from "../../domain/receipts/success-sheet";

export function asCopJson(n: unknown, field: string): number {
  if (typeof n !== "number" || !Number.isInteger(n) || !Number.isSafeInteger(n)) {
    throw new ContractError(`${field} must be a JSON integer COP, got ${String(n)}`);
  }
  return n;
}

export function asIsoEpoch(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return ms;
  }
  throw new Error(`invalid timestamp: ${String(value)}`);
}

export function asDateKey(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`invalid occurredOn/localDate: ${String(value)}`);
  }
  return value;
}

export function asUuid(value: unknown, field: string): string {
  if (typeof value === "number") {
    throw new Error(`${field} must be a UUID string, not a Dexie number`);
  }
  if (typeof value !== "string") {
    throw new Error(`${field} must be a UUID string`);
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new Error(`${field} must be a UUID string`);
  }
  return value;
}

export type RemoteProductImage = {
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
  createdAt: number;
};

/** B4 — a size/color of a product with its own stock (fashion). */
export type RemoteVariant = {
  id: string;
  productId: string;
  size: string | null;
  color: string | null;
  sku: string | null;
  stock: number;
  /** B5 — units held by active apartados (absent = 0). Available = stock − reserved. */
  reserved?: number;
};

export function mapVariant(raw: Record<string, unknown>): RemoteVariant {
  return {
    id: asUuid(raw.id, "variant.id"),
    productId: asUuid(raw.productId, "variant.productId"),
    size: raw.size == null ? null : String(raw.size),
    color: raw.color == null ? null : String(raw.color),
    sku: raw.sku == null ? null : String(raw.sku),
    stock: Number(raw.stock ?? 0),
    ...(typeof raw.reserved === "number" && raw.reserved > 0 ? { reserved: raw.reserved } : {}),
  };
}

export type RemoteProduct = {
  id: string;
  name: string;
  category: string;
  description?: string | null;
  price: number;
  avgCost: number;
  stock: number;
  lowStockAt: number;
  /** False = supply/combo. Absent in older payloads means true. */
  sellable: boolean;
  /** TICKET-A. Absent when the server predates `kind` (unknown). */
  kind?: ProductKind;
  archivedAt: string | null;
  createdAt: number;
  images: RemoteProductImage[];
  /** B4 — active sizes/colors. Absent = product without variants (candy, legacy). */
  variants?: RemoteVariant[];
  /** B5 — units held by active apartados (absent = 0). */
  reserved?: number;
};

function asPositiveIntOrNull(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

export function mapProductImage(raw: Record<string, unknown>): RemoteProductImage {
  return {
    id: asUuid(raw.id, "productImage.id"),
    productId: asUuid(raw.productId, "productImage.productId"),
    publicId: String(raw.publicId ?? ""),
    secureUrl: String(raw.secureUrl ?? ""),
    version: asPositiveIntOrNull(raw.version),
    width: raw.width == null ? null : Number(raw.width),
    height: raw.height == null ? null : Number(raw.height),
    format: raw.format == null ? null : String(raw.format),
    bytes: raw.bytes == null ? null : Number(raw.bytes),
    position: typeof raw.position === "number" ? raw.position : 0,
    isPrimary: raw.isPrimary === true,
    altText: raw.altText == null ? null : String(raw.altText),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export function mapProduct(raw: Record<string, unknown>): RemoteProduct {
  return {
    id: asUuid(raw.id, "product.id"),
    name: String(raw.name ?? ""),
    category: String(raw.category ?? "General"),
    description: raw.description == null ? null : String(raw.description),
    price: asCopJson(raw.price, "price"),
    avgCost: asCopJson(raw.avgCost, "avgCost"),
    stock: Number(raw.stock),
    lowStockAt: Number(raw.lowStockAt),
    sellable: raw.sellable === undefined ? true : raw.sellable === true,
    ...(raw.kind === "combo" || raw.kind === "standard" ? { kind: raw.kind } : {}),
    archivedAt: raw.archivedAt == null ? null : String(raw.archivedAt),
    createdAt: asIsoEpoch(raw.createdAt),
    images: Array.isArray(raw.images)
      ? (raw.images as Record<string, unknown>[]).map(mapProductImage)
      : [],
    ...(Array.isArray(raw.variants) && raw.variants.length > 0
      ? { variants: (raw.variants as Record<string, unknown>[]).map(mapVariant) }
      : {}),
    ...(typeof raw.reserved === "number" && raw.reserved > 0 ? { reserved: raw.reserved } : {}),
  };
}

export type RemotePreparation = {
  id: string;
  sourceId: string;
  targetId: string;
  sourceName: string;
  targetName: string;
  qty: number;
  /** null = pending/unknown (average untouched). 0 = real zero. */
  unitCost: number | null;
  note: string | null;
  occurredOn: string;
  createdAt: number;
};

export function mapPreparation(raw: Record<string, unknown>): RemotePreparation {
  return {
    id: asUuid(raw.id, "preparation.id"),
    sourceId: asUuid(raw.sourceId, "preparation.sourceId"),
    targetId: asUuid(raw.targetId, "preparation.targetId"),
    sourceName: String(raw.sourceName ?? ""),
    targetName: String(raw.targetName ?? ""),
    qty: Number(raw.qty),
    unitCost: raw.unitCost == null ? null : asCopJson(raw.unitCost, "unitCost"),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: String(raw.occurredOn ?? ""),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export type RemoteCustomer = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  debt: number;
  /** C04 — saldo a favor (overpayments, returns to credit). 0 on old servers. */
  creditBalance?: number;
  archivedAt: string | null;
  createdAt: number;
};

export function mapCustomer(raw: Record<string, unknown>): RemoteCustomer {
  return {
    id: asUuid(raw.id, "customer.id"),
    code: String(raw.code ?? ""),
    name: String(raw.name ?? ""),
    phone: raw.phone == null ? null : String(raw.phone),
    debt: asCopJson(raw.debt, "debt"),
    creditBalance: raw.creditBalance == null ? 0 : asCopJson(raw.creditBalance, "creditBalance"),
    archivedAt: raw.archivedAt == null ? null : String(raw.archivedAt),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export type RemoteSaleLine = {
  id: string;
  productId: string;
  /** B4 — the size/color sold. Absent = sold without variants. */
  variantId?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
};

export type RemoteSaleApplied = {
  sourceType: string;
  sourceId: string;
  amount: number;
  /** fifo | explicit | credit_apply (saldo a favor). */
  mode?: string;
  createdAt: number;
};

/** C07 §3.3 — derived «Anulada / Anulado» state of a sale or abono. */
export type RemoteReversalRef = {
  id: string | null;
  number: string;
  reasonCode: string;
  /** Admin only; the portal never receives it (J5). */
  reasonText: string | null;
  createdAt: number;
};

export function mapReversalRef(raw: unknown): RemoteReversalRef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    id: r.id == null ? null : String(r.id),
    number: String(r.number ?? ""),
    reasonCode: String(r.reasonCode ?? "otro"),
    reasonText: r.reasonText == null ? null : String(r.reasonText),
    createdAt: r.createdAt == null ? 0 : asIsoEpoch(r.createdAt),
  };
}

export type RemoteSale = {
  id: string;
  /** C09 — per-business number (DC-000125), once the server accepted the sale. */
  number?: string;
  customerId: string | null;
  paymentKind: string;
  method: string | null;
  saleTotal: number;
  amountReceived: number;
  credit: number;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  /** C03 — when the sale happened on the device. */
  occurredAt?: number;
  /** C03 — when the server accepted the sale. */
  syncedAt?: number;
  /** C04 — what is still owed on this sale (ledger / detail). */
  openBalance?: number;
  /** C04 — part paid with saldo a favor. */
  creditApplied?: number;
  /** C04 W6 — money applied to this sale (abonos, returns, saldo a favor). */
  appliedFrom?: RemoteSaleApplied[];
  /** C07 — present when the server sent it; null = the sale stands. */
  reversal?: RemoteReversalRef | null;
  /** C09 — receipts issued with this write (POST /sales); used by the success sheet. */
  receipts?: ReceiptRef[];
  lines: RemoteSaleLine[];
};

export function mapSale(raw: Record<string, unknown>): RemoteSale {
  const linesRaw = Array.isArray(raw.lines) ? raw.lines : [];
  return {
    id: asUuid(raw.id, "sale.id"),
    ...(typeof raw.number === "string" && raw.number ? { number: raw.number } : {}),
    customerId: raw.customerId == null ? null : asUuid(raw.customerId, "sale.customerId"),
    paymentKind: String(raw.paymentKind),
    method: raw.method == null ? null : String(raw.method),
    saleTotal: asCopJson(raw.saleTotal, "saleTotal"),
    amountReceived: asCopJson(raw.amountReceived, "amountReceived"),
    credit: asCopJson(raw.credit, "credit"),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
    ...(raw.occurredAt != null ? { occurredAt: asIsoEpoch(raw.occurredAt) } : {}),
    ...(raw.syncedAt != null || raw.receivedAt != null
      ? { syncedAt: asIsoEpoch(raw.syncedAt ?? raw.receivedAt) }
      : {}),
    ...(raw.openBalance != null ? { openBalance: asCopJson(raw.openBalance, "openBalance") } : {}),
    ...(raw.creditApplied != null ? { creditApplied: asCopJson(raw.creditApplied, "creditApplied") } : {}),
    ...(raw.reversal !== undefined ? { reversal: mapReversalRef(raw.reversal) } : {}),
    ...(Array.isArray(raw.receipts) ? { receipts: mapReceiptRefs(raw.receipts) ?? [] } : {}),
    ...(Array.isArray(raw.allocations)
      ? {
          appliedFrom: raw.allocations
            .map((a) => a as Record<string, unknown>)
            .filter((a) => typeof a.sourceType === "string")
            .map((a) => ({
              sourceType: String(a.sourceType),
              sourceId: String(a.sourceId ?? ""),
              amount: asCopJson(a.amount, "allocation.amount"),
              ...(a.mode != null ? { mode: String(a.mode) } : {}),
              createdAt: asIsoEpoch(a.createdAt),
            })),
        }
      : {}),
    lines: linesRaw.map((line) => {
      const l = line as Record<string, unknown>;
      return {
        id: asUuid(l.id, "line.id"),
        productId: asUuid(l.productId, "line.productId"),
        // B4 — the size/color sold (absent = sold without variants).
        ...(typeof l.variantId === "string" && l.variantId ? { variantId: l.variantId } : {}),
        productName: String(l.productName ?? ""),
        qty: Number(l.qty),
        unitPrice: asCopJson(l.unitPrice, "unitPrice"),
        unitCost: asCopJson(l.unitCost, "unitCost"),
        lineTotal: asCopJson(l.lineTotal, "lineTotal"),
      };
    }),
  };
}

/** C04 — one imputation line as returned by payments / returns / credit apply. */
export type RemoteAllocation = {
  targetType: "sale" | "initial_debt" | "credit";
  saleId: string | null;
  initialDebtId: string | null;
  amount: number;
  openBefore?: number;
  openAfter?: number;
  mode?: string;
};

export function mapAllocation(raw: Record<string, unknown>): RemoteAllocation {
  const t = String(raw.targetType);
  return {
    targetType: t === "sale" || t === "initial_debt" ? t : "credit",
    saleId: raw.saleId == null ? null : String(raw.saleId),
    initialDebtId: raw.initialDebtId == null ? null : String(raw.initialDebtId),
    amount: asCopJson(raw.amount, "allocation.amount"),
    ...(raw.openBefore != null ? { openBefore: asCopJson(raw.openBefore, "openBefore") } : {}),
    ...(raw.openAfter != null ? { openAfter: asCopJson(raw.openAfter, "openAfter") } : {}),
    ...(raw.mode != null ? { mode: String(raw.mode) } : {}),
  };
}

function mapAllocations(raw: unknown): RemoteAllocation[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.map((r) => mapAllocation(r as Record<string, unknown>));
}

export type RemotePayment = {
  id: string;
  /** C09 — per-business number (DC-P-000045). */
  number?: string;
  customerId: string;
  amount: number;
  method: string;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  /** C01/C03 — when the money was received; defaults to createdAt. */
  occurredAt?: number;
  /** C03 — when the server accepted the abono. */
  syncedAt?: number;
  /** C01 — accepted after its day closed; waiting to be assigned to a caja. */
  needsReview?: boolean;
  /** C01.1 — local_date of the caja the abono entered (ledger only). */
  cajaDay?: string | null;
  /** C04 — where the server applied the money (replaces any local estimate). */
  allocations?: RemoteAllocation[];
  debtBefore?: number;
  debtAfter?: number;
  creditBalanceAfter?: number;
  /** C04 — the requested target could not be honored (W4). */
  adjusted?: boolean;
  adjustedReviewedAt?: string | null;
  requestedTarget?: Record<string, unknown> | null;
  /** C07 — «Anulado» (ledger only). */
  reversal?: RemoteReversalRef | null;
  /** C07 decision 21 — «Reemplaza a / Reemplazada por». */
  replacesPaymentId?: string | null;
  replacedByPaymentId?: string | null;
  /** C09 — receipts issued with this abono (payment + /D annexes). */
  receipts?: ReceiptRef[];
};

export function mapPayment(raw: Record<string, unknown>): RemotePayment {
  return {
    id: asUuid(raw.id, "payment.id"),
    ...(typeof raw.number === "string" && raw.number ? { number: raw.number } : {}),
    ...(Array.isArray(raw.receipts) ? { receipts: mapReceiptRefs(raw.receipts) ?? [] } : {}),
    customerId: asUuid(raw.customerId, "payment.customerId"),
    amount: asCopJson(raw.amount, "amount"),
    method: String(raw.method),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
    ...(raw.occurredAt != null ? { occurredAt: asIsoEpoch(raw.occurredAt) } : {}),
    ...(raw.syncedAt != null || raw.receivedAt != null
      ? { syncedAt: asIsoEpoch(raw.syncedAt ?? raw.receivedAt) }
      : {}),
    ...(raw.needsReview === true ? { needsReview: true } : {}),
    ...(typeof raw.cajaDay === "string" ? { cajaDay: asDateKey(raw.cajaDay) } : {}),
    ...(Array.isArray(raw.allocations) ? { allocations: mapAllocations(raw.allocations) } : {}),
    ...(raw.debtBefore != null ? { debtBefore: asCopJson(raw.debtBefore, "debtBefore") } : {}),
    ...(raw.debtAfter != null ? { debtAfter: asCopJson(raw.debtAfter, "debtAfter") } : {}),
    ...(raw.creditBalanceAfter != null
      ? { creditBalanceAfter: asCopJson(raw.creditBalanceAfter, "creditBalanceAfter") }
      : {}),
    ...(raw.adjusted === true ? { adjusted: true } : {}),
    ...(raw.adjustedReviewedAt !== undefined
      ? { adjustedReviewedAt: raw.adjustedReviewedAt == null ? null : String(raw.adjustedReviewedAt) }
      : {}),
    ...(raw.requestedTarget && typeof raw.requestedTarget === "object"
      ? { requestedTarget: raw.requestedTarget as Record<string, unknown> }
      : {}),
    ...(raw.reversal !== undefined ? { reversal: mapReversalRef(raw.reversal) } : {}),
    ...(typeof raw.replacesPaymentId === "string" ? { replacesPaymentId: raw.replacesPaymentId } : {}),
    ...(typeof raw.replacedByPaymentId === "string" ? { replacedByPaymentId: raw.replacedByPaymentId } : {}),
  };
}

export type RemoteSession = {
  id: string;
  localDate: string;
  openedAt: number;
  closedAt: number | null;
  openingFloat: number;
  openingFloatKnown: boolean;
  openedAutomatically: boolean;
  carriedEfectivo?: number;
  closingCount: number | null;
  expectedEfectivo: number | null;
  expectedNequi: number | null;
  difference: number | null;
  /** C01 — closed with rejected money operations unresolved («Cerrar igual»). */
  unresolvedCount?: number | null;
  unresolvedAmount?: number | null;
};

export function mapSession(raw: Record<string, unknown>): RemoteSession {
  return {
    id: asUuid(raw.id, "session.id"),
    localDate: asDateKey(raw.localDate),
    openedAt: asIsoEpoch(raw.openedAt),
    closedAt: raw.closedAt == null ? null : asIsoEpoch(raw.closedAt),
    openingFloat: asCopJson(raw.openingFloat, "openingFloat"),
    openingFloatKnown: raw.openingFloatKnown == null ? true : Boolean(raw.openingFloatKnown),
    openedAutomatically: Boolean(raw.openedAutomatically),
    carriedEfectivo: raw.carriedEfectivo == null ? 0 : asCopJson(raw.carriedEfectivo, "carriedEfectivo"),
    closingCount:
      raw.closingCount == null ? null : asCopJson(raw.closingCount, "closingCount"),
    expectedEfectivo:
      raw.expectedEfectivo == null
        ? null
        : asCopJson(raw.expectedEfectivo, "expectedEfectivo"),
    expectedNequi:
      raw.expectedNequi == null ? null : asCopJson(raw.expectedNequi, "expectedNequi"),
    difference:
      raw.difference == null ? null : asCopJson(raw.difference, "difference"),
    unresolvedCount:
      typeof raw.unresolvedCount === "number" && Number.isInteger(raw.unresolvedCount) ? raw.unresolvedCount : null,
    unresolvedAmount:
      raw.unresolvedAmount == null ? null : asCopJson(raw.unresolvedAmount, "unresolvedAmount"),
  };
}

export type RemotePendingSession = {
  id: string;
  localDate: string;
  openedAt: number;
  openingFloat: number;
  openingFloatKnown: boolean;
  carriedEfectivo?: number;
};

export type RemoteToday = {
  localDate: string;
  session: RemoteSession | null;
  expected: { efectivo: number | null; nequi: number; total: number | null };
  closed: boolean;
  pendingCount: number;
  pendingSessions: RemotePendingSession[];
  needsReviewCount: number;
  conflict: boolean;
  canOpen: boolean;
  moves: RemoteCashMove[];
};

export function mapToday(raw: Record<string, unknown>): RemoteToday {
  const expected = (raw.expected ?? {}) as Record<string, unknown>;
  const movesRaw = Array.isArray(raw.moves) ? raw.moves : [];
  return {
    localDate: asDateKey(raw.localDate),
    session:
      raw.session == null
        ? null
        : mapSession(raw.session as Record<string, unknown>),
    expected: {
      efectivo: expected.efectivo == null ? null : asCopJson(expected.efectivo, "expected.efectivo"),
      nequi: asCopJson(expected.nequi, "expected.nequi"),
      total: expected.total == null ? null : asCopJson(expected.total, "expected.total"),
    },
    closed: Boolean(raw.closed),
    pendingCount: Number(raw.pendingCount ?? 0),
    pendingSessions: Array.isArray(raw.pendingSessions)
      ? raw.pendingSessions.map((row) => {
          const item = row as Record<string, unknown>;
          return {
            id: asUuid(item.id, "pending.id"),
            localDate: asDateKey(item.localDate),
            openedAt: asIsoEpoch(item.openedAt),
            openingFloat: asCopJson(item.openingFloat, "pending.openingFloat"),
            openingFloatKnown: item.openingFloatKnown == null ? true : Boolean(item.openingFloatKnown),
            carriedEfectivo: item.carriedEfectivo == null ? 0 : asCopJson(item.carriedEfectivo, "pending.carriedEfectivo"),
          };
        })
      : [],
    needsReviewCount: Number(raw.needsReviewCount ?? 0),
    conflict: Boolean(raw.conflict),
    canOpen: raw.canOpen == null ? raw.session == null && !raw.closed : Boolean(raw.canOpen),
    moves: movesRaw.map((m) => mapCashMove(m as Record<string, unknown>)),
  };
}

export type RemoteCashMove = {
  id: string;
  amount: number;
  direction: "in" | "out" | string;
  method: string;
  kind: string;
  refType: string | null;
  refId: string | null;
  occurredOn: string;
  createdAt: number;
};

export function mapCashMove(raw: Record<string, unknown>): RemoteCashMove {
  return {
    id: asUuid(raw.id, "cashMove.id"),
    amount: asCopJson(raw.amount, "amount"),
    direction: String(raw.direction),
    method: String(raw.method),
    kind: String(raw.kind),
    refType: raw.refType == null ? null : String(raw.refType),
    refId: raw.refId == null ? null : asUuid(raw.refId, "cashMove.refId"),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export type RemoteStockMove = {
  id: string;
  productId: string;
  delta: number;
  reason: string;
  unitCost: number;
  supplierId: string | null;
  note: string | null;
  occurredOn: string;
  createdAt: number;
};

export function mapStockMove(raw: Record<string, unknown>): RemoteStockMove {
  return {
    id: asUuid(raw.id, "stockMove.id"),
    productId: asUuid(raw.productId, "stockMove.productId"),
    delta: Number(raw.delta),
    reason: String(raw.reason),
    unitCost: asCopJson(raw.unitCost, "unitCost"),
    supplierId:
      raw.supplierId == null ? null : asUuid(raw.supplierId, "stockMove.supplierId"),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export type RemoteExpense = {
  id: string;
  amount: number;
  category: string;
  method: string;
  note: string | null;
  occurredOn: string;
  createdAt: number;
};

export function mapExpense(raw: Record<string, unknown>): RemoteExpense {
  return {
    id: asUuid(raw.id, "expense.id"),
    amount: asCopJson(raw.amount, "amount"),
    category: String(raw.category ?? ""),
    method: String(raw.method),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export type RemoteSupplier = {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  createdAt: number;
};

export function mapSupplier(raw: Record<string, unknown>): RemoteSupplier {
  return {
    id: asUuid(raw.id, "supplier.id"),
    name: String(raw.name ?? ""),
    phone: raw.phone == null ? null : String(raw.phone),
    notes: raw.notes == null ? null : String(raw.notes),
    createdAt: asIsoEpoch(raw.createdAt),
  };
}

export type RemoteReturnLine = {
  id: string;
  saleLineId: string;
  productId: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
};

export type RemoteReturn = {
  id: string;
  saleId: string;
  refundAmount: number;
  debtReduced: number;
  method: string | null;
  /** BUG-61-1 — per-method refund breakdown (absent on old servers). */
  refunds?: Array<{ method: string; amount: number }>;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  /** C04 — remainder kept as saldo a favor. */
  toCredit?: number;
  remainderMode?: "refund" | "credit" | null;
  needsReview?: boolean;
  allocations?: RemoteAllocation[];
  lines: RemoteReturnLine[];
};

export function mapReturn(raw: Record<string, unknown>): RemoteReturn {
  const linesRaw = Array.isArray(raw.lines) ? raw.lines : [];
  return {
    id: asUuid(raw.id, "return.id"),
    saleId: asUuid(raw.saleId, "return.saleId"),
    refundAmount: asCopJson(raw.refundAmount, "refundAmount"),
    debtReduced: asCopJson(raw.debtReduced, "debtReduced"),
    method: raw.method == null ? null : String(raw.method),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
    ...(raw.toCredit != null ? { toCredit: asCopJson(raw.toCredit, "toCredit") } : {}),
    ...(raw.remainderMode === "refund" || raw.remainderMode === "credit" ? { remainderMode: raw.remainderMode } : {}),
    ...(raw.needsReview === true ? { needsReview: true } : {}),
    ...(Array.isArray(raw.allocations) ? { allocations: mapAllocations(raw.allocations) } : {}),
    ...(Array.isArray(raw.refunds)
      ? {
          refunds: (raw.refunds as Array<Record<string, unknown>>).map((p) => ({
            method: String(p.method),
            amount: asCopJson(p.amount, "return.refunds.amount"),
          })),
        }
      : {}),
    lines: linesRaw.map((line) => {
      const l = line as Record<string, unknown>;
      return {
        id: asUuid(l.id, "returnLine.id"),
        saleLineId: asUuid(l.saleLineId, "returnLine.saleLineId"),
        productId: asUuid(l.productId, "returnLine.productId"),
        qty: Number(l.qty),
        unitPrice: asCopJson(l.unitPrice, "unitPrice"),
        unitCost: asCopJson(l.unitCost, "unitCost"),
      };
    }),
  };
}

export type RemoteInitialDebt = {
  id: string;
  customerId: string;
  amount: number;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  /** C04 — still owed on this initial debt (ledger only). */
  openBalance?: number;
};

export function mapInitialDebt(raw: Record<string, unknown>): RemoteInitialDebt {
  return {
    id: asUuid(raw.id, "initialDebt.id"),
    customerId: asUuid(raw.customerId, "initialDebt.customerId"),
    amount: asCopJson(raw.amount, "amount"),
    note: raw.note == null ? null : String(raw.note),
    occurredOn: asDateKey(raw.occurredOn),
    createdAt: asIsoEpoch(raw.createdAt),
    ...(raw.openBalance != null ? { openBalance: asCopJson(raw.openBalance, "openBalance") } : {}),
  };
}

export type RemoteStats = {
  period: string;
  from: string;
  to: string;
  ventas: number;
  ventasCount: number;
  devoluciones: number;
  devolucionesCount: number;
  recibido: number;
  recibidoEfectivo: number;
  recibidoNequi: number;
  /** B3: dinero recibido por transferencia (never caja). 0 when an older server omits it. */
  recibidoTransferencia?: number;
  porCobrar: number;
  gaste: number;
  inverti: number;
  ganancia: number;
  valorInventario: number;
  stockBajo: number;
  emptyPeriod: boolean;
};


/** B5 — apartado (fashion). Money in integer COP; the day color index is fixed by createdBusinessDate. */
export type RemoteLayawayStatus = "activo" | "listo" | "entregado" | "cancelado";
export type RemoteLayaway = {
  id: string;
  number: string | null;
  status: RemoteLayawayStatus;
  customerId: string | null;
  customerName: string;
  phone: string | null;
  createdBusinessDate: string;
  colorIndex: number;
  dueDate: string | null;
  total: number;
  paid: number;
  balance: number;
  refunded: number;
  retained: number | null;
  retainReason: string | null;
  note: string | null;
  saleId: string | null;
  createdAt: number;
  lines: Array<{ id: string; productId: string; variantId: string | null; productName: string; qty: number; unitPrice: number; lineTotal: number }>;
  payments: Array<{ id: string; kind: "deposit" | "payment" | "refund"; amount: number; method: string | null; businessDate: string; paidAt: number }>;
  events: Array<{ id: string; kind: string; amount: number | null; note: string | null; at: number }>;
  /** Only in the Entregar response. */
  sale?: { id: string; number: string | null } | null;
  /** B5 (decision 9): the delivered sale was voided; the apartado stays «entregado». */
  saleVoid?: { reversalId: string; number: string } | null;
};

const LAYAWAY_STATUSES: readonly RemoteLayawayStatus[] = ["activo", "listo", "entregado", "cancelado"];

export function mapLayaway(raw: Record<string, unknown>): RemoteLayaway {
  const status = LAYAWAY_STATUSES.includes(raw.status as RemoteLayawayStatus) ? (raw.status as RemoteLayawayStatus) : null;
  if (!status) throw new ContractError("layaway.status: unknown value");
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  const sale = raw.sale as Record<string, unknown> | null | undefined;
  return {
    id: asUuid(raw.id, "layaway.id"),
    number: raw.number == null ? null : String(raw.number),
    status,
    customerId: raw.customerId == null ? null : String(raw.customerId),
    customerName: String(raw.customerName ?? ""),
    phone: raw.phone == null ? null : String(raw.phone),
    createdBusinessDate: asDateKey(raw.createdBusinessDate),
    colorIndex: Number(raw.colorIndex ?? 0),
    dueDate: raw.dueDate == null ? null : asDateKey(raw.dueDate),
    total: asCopJson(raw.total, "layaway.total"),
    paid: asCopJson(raw.paid ?? 0, "layaway.paid"),
    balance: asCopJson(raw.balance ?? 0, "layaway.balance"),
    refunded: asCopJson(raw.refunded ?? 0, "layaway.refunded"),
    retained: raw.retained == null ? null : asCopJson(raw.retained, "layaway.retained"),
    retainReason: raw.retainReason == null ? null : String(raw.retainReason),
    note: raw.note == null ? null : String(raw.note),
    ...(raw.saleVoid && typeof raw.saleVoid === "object"
      ? {
          saleVoid: {
            reversalId: String((raw.saleVoid as Record<string, unknown>).reversalId),
            number: String((raw.saleVoid as Record<string, unknown>).number),
          },
        }
      : {}),
    saleId: raw.saleId == null ? null : String(raw.saleId),
    createdAt: asIsoEpoch(raw.createdAt),
    lines: arr(raw.lines).map((l) => ({
      id: String(l.id),
      productId: String(l.productId),
      variantId: l.variantId == null ? null : String(l.variantId),
      productName: String(l.productName ?? ""),
      qty: Number(l.qty),
      unitPrice: asCopJson(l.unitPrice, "layaway.line.unitPrice"),
      lineTotal: asCopJson(l.lineTotal, "layaway.line.lineTotal"),
    })),
    payments: arr(raw.payments).map((p) => ({
      id: String(p.id),
      kind: p.kind === "deposit" || p.kind === "refund" ? p.kind : "payment",
      amount: asCopJson(p.amount, "layaway.payment.amount"),
      method: p.method == null ? null : String(p.method),
      businessDate: asDateKey(p.businessDate),
      paidAt: asIsoEpoch(p.paidAt),
    })),
    events: arr(raw.events).map((e) => ({
      id: String(e.id),
      kind: String(e.kind),
      amount: e.amount == null ? null : asCopJson(e.amount, "layaway.event.amount"),
      note: e.note == null ? null : String(e.note),
      at: asIsoEpoch(e.at),
    })),
    ...(sale !== undefined ? { sale: sale ? { id: String(sale.id), number: sale.number == null ? null : String(sale.number) } : null } : {}),
  };
}
