import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { execSync } from "child_process";
import { randomUUID } from "crypto";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { IdentityService } from "../src/identity/identity.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";

installBigIntJson();

/**
 * B3 — server-side mode guards and the Transferencia method.
 * fashion and candy: shared fiado, partial payments, customer balances and collections.
 * ledger: no fiado, crédito, saldos or partial payments (400 CREDIT_NOT_AVAILABLE_FOR_MODE); no inventory writes.
 * Caja expected counts Efectivo only; Nequi keeps its own bucket; Transferencia is in neither.
 */
describe("B3 mode guards and transfer", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;

  beforeAll(async () => {
    pg = await startLocalPostgres();
    process.env.DATABASE_URL = pg.url;
    process.env.JWT_SECRET = "test-access-secret";
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    execSync(`${path.join(__dirname, "..", "node_modules", ".bin", "prisma")} migrate deploy`, {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env },
      stdio: "inherit",
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("v1");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    prisma = app.get(PrismaService);
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
  });

  type Biz = { token: string; biz: string; productId: string; customerId: string };
  let seq = 0;
  const api = () => request(app.getHttpServer());
  const auth = (b: Biz) => ({ Authorization: `Bearer ${b.token}`, "X-Business-Id": b.biz });
  const post = (b: Biz, url: string, body: object) =>
    api().post(url).set(auth(b)).set("Idempotency-Key", randomUUID()).send(body);
  const get = (b: Biz, url: string) => api().get(url).set(auth(b));

  async function newBiz(mode: "candy" | "fashion" | "ledger"): Promise<Biz> {
    seq += 1;
    const s = await app.get(IdentityService).register({ email: `b3-${seq}@test.co`, password: "password12", businessName: `B3 ${seq}` });
    const b: Biz = { token: s.accessToken, biz: s.business.id, productId: "", customerId: "" };
    // Product/customer/caja set up as candy, then the mode is switched (mode is read-only in PATCH).
    const p = await post(b, "/v1/products", { name: "Producto", price: 1000, stock: 1000, avgCost: 400 });
    expect(p.status).toBe(201);
    b.productId = p.body.id;
    const c = await post(b, "/v1/customers", { name: "Ana" });
    b.customerId = c.body.id;
    expect((await post(b, "/v1/cash/sessions", { openingFloat: 10_000 })).status).toBe(201);
    await prisma.business.update({ where: { id: b.biz }, data: { mode } });
    return b;
  }
  const line = (b: Biz, qty = 1) => [{ productId: b.productId, qty, unitPrice: 1000 }];
  const expectCode = (res: request.Response, code: string) =>
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status: 400, code });

  it("candy keeps fiado, parcial, abonos and inventory exactly as before", async () => {
    const b = await newBiz("candy");
    expect((await post(b, "/v1/sales", { lines: line(b, 2), paymentKind: "credit", customerId: b.customerId, amountReceived: 0 })).status).toBe(201);
    expect((await post(b, "/v1/sales", { lines: line(b, 2), paymentKind: "partial", customerId: b.customerId, amountReceived: 500, method: "Efectivo" })).status).toBe(201);
    expect((await post(b, `/v1/customers/${b.customerId}/payments`, { amount: 500, method: "Nequi" })).status).toBe(201);
    expect((await get(b, `/v1/customers/${b.customerId}/balance-check`)).status).toBe(200);
    expect((await post(b, `/v1/products/${b.productId}/surtir`, { qty: 1, unitCost: 400, totalCost: 400, method: "Efectivo" })).status).toBe(201);
  });

  for (const mode of ["ledger"] as const) {
    it(`${mode}: fiado, parcial, saldo a favor, abonos, deudas iniciales and balances are rejected with CREDIT_NOT_AVAILABLE_FOR_MODE`, async () => {
      const b = await newBiz(mode);
      const salesBefore = await prisma.sale.count({ where: { businessId: b.biz } });
      expectCode(await post(b, "/v1/sales", { lines: line(b), paymentKind: "credit", customerId: b.customerId, amountReceived: 0 }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expectCode(await post(b, "/v1/sales", { lines: line(b, 2), paymentKind: "partial", customerId: b.customerId, amountReceived: 500, method: "Efectivo" }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expectCode(await post(b, "/v1/sales", { lines: line(b), paymentKind: "paid", amountReceived: 1000, method: "Efectivo", customerId: b.customerId, applyCredit: true }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expect(await prisma.sale.count({ where: { businessId: b.biz } })).toBe(salesBefore);
      expectCode(await post(b, `/v1/customers/${b.customerId}/payments`, { amount: 500, method: "Efectivo" }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expectCode(await post(b, `/v1/customers/${b.customerId}/credit/apply`, { amount: 500 }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expectCode(await post(b, `/v1/customers/${b.customerId}/credit/refund`, { amount: 500, method: "Efectivo" }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expectCode(await post(b, `/v1/customers/${b.customerId}/initial-debts`, { amount: 500 }), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      expectCode(await get(b, `/v1/customers/${b.customerId}/balance-check`), "CREDIT_NOT_AVAILABLE_FOR_MODE");
      const res = await post(b, "/v1/sales", { lines: line(b), paymentKind: "credit", customerId: b.customerId, amountReceived: 0 });
      expect(res.body.error.message).toMatch(/no maneja fiado/);
    });
  }

  it("fashion supports fiado, partial sales, discounts, abonos and balance reconciliation", async () => {
    const b = await newBiz("fashion");
    const credit = await post(b, "/v1/sales", {
      lines: [{ productId: b.productId, qty: 2, unitPrice: 900 }],
      paymentKind: "credit", customerId: b.customerId, amountReceived: 0,
    });
    expect(credit.status).toBe(201);
    expect(credit.body).toMatchObject({ saleTotal: 1800, credit: 1800, amountReceived: 0 });
    const savedLine = await prisma.saleLine.findFirstOrThrow({ where: { saleId: credit.body.id } });
    expect(savedLine.unitPrice).toBe(900n);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: b.productId } })).price).toBe(1000n);
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: b.customerId } })).debt).toBe(1800n);

    const partial = await post(b, "/v1/sales", {
      lines: [{ productId: b.productId, qty: 1, unitPrice: 750 }],
      paymentKind: "partial", customerId: b.customerId, amountReceived: 250, method: "Nequi",
    });
    expect(partial.status).toBe(201);
    expect(partial.body).toMatchObject({ saleTotal: 750, credit: 500, amountReceived: 250 });
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: b.customerId } })).debt).toBe(2300n);

    const payment = await post(b, "/v1/customers/" + b.customerId + "/payments", { amount: 300, method: "Efectivo" });
    expect(payment.status).toBe(201);
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: b.customerId } })).debt).toBe(2000n);

    const initial = await post(b, "/v1/customers/" + b.customerId + "/initial-debts", { amount: 400 });
    expect(initial.status).toBe(201);
    const balance = await get(b, "/v1/customers/" + b.customerId + "/balance-check");
    expect(balance.status).toBe(200);
    expect(balance.body.ok).toBe(true);
    expect(balance.body.stored.debt).toBe(2400);
  });

  it("fashion allows discounts but rejects a per-sale price above catalog", async () => {
    const b = await newBiz("fashion");
    const tooHigh = await post(b, "/v1/sales", {
      lines: [{ productId: b.productId, qty: 1, unitPrice: 1500 }],
      paymentKind: "paid", amountReceived: 1500, method: "Efectivo",
    });
    expectCode(tooHigh, "VALIDATION");
    const allowed = await post(b, "/v1/sales", {
      lines: [{ productId: b.productId, qty: 1, unitPrice: 800 }],
      paymentKind: "paid", amountReceived: 800, method: "Efectivo",
    });
    expect(allowed.status).toBe(201);
    expect(allowed.body.saleTotal).toBe(800);
  });

  it("fashion keeps inventory and paid sales (cash, Nequi or transfer)", async () => {
    const b = await newBiz("fashion");
    for (const method of ["Efectivo", "Nequi", "Transferencia"]) {
      expect((await post(b, "/v1/sales", { lines: line(b), paymentKind: "paid", amountReceived: 1000, method })).status).toBe(201);
    }
    expect((await post(b, "/v1/products", { name: "Camisa", price: 50_000, stock: 3, avgCost: 20_000 })).status).toBe(201);
    expect((await post(b, `/v1/products/${b.productId}/surtir`, { qty: 1, unitCost: 400, totalCost: 400, method: "Transferencia" })).status).toBe(201);
  });

  it("ledger rejects inventory with INVENTORY_NOT_AVAILABLE_FOR_MODE; reads stay available", async () => {
    const b = await newBiz("ledger");
    const before = await prisma.product.count({ where: { businessId: b.biz } });
    expectCode(await post(b, "/v1/products", { name: "X", price: 1000, stock: 1, avgCost: 1 }), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await api().patch(`/v1/products/${b.productId}`).set(auth(b)).send({ name: "Y" }), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await post(b, `/v1/products/${b.productId}/surtir`, { qty: 1, unitCost: 1, totalCost: 1, method: "Efectivo" }), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await post(b, `/v1/products/${b.productId}/shrink`, { qty: 1, reason: "perdido" }), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await post(b, `/v1/products/${b.productId}/archive`, {}), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await get(b, `/v1/products/${b.productId}/moves`), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await post(b, "/v1/preparations", { sourceId: b.productId, targetId: b.productId, qty: 1 }), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await get(b, "/v1/preparations"), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await post(b, "/v1/suppliers", { name: "Prov" }), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expectCode(await post(b, `/v1/products/${b.productId}/image-signature`, {}), "INVENTORY_NOT_AVAILABLE_FOR_MODE");
    expect(await prisma.product.count({ where: { businessId: b.biz } })).toBe(before);
    expect((await get(b, "/v1/products")).status).toBe(200);
    expect((await get(b, "/v1/stats?period=hoy")).status).toBe(200);
  });

  it("caja: expected counts only cash; Nequi stays in its own bucket; transfer is dinero recibido but never caja", async () => {
    const b = await newBiz("candy");
    await post(b, "/v1/sales", { lines: line(b, 3), paymentKind: "paid", amountReceived: 3000, method: "Efectivo" });
    await post(b, "/v1/sales", { lines: line(b, 2), paymentKind: "paid", amountReceived: 2000, method: "Nequi" });
    const t = await post(b, "/v1/sales", { lines: line(b, 5), paymentKind: "paid", amountReceived: 5000, method: "Transferencia" });
    expect(t.status).toBe(201);
    expect(t.body.method).toBe("Transferencia");
    const today = await get(b, "/v1/cash/today");
    expect(today.body.expected).toEqual({ efectivo: 13_000, nequi: 2000, total: 15_000 });
    expect(today.body.expectedEfectivo).toBe(13_000);
    const stats = await get(b, "/v1/stats?period=hoy");
    expect(stats.body).toMatchObject({ ventas: 10_000, recibido: 10_000, recibidoEfectivo: 3000, recibidoNequi: 2000, recibidoTransferencia: 5000 });
    // Voiding the transfer sale refunds by transfer: caja is untouched, recibido drops.
    const v = await post(b, `/v1/sales/${t.body.id}/void`, { reasonCode: "duplicado" });
    expect(v.status).toBe(201);
    expect((await get(b, "/v1/cash/today")).body.expected).toEqual({ efectivo: 13_000, nequi: 2000, total: 15_000 });
    expect((await get(b, "/v1/stats?period=hoy")).body).toMatchObject({ recibidoEfectivo: 3000, recibidoNequi: 2000, recibidoTransferencia: 0 });
    // Closing with the counted cash only gives no difference.
    const session = today.body.session.id as string;
    const close = await post(b, `/v1/cash/sessions/${session}/close`, { countedEfectivo: 13_000 });
    expect(close.status).toBe(201);
    expect(close.body.difference).toBe(0);
  });

  it("caja aportes/retiros never take transfer; other method inputs do", async () => {
    const b = await newBiz("candy");
    expect((await post(b, "/v1/cash/aportes", { amount: 1000, method: "Transferencia" })).status).toBe(400);
    expect((await post(b, "/v1/cash/aportes", { amount: 1000, method: "Nequi" })).status).toBe(201);
    expect((await post(b, "/v1/expenses", { amount: 1000, category: "Arriendo", method: "Transferencia" })).status).toBe(201);
    expect((await post(b, `/v1/customers/${b.customerId}/payments`, { amount: 1, method: "Bitcoin" })).status).toBe(400);
  });
});
