"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { PayMethod, ProductKind } from "@/domain/types";
import { AMOUNT_TOO_LARGE_MESSAGE, exceedsMaxCop, parseAmountInput } from "@/domain/money/limits";
import {
  INVENTORY_ERRORS,
  INVENTORY_TOASTS,
  validateMotivo,
  validatePreparationForm,
  validateShrinkQty,
  validateSurtirForm,
  type ShrinkReason,
} from "@/domain/inventory";
import { ApiError } from "@/data/errors";
import { getPwaApi } from "@/data/pwa/api";
import {
  listPreparationsWithOfflineFallback,
  prepararWithOfflineFallback,
} from "@/data/pwa/offline-production";
import {
  getCachedProduct,
  getCachedSupplier,
  listCachedProductsResult,
  listCachedSuppliersResult,
  peekLocalProducts,
  peekLocalSuppliers,
} from "@/data/pwa/catalog";
import { EMPTY_LIST_STATUS, listErrorMessage, type ListReadStatus } from "@/data/pwa/list-status";
import type { RemotePreparation, RemoteProduct, RemoteStockMove, RemoteSupplier } from "@/data/http/mappers";
import {
  archiveProductWithOfflineFallback,
  createProductWithOfflineFallback,
  createSupplierWithOfflineFallback,
  patchProductWithOfflineFallback,
  patchSupplierWithOfflineFallback,
} from "@/data/pwa/offline-catalog";
import {
  listLocalStockMoves,
  listLocalSurtidas,
  shrinkWithOfflineFallback,
  surtirWithOfflineFallback,
} from "@/data/pwa/offline-operations";
import { NetworkError } from "@/data/errors";
import { deriveRequestId } from "@/domain/requestId";

export type PwaSupplierSurtir = {
  moveId: string;
  createdAt: number;
  productId: string;
  productName: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  method: string | null;
};

type InventoryState = {
  products: RemoteProduct[];
  suppliers: RemoteSupplier[];
  /** B3: products list read status (never a false empty). */
  listStatus: ListReadStatus;
  loading: boolean;
  lastToast: string | null;
};

const listeners = new Set<() => void>();

let state: InventoryState = {
  products: [],
  suppliers: [],
  listStatus: EMPTY_LIST_STATUS,
  loading: false,
  lastToast: null,
};

function emit() {
  listeners.forEach((l) => l());
}

function setState(patch: Partial<InventoryState>) {
  state = { ...state, ...patch };
  emit();
}

function fail(e: unknown): never {
  if (e instanceof ApiError) throw new Error(e.message);
  if (e instanceof Error) throw e;
  throw new Error("Algo salió mal.");
}

