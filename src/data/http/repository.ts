import type { PaletteId } from "../../theme/palettes";
import type { ProductKind } from "../../domain/types";
/**
 * HTTP repository adapter. Transport only — no financial formulas.
 * Server remains the authority for stock, debt, totals, cost, caja.
 */
import {
  mapIncomeEntry,
  mapIncomeList,
  mapIncomeReverse,
  mapIncomeStats,
  mapTaxRate,
  type IncomeMethod,
  type RemoteIncomeEntry,
  type RemoteIncomeList,
  type RemoteIncomeReverse,
  type RemoteIncomeStats,
  type RemoteTaxRate,
} from "./income-mappers";
import { HttpClient } from "./client";
import { HttpSession } from "./session";
import { ContractError } from "../errors";
import {
  mapCustomer,
  mapPayment,
  mapPreparation,
  mapProduct,
  mapProductImage,
  mapSale,
  mapSession,
  mapToday,
  mapCashMove,
  mapStockMove,
  mapVariant,
  type RemoteVariant,
  mapLayaway,
  type RemoteLayaway,
  mapExpense,
  mapSupplier,
  mapReturn,
  mapInitialDebt,
  mapAllocation,
  asCopJson,
  type RemoteAllocation,
  type RemoteCustomer,
  type RemotePayment,
  type RemoteProduct,
  type RemotePreparation,
  type RemoteProductImage,
  type RemoteSale,
  type RemoteSession,
  type RemoteToday,
  type RemoteCashMove,
  type RemoteStockMove,
  type RemoteExpense,
  type RemoteSupplier,
  type RemoteReturn,
  type RemoteInitialDebt,
  type RemoteStats,
} from "./mappers";

export type CreateProductInput = {
  name: string;
  category?: string;
  description?: string | null;
  price: number;
  stock?: number;
  avgCost?: number;
  lowStockAt?: number;
  gifted?: boolean;
  sellable?: boolean;
  kind?: ProductKind;
};

export type PatchProductInput = {
  name?: string;
  category?: string;
  description?: string | null;
  price?: number;
  lowStockAt?: number;
  sellable?: boolean;
  kind?: ProductKind;
  stock?: unknown;
  avgCost?: unknown;
};

export type CreateSaleInput = {
  /** B4: variantId only for products with sizes/colors (omitted otherwise, same hash as before). */
  lines: Array<{ id?: string; productId: string; variantId?: string; qty: number; unitPrice?: number }>;
  paymentKind: "paid" | "partial" | "credit";
  customerId?: string;
  amountReceived: number;
  method?: "Efectivo" | "Nequi" | "Transferencia";
  note?: string;
  /** C03 — device time of an offline sale (ISO 8601). */
  occurredAt?: string;
  /** C04 — use the customer's saldo a favor. Online only; never queued (T34). */
  applyCredit?: boolean;
};

/** C04 — where an abono goes. Omitted = oldest first (FIFO). */
export type PaymentTarget =
  | { mode: "fifo" }
  | { mode: "sale"; saleId?: string; saleRequestId?: string }
  | { mode: "split"; targets: Array<{ saleId?: string; initialDebtId?: string; amount: number }> };

/** C07 — body common to void / reverse / correct. */
export type ReversalBody = {
  reasonCode: "error_digitacion" | "cliente_equivocado" | "monto_equivocado" | "duplicado" | "devolucion" | "otro";
  reasonText?: string;
  confirmOld?: boolean;
  source?: "undo" | "manual";
  /** B4 — void of a sale: target size/color per line sold before its product had variants. */
  lines?: Array<{ saleLineId: string; variantId: string }>;
};

/** C07 — 201 reversal (or 200 dryRun preview). Amounts are COP numbers. */
export type ReversalResult = {
  id?: string;
  number?: string;
  dryRun?: true;
  reasonCode: string;
  oldConfirmed?: boolean;
  effects: {
    cashMoves: Array<{ method: string; amount: number; sessionId: string | null }>;
    stockMoves: Array<{ productId: string; delta: number }>;
    debtBefore: number | null;
    debtAfter: number | null;
    creditBefore: number | null;
    creditAfter: number | null;
    cashOut: number;
    target?: { customerId?: string | null; occurredOn?: string };
  };
  after?: { cash?: { expectedEfectivo?: number | null } };
  warnings: string[];
  blockers?: string[];
  replacementPayment?: Record<string, unknown>;
  /** C07.1 — only on `correct?dryRun=true` (mirrors `ReplacementPreview` in domain/reversal). */
  replacementPreview?: {
    customerId: string;
    amount: number;
    method: string;
    debtBefore?: number | null;
    debtAfter?: number | null;
    creditBefore?: number | null;
    creditAfter?: number | null;
    expectedEfectivoAfter?: number | null;
    expectedNequiAfter?: number | null;
  };
};

export type PaymentInput = {
  amount: number;
  method: "Efectivo" | "Nequi" | "Transferencia";
  note?: string;
  occurredAt?: string;
  target?: PaymentTarget;
  overflow?: "fifo" | "credit";
};

/**
 * Pick only DTO-whitelisted fields. Outbox payloads often carry path ids
 * (`productId`, `id`) or routing keys (`kind`) that Nest rejects with
 * forbidNonWhitelisted ("property X should not exist").
 */
function dtoBody<T extends Record<string, unknown>>(
  source: T,
  keys: ReadonlyArray<keyof T>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) body[String(key)] = value;
  }
  return body;
}

/** Server page size for paged history lists (backend PAGE_MAX = 500). */
export const LIST_PAGE = 500;
/** Safety ceiling: never loop forever on a misbehaving server. */
const MAX_PAGES = 200;

/**
 * Walk a keyset-paged list (`limit` + `cursor` = last id) to the end, so
 * callers keep receiving the whole list as before the server paged it.
 */
