import type { OutboxItem } from "@/data/local/types";
import { localRef } from "./local-ref";
import { ApiError, NetworkError } from "../errors";
import type { CreateSaleInput } from "../http/repository";
import type { RemoteReturn, RemoteSaleLine } from "../http/mappers";
import type { RemoteSale } from "../http/mappers";
import { getPwaApi } from "./api";
import { getHttpReturnable } from "./sales";
import { persistServerSale, loadLocalReturnable } from "./offline-returns";
import { getPwaAuthSession } from "../http/session";
import { getLocalDb } from "../local/db";
import { getOutboxStore, getOutboxSyncEngine, ConnectivityMonitor } from "../local/outbox";
import { getLocalStore } from "../local/store";
import { PENDING_CUSTOMER_MESSAGE } from "./offline-catalog";
import { isSuppressedLocalEffect } from "./pending-debt";
import { newEntityId } from "../local/ids";
import { addCop, mulCop, subCop } from "@/domain/money";
import { AMOUNT_TOO_LARGE_MESSAGE, MAX_COP_AMOUNT } from "@/domain/money/limits";
import type { LocalCustomer, LocalProduct, LocalSale, LocalSaleLine, LocalStockMove, LocalCashMove } from "../local/types";

export type CreateSaleResult =
  | { mode: "online"; sale: RemoteSale }
  | { mode: "offline"; saleId: string };

export type LocalSaleRow = RemoteSale & {
  pending: boolean;
  /** C01.1 — «Pendiente» or «Rechazada» (permanent rejection) for an unsynced local sale. */
  syncState?: "pending" | "rejected";
  /** C01.1 — server reason of the rejection. */
  rejectionReason?: string | null;
  /** C01.1 — local ref `L-AAMMDD-XXXX` of an unsynced sale (UX-C01 A6). */
  localRef?: string;
};

function localSaleToRow(
  sale: LocalSale,
  lines: LocalSaleLine[],
  pendingOrOp: boolean | OutboxItem | undefined,
): LocalSaleRow {
  const op = typeof pendingOrOp === "object" ? pendingOrOp : undefined;
  const pending = typeof pendingOrOp === "boolean" ? pendingOrOp : !!op && op.entity === "sale" && op.status !== "synced";
  const rejected = !!op && pending && op.status === "failed" && op.nextAttemptAt == null;
  return {
    ...(pending
      ? {
          syncState: rejected ? ("rejected" as const) : ("pending" as const),
          localRef: localRef(sale.id, op?.localCreatedAt ?? sale.createdAt),
          ...(rejected ? { rejectionReason: op?.lastError ?? null } : {}),
        }
      : {}),
    id: sale.id,
    customerId: sale.customerId,
    paymentKind: sale.paymentKind,
    method: sale.method,
    saleTotal: sale.saleTotal,
    amountReceived: sale.amountReceived,
    credit: sale.credit,
    note: sale.note,
    occurredOn: sale.occurredOn,
    createdAt: sale.createdAt,
    ...(sale.occurredAt != null ? { occurredAt: sale.occurredAt } : {}),
    // C09 T3 — the server number replaces the local ref once synced.
    ...(!pending && sale.number ? { number: sale.number } : {}),
    lines: lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      ...(l.variantId ? { variantId: l.variantId } : {}),
      productName: l.productName,
      qty: l.qty,
      unitPrice: l.unitPrice,
      unitCost: l.unitCost,
      lineTotal: l.lineTotal,
    })),
    pending,
  };
}


/**
 * Local-first sales read for offline lists/detail. Reads the same Dexie
 * rows the offline writer created; never invents rows. Pending is derived
 * from the sale's own outbox operation (operationId === sale id).
 */
export async function listLocalSales(businessId: string): Promise<LocalSaleRow[]> {
  const db = getLocalDb();
  const sales = await db.sales.where("businessId").equals(businessId).toArray();
  const rows: LocalSaleRow[] = [];
  for (const sale of sales.sort((a, b) => b.createdAt - a.createdAt)) {
    const op = await getOutboxStore().get(businessId, sale.id);
    if (op && op.entity === "sale" && isSuppressedLocalEffect(op)) continue;
    const lines = await db.saleLines.where("[businessId+saleId]").equals([businessId, sale.id]).toArray();
    rows.push(localSaleToRow(sale, lines, op && op.entity === "sale" ? op : false));
  }
  return rows;
}