function todayLocalDateInput(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const inventoryStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot(): InventoryState {
    return state;
  },
  todayLocalDateInput,
  async refreshProducts(): Promise<RemoteProduct[]> {
    setState({ loading: true });
    try {
      const result = await listCachedProductsResult();
      const products = result.data;
      setState({ products, loading: false, listStatus: { source: result.source, cachedAt: result.cachedAt, error: null } });
      return products;
    } catch (e) {
      setState({ loading: false, listStatus: { ...state.listStatus, error: listErrorMessage(e) } });
      fail(e);
    }
  },
  async refreshSuppliers(): Promise<RemoteSupplier[]> {
    try {
      const suppliers = (await listCachedSuppliersResult()).data;
      setState({ suppliers });
      return suppliers;
    } catch (e) {
      fail(e);
    }
  },
  async refreshAll(): Promise<void> {
    setState({ loading: true });
    let productsSettled = false;
    let suppliersSettled = false;
    // Hero-first paint: this device's rows while a slow server read runs.
    if (state.products.length === 0) {
      void peekLocalProducts().then((rows) => {
        if (!productsSettled && rows && rows.length > 0 && state.products.length === 0) setState({ products: rows });
      });
    }
    if (state.suppliers.length === 0) {
      void peekLocalSuppliers().then((rows) => {
        if (!suppliersSettled && rows && rows.length > 0 && state.suppliers.length === 0) setState({ suppliers: rows });
      });
    }
    try {
      // Products and suppliers settle independently: one failing must not hide the other.
      const [products, suppliers] = await Promise.allSettled([
        listCachedProductsResult(),
        listCachedSuppliersResult(),
      ]);
      productsSettled = true;
      suppliersSettled = true;
      if (products.status === "fulfilled") {
        setState({
          products: products.value.data,
          listStatus: { source: products.value.source, cachedAt: products.value.cachedAt, error: null },
        });
      } else {
        setState({ listStatus: { ...state.listStatus, error: listErrorMessage(products.reason) } });
      }
      if (suppliers.status === "fulfilled") setState({ suppliers: suppliers.value.data });
      setState({ loading: false });
      if (products.status === "rejected") fail(products.reason);
      if (suppliers.status === "rejected") fail(suppliers.reason);
    } catch (e) {
      productsSettled = true;
      suppliersSettled = true;
      setState({ loading: false });
      fail(e);
    }
  },
  /** Only a real 404 means "not found"; any other error reaches the page (No se pudo cargar + Reintentar). */
  async getProduct(id: string): Promise<RemoteProduct | undefined> {
    try {
      return await getCachedProduct(id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return undefined;
      throw e;
    }
  },
  /** Only a real 404 means "not found"; any other error reaches the page (No se pudo cargar + Reintentar). */
  async getSupplier(id: string): Promise<RemoteSupplier | undefined> {
    try {
      return await getCachedSupplier(id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return undefined;
      throw e;
    }
  },
  async listProductMoves(productId: string): Promise<RemoteStockMove[]> {
    try {
      return await getPwaApi().inventory.moves(productId);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      return listLocalStockMoves(productId);
    }
  },
  async listSupplierSurtidas(supplierId: string): Promise<PwaSupplierSurtir[]> {
    try {
      return await this.listSupplierSurtidasOnline(supplierId);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      return listLocalSurtidas(supplierId);
    }
  },
  async listSupplierSurtidasOnline(supplierId: string): Promise<PwaSupplierSurtir[]> {
    const rows = await getPwaApi().suppliers.surtidas(supplierId);
    return rows.map((r) => ({
      ...r,
      createdAt:
        typeof r.createdAt === "number"
          ? r.createdAt
          : Date.parse(String(r.createdAt)),
    }));
  },
  async createProduct(input: {
    name: string;
    category?: string;
    description?: string | null;
    priceRaw: string;
    stockRaw?: string;
    avgCostRaw?: string;
    gifted?: boolean;
    sellable?: boolean;
    kind?: ProductKind;
  }): Promise<{ id: string; mode: "online" | "offline" }> {
    const name = input.name.trim();
    if (!name) throw new Error(INVENTORY_ERRORS.emptyProductName);
    if (exceedsMaxCop(input.priceRaw.trim()) || exceedsMaxCop((input.avgCostRaw ?? "").trim())) {
      throw new Error(AMOUNT_TOO_LARGE_MESSAGE);
    }
    const price = Number.parseInt(input.priceRaw.trim() || "0", 10);
    if (!Number.isFinite(price) || price < 0 || !Number.isInteger(price)) {
      throw new Error(INVENTORY_ERRORS.badCost);
    }
    const stock = Number.parseInt(input.stockRaw?.trim() || "0", 10);
    if (!Number.isFinite(stock) || stock < 0 || !Number.isInteger(stock)) {
      throw new Error(INVENTORY_ERRORS.notPositive);
    }
    const gifted = Boolean(input.gifted);
    const avgCost = gifted
      ? 0
      : Number.parseInt(input.avgCostRaw?.trim() || "0", 10) || 0;
    if (stock > 0 && avgCost <= 0 && !gifted) {
      throw new Error(INVENTORY_ERRORS.needCost);
    }
    try {
      const result = await createProductWithOfflineFallback(
        {
          name,
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          price,
          stock,
          avgCost,
          lowStockAt: 5,
          gifted,
          sellable: input.sellable,
          kind: input.kind,
        },
        crypto.randomUUID(),
      );
      await this.refreshProducts();
      setState({
        lastToast:
          result.mode === "offline"
            ? "Producto guardado sin conexión"
            : INVENTORY_TOASTS.productSaved,
      });
      return {
        id: result.mode === "offline" ? result.productId : result.product.id,
        mode: result.mode,
      };
    } catch (e) {
      fail(e);
    }
  },
  async createSupplier(input: {
    name: string;
    phone?: string;
    notes?: string;
  }): Promise<{ id: string; mode: "online" | "offline" }> {
    try {
      const result = await createSupplierWithOfflineFallback(
        input,
        crypto.randomUUID(),
      );
      await this.refreshSuppliers();
      setState({
        lastToast:
          result.mode === "offline"
            ? "Proveedor guardado sin conexión"
            : INVENTORY_TOASTS.supplierSaved,
      });
      return {
        id: result.mode === "offline" ? result.supplierId : result.supplier.id,
        mode: result.mode,
      };
    } catch (e) {
      fail(e);
    }
  },
  async patchSupplier(input: {
    supplierId: string;
    name: string;
    phone?: string | null;
    notes?: string | null;
    requestId?: string;
  }): Promise<"online" | "offline"> {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error(INVENTORY_ERRORS.emptySupplierName);
    try {
      const result = await patchSupplierWithOfflineFallback(
        input.supplierId,
        { name: trimmed, phone: input.phone ?? null, notes: input.notes ?? null },
        input.requestId ?? crypto.randomUUID(),
      );
      await this.refreshSuppliers();
      setState({
        lastToast:
          result.mode === "offline"
            ? "Cambios guardados sin conexión"
            : INVENTORY_TOASTS.supplierSaved,
      });
      return result.mode;
    } catch (e) {
      fail(e);
    }
  },
  async patchProduct(input: {
    productId: string;
    name: string;
    category?: string;
    description?: string | null;
    priceRaw: string;
    lowStockAtRaw: string;
    sellable?: boolean;
    requestId?: string;
  }): Promise<"online" | "offline"> {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error(INVENTORY_ERRORS.emptyProductName);
    const parsedPrice = parseAmountInput(input.priceRaw);
    if ("error" in parsedPrice) {
      throw new Error(parsedPrice.error);
    }
    const price = Number.parseInt(parsedPrice.digits || "0", 10);
    if (!Number.isInteger(price) || price < 0) {
      throw new Error(INVENTORY_ERRORS.badCost);
    }
    const lowStockAt = Number.parseInt(input.lowStockAtRaw.trim() || "0", 10);
    if (!Number.isInteger(lowStockAt) || lowStockAt < 0) {
      throw new Error(INVENTORY_ERRORS.badCost);
    }
    try {
      const result = await patchProductWithOfflineFallback(
        input.productId,
        {
          name: trimmed,
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          price,
          lowStockAt,
          sellable: input.sellable,
        },
        input.requestId ?? crypto.randomUUID(),
      );
      await this.refreshProducts();
      setState({
        lastToast:
          result.mode === "offline"
            ? "Cambios guardados sin conexión"
            : INVENTORY_TOASTS.productUpdated,
      });
      return result.mode;
    } catch (e) {
      fail(e);
    }
  },
  async archiveProduct(productId: string, requestId?: string): Promise<"online" | "offline"> {
    try {
      const result = await archiveProductWithOfflineFallback(
        productId,
        requestId ?? crypto.randomUUID(),
      );
      await this.refreshProducts();
      setState({
        lastToast:
          result.mode === "offline"
            ? "Archivado sin conexión"
            : INVENTORY_TOASTS.productArchived,
      });
      return result.mode;
    } catch (e) {
      fail(e);
    }
  },
  async surtir(input: {
    productId: string;
    qtyRaw: string;
    unitCostRaw: string;
    totalCostRaw: string;
    method: PayMethod | null;
    supplierId?: string | null;
    supplierNameCreate?: string;
    note?: string;
    requestId?: string;
    /** B4 — the size/color restocked (required when the product has variants). */
    variantId?: string;
  }): Promise<string> {
    const parsed = validateSurtirForm({
      qtyRaw: input.qtyRaw,
      unitCostRaw: input.unitCostRaw,
      totalCostRaw: input.totalCostRaw,
      method: input.method,
    });
    if ("error" in parsed) throw new Error(parsed.error);

    // One requestId per surtir intent; the inline supplier's key derives from
    // it so a retry reuses the same supplier instead of creating another.
    const requestId = input.requestId ?? crypto.randomUUID();
    let supplierId = input.supplierId ?? null;
    if (!supplierId && input.supplierNameCreate?.trim()) {
      const created = await createSupplierWithOfflineFallback(
        { name: input.supplierNameCreate.trim() },
        await deriveRequestId(requestId, "surtir:supplier"),
      );
      supplierId = created.mode === "offline" ? created.supplierId : created.supplier.id;
    }

    try {
      const move = await surtirWithOfflineFallback(
        {
          productId: input.productId,
          qty: parsed.qty,
          unitCost: parsed.unitCost,
          totalCost: parsed.totalCost,
          method: parsed.method,
          supplierId,
          note: input.note?.trim() || undefined,
          ...(input.variantId ? { variantId: input.variantId } : {}),
        },
        requestId,
      );
      await this.refreshAll();
      setState({ lastToast: INVENTORY_TOASTS.surtir });
      return move.mode === "offline" ? move.id : move.value.id;
    } catch (e) {
      fail(e);
    }
  },
  async applyShrink(input: {
    productId: string;
    qtyRaw: string;
    reason: ShrinkReason;
    note?: string;
    motivoRaw?: string;
    requestId?: string;
    /** B4 — the size/color written off (required when the product has variants). */
    variantId?: string;
  }): Promise<string> {
    const product = await this.getProduct(input.productId);
    if (!product) throw new Error("product not found");

    const variant = input.variantId ? product.variants?.find((v) => v.id === input.variantId) : undefined;
    const parsed = validateShrinkQty(input.qtyRaw, variant ? variant.stock : product.stock);
    if ("error" in parsed) throw new Error(parsed.error);

    if (input.reason === "perdido" || input.reason === "adjust") {
      const motivoErr = validateMotivo(input.motivoRaw ?? input.note ?? "");
      if (motivoErr) throw new Error(motivoErr);
    }

    const note =
      input.reason === "perdido" || input.reason === "adjust"
        ? (input.motivoRaw ?? input.note ?? "").trim()
        : input.note?.trim() || undefined;

    try {
      const move = await shrinkWithOfflineFallback(
        {
          productId: input.productId,
          qty: parsed.qty,
          reason: input.reason,
          note,
          ...(input.variantId ? { variantId: input.variantId } : {}),
        },
        input.requestId ?? crypto.randomUUID(),
      );
      await this.refreshProducts();
      const toast =
        input.reason === "me_lo_comi"
          ? INVENTORY_TOASTS.meLoComi
          : input.reason === "regalar"
            ? INVENTORY_TOASTS.regalo
            : input.reason === "adjust"
              ? INVENTORY_TOASTS.ajuste
              : INVENTORY_TOASTS.perdido;
      setState({ lastToast: toast });
      return move.mode === "offline" ? move.id : move.value.id;
    } catch (e) {
      fail(e);
    }
  },
  async preparar(input: {
    sourceId: string;
    targetId: string;
    qtyRaw: string;
    unitCostRaw: string;
    note?: string;
    requestId?: string;
  }): Promise<string> {
    const parsed = validatePreparationForm({
      sourceId: input.sourceId,
      targetId: input.targetId,
      qtyRaw: input.qtyRaw,
      unitCostRaw: input.unitCostRaw,
    });
    if ("error" in parsed) throw new Error(parsed.error);
    try {
      const result = await prepararWithOfflineFallback(
        {
          sourceId: parsed.sourceId,
          targetId: parsed.targetId,
          qty: parsed.qty,
          unitCost: parsed.unitCost,
          note: input.note?.trim() || undefined,
        },
        input.requestId ?? crypto.randomUUID(),
      );
      await this.refreshProducts();
      setState({
        lastToast:
          result.mode === "offline"
            ? "Preparación guardada sin conexión"
            : `Preparadas ${parsed.qty} unidades`,
      });
      return result.mode === "offline" ? result.id : result.value.id;
    } catch (e) {
      fail(e);
    }
  },
  async listPreparations(filter?: {
    sourceId?: string;
    targetId?: string;
  }): Promise<RemotePreparation[]> {
    const { rows } = await listPreparationsWithOfflineFallback(filter);
    return rows;
  },
  clearToast() {
    setState({ lastToast: null });
  },
};

export function useInventory() {
  const snap = useSyncExternalStore(
    inventoryStore.subscribe,
    inventoryStore.getSnapshot,
    inventoryStore.getSnapshot,
  );

  const refreshAll = useCallback(() => inventoryStore.refreshAll(), []);
  const refreshProducts = useCallback(
    () => inventoryStore.refreshProducts(),
    [],
  );
  const refreshSuppliers = useCallback(
    () => inventoryStore.refreshSuppliers(),
    [],
  );

  return {
    ...snap,
    refreshAll,
    refreshProducts,
    refreshSuppliers,
    getProduct: inventoryStore.getProduct,
    getSupplier: inventoryStore.getSupplier,
    listProductMoves: inventoryStore.listProductMoves,
    listSupplierSurtidas: inventoryStore.listSupplierSurtidas,
    createProduct: inventoryStore.createProduct.bind(inventoryStore),
    createSupplier: inventoryStore.createSupplier.bind(inventoryStore),
    patchSupplier: inventoryStore.patchSupplier.bind(inventoryStore),
    patchProduct: inventoryStore.patchProduct.bind(inventoryStore),
    archiveProduct: inventoryStore.archiveProduct.bind(inventoryStore),
    surtir: inventoryStore.surtir.bind(inventoryStore),
    applyShrink: inventoryStore.applyShrink.bind(inventoryStore),
    todayLocalDateInput: inventoryStore.todayLocalDateInput,
    clearToast: inventoryStore.clearToast,
  };
}