export async function pageAll<T extends Record<string, unknown>>(
  fetchPage: (query: string) => Promise<T[]>,
  base: URLSearchParams = new URLSearchParams(),
  pageSize: number = LIST_PAGE,
): Promise<T[]> {
  const out: T[] = [];
  const seen = new Set<unknown>();
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const q = new URLSearchParams(base);
    q.set("limit", String(pageSize));
    if (cursor) q.set("cursor", cursor);
    const page = await fetchPage(`?${q.toString()}`);
    let added = 0;
    for (const row of page) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(row);
      added += 1;
    }
    const last = page[page.length - 1]?.id;
    // Short page, no id, or nothing new (a server that ignores cursor): done.
    if (page.length < pageSize || typeof last !== "string" || added === 0) break;
    cursor = last;
  }
  return out;
}

export type RegistrationRow = {
  id: string;
  name: string;
  email: string;
  storeName: string;
  mode: BusinessMode;
  timezone: string;
  contactPhone: string | null;
  status: string;
  emailVerifiedAt: string | null;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  decidedByEmail: string | null;
  userId: string | null;
  businessId: string | null;
  expiresAt: string;
};

export type RegistrationDetail = RegistrationRow & {
  history: Array<{
    id: string;
    action: string;
    note: string | null;
    createdAt: string;
    actorEmail: string | null;
  }>;
};

export class HttpRepository {
  readonly session: HttpSession;
  private readonly http: HttpClient;

  constructor(
    baseUrl: string,
    session: HttpSession = new HttpSession(),
    fetchImpl?: typeof fetch,
    /** GET read deadline for this repository's client (default 10s). */
    readTimeoutMs?: number,
  ) {
    this.session = session;
    this.http = new HttpClient(baseUrl, session, fetchImpl, undefined, readTimeoutMs);
  }

  readonly auth = {
    register: async (input: {
      name: string;
      email: string;
      password: string;
      confirmPassword: string;
      storeName: string;
      mode: BusinessMode;
      themePalette?: PaletteId;
      timezone?: string;
      contactPhone?: string;
      companyWebsite?: string;
      turnstileToken?: string;
    }) => {
      const body = await this.http.request<
        | { ok: true; status: "ACCEPTED"; message: string }
        | {
            ok: true;
            status: "ACTIVE";
            user: { id: string; email: string };
            business: { id: string; name: string; mode: BusinessMode; themePalette: PaletteId; timezone: string };
            accessToken: string;
            refreshToken: string;
          }
      >("POST", "/auth/register", { body: input, skipBusiness: true });
      // Normal signup: the account is active and the response is already a session.
      if (body.status === "ACTIVE") {
        this.session.accessToken = body.accessToken;
        this.session.refreshToken = body.refreshToken;
        this.session.user = body.user;
        this.session.businessId = null;
        this.session.selectBusiness(body.business.id);
      }
      return body;
    },

    verifyRegistration: async (token: string) => {
      return this.http.request<{ status: "PENDING_ADMIN_APPROVAL" }>(
        "POST",
        "/auth/register/verify",
        { body: { token }, skipBusiness: true },
      );
    },

    resendRegistration: async (email: string) => {
      return this.http.request<{ ok: true }>("POST", "/auth/register/resend", {
        body: { email },
        skipBusiness: true,
      });
    },

    login: async (email: string, password: string) => {
      const body = await this.http.request<{
        user: { id: string; email: string };
        accessToken: string;
        refreshToken: string;
      }>("POST", "/auth/login", {
        body: { email, password },
        skipBusiness: true,
      });
      this.session.accessToken = body.accessToken;
      this.session.refreshToken = body.refreshToken;
      this.session.user = body.user;
      this.session.businessId = null;
      const me = await this.auth.me();
      if (me.memberships.length === 1) {
        this.session.selectBusiness(me.memberships[0].businessId);
      }
      return { ...body, memberships: me.memberships };
    },

    logout: async () => {
      const refreshToken = this.session.refreshToken;
      try {
        await this.http.request<{ ok: boolean }>("POST", "/auth/logout", {
          body: refreshToken ? { refreshToken } : {},
          skipBusiness: true,
        });
      } catch {
        /* Local clear still logs this device out. */
      }
      this.session.clear();
      return { ok: true as const };
    },

    me: async () => {
      return this.http.request<{
        id: string;
        email: string;
        platformAdmin?: boolean;
        memberships: Array<{
          businessId: string;
          role: "owner" | "staff";
          business: { id: string; name: string; timezone: string };
        }>;
      }>("GET", "/me", { skipBusiness: true });
    },

    businesses: async () => {
      return this.http.request<
        Array<{ id: string; name: string; timezone: string; role: string }>
      >("GET", "/businesses", { skipBusiness: true });
    },

    selectBusiness: (businessId: string) => {
      this.session.selectBusiness(businessId);
    },
  };

  readonly platformAdmin = {
    changePassword: async (input: { currentPassword: string; newPassword: string; confirmPassword: string }) =>
      this.http.request<{ ok: true; refreshSessionsRevoked: true }>("PATCH", "/admin/password", {
        body: input,
        skipBusiness: true,
      }),

    overview: async (): Promise<PlatformAdminOverview> =>
      this.http.request<PlatformAdminOverview>("GET", "/admin/overview", { skipBusiness: true }),

    businesses: async (filters: { q?: string; status?: "active" | "suspended" | "all"; mode?: BusinessMode | "all"; page?: number; limit?: number } = {}) => {
      const query = new URLSearchParams();
      if (filters.q?.trim()) query.set("q", filters.q.trim());
      if (filters.status) query.set("status", filters.status);
      if (filters.mode && filters.mode !== "all") query.set("mode", filters.mode);
      if (filters.page) query.set("page", String(filters.page));
      if (filters.limit) query.set("limit", String(filters.limit));
      const suffix = query.size ? `?${query.toString()}` : "";
      return this.http.request<{ total: number; page: number; limit: number; pages: number; items: PlatformAdminBusiness[] }>(
        "GET",
        `/admin/businesses${suffix}`,
        { skipBusiness: true },
      );
    },

    business: async (id: string): Promise<PlatformAdminBusinessDetail> =>
      this.http.request<PlatformAdminBusinessDetail>("GET", `/admin/businesses/${id}`, { skipBusiness: true }),

    updateBusiness: async (id: string, input: { name?: string; contactPhone?: string | null }) =>
      this.http.request<Record<string, unknown>>("PATCH", `/admin/businesses/${id}`, {
        body: input,
        skipBusiness: true,
      }),

    suspendBusiness: async (id: string, reason: string) =>
      this.http.request<{ id: string; suspended: true; idempotent: boolean }>(
        "POST",
        `/admin/businesses/${id}/suspend`,
        { body: { reason }, skipBusiness: true },
      ),

    reactivateBusiness: async (id: string) =>
      this.http.request<{ id: string; suspended: false; idempotent: boolean }>(
        "POST",
        `/admin/businesses/${id}/reactivate`,
        { skipBusiness: true },
      ),

    auditLogs: async (limit = 20): Promise<PlatformAdminAuditEntry[]> =>
      this.http.request<PlatformAdminAuditEntry[]>("GET", `/admin/audit-logs?limit=${limit}`, { skipBusiness: true }),
  };

