import type { ProductKind } from "../../domain/types";
/**
 * M6 local cache shapes. PKs are client UUIDs.
 * stock / debt / avgCost / expected* are CACHE / OPTIMISTIC — PostgreSQL is
 * the financial authority. Do not treat these as source of truth.
 */
import type { CustomerCatalogProduct, CustomerLedger } from "../http/customer-api";

export type CatalogResource = "products" | "customers" | "suppliers";

export type HistoryResource =
  | "history:sales"
  | "history:ledgers"
  | "history:cash"
  | "history:moves";

export type CacheResource = CatalogResource | HistoryResource;

export type LocalCacheMeta = {
  /** `${businessId}::${resource}` — not a UUID. */
  id: string;
  businessId: string;
  resource: CacheResource;
  cachedAt: number;
};

/**
 * M6.10 — Customer portal ledger snapshot. Keyed by customerId (the portal
 * never uses businessId; identity comes from the token). Read-only copy of
 * the last successful GET /customer/me/ledger. Never invent rows: presence
 * of the row means "cached", even when the ledger itself is empty.
 */
export type CustomerLedgerSnapshot = {
  customerId: string;
  ledger: CustomerLedger;
  capturedAt: number;
};

/**
 * Portal product catalog snapshot. Same keying and honesty rules as the
 * ledger cache: presence means "cached", products carry only the public
 * storefront fields (no cost, no supplier, no internal ids).
 */
export type PortalCatalogSnapshot = {
  customerId: string;
  products: CustomerCatalogProduct[];
  capturedAt: number;
};

export type PrepTaskStatus = "pending" | "running" | "done" | "failed";

export type PrepTaskRecord = {
  key: string;
  status: PrepTaskStatus;
  error: string | null;
  finishedAt: number | null;
  /** Optional human diagnostic (e.g. storage figures). Never required. */
  detail?: string | null;
};

/**
 * Offline preparation readiness (admin, per business). Records that the
 * device warmed the documents + catalogs the offline flows need. Never
 * stores business data itself.
 */
/**
 * Generic server snapshot for offline display (dashboard, stats). Keyed
 * `${businessId}::<kind>` so tenants never mix. Presence means "cached",
 * even when the payload itself reports an empty period.
 */
export type LocalSnapshot = {
  id: string;
  businessId: string;
  kind: string;
  payload: unknown;
  capturedAt: number;
};

export type PrepReadiness = {
  /** `readiness::<businessId>`. */
  id: string;
  businessId: string;
  status: "ready" | "failed";
  prepVersion: number;
  dbVersion: number;
  completedAt: number;
  tasks: PrepTaskRecord[];
};

export type LocalEntityId = string;

export type OutboxStatus = "pending" | "in_flight" | "synced" | "failed";

export type OutboxEntity =
  | "product"
  | "productImage"
  | "preparation"
  | "customer"
  | "supplier"
  | "sale"
  | "saleLine"
  | "saleReturn"
  | "saleReturnLine"
  | "customerPayment"
  | "initialDebt"
  | "stockMove"
  | "cashSession"
  | "cashMove"
  | "expense"
  /** C01.1 — server trace of a rejection/discard; never discardable. */
  | "clientEvent";

export type OutboxOperation =
  | "create"
  | "patch"
  | "archive"
  | "surtir"
  | "shrink"
  | "open"
  | "close"
  | "carry"
  | "assign"
  | "pay"
  | "remove"
  | "return"
  | "record";