export async function getLocalSale(
  businessId: string,
  saleId: string,
): Promise<LocalSaleRow | undefined> {
  const db = getLocalDb();
  const sale = await getLocalStoreSafe(businessId, saleId);
  if (!sale) return undefined;
  const lines = await db.saleLines.where("[businessId+saleId]").equals([businessId, sale.id]).toArray();
  const op = await getOutboxStore().get(businessId, sale.id);
  return localSaleToRow(sale, lines, op && op.entity === "sale" ? op : false);
}

async function getLocalStoreSafe(businessId: string, saleId: string) {
  return getLocalStore().sales.get(businessId, saleId);
}

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function paymentValues(input: CreateSaleInput, total: number) {
  const received = input.amountReceived;
  if (!Number.isInteger(received) || received < 0 || received > total) {
    throw new Error("El valor recibido no es válido.");
  }
  if (input.paymentKind === "paid" && received !== total) {
    throw new Error("La venta pagada debe recibirse completa.");
  }
  if (input.paymentKind === "credit" && received !== 0) {
    throw new Error("La venta fiada no recibe dinero.");
  }
  if (input.paymentKind === "partial" && (received <= 0 || received >= total)) {
    throw new Error("El abono debe ser mayor que 0 y menor que el total.");
  }
  if (received > 0 && input.method !== "Efectivo" && input.method !== "Nequi" && input.method !== "Transferencia") {
    throw new Error("Elige Efectivo, Nequi o Transferencia.");
  }
  return { received, credit: subCop(total, received) };
}

function variantLabelOf(v: { size: string | null; color: string | null }): string {
  return [v.size, v.color].filter((x) => x != null && x !== "").join(" · ");
}