  readonly registrations = {
    list: async (status?: string) => {
      const query = status ? `?status=${encodeURIComponent(status)}` : "";
      return this.http.request<RegistrationRow[]>("GET", `/admin/registrations${query}`, {
        skipBusiness: true,
      });
    },
    get: async (id: string) => {
      return this.http.request<RegistrationDetail>("GET", `/admin/registrations/${id}`, {
        skipBusiness: true,
      });
    },
    approve: async (id: string) => {
      return this.http.request<{
        status: "APPROVED";
        userId: string;
        businessId: string;
        idempotent: boolean;
        /** Real delivery state of the approval email; "not_configured" means no SMTP. */
        mail: "sent" | "queued" | "not_configured";
      }>("POST", `/admin/registrations/${id}/approve`, { skipBusiness: true });
    },
    mailStatus: async () => {
      return this.http.request<{ configured: boolean }>("GET", "/admin/mail-status", {
        skipBusiness: true,
      });
    },
    reject: async (id: string, note?: string) => {
      return this.http.request<{ status: "REJECTED"; idempotent: boolean }>(
        "POST",
        `/admin/registrations/${id}/reject`,
        { body: note ? { note } : {}, skipBusiness: true },
      );
    },
  };

  readonly products = {
    list: async (): Promise<RemoteProduct[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>(
        "GET",
        "/products",
      );
      return rows.map(mapProduct);
    },

    get: async (id: string): Promise<RemoteProduct> => {
      const row = await this.http.request<Record<string, unknown>>(
        "GET",
        `/products/${id}`,
      );
      return mapProduct(row);
    },

    create: async (
      input: CreateProductInput,
      requestId: string,
    ): Promise<RemoteProduct> => {
      const body = dtoBody(input as Record<string, unknown>, [
        "name",
        "category",
        "description",
        "price",
        "stock",
        "avgCost",
        "lowStockAt",
        "gifted",
        "sellable",
        "kind",
      ]);
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/products",
        { body, idempotencyKey: requestId },
      );
      return mapProduct(row);
    },

    patch: async (
      id: string,
      input: PatchProductInput & { id?: string },
      requestId?: string,
    ): Promise<RemoteProduct> => {
      const body = dtoBody(input as Record<string, unknown>, [
        "name",
        "category",
        "description",
        "price",
        "lowStockAt",
        "sellable",
        "kind",
        "stock",
        "avgCost",
      ]);
      const row = await this.http.request<Record<string, unknown>>(
        "PATCH",
        `/products/${id}`,
        requestId ? { body, idempotencyKey: requestId } : { body },
      );
      return mapProduct(row);
    },

