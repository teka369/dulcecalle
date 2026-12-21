import { expect, test, type BrowserContext } from "@playwright/test";
import { PROD, installFakeApi } from "./fixtures";
import { warmUp } from "./loop-v1-helpers";

/**
 * B5: apartados (fashion) at 390 px. Panel with day chip + derived states, detail
 * actions (Abonar, Entregar only at saldo 0, Cancelar in 2 steps with retention
 * reason), honest offline notice, and «Apartar» from the fast sale with the
 * reserved-aware availability.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHIRT_ID = id(1901);
const V_S = id(1911);
const V_M = id(1912);
const L1 = id(1951);
const L2 = id(1952);
const iso = new Date().toISOString();
const SHIRT = {
  ...PROD,
  id: SHIRT_ID,
  name: "Camisa lino QA",
  category: "Ropa",
  price: 100000,
  avgCost: 40000,
  stock: 3,
  reserved: 2,
  variants: [
    { id: V_S, productId: SHIRT_ID, size: "S", color: "Crudo", sku: null, stock: 2, reserved: 2, archivedAt: null },
    { id: V_M, productId: SHIRT_ID, size: "M", color: "Crudo", sku: null, stock: 1, archivedAt: null },
  ],
};

type Layaway = Record<string, unknown> & { id: string; status: string; total: number; paid: number; balance: number };

const base = (o: Partial<Layaway> & { id: string }): Layaway => ({
  number: "SG-AP-0001",
  status: "activo",
  customerId: null,
  customerName: "Laura Gómez",
  phone: "3001234567",
  createdBusinessDate: "2026-12-14",
  colorIndex: 4,
  dueDate: null,
  total: 100000,
  paid: 30000,
  balance: 70000,
  refunded: 0,
  retained: null,
  retainReason: null,
  note: null,
  saleId: null,
  createdAt: iso,
  lines: [{ id: id(1961), productId: SHIRT_ID, variantId: V_S, productName: "Camisa lino QA (S · Crudo)", qty: 1, unitPrice: 100000, lineTotal: 100000 }],
  payments: [{ id: id(1971), kind: "deposit", amount: 30000, method: "Efectivo", businessDate: "2026-12-14", paidAt: iso }],
  events: [{ id: id(1981), kind: "creado", amount: 30000, note: null, at: iso }],
  ...o,
});

type Post = { path: string; key: string | null; body: Record<string, unknown> };

async function server(context: BrowserContext, initial: Layaway[]) {
  const rows = new Map(initial.map((l) => [l.id, structuredClone(l)]));
  const posts: Post[] = [];
  await context.route(/\/v1\/products(\?.*)?$/, (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([SHIRT]) }) : r.fallback(),
  );
  await context.route(new RegExp(`/v1/products/${SHIRT_ID}(\\?.*)?$`), (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(SHIRT) }) : r.fallback(),
  );
  await context.route(/\/v1\/layaways(\/.*)?(\?.*)?$/, async (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^.*\/v1/, "");
    const json = (status: number, body: unknown) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() === "GET") return json(200, p === "/layaways" ? [...rows.values()] : rows.get(p.split("/")[2]!));
    const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    posts.push({ path: p, key: (await req.allHeaders())["idempotency-key"] ?? null, body });
    if (p === "/layaways") {
      const total = 100000;
      const dep = (body.deposit as { amount: number }).amount;
      const created = base({ id: id(1999), number: "SG-AP-0003", customerName: String(body.customerName), paid: dep, balance: total - dep });
      rows.set(created.id, created);
      return json(201, created);
    }
    const [, , lid, action] = p.split("/");
    const l = rows.get(lid!)!;
    if (action === "payments") {
      const amount = Number(body.amount);
      l.paid += amount;
      l.balance -= amount;
      (l.payments as unknown[]).push({ id: id(1972), kind: "payment", amount, method: body.method, businessDate: "2026-12-14", paidAt: iso });
      (l.events as unknown[]).push({ id: id(1982), kind: "abono", amount, note: null, at: iso });
    } else if (action === "deliver") {
      if (l.balance > 0) return json(409, { error: { code: "LAYAWAY_BALANCE_DUE", message: "Falta saldo" } });
      l.status = "entregado";
      l.saleId = id(1990);
      (l.events as unknown[]).push({ id: id(1983), kind: "entregado", amount: null, note: null, at: iso });
      return json(201, { ...l, sale: { id: id(1990), number: "SG-000045" } });
    } else if (action === "cancel") {
      const refund = Number(body.refundAmount);
      l.status = "cancelado";
      l.refunded = refund;
      l.retained = l.paid - refund;
      l.retainReason = (body.retainReason as string) ?? null;
      (l.payments as unknown[]).push({ id: id(1973), kind: "refund", amount: refund, method: body.refundMethod ?? null, businessDate: "2026-12-14", paidAt: iso });
    } else if (action === "ready") {
      l.status = "listo";
    }
    return json(201, l);
  });
  return { rows, posts };
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("panel: day chip, derived states, filters; Abonar then Entregar (only at saldo 0)", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const paid = base({ id: L2, number: "SG-AP-0002", customerName: "Sofía Ruiz", status: "listo", paid: 100000, balance: 0, createdBusinessDate: "2026-12-11", colorIndex: 1 });
    const s = await server(context, [base({ id: L1 }), paid]);
    await warmUp(page);
    await page.goto("/apartados");
    const cards = page.getByTestId("layaway-card");
    await expect(cards).toHaveCount(2, { timeout: 15_000 });
    await expect(cards.first()).toHaveAttribute("data-day-color", "4");
    await expect(cards.first().getByTestId("day-chip")).toHaveCount(0); // chip only in the group header
    await expect(page.getByTestId("day-group-head").first().getByTestId("day-chip")).toHaveText("Lu");
    await expect(cards.first()).toContainText("Pendiente de pago");
    await expect(cards.nth(1)).toContainText("Pagado pendiente de entrega");
    await page.getByRole("button", { name: "Pagado pendiente de entrega", exact: true }).click();
    await expect(cards).toHaveCount(1);
    await page.getByRole("button", { name: "Activos", exact: true }).click();
    await page.getByRole("searchbox").or(page.getByLabel("Buscar apartado")).first().fill("laura");
    await expect(cards).toHaveCount(1);
    await cards.first().click();

    const detail = page.getByTestId("layaway-detail");
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("button", { name: "Entregar" })).toBeDisabled();
    await expect(detail.getByTestId("deliver-block")).toHaveText(/Falta \$\s70\.000 · Abona el saldo para entregar/);
    await detail.getByRole("button", { name: "Abonar" }).click();
    await detail.getByLabel("Abono").fill("70000");
    await detail.getByRole("radio", { name: "Nequi" }).click();
    await detail.getByRole("button", { name: /Registrar abono/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Abono registrado" })).toBeVisible();
    await expect(detail.getByTestId("layaway-balance")).toHaveText(/\$\s0/);
    await detail.getByRole("button", { name: "Entregar" }).click();
    await detail.getByRole("button", { name: "Confirmar entrega" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Entregado · Venta SG-000045" })).toBeVisible();
    const pay = s.posts.find((x) => x.path.endsWith("/payments"))!;
    expect(pay.body).toEqual({ amount: 70000, method: "Nequi" });
    expect(pay.key).toMatch(/^[0-9a-f-]{36}$/);
    const del = s.posts.find((x) => x.path.endsWith("/deliver"))!;
    expect(del.key).toMatch(/^[0-9a-f-]{36}$/);
    await expect(detail.getByRole("button", { name: "Abonar" })).toHaveCount(0);
  });

  test("Cancelar in two steps: refund 0 by default, retention needs a reason", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const s = await server(context, [base({ id: L1 })]);
    await warmUp(page);
    await page.goto("/apartados");
    await page.getByTestId("layaway-card").first().click({ timeout: 15_000 });
    const detail = page.getByTestId("layaway-detail");
    await detail.getByRole("button", { name: "Cancelar apartado" }).click();
    await expect(detail.getByTestId("cancel-step-1")).toBeVisible();
    await detail.getByRole("button", { name: "Continuar" }).click();
    await expect(detail.getByTestId("cancel-summary")).toHaveText(/Reembolso \$\s0 · Retenido \$\s30\.000/);
    const confirm = detail.getByRole("button", { name: "Cancelar apartado" });
    await expect(confirm).toBeDisabled();
    await detail.getByLabel("Motivo de la retención").fill("No volvió por la prenda");
    await confirm.click();
    await expect(page.getByRole("status").filter({ hasText: "Apartado cancelado" })).toBeVisible();
    const c = s.posts.find((x) => x.path.endsWith("/cancel"))!;
    expect(c.body).toEqual({ refundAmount: 0, retainReason: "No volvió por la prenda" });
    await expect(detail).toContainText("Retenido");
  });

  test("offline: opens /apartados from the local copy, read-only notice, financial actions disabled", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await server(context, [base({ id: L1 })]);
    await warmUp(page);
    // Online visit stores the last complete list on this device.
    await page.goto("/apartados");
    await expect(page.getByTestId("layaway-card").first()).toContainText("Laura Gómez", { timeout: 15_000 });
    await context.setOffline(true);
    await page.goto("/apartados");
    await expect(page).not.toHaveURL(/\/offline/);
    await expect(page.getByRole("heading", { name: "Apartados" }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("layaway-offline")).toContainText("Sin conexión: consulta de apartados", { timeout: 15_000 });
    await expect(page.getByTestId("layaway-offline")).toContainText("Última actualización");
    const card = page.getByTestId("layaway-card").first();
    await expect(card).toContainText("Laura Gómez", { timeout: 15_000 });
    await card.click();
    const detail = page.getByTestId("layaway-detail");
    await expect(detail.getByTestId("layaway-offline")).toContainText("Sin conexión: consulta de apartados");
    await expect(detail.getByRole("button", { name: "Abonar" })).toBeDisabled();
    await expect(detail.getByRole("button", { name: "Cancelar apartado" })).toBeDisabled();
    await context.setOffline(false);
  });

  test("a NetworkError with navigator.onLine still true falls back to the local copy, read-only", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await server(context, [base({ id: L1 })]);
    await warmUp(page);
    await page.goto("/apartados");
    await expect(page.getByTestId("layaway-card").first()).toContainText("Laura Gómez", { timeout: 15_000 });
    // The browser still reports online, but the layaways request fails at the network level.
    await context.route(/\/v1\/layaways(\?.*)?$/, (r) => r.abort("connectionfailed"));
    await page.goto("/apartados");
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    await expect(page.getByTestId("layaway-offline")).toContainText("Sin conexión: consulta de apartados", { timeout: 15_000 });
    const card = page.getByTestId("layaway-card").first();
    await expect(card).toContainText("Laura Gómez");
    await card.click();
    const detail = page.getByTestId("layaway-detail");
    await expect(detail.getByRole("button", { name: "Abonar" })).toBeDisabled();
    await expect(detail.getByRole("button", { name: "Cancelar apartado" })).toBeDisabled();
  });

  test("empty state points to Vender", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await server(context, []);
    await warmUp(page);
    await page.goto("/apartados");
    await expect(page.getByTestId("layaways-empty")).toContainText("Aún no hay apartados", { timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Crear desde Vender" })).toHaveAttribute("href", "/ventas/nueva");
  });

  test("fast sale: reserved units are not offered; «Apartar» creates the apartado with the abono", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    const s = await server(context, []);
    await warmUp(page);
    await page.goto("/ventas/nueva");
    await expect(page.getByRole("heading", { name: "Vender" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Camisa lino QA" }).click();
    const sheet = page.getByRole("dialog", { name: "Camisa lino QA" });
    // S has 2 in stock but both are apartadas → 0 available.
    await expect(sheet.getByRole("radio", { name: "S·0" })).toBeDisabled();
    await sheet.getByRole("radio", { name: "M·1" }).click();
    await sheet.getByRole("button", { name: /Agregar/ }).click();
    const cart = page.getByLabel("Carrito");
    await cart.getByRole("button", { name: "Apartar" }).click();
    const form = page.getByRole("dialog", { name: "Apartar" });
    await form.getByLabel("Nombre de quien aparta").fill("Ana Pérez");
    await form.getByLabel("Abono inicial").fill("150000");
    await form.getByRole("button", { name: "Crear apartado" }).click();
    await expect(form.getByRole("alert")).toContainText("no puede ser mayor al total");
    await form.getByLabel("Abono inicial").fill("40000");
    await form.getByRole("radio", { name: "Transferencia" }).click();
    await form.getByRole("button", { name: "Crear apartado" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Apartado SG-AP-0003 creado" })).toBeVisible();
    const created = s.posts.find((x) => x.path === "/layaways")!;
    expect(created.body).toEqual({
      customerName: "Ana Pérez",
      lines: [{ productId: SHIRT_ID, variantId: V_M, qty: 1, unitPrice: 100000 }],
      deposit: { amount: 40000, method: "Transferencia" },
    });
    expect(created.key).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("inventory card shows available units and how many are apartadas", async ({ context, page }) => {
    await installFakeApi(context, { mode: "fashion" });
    await server(context, []);
    await warmUp(page);
    await page.goto("/inventario");
    const card = page.getByTestId("fashion-card").filter({ hasText: "Camisa lino QA" });
    await expect(card).toContainText("Disponible 1 · 2 apartadas", { timeout: 15_000 });
    await expect(card).toContainText("S - 2 (2 apartados) · sin disponible");
  });
});