async function createLocalSale(
  input: CreateSaleInput,
  businessId: string,
  requestId: string,
): Promise<string> {
  const db = getLocalDb();
  const now = Date.now();
  const occurredOn = todayLocal();

  return db.transaction(
    "rw",
    [
      db.products,
      db.customers,
      db.sales,
      db.saleLines,
      db.stockMoves,
      db.cashMoves,
      db.outbox,
    ],
    async () => {
      const existingOutbox = await db.outbox
        .where("[businessId+requestId]")
        .equals([businessId, requestId])
        .first();
      if (existingOutbox) return existingOutbox.operationId;

      if (!input.lines.length) throw new Error("Agrega al menos un producto.");

      const needsCustomer = input.paymentKind !== "paid";
      if (needsCustomer && !input.customerId) throw new Error("Selecciona un cliente.");

      const products = await db.products.where("businessId").equals(businessId).toArray();
      const customers = await db.customers.where("businessId").equals(businessId).toArray();
      const productById = new Map(products.map((p) => [p.id, p]));
      const customerById = new Map(customers.map((c) => [c.id, c]));

      if (needsCustomer && !customerById.has(input.customerId!)) {
        throw new Error("El cliente no está disponible sin conexión.");
      }

      let total = 0;
      const prepared: Array<{
        product: LocalProduct;
        variantId: string | null;
        variantLabel: string;
        lineId: string;
        qty: number;
        unitPrice: number;
        lineTotal: number;
      }> = [];

      for (const line of input.lines) {
        if (!Number.isInteger(line.qty) || line.qty <= 0) {
          throw new Error("La cantidad tiene que ser mayor a 0.");
        }
        const product = productById.get(line.productId);
        if (!product) throw new Error("El producto no está disponible sin conexión.");
        if (product.archivedAt) throw new Error(`El producto "${product.name}" está archivado.`);
        if (product.sellable === false || product.kind === "combo") {
          throw new Error(`El producto "${product.name}" es un insumo y no se puede vender.`);
        }
        if (product.stock < line.qty) throw new Error(`Stock insuficiente para "${product.name}".`);
        // B4 — a product with sizes/colors sells per variant (cached stock, the server re-checks on sync).
        const variants = product.variants ?? [];
        const variant = line.variantId ? variants.find((v) => v.id === line.variantId) : undefined;
        if (variants.length > 0 && !variant) throw new Error(`Elige la talla o el color de "${product.name}".`);
        if (variant && variant.stock < line.qty) {
          throw new Error(`Stock insuficiente para "${product.name} (${variantLabelOf(variant)})".`);
        }
        const unitPrice = line.unitPrice ?? product.price;
        if (!Number.isInteger(unitPrice) || unitPrice < 0) {
          throw new Error("El precio tiene que ser 0 o más.");
        }
        if (unitPrice > MAX_COP_AMOUNT) {
          throw new Error(AMOUNT_TOO_LARGE_MESSAGE);
        }
        const lineTotal = mulCop(unitPrice, line.qty);
        total = addCop(total, lineTotal);
        prepared.push({
          product,
          variantId: variant?.id ?? null,
          variantLabel: variant ? variantLabelOf(variant) : "",
          lineId: line.id ?? newEntityId(),
          qty: line.qty,
          unitPrice,
          lineTotal,
        });
      }

      if (total > MAX_COP_AMOUNT) {
        throw new Error(AMOUNT_TOO_LARGE_MESSAGE);
      }
      const { received, credit } = paymentValues(input, total);
      const saleId = newEntityId();

      const sale: LocalSale = {
        id: saleId,
        businessId,
        customerId: input.customerId ?? null,
        paymentKind: input.paymentKind,
        method: received > 0 ? input.method! : null,
        saleTotal: total,
        amountReceived: received,
        credit,
        requestId,
        note: input.note ?? null,
        occurredOn,
        createdAt: now,
        updatedAt: now,
        occurredAt: now,
      };
      await db.sales.put(sale);

      for (const row of prepared) {
        const lineId = row.lineId;
        const line: LocalSaleLine = {
          id: lineId,
          businessId,
          saleId,
          productId: row.product.id,
          ...(row.variantId ? { variantId: row.variantId } : {}),
          productName: row.variantLabel ? `${row.product.name} (${row.variantLabel})` : row.product.name,
          qty: row.qty,
          unitPrice: row.unitPrice,
          unitCost: row.product.avgCost,
          lineTotal: row.lineTotal,
          createdAt: now,
        };
        await db.saleLines.put(line);
        const nextStock = row.product.stock - row.qty;
        const nextVariants = row.variantId
          ? (row.product.variants ?? []).map((v) => (v.id === row.variantId ? { ...v, stock: v.stock - row.qty } : v))
          : row.product.variants;
        await db.products.put({ ...row.product, stock: nextStock, updatedAt: now, ...(nextVariants ? { variants: nextVariants } : {}) });
        row.product.stock = nextStock;
        if (nextVariants) row.product.variants = nextVariants;
        const move: LocalStockMove = {
          id: newEntityId(),
          businessId,
          productId: row.product.id,
          ...(row.variantId ? { variantId: row.variantId } : {}),
          delta: -row.qty,
          reason: "sale",
          unitCost: row.product.avgCost,
          supplierId: null,
          refType: "sale",
          refId: saleId,
          note: null,
          requestId,
          occurredOn,
          createdAt: now,
        };
        await db.stockMoves.put(move);
      }

      if (received > 0) {
        const move: LocalCashMove = {
          id: newEntityId(),
          businessId,
          amount: received,
          direction: "in",
          method: input.method!,
          kind: "sale",
          sessionId: null,
          refType: "sale",
          refId: saleId,
          requestId,
          note: input.note ?? null,
          occurredOn,
          createdAt: now,
        };
        await db.cashMoves.put(move);
      }

      if (credit > 0 && input.customerId) {
        const customer = customerById.get(input.customerId);
        if (!customer) throw new Error("El cliente no está disponible sin conexión.");
        if (customer.requestId) {
          const op = await db.outbox
            .where("[businessId+requestId]")
            .equals([businessId, customer.requestId])
            .first();
          if (op && op.status !== "synced") throw new Error(PENDING_CUSTOMER_MESSAGE);
        }
        const updated: LocalCustomer = {
          ...customer,
          debt: addCop(customer.debt, credit),
          updatedAt: now,
        };
        await db.customers.put(updated);
      }

      await db.outbox.put({
        operationId: saleId,
        businessId,
        entity: "sale",
        operation: "create",
        requestId,
        payload: {
          ...input,
          lines: prepared.map((row) => ({
            id: row.lineId,
            productId: row.product.id,
            ...(row.variantId ? { variantId: row.variantId } : {}),
            qty: row.qty,
            unitPrice: row.unitPrice,
          })),
          // C03 — the server keeps when the sale really happened.
          occurredAt: new Date(now).toISOString(),
        },
        dependsOn: [],
        localCreatedAt: now,
        status: "pending",
        remoteId: null,
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
      });

      return saleId;
    },
  );
}