    archive: async (id: string, requestId?: string): Promise<RemoteProduct> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/products/${id}/archive`,
        requestId ? { idempotencyKey: requestId } : {},
      );
      return mapProduct(row);
    },

    imageSignature: async (
      id: string,
      requestId: string,
    ): Promise<{
      cloudName: string;
      apiKey: string;
      uploadUrl: string;
      timestamp: number;
      signature: string;
      publicId: string;
      requestId: string;
    }> => {
      return this.http.request<{
        cloudName: string;
        apiKey: string;
        uploadUrl: string;
        timestamp: number;
        signature: string;
        publicId: string;
        requestId: string;
      }>("POST", `/products/${id}/image-signature`, {
        body: { requestId },
        idempotencyKey: requestId,
      });
    },

    registerImage: async (
      productId: string,
      input: {
        publicId: string;
        secureUrl: string;
        resourceType?: string;
        version?: number;
        width?: number;
        height?: number;
        format?: string;
        bytes?: number;
        isPrimary?: boolean;
        altText?: string;
      },
      requestId: string,
    ): Promise<RemoteProductImage> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/products/${productId}/images`,
        // The backend contract requires requestId in BOTH places: the DTO
        // validates body.requestId (@IsUUID) and resolveIdempotencyKey
        // matches it against the Idempotency-Key header. Omitting the body
        // field answers 400 "requestId must be a UUID".
        { body: { ...input, requestId }, idempotencyKey: requestId },
      );
      return mapProductImage(row);
    },

    listImages: async (productId: string): Promise<RemoteProductImage[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>(
        "GET",
        `/products/${productId}/images`,
      );
      return rows.map(mapProductImage);
    },

    patchImage: async (
      productId: string,
      imageId: string,
      input: { isPrimary?: boolean; altText?: string },
    ): Promise<RemoteProductImage> => {
      const row = await this.http.request<Record<string, unknown>>(
        "PATCH",
        `/products/${productId}/images/${imageId}`,
        { body: input },
      );
      return mapProductImage(row);
    },

    reorderImages: async (
      productId: string,
      imageIds: string[],
    ): Promise<RemoteProductImage[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>(
        "PATCH",
        `/products/${productId}/images/reorder`,
        { body: { imageIds } },
      );
      return rows.map(mapProductImage);
    },

    removeImage: async (
      productId: string,
      imageId: string,
    ): Promise<{ deleted: boolean; id: string }> => {
      return this.http.request<{ deleted: boolean; id: string }>(
        "DELETE",
        `/products/${productId}/images/${imageId}`,
      );
    },
  };

  /** C09-PR6 — share link for a receipt (API_CONTRACT: POST /v1/receipts/:id/links, 48 h). */
  readonly receipts = {
    createLink: async (
      receiptId: string,
      requestId: string,
    ): Promise<{ id: string; url: string; path: string; expiresAt: string }> => {
      const r = await this.http.request<Record<string, unknown>>(
        "POST",
        `/receipts/${encodeURIComponent(receiptId)}/links`,
        { body: {}, idempotencyKey: requestId },
      );
      if (typeof r.url !== "string" || !/^https?:\/\//.test(r.url)) {
        throw new ContractError("receiptLink.url");
      }
      return { id: String(r.id ?? ""), url: r.url, path: String(r.path ?? ""), expiresAt: String(r.expiresAt ?? "") };
    },
  };

    readonly customers = {
    list: async (): Promise<RemoteCustomer[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>(
        "GET",
        "/customers",
      );
      return rows.map(mapCustomer);
    },

    get: async (id: string): Promise<RemoteCustomer> => {
      const row = await this.http.request<Record<string, unknown>>(
        "GET",
        `/customers/${id}`,
      );
      return mapCustomer(row);
    },

    create: async (
      input: {
        name: string;
        phone?: string;
      },
      requestId: string,
    ): Promise<RemoteCustomer> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/customers",
        { body: input, idempotencyKey: requestId },
      );
      return mapCustomer(row);
    },

    patch: async (
      id: string,
      input: { id?: string; name?: string; phone?: string | null },
      requestId?: string,
    ): Promise<RemoteCustomer> => {
      const body = dtoBody(input as Record<string, unknown>, ["name", "phone"]);
      const row = await this.http.request<Record<string, unknown>>(
        "PATCH",
        `/customers/${id}`,
        requestId ? { body, idempotencyKey: requestId } : { body },
      );
      return mapCustomer(row);
    },

    setPin: async (id: string, pin: string): Promise<{ ok: true }> => {
      return this.http.request<{ ok: true }>("POST", `/customers/${id}/pin`, {
        body: { pin },
      });
    },

    pay: async (
      customerId: string,
      input: PaymentInput,
      requestId: string,
    ): Promise<RemotePayment> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/customers/${customerId}/payments`,
        {
          body: input,
          idempotencyKey: requestId,
          offlineReplay: Boolean(input.occurredAt),
        },
      );
      return mapPayment(row);
    },

    initialDebt: async (
      customerId: string,
      input: { amount: number; note?: string },
      requestId: string,
    ): Promise<RemoteInitialDebt> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/customers/${customerId}/initial-debts`,
        { body: input, idempotencyKey: requestId },
      );
      return mapInitialDebt(row);
    },

    /** C04 — apply saldo a favor to open debts (online only, J3). */
    applyCredit: async (
      customerId: string,
      input: { amount: number; target?: PaymentTarget },
      requestId: string,
    ): Promise<{ allocations: RemoteAllocation[]; debtAfter: number; creditBalanceAfter: number }> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/customers/${customerId}/credit/apply`,
        { body: input, idempotencyKey: requestId },
      );
      return {
        allocations: (Array.isArray(row.allocations) ? row.allocations : []).map((a) =>
          mapAllocation(a as Record<string, unknown>),
        ),
        debtAfter: asCopJson(row.debtAfter, "debtAfter"),
        creditBalanceAfter: asCopJson(row.creditBalanceAfter, "creditBalanceAfter"),
      };
    },

    /** C04 R5b — owner gives saldo a favor back as money from today's caja. */
    refundCredit: async (
      customerId: string,
      input: { amount: number; method: "Efectivo" | "Nequi" | "Transferencia"; note?: string },
      requestId: string,
    ): Promise<{ creditBalanceAfter: number }> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/customers/${customerId}/credit/refund`,
        { body: input, idempotencyKey: requestId },
      );
      return { creditBalanceAfter: asCopJson(row.creditBalanceAfter, "creditBalanceAfter") };
    },

    /** C04 T32 — owner marks an adjusted abono as reviewed. */
    reviewPayment: async (customerId: string, paymentId: string): Promise<void> => {
      await this.http.request<Record<string, unknown>>(
        "POST",
        `/customers/${customerId}/payments/${paymentId}/review`,
        { body: {} },
      );
    },

    ledger: async (customerId: string) => {
      return this.http.request<{
        customer: Record<string, unknown>;
        initials: Record<string, unknown>[];
        sales: Array<Record<string, unknown> & { returns?: Record<string, unknown>[] }>;
        payments: Record<string, unknown>[];
      }>("GET", `/customers/${customerId}/ledger`);
    },
  };

  /**
   * C07 — owner-only, online-only reversals (SPEC-C07 §8). `dryRun` returns
   * the preview (200, nothing written, key not consumed); the real call
   * needs its own Idempotency-Key.
   */
  readonly reversals = {
    voidSale: async (
      saleId: string,
      body: ReversalBody,
      opts: { requestId?: string; dryRun?: boolean },
    ): Promise<ReversalResult> => {
      return this.http.request<ReversalResult>(
        "POST",
        `/sales/${saleId}/void${opts.dryRun ? "?dryRun=true" : ""}`,
        opts.requestId && !opts.dryRun ? { body, idempotencyKey: opts.requestId } : { body },
      );
    },

    reversePayment: async (
      customerId: string,
      paymentId: string,
      body: ReversalBody,
      opts: { requestId?: string; dryRun?: boolean },
    ): Promise<ReversalResult> => {
      return this.http.request<ReversalResult>(
        "POST",
        `/customers/${customerId}/payments/${paymentId}/reverse${opts.dryRun ? "?dryRun=true" : ""}`,
        opts.requestId && !opts.dryRun ? { body, idempotencyKey: opts.requestId } : { body },
      );
    },

    /** Decision 21 — reverse + replacement abono in one transaction. */
    correctPayment: async (
      customerId: string,
      paymentId: string,
      body: ReversalBody & {
        replacement: { customerId: string; amount: number; method: "Efectivo" | "Nequi" | "Transferencia"; note?: string; requestId: string };
      },
      opts: { requestId?: string; dryRun?: boolean },
    ): Promise<ReversalResult> => {
      return this.http.request<ReversalResult>(
        "POST",
        `/customers/${customerId}/payments/${paymentId}/correct${opts.dryRun ? "?dryRun=true" : ""}`,
        opts.requestId && !opts.dryRun ? { body, idempotencyKey: opts.requestId } : { body },
      );
    },

    get: async (id: string): Promise<ReversalResult & { voucher?: Record<string, unknown> }> => {
      return this.http.request("GET", `/reversals/${id}`);
    },
  };

  readonly suppliers = {
    list: async (): Promise<RemoteSupplier[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>(
        "GET",
        "/suppliers",
      );
      return rows.map(mapSupplier);
    },

    get: async (id: string): Promise<RemoteSupplier> => {
      const row = await this.http.request<Record<string, unknown>>(
        "GET",
        `/suppliers/${id}`,
      );
      return mapSupplier(row);
    },

    create: async (
      input: {
        name: string;
        phone?: string;
        notes?: string;
      },
      requestId: string,
    ): Promise<RemoteSupplier> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/suppliers",
        { body: input, idempotencyKey: requestId },
      );
      return mapSupplier(row);
    },

    patch: async (
      id: string,
      input: {
        id?: string;
        name?: string;
        phone?: string | null;
        notes?: string | null;
      },
      requestId?: string,
    ): Promise<RemoteSupplier> => {
      const body = dtoBody(input as Record<string, unknown>, [
        "name",
        "phone",
        "notes",
      ]);
      const row = await this.http.request<Record<string, unknown>>(
        "PATCH",
        `/suppliers/${id}`,
        requestId ? { body, idempotencyKey: requestId } : { body },
      );
      return mapSupplier(row);
    },

    surtidas: async (id: string) => {
      return this.http.request<
        Array<{
          moveId: string;
          createdAt: string;
          productId: string;
          productName: string;
          qty: number;
          unitCost: number;
          totalCost: number;
          method: string | null;
        }>
      >("GET", `/suppliers/${id}/surtidas`);
    },
  };

  readonly inventory = {
    surtir: async (
      productId: string,
      input: {
        productId?: string;
        qty: number;
        unitCost: number;
        totalCost: number;
        method: "Efectivo" | "Nequi" | "Transferencia";
        supplierId?: string | null;
        note?: string;
        variantId?: string;
      },
      requestId: string,
    ): Promise<RemoteStockMove> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/products/${productId}/surtir`,
        {
          body: dtoBody(input as Record<string, unknown>, [
            "qty",
            "unitCost",
            "totalCost",
            "method",
            "supplierId",
            "note",
            "variantId",
          ]),
          idempotencyKey: requestId,
        },
      );
      return mapStockMove(row);
    },

    shrink: async (
      productId: string,
      input: {
        productId?: string;
        qty: number;
        reason: "me_lo_comi" | "regalar" | "perdido" | "adjust";
        note?: string;
        variantId?: string;
      },
      requestId: string,
    ): Promise<RemoteStockMove> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/products/${productId}/shrink`,
        {
          body: dtoBody(input as Record<string, unknown>, [
            "qty",
            "reason",
            "note",
            "variantId",
          ]),
          idempotencyKey: requestId,
        },
      );
      return mapStockMove(row);
    },

    /** B4 — sizes/colors (fashion). Online only: they change the catalog shape. */
    createVariant: async (
      productId: string,
      input: { size?: string; color?: string; sku?: string; stock?: number },
      requestId: string,
    ): Promise<RemoteVariant> => {
      const row = await this.http.request<Record<string, unknown>>("POST", `/products/${productId}/variants`, {
        body: dtoBody(input as Record<string, unknown>, ["size", "color", "sku", "stock"]),
        idempotencyKey: requestId,
      });
      return mapVariant(row);
    },

    /** B4 — first variants of a product with stock: spread its units (sum must equal the stock). */
    distributeVariants: async (
      productId: string,
      variants: Array<{ size?: string; color?: string; stock: number }>,
      requestId: string,
    ): Promise<RemoteVariant[]> => {
      const res = await this.http.request<{ variants: Record<string, unknown>[] }>(
        "POST",
        `/products/${productId}/variants/distribute`,
        { body: { variants }, idempotencyKey: requestId },
      );
      return res.variants.map(mapVariant);
    },

    archiveVariant: async (productId: string, variantId: string): Promise<RemoteVariant> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/products/${productId}/variants/${variantId}/archive`,
        { body: {} },
      );
      return mapVariant(row);
    },

    moves: async (productId: string): Promise<RemoteStockMove[]> => {
      const rows = await pageAll((qs) =>
        this.http.request<Record<string, unknown>[]>("GET", `/products/${productId}/moves${qs}`),
      );
      return rows.map(mapStockMove);
    },
  };

  readonly production = {
    prepare: async (
      input: {
        sourceId: string;
        targetId: string;
        qty: number;
        unitCost?: number | null;
        note?: string;
      },
      requestId: string,
    ): Promise<RemotePreparation> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/preparations",
        // requestId travels in both places (same UUID): the DTO accepts it
        // and resolveIdempotencyKey cross-checks it against the header.
        { body: { ...input, requestId }, idempotencyKey: requestId },
      );
      return mapPreparation(row);
    },

    list: async (filter?: {
      sourceId?: string;
      targetId?: string;
    }): Promise<RemotePreparation[]> => {
      const q = new URLSearchParams();
      if (filter?.sourceId) q.set("sourceId", filter.sourceId);
      if (filter?.targetId) q.set("targetId", filter.targetId);
      const rows = await pageAll(
        (qs) => this.http.request<Record<string, unknown>[]>("GET", `/preparations${qs}`),
        q,
      );
      return rows.map(mapPreparation);
    },
  };

  readonly sales = {
    list: async (from?: string, to?: string): Promise<RemoteSale[]> => {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const rows = await pageAll(
        (qs) => this.http.request<Record<string, unknown>[]>("GET", `/sales${qs}`),
        q,
      );
      return rows.map(mapSale);
    },

    get: async (id: string): Promise<RemoteSale> => {
      const row = await this.http.request<Record<string, unknown>>(
        "GET",
        `/sales/${id}`,
      );
      return mapSale(row);
    },

    create: async (
      input: CreateSaleInput,
      requestId: string,
    ): Promise<RemoteSale> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/sales",
        {
          body: input,
          idempotencyKey: requestId,
          offlineReplay: Boolean(input.occurredAt),
        },
      );
      return mapSale(row);
    },

    /** B4.2 (B7 Q4) — server preview of how a refund would be split by method. */
    refundPreview: async (saleId: string, amount: number): Promise<{ amount: number; method: string; parts: Array<{ method: string; amount: number }> }> => {
      const raw = await this.http.request<Record<string, unknown>>("GET", `/sales/${saleId}/refund-preview?amount=${Math.round(amount)}`);
      const parts = Array.isArray(raw.parts) ? (raw.parts as Array<Record<string, unknown>>) : [];
      return {
        amount: Number(raw.amount),
        method: String(raw.method ?? ""),
        parts: parts.map((p) => ({ method: String(p.method), amount: Number(p.amount) })),
      };
    },

    returns: async (saleId: string): Promise<RemoteReturn[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>(
        "GET",
        `/sales/${saleId}/returns`,
      );
      return rows.map(mapReturn);
    },

    createReturn: async (
      saleId: string,
      input: {
        lines: Array<{ saleLineId: string; qty: number; variantId?: string }>;
        note?: string;
        /** C04 — what to do with value left after debts (T33: always explicit). */
        remainder?: "refund" | "credit";
      },
      requestId: string,
      opts: { offlineReplay?: boolean } = {},
    ): Promise<RemoteReturn> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/sales/${saleId}/returns`,
        {
          body: input,
          idempotencyKey: requestId,
          ...(opts.offlineReplay ? { offlineReplay: true } : {}),
        },
      );
      return mapReturn(row);
    },
  };

  readonly cash = {
    open: async (openingFloat?: number, requestId: string = crypto.randomUUID()): Promise<RemoteSession> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/cash/sessions",
        { body: openingFloat == null ? {} : { openingFloat }, idempotencyKey: requestId },
      );
      return mapSession(row);
    },

    today: async (): Promise<RemoteToday> => {
      const row = await this.http.request<Record<string, unknown>>(
        "GET",
        "/cash/today",
      );
      return mapToday(row);
    },

    /** Server pages this list (default 50, max 200; cursor = last id). */
    listSessions: async (
      status?: "open" | "closed",
      page: { limit?: number; cursor?: string } = {},
    ) => {
      const qs = new URLSearchParams();
      if (status) qs.set("status", status);
      if (page.limit != null) qs.set("limit", String(page.limit));
      if (page.cursor) qs.set("cursor", page.cursor);
      const suffix = qs.size ? `?${qs.toString()}` : "";
      return this.http.request<Record<string, unknown>[]>("GET", `/cash/sessions${suffix}`);
    },
    session: async (id: string) => {
      return this.http.request<Record<string, unknown>>("GET", `/cash/sessions/${id}`);
    },
    unassigned: async () => {
      return pageAll((qs) => this.http.request<Record<string, unknown>[]>("GET", `/cash/unassigned-moves${qs}`));
    },
    carry: async (
      sessionId: string,
      input: { mode: "counted" | "assumed"; countedEfectivo?: number },
      requestId: string = crypto.randomUUID(),
    ) => {
      return this.http.request<Record<string, unknown>>(
        "POST",
        `/cash/sessions/${sessionId}/carry`,
        { body: input, idempotencyKey: requestId },
      );
    },
    assignMove: async (moveId: string, sessionId: string, requestId: string = crypto.randomUUID()) => {
      return this.http.request<Record<string, unknown>>(
        "POST",
        `/cash/moves/${moveId}/assign`,
        { body: { sessionId }, idempotencyKey: requestId },
      );
    },
    close: async (
      sessionId: string,
      countedEfectivo: number,
      requestId: string = crypto.randomUUID(),
      unresolved?: { count: number; amount: number },
    ): Promise<RemoteSession> => {
      // C01 — «Cerrar igual»: the close carries a traceable mark of the
      // rejected money operations still unresolved on this device.
      const mark =
        unresolved && unresolved.count > 0
          ? { unresolvedCount: unresolved.count, unresolvedAmount: unresolved.amount }
          : {};
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        `/cash/sessions/${sessionId}/close`,
        { body: { countedEfectivo, ...mark }, idempotencyKey: requestId },
      );
      return mapSession(row);
    },

    moves: async (date?: string, from?: string, to?: string) => {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      else if (date) q.set("date", date);
      const suffix = q.size ? `?${q.toString()}` : "";
      const rows = await this.http.request<Record<string, unknown>[]>(
        "GET",
        `/cash/moves${suffix}`,
      );
      return rows.map(mapCashMove);
    },

    aporte: async (
      input: {
        kind?: string;
        amount: number;
        method: "Efectivo" | "Nequi" | "Transferencia";
        note?: string;
      },
      requestId: string,
    ): Promise<RemoteCashMove> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/cash/aportes",
        {
          body: dtoBody(input as Record<string, unknown>, [
            "amount",
            "method",
            "note",
          ]),
          idempotencyKey: requestId,
        },
      );
      return mapCashMove(row);
    },

    retiro: async (
      input: {
        kind?: string;
        amount: number;
        method: "Efectivo" | "Nequi" | "Transferencia";
        note?: string;
      },
      requestId: string,
    ): Promise<RemoteCashMove> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/cash/retiros",
        {
          body: dtoBody(input as Record<string, unknown>, [
            "amount",
            "method",
            "note",
          ]),
          idempotencyKey: requestId,
        },
      );
      return mapCashMove(row);
    },

    expenses: async (from?: string, to?: string): Promise<RemoteExpense[]> => {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const rows = await pageAll(
        (qs) => this.http.request<Record<string, unknown>[]>("GET", `/expenses${qs}`),
        q,
      );
      return rows.map(mapExpense);
    },

    recordExpense: async (
      input: {
        amount: number;
        category: string;
        method: "Efectivo" | "Nequi" | "Transferencia";
        note?: string;
      },
      requestId: string,
    ): Promise<RemoteExpense> => {
      const row = await this.http.request<Record<string, unknown>>(
        "POST",
        "/expenses",
        { body: input, idempotencyKey: requestId },
      );
      return mapExpense(row);
    },
  };

  /** C01.1 / C01-INV-04 — server trace of client rejections and discards. */
  readonly audit = {
    record: async (event: RemoteClientEventInput, requestId: string): Promise<RemoteClientEvent> =>
      this.http.request<RemoteClientEvent>("POST", "/audit/client-events", {
        body: event,
        idempotencyKey: requestId,
      }),
    list: async (): Promise<RemoteClientEvent[]> =>
      this.http.request<RemoteClientEvent[]>("GET", "/audit/client-events"),
  };

  /**
   * B5 — apartados (fashion). ONLINE ONLY: no offline queue for creating,
   * paying, delivering or cancelling (the UI says so and disables actions).
   * Every write carries an Idempotency-Key; a retry of the same send is safe.
   */
  readonly layaways = {
    list: async (status: "activo" | "listo" | "entregado" | "cancelado" | "all" = "all"): Promise<RemoteLayaway[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>("GET", `/layaways?status=${encodeURIComponent(status)}`);
      return rows.map(mapLayaway);
    },
    get: async (id: string): Promise<RemoteLayaway> => {
      return mapLayaway(await this.http.request<Record<string, unknown>>("GET", `/layaways/${id}`));
    },
    create: async (
      input: {
        customerName: string;
        phone?: string;
        dueDate?: string;
        note?: string;
        lines: Array<{ productId: string; variantId?: string; qty: number; unitPrice?: number }>;
        deposit: { amount: number; method: string };
      },
      requestId: string,
    ): Promise<RemoteLayaway> => {
      return mapLayaway(await this.http.request<Record<string, unknown>>("POST", "/layaways", { body: input, idempotencyKey: requestId }));
    },
    pay: async (id: string, input: { amount: number; method: string }, requestId: string): Promise<RemoteLayaway> => {
      return mapLayaway(
        await this.http.request<Record<string, unknown>>("POST", `/layaways/${id}/payments`, { body: input, idempotencyKey: requestId }),
      );
    },
    ready: async (id: string): Promise<RemoteLayaway> => {
      return mapLayaway(await this.http.request<Record<string, unknown>>("POST", `/layaways/${id}/ready`, { body: {} }));
    },
    deliver: async (id: string, requestId: string): Promise<RemoteLayaway> => {
      return mapLayaway(
        await this.http.request<Record<string, unknown>>("POST", `/layaways/${id}/deliver`, { body: {}, idempotencyKey: requestId }),
      );
    },
    cancel: async (
      id: string,
      input: { refundAmount: number; refundMethod?: string; retainReason?: string },
      requestId: string,
    ): Promise<RemoteLayaway> => {
      return mapLayaway(
        await this.http.request<Record<string, unknown>>("POST", `/layaways/${id}/cancel`, { body: input, idempotencyKey: requestId }),
      );
    },
  };

  /**
   * B7 — libreta de ingresos (ledger mode). ONLINE ONLY like apartados: no offline
   * queue. Writes carry an Idempotency-Key; nothing is edited or deleted (reverse).
   */
  readonly income = {
    list: async (f: IncomeFilter = {}): Promise<RemoteIncomeList> => {
      return mapIncomeList(await this.http.request<unknown>("GET", "/income-entries" + incomeQuery(f)));
    },
    get: async (id: string): Promise<RemoteIncomeEntry> => {
      return mapIncomeEntry(await this.http.request<Record<string, unknown>>("GET", "/income-entries/" + id));
    },
    categories: async (): Promise<string[]> => {
      const rows = await this.http.request<unknown>("GET", "/income-entries/categories");
      return Array.isArray(rows) ? rows.map(String) : [];
    },
    create: async (input: IncomeEntryInput, requestId: string): Promise<RemoteIncomeEntry> => {
      return mapIncomeEntry(await this.http.request<Record<string, unknown>>("POST", "/income-entries", { body: input, idempotencyKey: requestId }));
    },
    reverse: async (id: string, input: { reason?: string; replacement?: IncomeEntryInput }, requestId: string): Promise<RemoteIncomeReverse> => {
      return mapIncomeReverse(await this.http.request<unknown>("POST", "/income-entries/" + id + "/reverse", { body: input, idempotencyKey: requestId }));
    },
    /** CSV text as built by the server (filters applied). */
    exportCsv: async (f: IncomeFilter = {}): Promise<string> => {
      return this.http.request<string>("GET", "/income-entries/export.csv" + incomeQuery(f), { raw: true, timeoutMs: 30_000 });
    },
    stats: async (range: { from?: string; to?: string } = {}): Promise<RemoteIncomeStats> => {
      return mapIncomeStats(await this.http.request<unknown>("GET", "/income/stats" + incomeQuery(range)));
    },
    taxRates: async (): Promise<RemoteTaxRate[]> => {
      const rows = await this.http.request<Record<string, unknown>[]>("GET", "/tax-rates");
      return (Array.isArray(rows) ? rows : []).map(mapTaxRate);
    },
    createTaxRate: async (input: { name: string; rateBp: number; mode: "included" | "added" }): Promise<RemoteTaxRate> => {
      return mapTaxRate(await this.http.request<Record<string, unknown>>("POST", "/tax-rates", { body: input }));
    },
    updateTaxRate: async (id: string, input: { name?: string; active?: boolean }): Promise<RemoteTaxRate> => {
      return mapTaxRate(await this.http.request<Record<string, unknown>>("PATCH", "/tax-rates/" + id, { body: input }));
    },
  };

  readonly stats = {
    get: async (period: "hoy" | "semana" | "mes"): Promise<RemoteStats> => {
      return this.http.request<RemoteStats>(
        "GET",
        `/stats?period=${encodeURIComponent(period)}`,
      );
    },
  };

  /** B1 adds identity + config of the active business (GET/PATCH /v1/business). */
  readonly business = {
    get: async (): Promise<RemoteBusiness> => {
      return this.http.request<RemoteBusiness>("GET", "/business");
    },

    /** Owner only. Never sends a businessId: the server takes it from X-Business-Id. */
    update: async (patch: BusinessPatch): Promise<RemoteBusiness> => {
      return this.http.request<RemoteBusiness>("PATCH", "/business", { body: patch });
    },

    signLogo: async (requestId: string) => {
      return this.http.request<{
        cloudName: string;
        apiKey: string;
        uploadUrl: string;
        timestamp: number;
        signature: string;
        publicId: string;
        requestId: string;
      }>("POST", "/business/logo-signature", {
        body: { requestId },
        idempotencyKey: requestId,
      });
    },

    setLogo: async (input: { requestId: string; publicId: string; secureUrl: string }): Promise<RemoteBusiness> => {
      return this.http.request<RemoteBusiness>("PUT", "/business/logo", { body: input });
    },

    clearLogo: async (): Promise<RemoteBusiness> => {
      return this.http.request<RemoteBusiness>("DELETE", "/business/logo");
    },
    publicCatalog: {
      get: async (): Promise<{ enabled: boolean; token: string | null }> => {
        return this.http.request<{ enabled: boolean; token: string | null }>("GET", "/business/public-catalog");
      },
      enable: async (): Promise<{ enabled: boolean; token: string | null }> => {
        return this.http.request<{ enabled: boolean; token: string | null }>("POST", "/business/public-catalog/enable", { body: {} });
      },
      rotate: async (): Promise<{ enabled: boolean; token: string | null }> => {
        return this.http.request<{ enabled: boolean; token: string | null }>("POST", "/business/public-catalog/rotate", { body: {} });
      },
      disable: async (): Promise<{ enabled: boolean; token: string | null }> => {
        return this.http.request<{ enabled: boolean; token: string | null }>("POST", "/business/public-catalog/disable", { body: {} });
      },
    },
    resetData: async (): Promise<{
      deleted: Record<string, number>;
      deletedCustomerIds: string[];
    }> => {
      return this.http.request<{
        deleted: Record<string, number>;
        deletedCustomerIds: string[];
      }>("DELETE", "/business/data");
    },
  };
}

