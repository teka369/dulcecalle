import {
  DASHBOARD_ACTIONS,
  formatDashboardDate,
  greetingForHour,
  type DashboardSnapshot,
} from "@/domain/dashboard/snapshot";
import { addCop } from "@/domain/money";
import { bogotaHour } from "@/domain/dashboard/week";
import { lowStockRows, lowStockRule } from "@/domain/dashboard/low-stock";
import { isNetworkError } from "../errors";
import { getPwaApi } from "./api";
import type { HttpRepository } from "../http/repository";
import {
  readCachedBranding,
  readRememberedBusinessName,
  refreshActiveBranding,
  rememberBusinessName,
  type CachedBranding,
} from "./business-branding";

function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
  }).format(new Date());
}

function isToday(ms: number, today: string): boolean {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
  }).format(new Date(ms)) === today;
}

function timestampOf(value: Record<string, unknown>): number | null {
  const raw = value.createdAt ?? value.occurredAt ?? value.date;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function uuidOf(value: Record<string, unknown>): string | null {
  return typeof value.id === "string" ? value.id : null;
}

type LedgerBundle = {
  customer: Record<string, unknown>;
  initials: Record<string, unknown>[];
  sales: Array<Record<string, unknown> & {
    returns?: Record<string, unknown>[];
  }>;
  payments: Record<string, unknown>[];
};

/** B1 (OBS-5): the visible business name is displayName → name, same rule as the logo/initials slot. */
function visibleName(b: CachedBranding | null): string | null {
  return b?.displayName?.trim() || b?.name?.trim() || null;
}

export async function loadHttpDashboard(): Promise<DashboardSnapshot> {
  return (await loadDashboardResult()).snapshot;
}

/**
 * Same snapshot plus completeness bookkeeping. The core queries
 * (products, customers, sales, cash) have no fallback: any failure there
 * propagates. Per-entity subqueries (ledgers, moves, returns) degrade to
 * empty on failure and mark the result partial instead of failing the
 * whole dashboard; `networkFailure` tells whether the cause was transport
 * (safe to fall back to a previous snapshot) or a real server error.
 */
export async function loadDashboardResult(api: HttpRepository = getPwaApi()): Promise<{
  snapshot: DashboardSnapshot;
  complete: boolean;
  networkFailure: boolean;
}> {
  const today = todayKey();
  let complete = true;
  let networkFailure = false;

  async function subquery<T>(work: Promise<T>, fallback: T): Promise<T> {
    try {
      return await work;
    } catch (e) {
      complete = false;
      if (isNetworkError(e)) networkFailure = true;
      return fallback;
    }
  }

  const currentBusinessId = api.session.businessId;
  // Branding comes from GET /v1/business (cached per device), never from /v1/me.
  const cachedBranding = readCachedBranding(currentBusinessId);

  const [products, customers, sales, cash, branding] = await Promise.all([
    api.products.list(),
    api.customers.list(),
    api.sales.list(today, today),
    api.cash.today(),
    cachedBranding ? Promise.resolve(cachedBranding) : refreshActiveBranding(api).catch(() => null),
  ]);

  const [ledgers, stockMoveGroups] = await Promise.all([
    Promise.all(
      customers.map((customer) =>
        subquery(api.customers.ledger(customer.id), {
          customer: { id: customer.id, name: customer.name },
          initials: [],
          sales: [],
          payments: [],
        } as LedgerBundle),
      ),
    ),
    Promise.all(
      products.map((product) =>
        subquery(api.inventory.moves(product.id), []),
      ),
    ),
  ]);

  const now = Date.now();
  const debtors = customers
    .filter((c) => c.debt > 0)
    .map((c) => ({ id: c.id, name: c.name, debt: c.debt }))
    .sort((a, b) => b.debt - a.debt);
  const debtTotal = debtors.reduce((s, c) => addCop(s, c.debt), 0);
  // BUG-59-2: fashion lists by the configured threshold per variant (default 2); candy as before.
  let rule = lowStockRule(branding?.mode, branding?.lowStockThreshold);
  if (rule.kind === "fashion" && cachedBranding) {
    // The cache may predate a threshold change: refresh (falls back to the cache offline).
    const fresh = await refreshActiveBranding(api).catch(() => null);
    if (fresh) rule = lowStockRule(fresh.mode, fresh.lowStockThreshold);
  }
  const lowStock = lowStockRows(products, rule);
  // B5 — «Apartados activos» on fashion's Inicio (count + pending balance); online data only.
  let layaways: { count: number; pending: number } | null = null;
  if (rule.kind === "fashion") {
    const [activos, listos] = await Promise.all([
      subquery(api.layaways.list("activo"), null),
      subquery(api.layaways.list("listo"), null),
    ]);
    if (activos && listos) {
      const open = [...activos, ...listos];
      layaways = { count: open.length, pending: open.reduce((s, l) => addCop(s, l.balance), 0) };
    }
  }

  const customersById = new Map(customers.map((c) => [c.id, c]));
  const activity: DashboardSnapshot["activity"] = [];
  const activityIds = new Set<string>();

  const pushActivity = (row: DashboardSnapshot["activity"][number]) => {
    if (activityIds.has(row.id)) return;
    activityIds.add(row.id);
    activity.push(row);
  };

  for (const s of sales) {
    const customer = s.customerId ? customersById.get(s.customerId) : undefined;
    pushActivity({
      id: `sale-${s.id}`,
      at: s.createdAt,
      kind: s.credit > 0 ? "fiado" : "venta",
      title:
        s.credit > 0
          ? s.paymentKind === "partial"
            ? "Venta parcial"
            : "Fiado"
          : "Venta",
      detail: customer?.name,
      amount: s.credit > 0 ? s.credit : s.saleTotal,
      href: `/ventas/${s.id}`,
    });
  }

  for (const ledger of ledgers) {
    const customerId =
      typeof ledger.customer.id === "string" ? ledger.customer.id : null;
    const customer =
      customerId ? customersById.get(customerId) : undefined;

    for (const payment of ledger.payments) {
      const at = timestampOf(payment);
      const id = uuidOf(payment);
      if (at == null || !id || !isToday(at, today)) continue;
      pushActivity({
        id: `pay-${id}`,
        at,
        kind: "pago",
        title: "Pago",
        detail: customer?.name,
        amount: Number(payment.amount),
        href: customer ? `/clientes/${customer.id}` : "/clientes",
      });
    }

    for (const initial of ledger.initials) {
      const at = timestampOf(initial);
      const id = uuidOf(initial);
      if (at == null || !id || !isToday(at, today)) continue;
      pushActivity({
        id: `inicial-${id}`,
        at,
        kind: "inicial",
        title: "Deuda inicial",
        detail: customer?.name,
        amount: Number(initial.amount),
        href: customer ? `/clientes/${customer.id}` : "/clientes",
      });
    }

    for (const sale of ledger.sales) {
      const returns = Array.isArray(sale.returns) ? sale.returns : [];
      for (const returned of returns) {
        const at = timestampOf(returned);
        const id = uuidOf(returned);
        if (at == null || !id || !isToday(at, today)) continue;
        const debtReduced = Number(returned.debtReduced ?? 0);
        const refundAmount = Number(returned.refundAmount ?? 0);
        pushActivity({
          id: `dev-${id}`,
          at,
          kind: "devolucion",
          title: "Devolución",
          detail: customer?.name,
          amount: debtReduced > 0 ? debtReduced : refundAmount,
          href: `/ventas/${String(sale.id)}`,
        });
      }
    }
  }

  const saleReturns = await Promise.all(
    sales.map(async (sale) => ({
      sale,
      returns: await subquery(api.sales.returns(sale.id), []),
    })),
  );

  for (const { sale, returns } of saleReturns) {
    for (const returned of returns) {
      if (!isToday(returned.createdAt, today)) continue;
      pushActivity({
        id: `dev-${returned.id}`,
        at: returned.createdAt,
        kind: "devolucion",
        title: "Devolución",
        detail: sale.customerId
          ? customersById.get(sale.customerId)?.name
          : undefined,
        amount:
          returned.debtReduced > 0
            ? returned.debtReduced
            : returned.refundAmount,
        href: `/ventas/${sale.id}`,
      });
    }
  }

  for (const moves of stockMoveGroups) {
    for (const move of moves) {
      if (!isToday(move.createdAt, today)) continue;
      const label =
        move.reason === "surtir"
          ? "Surtir"
          : move.reason === "me_lo_comi"
            ? "Me lo comí"
            : move.reason === "regalar"
              ? "Regalo"
              : move.reason === "perdido"
                ? "Perdido"
                : move.reason === "preparacion"
                  ? "Preparación"
                  : move.reason === "adjust"
                    ? "Ajuste"
                    : null;
      if (!label) continue;
      const product = products.find((p) => p.id === move.productId);
      pushActivity({
        id: `stock-${move.id}`,
        at: move.createdAt,
        kind: "inventario",
        title: label,
        detail: product
          ? `${product.name} · ${move.delta > 0 ? "+" : ""}${move.delta}`
          : undefined,
        href: `/inventario/${move.productId}`,
      });
    }
  }

  for (const m of cash.moves) {
    if (
      m.kind === "sale" ||
      m.kind === "debt_collect" ||
      m.kind === "devolucion"
    ) {
      continue;
    }
    pushActivity({
      id: `caja-${m.id}`,
      at: m.createdAt,
      kind: "caja",
      title:
        m.kind === "aporte"
          ? "Aporte"
          : m.kind === "retiro"
            ? "Retiro"
            : m.kind === "expense"
              ? "Gasto"
              : m.kind === "compra"
                ? "Compra"
                : m.kind,
      amount: m.amount,
      href: "/mas/caja",
    });
  }

  activity.sort((a, b) => b.at - a.at);

  let cajaState: DashboardSnapshot["cajaState"] = "none";
  const pendingCount = cash.pendingCount ?? 0;
  if (cash.conflict) cajaState = "conflict";
  else if (pendingCount > 0) cajaState = "pending";
  else if (cash.session) cajaState = cash.closed ? "closed" : "open";

  // Never blank: without branding (GET /v1/business failed, no cache) use the
  // name from the session's businesses list; offline, the last one remembered.
  const businessLabel = visibleName(branding) ?? (await fallbackBusinessName(api, api.session.businessId));


  return {
    snapshot: {
    greeting: greetingForHour(bogotaHour(now)),
    dateLabel: formatDashboardDate(now),
    businessLabel,
    todaySalesTotal: sales.reduce((s, sale) => addCop(s, sale.saleTotal), 0),
    todaySalesCount: sales.length,
    debtTotal,
    debtorCount: debtors.length,
    debtors: debtors.slice(0, 5),
    cajaState,
    pendingCount,
    needsReviewCount: cash.needsReviewCount ?? 0,
    cajaExpectedEfectivo: cash.session ? cash.expected.efectivo : null,
    productCount: products.length,
    lowStockCount: lowStock.length,
    lowStock: lowStock.slice(0, 5),
    layaways,
    activity: activity.slice(0, 8),
    emptyDb:
      products.length === 0 && customers.length === 0 && sales.length === 0,
    actions: DASHBOARD_ACTIONS,
    },
    complete,
    networkFailure,
  };
}

async function fallbackBusinessName(api: HttpRepository, businessId: string | null): Promise<string | null> {
  if (!businessId) return null;
  try {
    const list = await api.auth.businesses();
    const mine = Array.isArray(list) ? list.find((b) => b.id === businessId) : undefined;
    if (mine?.name?.trim()) {
      rememberBusinessName(businessId, mine.name);
      return mine.name.trim();
    }
  } catch {
    /* offline or failed: use what this device remembers */
  }
  return readRememberedBusinessName(businessId);
}

/**
 * Read-only: the visible business name (displayName → name) already cached on
 * this device for the current session's business. Never fetches.
 */
export function getCachedBusinessLabel(): string | null {
  const businessId = getPwaApi().session.businessId;
  return visibleName(readCachedBranding(businessId)) ?? readRememberedBusinessName(businessId);
}