export type LocalProductImage = {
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

export type LocalProduct = {
  id: string;
  businessId: string;
  name: string;
  category: string;
  description?: string | null;
  price: number;
  /** CACHE / OPTIMISTIC — server weighted average. */
  avgCost: number;
  /** CACHE / OPTIMISTIC — server stock. */
  stock: number;
  lowStockAt: number;
  /** False = supply/combo: purchasable, never sold directly. Missing = true. */
  sellable?: boolean;
  /** TICKET-A. Missing on rows cached before Dexie v10 (unknown). */
  kind?: ProductKind;
  archivedAt: string | null;
  /** Request id while this locally-created row is pending/syncing. */
  requestId?: string;
  createdAt: number;
  updatedAt: number;
  /** Mirror of the server gallery (position order). Managed by sync. */
  images: LocalProductImage[];
  /** B4 — CACHE / OPTIMISTIC mirror of the server variants (fashion). */
  variants?: Array<{ id: string; productId: string; size: string | null; color: string | null; sku: string | null; stock: number }>;
};

/** Preparation record: combo → finished units. Immutable history. */
export type LocalPreparation = {
  id: string;
  businessId: string;
  sourceId: string;
  sourceName: string;
  targetId: string;
  targetName: string;
  qty: number;
  /** null = pending/unknown. 0 = real zero (gifted batch). */
  unitCost: number | null;
  note: string | null;
  /** Request id while this locally-created row is pending/syncing. */
  requestId?: string;
  occurredOn: string;
  createdAt: number;
};

/** Offline-selected photo waiting for upload. Blob is deleted after sync. */
export type LocalPendingMedia = {
  id: string;
  businessId: string;
  productId: string;
  requestId: string;
  fileName: string;
  mime: string;
  size: number;
  blob: Blob;
  position: number | null;
  isPrimary: boolean;
  altText: string | null;
  status: "pending" | "uploading" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: number;
};

export type LocalCustomer = {
  id: string;
  businessId: string;
  /** null until the server assigns DC-NNNN. Never invent DC-TEMP / DC-PENDING. */
  code: string | null;
  /** Request id while this locally-created row is pending/syncing. */
  requestId?: string;
  name: string;
  phone: string | null;
  /** CACHE / OPTIMISTIC — server debt. */
  debt: number;
  /** C04 — CACHE of the server saldo a favor (never spent offline, J3). */
  creditBalance?: number;
  archivedAt: string | null;
  createdAt: number;
  updatedAt: number;
};

export type LocalSupplier = {
  id: string;
  businessId: string;
  name: string;
  /** Request id while this locally-created row is pending/syncing. */
  requestId?: string;
  phone: string | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
};

export type LocalSale = {
  id: string;
  businessId: string;
  customerId: string | null;
  paymentKind: "paid" | "partial" | "credit";
  method: "Efectivo" | "Nequi" | "Transferencia" | null;
  saleTotal: number;
  amountReceived: number;
  credit: number;
  requestId: string;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  updatedAt: number;
  /** C03 — device time the sale was registered (epoch ms). */
  occurredAt?: number;
  /** C09 — server number (DC-000125) once synced; not indexed (no Dexie bump). */
  number?: string;
};

export type LocalSaleLine = {
  id: string;
  businessId: string;
  saleId: string;
  productId: string;
  /** B4: retain the sold size/color through offline history and sync. */
  variantId?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
  createdAt: number;
};

export type LocalSaleReturn = {
  id: string;
  businessId: string;
  saleId: string;
  refundAmount: number;
  debtReduced: number;
  method: "Efectivo" | "Nequi" | "Transferencia" | null;
  requestId: string;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  updatedAt: number;
};

export type LocalSaleReturnLine = {
  id: string;
  businessId: string;
  returnId: string;
  saleLineId: string;
  productId: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  createdAt: number;
};

export type LocalStockMove = {
  id: string;
  businessId: string;
  productId: string;
  /** Fashion size/color variant affected by this stock movement. */
  variantId?: string | null;
  delta: number;
  reason: string;
  unitCost: number;
  supplierId: string | null;
  refType: string | null;
  refId: string | null;
  note: string | null;
  requestId: string | null;
  occurredOn: string;
  createdAt: number;
};

export type LocalCashSession = {
  id: string;
  businessId: string;
  localDate: string;
  openedAt: number;
  closedAt: number | null;
  openingFloat: number;
  /** False when the app has no reliable physical-cash starting point. Omitted on old cache rows = true. */
  openingFloatKnown?: boolean;
  openedAutomatically?: boolean;
  closingCount: number | null;
  /** SNAPSHOT at close — not live authority. */
  expectedEfectivo: number | null;
  expectedNequi: number | null;
  difference: number | null;
  closeMode?: string | null;
  carriedEfectivo?: number;
  /** C01 — closed with N rejected money operations unresolved («Cerrar igual»). */
  unresolvedCount?: number | null;
  unresolvedAmount?: number | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
  requestId?: string;
};

export type LocalCashMove = {
  id: string;
  businessId: string;
  amount: number;
  direction: "in" | "out";
  method: "Efectivo" | "Nequi" | "Transferencia";
  kind: string;
  sessionId: string | null;
  pendingForSessionId?: string | null;
  refType: string | null;
  refId: string | null;
  requestId: string | null;
  note: string | null;
  occurredOn: string;
  createdAt: number;
};

export type LocalExpense = {
  id: string;
  businessId: string;
  amount: number;
  category: string;
  note: string | null;
  method: "Efectivo" | "Nequi" | "Transferencia";
  requestId: string;
  occurredOn: string;
  createdAt: number;
};

export type LocalCustomerPayment = {
  id: string;
  businessId: string;
  customerId: string;
  amount: number;
  method: "Efectivo" | "Nequi" | "Transferencia";
  saleId: string | null;
  requestId: string;
  note: string | null;
  occurredOn: string;
  createdAt: number;
  /** C01/C03 — device time the money was received (epoch ms). */
  occurredAt?: number;
};

export type LocalInitialDebt = {
  id: string;
  businessId: string;
  customerId: string;
  amount: number;
  note: string | null;
  requestId: string;
  occurredOn: string;
  createdAt: number;
};

export type OutboxItem = {
  operationId: string;
  businessId: string;
  entity: OutboxEntity;
  operation: OutboxOperation;
  requestId: string;
  payload: unknown;
  dependsOn: string[];
  localCreatedAt: number;
  status: OutboxStatus;
  remoteId: string | null;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: number | null;
  /**
   * loop/v1 T-alto2 — set when the operation this row depended on was
   * discarded. `local`: the payload references that operation's local id
   * (never remapped to a server id), so the row can never be sent.
   * Optional, not indexed: no Dexie schema change.
   */
  discardedDependency?: { label: string; local: boolean } | null;
  /**
   * C01 — permanent server rejection metadata (not indexed). The local
   * effect is kept until the owner retries, corrects or discards.
   */
  rejection?: { code: string | null; at: number } | null;
  /** C01 — this operation was saved as the correction of another one. */
  replaces?: string | null;
};

/**
 * C01 / DC-14 — Audit trail of an outbox operation the owner discarded or
 * replaced with a correction. Never deleted by the app.
 */
export type LocalDiscardedOp = {
  id: string;
  operationId: string;
  businessId: string;
  entity: OutboxEntity;
  operation: OutboxOperation;
  requestId: string;
  payload: unknown;
  amount: number | null;
  customerId: string | null;
  lastError: string | null;
  rejectionCode: string | null;
  state: "discarded" | "replaced";
  replacedBy: string | null;
  localCreatedAt: number;
  discardedAt: number;
};