export function createHttpRepository(baseUrl: string): HttpRepository {
  return new HttpRepository(baseUrl);
}

export type PlatformAdminOverview = {
  businesses: { total: number; active: number; suspended: number };
  users: { total: number };
  registrations: { waitingEmail: number; waitingApproval: number; approved: number; rejected: number; pending: number };
};

export type PlatformAdminBusiness = {
  id: string;
  name: string;
  displayName: string | null;
  mode: BusinessMode;
  timezone: string;
  contactPhone: string | null;
  createdAt: string;
  suspendedAt: string | null;
  suspensionReason: string | null;
  owners: string[];
  _count: { memberships: number; products: number; customers: number; sales: number };
};

export type PlatformAdminBusinessDetail = Omit<PlatformAdminBusiness, "owners"> & {
  memberships: Array<{
    id: string;
    role: "owner" | "staff";
    createdAt: string;
    user: { id: string; email: string; createdAt: string };
  }>;
  _count: {
    memberships: number;
    products: number;
    customers: number;
    sales: number;
    customerPayments: number;
    expenses: number;
  };
};

export type PlatformAdminAuditEntry = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: unknown;
  createdAt: string;
  actorEmail: string;
  businessName: string | null;
};

export type RemoteClientEventInput = {
  operationId: string;
  requestId?: string;
  entity: string;
  operation: string;
  kind: "rejected" | "discarded" | "replaced";
  amount?: number;
  customerId?: string;
  rejectionCode?: string;
  lastError?: string;
  replacedBy?: string;
  deviceCreatedAt?: string;
};