/** C04 J3 — copy when «Usar saldo a favor» meets a dropped connection. */
export const SALDO_NEEDS_CONNECTION =
  "Sin conexión. El saldo a favor se usa con conexión: quita «Usar saldo a favor» para guardar la venta.";

export async function createSaleWithOfflineFallback(
  input: CreateSaleInput,
  requestId: string,
): Promise<CreateSaleResult> {
  const stamped: CreateSaleInput = {
    ...input,
    lines: input.lines.map((line) => ({
      ...line,
      id: line.id ?? newEntityId(),
    })),
  };
  try {
    const sale = await getPwaApi().sales.create(stamped, requestId);
    const businessId = getPwaAuthSession().businessId;
    if (businessId) await persistServerSale(businessId, sale);
    return { mode: "online", sale };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    // C04 J3 / T34 — saldo a favor is used only online; never queued.
    if (stamped.applyCredit) throw new Error(SALDO_NEEDS_CONNECTION);
    const businessId = getPwaAuthSession().businessId;
    if (!businessId) throw new Error("Selecciona el negocio antes de vender.");
    const { applyCredit: _drop, ...queued } = stamped;
    void _drop;
    const saleId = await createLocalSale(queued, businessId, requestId);
    return { mode: "offline", saleId };
  }
}

export type SalesListResult = {
  sales: LocalSaleRow[];
  source: "server" | "cache";
};

/**
 * Ventas list with an honest offline fallback. Online returns the server
 * list; only a NetworkError falls back to local Dexie rows (which carry
 * their pending flag). Any other error is rethrown: an empty array always
 * means "no sales", never "could not reach the server".
 */
async function mergePendingLocalSales(
  businessId: string | null | undefined,
  serverSales: RemoteSale[],
): Promise<LocalSaleRow[]> {
  const fromServer: LocalSaleRow[] = serverSales.map((s) => ({ ...s, pending: false }));
  if (!businessId) return fromServer;
  const serverIds = new Set(serverSales.map((s) => s.id));
  const serverLineIds = new Set(serverSales.flatMap((s) => s.lines.map((l) => l.id)));
  const locals = (await listLocalSales(businessId)).filter((r) => r.pending);
  if (locals.length === 0) return fromServer;
  const pending: LocalSaleRow[] = [];
  for (const local of locals) {
    if (serverIds.has(local.id)) continue;
    if (local.lines.some((l) => serverLineIds.has(l.id))) continue;
    const op = await getOutboxStore().get(businessId, local.id);
    if (op?.remoteId && serverIds.has(op.remoteId)) continue;
    pending.push(local);
  }
  if (pending.length === 0) return fromServer;
  return [...pending, ...fromServer].sort((a, b) => b.createdAt - a.createdAt);
}

export async function listSalesWithOfflineFallback(): Promise<SalesListResult> {
  try {
    const sales = await getPwaApi().sales.list();
    return {
      sales: await mergePendingLocalSales(getPwaAuthSession().businessId, sales),
      source: "server",
    };
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    const businessId = getPwaAuthSession().businessId;
    if (!businessId) throw error;
    return { sales: await listLocalSales(businessId), source: "cache" };
  }
}

export type SalesScreenResult = SalesListResult & {
  /** Online read failed (5xx/timeout): local rows are this phone's only, maybe incomplete. */
  failed: boolean;
};

