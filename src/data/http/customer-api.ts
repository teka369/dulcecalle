import { apiBaseUrl } from "../backend";
import { HttpClient } from "./client";
import { getLocalDb } from "../local/db";
import {
  CustomerSession,
  getCustomerAuthSession,
} from "./customer-session";

export type CustomerMe = {
  id: string;
  code: string;
  name: string;
  debt: number;
  createdAt: string | number;
};

export type CustomerCatalogImage = {
  id: string;
  secureUrl: string;
  position: number;
  isPrimary: boolean;
  altText: string | null;
};

export type CustomerCatalogProduct = {
  id: string;
  name: string;
  price: number;
  available: boolean;
  images: CustomerCatalogImage[];
};

export type CustomerLedgerLine = {
  id: string;
  /** Lets the portal match the line with the cached catalog for its photo. */
  productId: string;
  productName: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
};

export type CustomerLedgerReturn = {
  id: string;
  refundAmount: number;
  debtReduced: number;
  method: string | null;
  note: string | null;
  occurredOn: string;
  createdAt: string | number;
  /** C04 — part kept as saldo a favor. */
  toCredit?: number;
  lines: Array<{ id: string; qty: number; unitPrice: number }>;
};

/** C04 — money applied to a sale / initial debt (never createdBy). */
export type CustomerAppliedTo = {
  sourceType: "payment" | "sale_return" | "credit_refund" | "reversal" | string;
  sourceId: string;
  amount: number;
  createdAt: string | number;
};

/** C04 — where an abono went. */
export type CustomerAppliedFrom = {
  targetType: "sale" | "initial_debt" | "credit" | string;
  targetId: string | null;
  amount: number;
};

/** C07 J5 — the portal only gets the number and the reason label. */
export type CustomerReversal = { number: string; reasonCode: string; createdAt: string | number };

export type CustomerLedgerSale = {
  id: string;
  paymentKind: string;
  method: string | null;
  saleTotal: number;
  amountReceived: number;
  credit: number;
  note: string | null;
  occurredOn: string;
  createdAt: string | number;
  /** C04 — what is still owed on this sale; absent on pre-C04 servers. */
  openBalance?: number;
  allocations?: CustomerAppliedTo[];
  /** C07 — «Anulada · motivo»; null/absent = stands. */
  reversal?: CustomerReversal | null;
  lines: CustomerLedgerLine[];
  returns: CustomerLedgerReturn[];
};

export type CustomerLedgerPayment = {
  id: string;
  amount: number;
  method: string;
  occurredOn: string;
  createdAt: string | number;
  /** C04 / DC-54 — the abono note is shown to the customer. */
  note?: string | null;
  allocations?: CustomerAppliedFrom[];
  /** C07 — «Anulado»; null/absent = stands. */
  reversal?: CustomerReversal | null;
};

export type CustomerLedgerInitial = {
  id: string;
  amount: number;
  note: string | null;
  occurredOn: string;
  createdAt: string | number;
  openBalance?: number;
  allocations?: CustomerAppliedTo[];
};

export type CustomerLedger = {
  customer: CustomerMe;
  initials: CustomerLedgerInitial[];
  sales: CustomerLedgerSale[];
  payments: CustomerLedgerPayment[];
};

export class CustomerApi {
  private readonly http: HttpClient;

  constructor(
    baseUrl: string,
    private readonly session: CustomerSession,
    fetchImpl?: typeof fetch,
  ) {
    this.http = new HttpClient(
      baseUrl,
      session,
      fetchImpl,
      "/customer-access/refresh",
    );
  }

  /** `store` (short name or 8-char store code) only matters when the code is in 2+ stores. */
  async login(code: string, pin: string, businessId?: string, store?: string) {
    const body = await this.http.request<{
      customer: { id: string; code: string; name: string; debt: number };
      business?: { id: string; timezone: string; name?: string | null; logoUrl?: string | null };
      accessToken: string;
      refreshToken: string;
    }>("POST", "/customer-access/login", {
      body: businessId
        ? { code, pin, businessId }
        : store?.trim()
          ? { code, pin, store: store.trim() }
          : { code, pin },
      skipBusiness: true,
      skipRefresh: true,
    });
    this.session.accessToken = body.accessToken;
    this.session.refreshToken = body.refreshToken;
    this.session.customer = {
      id: body.customer.id,
      code: body.customer.code,
      name: body.customer.name,
    };
    this.session.store = body.business
      ? { id: body.business.id, name: body.business.name ?? null, logoUrl: body.business.logoUrl ?? null }
      : null;
    return body;
  }

  me() {
    return this.http.request<CustomerMe>("GET", "/customer/me", {
      skipBusiness: true,
    });
  }

  ledger() {
    return this.http.request<CustomerLedger>("GET", "/customer/me/ledger", {
      skipBusiness: true,
    });
  }

  products() {
    return this.http.request<CustomerCatalogProduct[]>(
      "GET",
      "/customer/products",
      { skipBusiness: true },
    );
  }

  async logout() {
    const customerId = this.session.customer?.id;
    const refreshToken = this.session.refreshToken;
    try {
      await this.http.request<{ ok: boolean }>(
        "POST",
        "/customer-access/logout",
        {
          body: refreshToken ? { refreshToken } : {},
          skipBusiness: true,
          skipRefresh: true,
        },
      );
    } catch (error) {
      if (refreshToken) {
        try {
          const renewed = await this.http.request<{
            accessToken: string;
            refreshToken?: string;
          }>("POST", "/customer-access/refresh", {
            body: { refreshToken },
            skipBusiness: true,
            skipRefresh: true,
          });
          this.session.accessToken = renewed.accessToken;
          if (renewed.refreshToken) this.session.refreshToken = renewed.refreshToken;
          await this.http.request<{ ok: boolean }>(
            "POST",
            "/customer-access/logout",
            {
              body: { refreshToken: this.session.refreshToken },
              skipBusiness: true,
              skipRefresh: true,
            },
          );
        } catch {
          /* local clear still happens */
        }
      } else {
        void error;
      }
    }
    this.session.clear();
    // M6.10 — Never leave the private ledger stored after logout.
    // Only the closing customer's snapshot is removed.
    if (customerId) {
      try {
        const db = getLocalDb();
        await db.customerLedgers.delete(customerId);
        await db.portalCatalogs.delete(customerId);
      } catch {
        /* local-only cleanup; session is already cleared */
      }
    }
    return { ok: true as const };
  }
}

export function getCustomerApi(): CustomerApi {
  const base = apiBaseUrl();
  if (!base) {
    throw new Error("El servidor no está configurado.");
  }
  return new CustomerApi(base, getCustomerAuthSession());
}