export type RemoteClientEvent = Omit<RemoteClientEventInput, "amount" | "customerId" | "rejectionCode" | "lastError" | "replacedBy" | "requestId" | "deviceCreatedAt"> & {
  id: string;
  requestId: string | null;
  amount: number | null;
  customerId: string | null;
  rejectionCode: string | null;
  lastError: string | null;
  replacedBy: string | null;
  deviceCreatedAt: string | null;
  createdAt: string;
};

export type BusinessMode = "candy" | "fashion" | "ledger";

export type RemoteBusiness = {
  id: string;
  name: string;
  displayName: string | null;
  mode: BusinessMode;
  themePalette: PaletteId;
  timezone: string;
  logoUrl: string | null;
  logoPublicId: string | null;
  contactPhone: string | null;
  docPrefix: string;
  modesConfig: Record<string, unknown>;
  configuredAt: string | null;
  createdAt: string;
  role: "owner" | "staff";
  /** False when the server has no Cloudinary config (logo upload unavailable). */
  logoUploadAvailable: boolean;
};

export type BusinessPatch = {
  name?: string;
  displayName?: string | null;
  themePalette?: PaletteId;
  contactPhone?: string | null;
  docPrefix?: string;
  modesConfig?: Record<string, unknown>;
};

/** B7 — filters of the libreta (list, CSV). */
export type IncomeFilter = { from?: string; to?: string; category?: string; method?: IncomeMethod; q?: string };
export type IncomeEntryInput = {
  businessDate?: string;
  category: string;
  description?: string;
  method: IncomeMethod;
  amount: number;
  taxRateIds?: string[];
};

export function incomeQuery(f: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v != null && v !== "") p.set(k, v);
  const s = p.toString();
  return s ? "?" + s : "";
}