/**
 * Ventas screen read. Same as listSalesWithOfflineFallback, plus B3 for a
 * failed online read (5xx, or a transport failure while the device says it
 * is online, i.e. a timeout): this phone's sales with failed=true, or the
 * original error when there are none (never a false "Sin ventas").
 * Truly offline keeps the existing behaviour.
 */
export async function listSalesForScreen(): Promise<SalesScreenResult> {
  try {
    const sales = await getPwaApi().sales.list();
    return {
      sales: await mergePendingLocalSales(getPwaAuthSession().businessId, sales),
      source: "server",
      failed: false,
    };
  } catch (error) {
    const serverDown = error instanceof ApiError && error.status >= 500;
    const network = error instanceof NetworkError;
    if (!serverDown && !network) throw error;
    const businessId = getPwaAuthSession().businessId;
    if (!businessId) throw error;
    const sales = await listLocalSales(businessId);
    const onlineNow = typeof navigator !== "undefined" && navigator.onLine !== false;
    const failed = serverDown || onlineNow;
    if (failed && sales.length === 0) throw error;
    return { sales, source: "cache", failed };
  }
}

export type SaleDetailResult = {
  sale: LocalSaleRow;
  lines: Array<RemoteSaleLine & { returnedQty: number; remaining: number }>;
  remainingValue: number;
  returns: RemoteReturn[];
  source: "server" | "cache";
  returnPending: boolean;
};

/**
 * Sale detail that also resolves locally-created sales. The server never
 * saw the local UUID, so a null server lookup falls back to the Dexie
 * row (served with its pending flag) instead of a "not found".
 */
export async function getSaleDetailWithOfflineFallback(
  saleId: string,
): Promise<SaleDetailResult | null> {
  // C01.1 — a sale still in the outbox (pending or «Rechazada») only exists on
  // this phone under its local id: read it locally, never ask the server.
  const owner = getPwaAuthSession().businessId;
  if (owner) {
    const op = await getOutboxStore().get(owner, saleId);
    if (op && op.entity === "sale" && op.status !== "synced") {
      const local = await loadLocalReturnable(owner, saleId);
      const row = await getLocalSale(owner, saleId);
      if (local && row) {
        return {
          ...local,
          sale: { ...local.sale, syncState: row.syncState, rejectionReason: row.rejectionReason, localRef: row.localRef },
        } as SaleDetailResult;
      }
      if (local) return local;
    }
  }
  try {
    const found = await getHttpReturnable(saleId);
    if (found) {
      const businessId = getPwaAuthSession().businessId;
      if (businessId) await persistServerSale(businessId, found.sale, found.returns);
      return {
        sale: { ...found.sale, pending: false },
        lines: found.lines,
        remainingValue: found.remainingValue,
        returns: found.returns,
        source: "server",
        returnPending: false,
      };
    }
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    const businessId = getPwaAuthSession().businessId;
    const local = businessId ? await loadLocalReturnable(businessId, saleId) : null;
    if (!local) throw error;
    return local;
  }
  const businessId = getPwaAuthSession().businessId;
  if (!businessId) return null;
  return loadLocalReturnable(businessId, saleId);
}

function saleRequestBody(payload: unknown): CreateSaleInput {
  const raw = payload as CreateSaleInput & { optimisticApplied?: unknown };
  return {
    lines: raw.lines,
    paymentKind: raw.paymentKind,
    amountReceived: raw.amountReceived,
    ...(raw.customerId ? { customerId: raw.customerId } : {}),
    ...(raw.method ? { method: raw.method } : {}),
    ...(raw.note ? { note: raw.note } : {}),
    ...(raw.occurredAt ? { occurredAt: raw.occurredAt } : {}),
  };
}

function effectApplied(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return true;
  return (payload as { optimisticApplied?: unknown }).optimisticApplied !== false;
}

async function setOptimisticApplied(
  businessId: string,
  operationId: string,
  applied: boolean,
): Promise<void> {
  const db = getLocalDb();
  const op = await db.outbox.get(operationId);
  if (!op || op.businessId !== businessId || !op.payload || typeof op.payload !== "object") return;
  await db.outbox.put({
    ...op,
    payload: {
      ...(op.payload as Record<string, unknown>),
      optimisticApplied: applied,
      ...(applied ? { optimisticAppliedAt: Date.now() } : {}),
    },
  });
}

/** A manual retry must re-apply the effect that a rejection rolled back. */
async function ensureSaleOptimistic(businessId: string, operationId: string): Promise<void> {
  const db = getLocalDb();
  const op = await db.outbox.get(operationId);
  if (!op || op.businessId !== businessId || effectApplied(op.payload)) return;
  const sale = await db.sales.get(operationId);
  if (!sale || sale.businessId !== businessId) return;
  const lines = await db.saleLines.where("[businessId+saleId]").equals([businessId, sale.id]).toArray();
  const now = Date.now();
  for (const line of lines) {
    const product = await db.products.get(line.productId);
    if (product && product.businessId === businessId) {
      const nextVariants = line.variantId
        ? (product.variants ?? []).map((variant) =>
            variant.id === line.variantId ? { ...variant, stock: variant.stock - line.qty } : variant,
          )
        : product.variants;
      await db.products.put({
        ...product,
        stock: product.stock - line.qty,
        ...(nextVariants ? { variants: nextVariants } : {}),
        updatedAt: now,
      });
    }
    const move: LocalStockMove = {
      id: newEntityId(),
      businessId,
      productId: line.productId,
      ...(line.variantId ? { variantId: line.variantId } : {}),
      delta: -line.qty,
      reason: "sale",
      unitCost: line.unitCost,
      supplierId: null,
      refType: "sale",
      refId: sale.id,
      note: null,
      requestId: op.requestId,
      occurredOn: sale.occurredOn,
      createdAt: now,
    };
    await db.stockMoves.put(move);
  }
  if (sale.amountReceived > 0 && sale.method) {
    const cash: LocalCashMove = {
      id: newEntityId(),
      businessId,
      amount: sale.amountReceived,
      direction: "in",
      method: sale.method,
      kind: "sale",
      sessionId: null,
      refType: "sale",
      refId: sale.id,
      requestId: op.requestId,
      note: sale.note,
      occurredOn: sale.occurredOn,
      createdAt: now,
    };
    await db.cashMoves.put(cash);
  }
  if (sale.credit > 0 && sale.customerId) {
    const customer = await db.customers.get(sale.customerId);
    if (customer && customer.businessId === businessId) {
      await db.customers.put({
        ...customer,
        debt: addCop(customer.debt, sale.credit),
        updatedAt: now,
      });
    }
  }
  await setOptimisticApplied(businessId, operationId, true);
}

export async function syncPendingSales(businessId: string) {
  return getOutboxSyncEngine().flush(businessId, async (item) => {
    if (item.entity !== "sale" || item.operation !== "create") {
      throw new Error("Operación de outbox no compatible con M6.5.");
    }
    await ensureSaleOptimistic(businessId, item.operationId);
    const current = await getLocalDb().outbox.get(item.operationId);
    try {
      const remote = await getPwaApi().sales.create(
        saleRequestBody(current?.payload ?? item.payload),
        item.requestId,
      );
      // C09 T3 — keep the server number on the local row (it replaces L-…).
      if (remote && typeof remote.number === "string" && remote.number) {
        await getLocalDb().sales.update(item.operationId, { number: remote.number });
      }
      return { remoteId: remote.id };
    } catch (error) {
      // C01 / DC-01 — a permanent rejection keeps the local record and its effect
      // («Rechazada») until the owner retries, corrects or discards it.
      throw error;
    }
  }, (item) => item.entity === "sale" && item.operation === "create");
}

let stopSalesSync: (() => void) | null = null;

export function startSalesSync(): () => void {
  if (stopSalesSync) return stopSalesSync;
  const monitor = new ConnectivityMonitor();
  const sync = () => {
    const businessId = getPwaAuthSession().businessId;
    if (businessId && monitor.online) void syncPendingSales(businessId);
  };
  monitor.start();
  monitor.refresh();
  sync();
  const unsubscribe = monitor.subscribe((online) => {
    if (online) sync();
  });
  stopSalesSync = () => {
    unsubscribe();
    monitor.stop();
    stopSalesSync = null;
  };
  return stopSalesSync;
}
