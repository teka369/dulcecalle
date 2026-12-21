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
import { dayColorIndex } from "../src/shared/day-color";
import { startLocalPostgres, type PgHandle } from "./pg-harness";

installBigIntJson();

/**
 * B5 — apartados (fashion only). Deposit/abonos are dinero recibido (caja by
 * method), not a sale; units are reserved (computed) until Entregar, which
 * creates the sale atomically and idempotently without counting money twice.
 */
describe("B5 apartados", () => {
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

  type Biz = { token: string; biz: string };
  let seq = 0;
  const api = () => request(app.getHttpServer());
  const auth = (b: Biz) => ({ Authorization: `Bearer ${b.token}`, "X-Business-Id": b.biz });
  const post = (b: Biz, url: string, body: object, key: string = randomUUID()) =>
    api().post(url).set(auth(b)).set("Idempotency-Key", key).send(body);
  const get = (b: Biz, url: string) => api().get(url).set(auth(b));
  const expectErr = (res: request.Response, status: number, code: string) =>
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status, code });

  async function newBiz(mode: "candy" | "fashion" | "ledger"): Promise<Biz> {
    seq += 1;
    const s = await app.get(IdentityService).register({ email: `b5-${seq}@test.co`, password: "password12", businessName: `B5 ${seq}` });
    const b: Biz = { token: s.accessToken, biz: s.business.id };
    expect((await post(b, "/v1/cash/sessions", { openingFloat: 10_000 })).status).toBe(201);
    await prisma.business.update({ where: { id: b.biz }, data: { mode } });
    return b;
  }

  /** Camisa 100.000 (cost 40.000): S×2, M×1. */
  async function shirt(b: Biz) {
    const p = await post(b, "/v1/products", { name: "Camisa lino", price: 100_000, stock: 0, avgCost: 40_000 });
    expect(p.status).toBe(201);
    const s = await post(b, `/v1/products/${p.body.id}/variants`, { size: "S", color: "Crudo", stock: 2 });
    const m = await post(b, `/v1/products/${p.body.id}/variants`, { size: "M", color: "Crudo", stock: 1 });
    expect([s.status, m.status]).toEqual([201, 201]);
    return { productId: p.body.id as string, s: s.body.id as string, m: m.body.id as string };
  }

  const layawayBody = (productId: string, variantId: string, qty: number, deposit: number, method = "Efectivo") => ({
    customerName: "Laura Gómez",
    phone: "3001234567",
    lines: [{ productId, variantId, qty }],
    deposit: { amount: deposit, method },
  });

  async function stockOf(productId: string, variantId: string) {
    const p = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    return { product: p.stock, variant: v.stock };
  }

  const stats = async (b: Biz) => (await get(b, "/v1/stats?period=hoy")).body;

  it("day color: index = daysSinceEpoch mod 7, 0 = jueves; fixed by createdBusinessDate", () => {
    expect(dayColorIndex("1970-01-01")).toBe(0); // jueves
    expect(dayColorIndex("2026-12-10")).toBe(0); // jueves
    expect(dayColorIndex("2026-12-11")).toBe(1); // viernes
    expect(dayColorIndex("2026-12-13")).toBe(3); // domingo
    expect(dayColorIndex("2026-12-16")).toBe(6); // miércoles
    expect(dayColorIndex("1969-12-31")).toBe(6);
    expect(dayColorIndex(new Date("2026-12-14T00:00:00.000Z"))).toBe(4); // lunes
  });

  it("candy and ledger: APARTADOS_NOT_AVAILABLE_FOR_MODE (4xx) on every route", async () => {
    for (const mode of ["candy", "ledger"] as const) {
      const b = await newBiz(mode);
      expectErr(await get(b, "/v1/layaways"), 400, "APARTADOS_NOT_AVAILABLE_FOR_MODE");
      expectErr(await post(b, "/v1/layaways", layawayBody(randomUUID(), randomUUID(), 1, 1000)), 400, "APARTADOS_NOT_AVAILABLE_FOR_MODE");
      expectErr(await post(b, `/v1/layaways/${randomUUID()}/deliver`, {}), 400, "APARTADOS_NOT_AVAILABLE_FOR_MODE");
    }
  });

  it("create: validations, number, fixed day + color, deposit into caja, stock untouched but reserved; idempotent", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    expectErr(await post(b, "/v1/layaways", layawayBody(productId, s, 1, 0)), 400, "VALIDATION");
    expectErr(await post(b, "/v1/layaways", layawayBody(productId, s, 1, 100_001)), 400, "LAYAWAY_AMOUNT_INVALID");
    expectErr(await post(b, "/v1/layaways", { ...layawayBody(productId, s, 1, 1000), customerName: "  " }), 400, "VALIDATION");
    expectErr(await post(b, "/v1/layaways", { ...layawayBody(productId, s, 1, 1000), lines: [{ productId, qty: 1 }] }), 400, "VARIANT_REQUIRED");
    expectErr(await post(b, "/v1/layaways", layawayBody(productId, s, 3, 1000)), 409, "INSUFFICIENT_STOCK");
    expectErr(await post(b, "/v1/layaways", { ...layawayBody(productId, s, 1, 1000), dueDate: "2001-01-01" }), 400, "VALIDATION");
    expectErr(
      await post(b, "/v1/layaways", layawayBody(productId, s, 1, 1000)).set("X-Offline-Replay", "1"),
      409,
      "LAYAWAY_ONLINE_ONLY",
    );

    const key = randomUUID();
    const body = { ...layawayBody(productId, s, 2, 50_000), dueDate: "2099-01-31" };
    const res = await post(b, "/v1/layaways", body, key);
    expect(res.status).toBe(201);
    const today = (await prisma.layaway.findUniqueOrThrow({ where: { id: res.body.id } })).createdBusinessDate.toISOString().slice(0, 10);
    expect(res.body).toMatchObject({
      number: "SG-AP-0001",
      status: "activo",
      customerName: "Laura Gómez",
      total: 200_000,
      paid: 50_000,
      balance: 150_000,
      dueDate: "2099-01-31",
      createdBusinessDate: today,
      colorIndex: dayColorIndex(today),
      saleId: null,
    });
    expect(res.body.lines).toEqual([expect.objectContaining({ productName: "Camisa lino (S · Crudo)", qty: 2, unitPrice: 100_000 })]);
    expect(res.body.payments).toEqual([expect.objectContaining({ kind: "deposit", amount: 50_000, method: "Efectivo" })]);
    expect(res.body.events.map((e: { kind: string }) => e.kind)).toEqual(["creado"]);
    // Same key → same apartado, no second deposit; other payload → 422.
    const again = await post(b, "/v1/layaways", body, key);
    expect(again.body.id).toBe(res.body.id);
    expectErr(await post(b, "/v1/layaways", { ...body, phone: "1" }, key), 422, "IDEMPOTENCY_MISMATCH");
    const moves = await prisma.cashMove.findMany({ where: { businessId: b.biz, refId: res.body.id } });
    expect(moves.map((m) => [m.kind, m.direction, m.method, Number(m.amount), m.sessionId != null])).toEqual([["apartado", "in", "Efectivo", 50_000, true]]);
    // No sale, no stock move, stock intact; the catalog shows the reservation.
    expect(await prisma.sale.count({ where: { businessId: b.biz } })).toBe(0);
    expect(await stockOf(productId, s)).toEqual({ product: 3, variant: 2 });
    const prod = (await get(b, `/v1/products/${productId}`)).body;
    expect(prod.reserved).toBe(2);
    expect(prod.variants.map((v: { size: string; reserved: number }) => [v.size, v.reserved])).toEqual([["S", 2], ["M", 0]]);
    const listed = (await get(b, "/v1/products")).body.find((x: { id: string }) => x.id === productId);
    expect(listed.reserved).toBe(2);
    // Lists and filters.
    expect((await get(b, "/v1/layaways?status=activo")).body).toHaveLength(1);
    expect((await get(b, "/v1/layaways?status=entregado")).body).toHaveLength(0);
    expect((await get(b, `/v1/layaways/${res.body.id}`)).body.id).toBe(res.body.id);
    // Never a debt.
    expect(await prisma.customer.count({ where: { businessId: b.biz, debt: { gt: 0 } } })).toBe(0);
  });

  it("reservation vs fast sale: reserved units cannot be sold (server check); released on cancel", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const l = await post(b, "/v1/layaways", layawayBody(productId, s, 2, 10_000));
    expect(l.status).toBe(201);
    const saleS = { lines: [{ productId, variantId: s, qty: 1, unitPrice: 100_000 }], paymentKind: "paid", amountReceived: 100_000, method: "Efectivo" };
    const blocked = await post(b, "/v1/sales", saleS);
    expectErr(blocked, 409, "INSUFFICIENT_STOCK");
    expect(blocked.body.error.message).toContain("apartada");
    expect(await stockOf(productId, s)).toEqual({ product: 3, variant: 2 });
    // Other sizes still sell.
    const saleM = await post(b, "/v1/sales", { ...saleS, lines: [{ productId, variantId: m, qty: 1, unitPrice: 100_000 }] });
    expect(saleM.status).toBe(201);
    // A second apartado cannot take the reserved units either.
    const second = await post(b, "/v1/layaways", layawayBody(productId, s, 1, 1000));
    expectErr(second, 409, "INSUFFICIENT_STOCK");
    expect(second.body.error.message).toContain("Solo hay 0 disponibles");
    // Cancel releases the reservation.
    expect((await post(b, `/v1/layaways/${l.body.id}/cancel`, { refundAmount: 10_000, refundMethod: "Efectivo" })).status).toBe(201);
    expect((await post(b, "/v1/sales", saleS)).status).toBe(201);
    expect((await get(b, `/v1/products/${productId}`)).body.reserved).toBe(0);
  });

  it("payments, listo, Entregar: balance rules, no double cash, stock out once, idempotent", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    const l = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 30_000))).body;
    const url = `/v1/layaways/${l.id}`;
    expectErr(await post(b, `${url}/payments`, { amount: 70_001, method: "Nequi" }), 400, "LAYAWAY_AMOUNT_INVALID");
    expectErr(await post(b, `${url}/payments`, { amount: 0, method: "Nequi" }), 400, "VALIDATION");
    expectErr(await post(b, `${url}/deliver`, {}), 409, "LAYAWAY_BALANCE_DUE");
    // Marcar listo does not need balance 0, and is idempotent.
    const ready = await post(b, `${url}/ready`, {});
    expect(ready.body).toMatchObject({ status: "listo", balance: 70_000 });
    expect((await post(b, `${url}/ready`, {})).body.status).toBe("listo");
    const payKey = randomUUID();
    const p1 = await post(b, `${url}/payments`, { amount: 40_000, method: "Transferencia" }, payKey);
    expect(p1.body).toMatchObject({ paid: 70_000, balance: 30_000 });
    const p1again = await post(b, `${url}/payments`, { amount: 40_000, method: "Transferencia" }, payKey);
    expect(p1again.body.paid).toBe(70_000);
    expectErr(await post(b, `${url}/payments`, { amount: 40_000, method: "Nequi" }, payKey), 422, "IDEMPOTENCY_MISMATCH");
    expect((await post(b, `${url}/payments`, { amount: 30_000, method: "Nequi" })).body.balance).toBe(0);
    expectErr(await post(b, `${url}/payments`, { amount: 1, method: "Nequi" }), 400, "LAYAWAY_AMOUNT_INVALID");
    const cashBefore = await prisma.cashMove.count({ where: { businessId: b.biz } });

    const key = randomUUID();
    const d = await post(b, `${url}/deliver`, {}, key);
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ status: "entregado", paid: 100_000, balance: 0 });
    expect(d.body.sale.number).toBe("SG-000001");
    expect(d.body.events.map((e: { kind: string }) => e.kind)).toEqual(["creado", "listo", "abono", "abono", "entregado"]);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: d.body.sale.id }, include: { lines: true } });
    expect(sale).toMatchObject({ paymentKind: "paid", saleTotal: 100_000n, amountReceived: 100_000n, credit: 0n, method: "Transferencia" });
    expect(sale.lines.map((x) => [x.variantId, x.qty, Number(x.unitCost)])).toEqual([[s, 1, 40_000]]);
    expect(await stockOf(productId, s)).toEqual({ product: 2, variant: 1 });
    // No cash move at Entregar: the money already came in.
    expect(await prisma.cashMove.count({ where: { businessId: b.biz } })).toBe(cashBefore);
    expect(await prisma.receipt.count({ where: { businessId: b.biz, sourceId: sale.id } })).toBe(1);
    // Replay with the same key → same sale; another key → 409; no more abonos.
    const replay = await post(b, `${url}/deliver`, {}, key);
    expect(replay.body.sale.id).toBe(sale.id);
    const other = await post(b, `${url}/deliver`, {});
    expectErr(other, 409, "LAYAWAY_NOT_OPEN");
    expect(other.body.error.message).toBe("Este apartado ya fue entregado.");
    expectErr(await post(b, `${url}/payments`, { amount: 1, method: "Nequi" }), 409, "LAYAWAY_NOT_OPEN");
    expectErr(await post(b, `${url}/cancel`, { refundAmount: 0 }), 409, "LAYAWAY_NOT_OPEN");
    expect(await prisma.sale.count({ where: { businessId: b.biz } })).toBe(1);
    expect(await stockOf(productId, s)).toEqual({ product: 2, variant: 1 });
    expect((await get(b, `/v1/products/${productId}`)).body.reserved).toBe(0);
  });

  it("Entregar concurrency: parallel different keys → exactly one sale; parallel same key → same sale", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const l1 = (await post(b, "/v1/layaways", layawayBody(productId, s, 2, 200_000))).body;
    const results = await Promise.all([1, 2, 3, 4].map(() => post(b, `/v1/layaways/${l1.id}/deliver`, {})));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409 && r.body.error.code === "LAYAWAY_NOT_OPEN")).toHaveLength(3);
    expect(await prisma.sale.count({ where: { businessId: b.biz } })).toBe(1);
    expect(await stockOf(productId, s)).toEqual({ product: 1, variant: 0 });

    const l2 = (await post(b, "/v1/layaways", layawayBody(productId, m, 1, 100_000))).body;
    const key = randomUUID();
    const same = await Promise.all([1, 2, 3].map(() => post(b, `/v1/layaways/${l2.id}/deliver`, {}, key)));
    expect(same.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(same.map((r) => r.body.sale.id)).size).toBe(1);
    expect(await prisma.sale.count({ where: { businessId: b.biz } })).toBe(2);
    expect(await stockOf(productId, m)).toEqual({ product: 0, variant: 0 });
  });

  it("Cancelar: explicit refund 0..paid, one refund row, at most one cash move, reason when retaining; idempotent", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const a = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 20_000))).body;
    const urlA = `/v1/layaways/${a.id}/cancel`;
    expectErr(await post(b, urlA, { refundAmount: 20_001, refundMethod: "Efectivo" }), 400, "LAYAWAY_AMOUNT_INVALID");
    expectErr(await post(b, urlA, { refundAmount: 5_000 }), 400, "VALIDATION"); // method missing
    expectErr(await post(b, urlA, { refundAmount: 5_000, refundMethod: "Efectivo" }), 400, "VALIDATION"); // retains 15.000 without reason
    const key = randomUUID();
    const body = { refundAmount: 5_000, refundMethod: "Efectivo", retainReason: "Acordado: se retiene por separar 3 semanas" };
    const c = await post(b, urlA, body, key);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ status: "cancelado", paid: 20_000, refunded: 5_000, retained: 15_000, retainReason: body.retainReason });
    expect(c.body.payments.map((p: { kind: string; amount: number }) => [p.kind, p.amount])).toEqual([["deposit", 20_000], ["refund", 5_000]]);
    expect((await post(b, urlA, body, key)).body.refunded).toBe(5_000);
    expectErr(await post(b, urlA, body), 409, "LAYAWAY_NOT_OPEN");
    expectErr(await post(b, urlA, { ...body, refundAmount: 4_000 }, key), 422, "IDEMPOTENCY_MISMATCH");
    const movesA = await prisma.cashMove.findMany({ where: { refId: a.id }, orderBy: { createdAt: "asc" } });
    expect(movesA.map((x) => [x.kind, x.direction, Number(x.amount)])).toEqual([["apartado", "in", 20_000], ["apartado_reembolso", "out", 5_000]]);
    expect(await prisma.layawayPayment.count({ where: { layawayId: a.id, kind: "refund" } })).toBe(1);

    // Refund 0: recorded explicitly, no cash move; full retention needs a reason.
    const z = (await post(b, "/v1/layaways", layawayBody(productId, m, 1, 10_000))).body;
    expectErr(await post(b, `/v1/layaways/${z.id}/cancel`, { refundAmount: 0 }), 400, "VALIDATION");
    const cz = await post(b, `/v1/layaways/${z.id}/cancel`, { refundAmount: 0, retainReason: "No volvió" });
    expect(cz.body).toMatchObject({ status: "cancelado", refunded: 0, retained: 10_000 });
    expect(await prisma.cashMove.count({ where: { refId: z.id } })).toBe(1);
    expect(await prisma.layawayPayment.count({ where: { layawayId: z.id, kind: "refund", amount: 0 } })).toBe(1);

    // Full refund needs no reason.
    const f = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 15_000, "Nequi"))).body;
    const cf = await post(b, `/v1/layaways/${f.id}/cancel`, { refundAmount: 15_000, refundMethod: "Nequi" });
    expect(cf.body).toMatchObject({ refunded: 15_000, retained: 0, retainReason: null });
    expect(await stockOf(productId, s)).toEqual({ product: 3, variant: 2 });
    expect((await get(b, `/v1/products/${productId}`)).body.reserved).toBe(0);
  });

  it("BUG-60-2: the cancel idempotency hash covers every body field (refundAmount, refundMethod, retainReason) → 422 on mismatch", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const a = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 20_000))).body;
    const urlA = `/v1/layaways/${a.id}/cancel`;
    const key = randomUUID();
    const body = { refundAmount: 5_000, refundMethod: "Efectivo", retainReason: "Acordado con la clienta" };
    expect((await post(b, urlA, body, key)).status).toBe(201);
    const stored = await prisma.layaway.findUniqueOrThrow({ where: { id: a.id } });
    expect(stored.cancelPayloadHash).toMatch(/^[0-9a-f]{64}$/);
    // Same body (reason only re-trimmed) → replay, no second refund.
    const again = await post(b, urlA, { ...body, retainReason: "  Acordado con la clienta " }, key);
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ status: "cancelado", refunded: 5_000, retained: 15_000 });
    expectErr(await post(b, urlA, { ...body, retainReason: "Otro motivo" }, key), 422, "IDEMPOTENCY_MISMATCH");
    expectErr(await post(b, urlA, { refundAmount: 5_000, refundMethod: "Efectivo" }, key), 422, "IDEMPOTENCY_MISMATCH");
    expectErr(await post(b, urlA, { ...body, refundMethod: "Nequi" }, key), 422, "IDEMPOTENCY_MISMATCH");
    expectErr(await post(b, urlA, { ...body, refundAmount: 4_000 }, key), 422, "IDEMPOTENCY_MISMATCH");

    // Refund 0: the method is not stored on the refund row, but it is still part of the hash.
    const z = (await post(b, "/v1/layaways", layawayBody(productId, m, 1, 10_000))).body;
    const urlZ = `/v1/layaways/${z.id}/cancel`;
    const keyZ = randomUUID();
    const bodyZ = { refundAmount: 0, retainReason: "No volvió" };
    expect((await post(b, urlZ, bodyZ, keyZ)).status).toBe(201);
    expect((await post(b, urlZ, bodyZ, keyZ)).body).toMatchObject({ refunded: 0, retained: 10_000 });
    expectErr(await post(b, urlZ, { ...bodyZ, refundMethod: "Nequi" }, keyZ), 422, "IDEMPOTENCY_MISMATCH");

    // Full refund: no reason is stored (nothing retained), but a different reason on replay is still a mismatch.
    const f = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 15_000, "Nequi"))).body;
    const urlF = `/v1/layaways/${f.id}/cancel`;
    const keyF = randomUUID();
    expect((await post(b, urlF, { refundAmount: 15_000, refundMethod: "Nequi" }, keyF)).status).toBe(201);
    expectErr(await post(b, urlF, { refundAmount: 15_000, refundMethod: "Nequi", retainReason: "x y z" }, keyF), 422, "IDEMPOTENCY_MISMATCH");

    // Legacy cancel (no stored hash): falls back to the stored refund amount/method.
    await prisma.layaway.update({ where: { id: a.id }, data: { cancelPayloadHash: null } });
    expect((await post(b, urlA, body, key)).status).toBe(201);
    expectErr(await post(b, urlA, { ...body, refundAmount: 4_000 }, key), 422, "IDEMPOTENCY_MISMATCH");
    expect(await prisma.layawayPayment.count({ where: { layawayId: a.id, kind: "refund" } })).toBe(1);
    expect(await prisma.cashMove.count({ where: { refId: a.id, kind: "apartado_reembolso" } })).toBe(1);
  });

  it("metrics: abonos are DINERO RECIBIDO by method; VENTAS/GANANCIA/stock only at Entregar; caja by method; never fiado", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const s0 = await stats(b);
    expect(s0).toMatchObject({ ventas: 0, recibido: 0, recibidoApartados: 0, porCobrar: 0, valorInventario: 120_000 });

    const l = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 30_000))).body;
    let st = await stats(b);
    expect(st).toMatchObject({ ventas: 0, ventasCount: 0, recibido: 30_000, recibidoApartados: 30_000, recibidoEfectivo: 30_000, ganancia: 0, porCobrar: 0, valorInventario: 120_000 });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 50_000, method: "Nequi" });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 20_000, method: "Transferencia" });
    st = await stats(b);
    expect(st).toMatchObject({ ventas: 0, recibido: 100_000, recibidoEfectivo: 30_000, recibidoNequi: 50_000, recibidoTransferencia: 20_000 });
    let caja = (await get(b, "/v1/cash/today")).body;
    // Transferencia is informational: never expected cash.
    expect(caja.expected).toMatchObject({ efectivo: 40_000, nequi: 50_000 });

    await post(b, `/v1/layaways/${l.id}/deliver`, {});
    st = await stats(b);
    expect(st).toMatchObject({
      ventas: 100_000,
      ventasCount: 1,
      recibido: 100_000, // not twice
      recibidoApartados: 100_000,
      recibidoEfectivo: 30_000,
      recibidoNequi: 50_000,
      recibidoTransferencia: 20_000,
      ganancia: 60_000,
      porCobrar: 0,
      valorInventario: 80_000,
    });
    caja = (await get(b, "/v1/cash/today")).body;
    expect(caja.expected).toMatchObject({ efectivo: 40_000, nequi: 50_000 });

    // A cancelled apartado: deposit in, refund out (net), no sale.
    const c = (await post(b, "/v1/layaways", layawayBody(productId, m, 1, 20_000))).body;
    await post(b, `/v1/layaways/${c.id}/cancel`, { refundAmount: 8_000, refundMethod: "Efectivo", retainReason: "Acuerdo con la clienta" });
    st = await stats(b);
    expect(st).toMatchObject({ ventas: 100_000, recibido: 112_000, recibidoApartados: 112_000, recibidoEfectivo: 42_000, porCobrar: 0 });
    caja = (await get(b, "/v1/cash/today")).body;
    expect(caja.expected).toMatchObject({ efectivo: 52_000, nequi: 50_000 });
    expect(await prisma.customer.count({ where: { businessId: b.biz } })).toBe(0);
  });

  it("number: per-business sequence with the business docPrefix, 4 digits (SG-AP-0001 new, DC-AP-0001 existing)", async () => {
    const a = await newBiz("fashion");
    const x = await shirt(a);
    const n1 = (await post(a, "/v1/layaways", layawayBody(x.productId, x.s, 1, 1000))).body.number;
    const n2 = (await post(a, "/v1/layaways", layawayBody(x.productId, x.m, 1, 1000))).body.number;
    expect([n1, n2]).toEqual(["SG-AP-0001", "SG-AP-0002"]);
    const old = await newBiz("fashion");
    await prisma.business.update({ where: { id: old.biz }, data: { docPrefix: "DC" } });
    const y = await shirt(old);
    expect((await post(old, "/v1/layaways", layawayBody(y.productId, y.s, 1, 1000))).body.number).toBe("DC-AP-0001");
  });

  it("Entregar never adds a cash move; per-method stats come from the real payments, not the sale's method", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    const l = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 35_000, "Efectivo"))).body;
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 25_000, method: "Efectivo" });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 40_000, method: "Nequi" });
    const cajaBefore = (await get(b, "/v1/cash/today")).body.expected;
    const movesBefore = await prisma.cashMove.findMany({ where: { businessId: b.biz }, orderBy: { createdAt: "asc" } });
    const d = await post(b, `/v1/layaways/${l.id}/deliver`, {});
    expect(d.status).toBe(201);
    const moves = await prisma.cashMove.findMany({ where: { businessId: b.biz }, orderBy: { createdAt: "asc" } });
    expect(moves.map((m) => m.id)).toEqual(movesBefore.map((m) => m.id));
    expect(moves.filter((m) => m.kind === "apartado").map((m) => [m.method, Number(m.amount)])).toEqual([["Efectivo", 35_000], ["Efectivo", 25_000], ["Nequi", 40_000]]);
    expect(moves.some((m) => m.kind === "sale")).toBe(false);
    expect((await get(b, "/v1/cash/today")).body.expected).toEqual(cajaBefore);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: d.body.sale.id } });
    expect(sale.method).toBe("Efectivo"); // the method with the most money (model has one method)
    const st = await stats(b);
    expect(st).toMatchObject({
      ventas: 100_000,
      recibido: 100_000,
      recibidoApartados: 100_000,
      recibidoEfectivo: 60_000,
      recibidoNequi: 40_000,
      recibidoTransferencia: 0,
    });
    expect(st.recibidoEfectivo + st.recibidoNequi + st.recibidoTransferencia).toBe(st.recibido);
  });

  it("void of a delivered sale: existing reversal plan (stock back to the variant, explicit outflow method); apartado stays Entregado and points at the void", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    const l = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 60_000, "Nequi"))).body;
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 40_000, method: "Efectivo" });
    const d = (await post(b, `/v1/layaways/${l.id}/deliver`, {})).body;
    expect(await stockOf(productId, s)).toEqual({ product: 2, variant: 1 });
    const v = await post(b, `/v1/sales/${d.sale.id}/void`, { reasonCode: "duplicado" });
    expect(v.status).toBe(201);
    expect(await stockOf(productId, s)).toEqual({ product: 3, variant: 2 });
    const mv = await prisma.stockMove.findFirstOrThrow({ where: { refType: "reversal", refId: v.body.id } });
    expect([mv.variantId, mv.delta]).toEqual([s, 1]);
    const out = await prisma.cashMove.findMany({ where: { businessId: b.biz, kind: "reverso" } });
    // Jefecito Q1: split by the original payments' methods, not one outflow with the sale's method.
    expect(out.map((m) => [m.direction, m.method, Number(m.amount)]).sort()).toEqual([["out", "Efectivo", 40_000], ["out", "Nequi", 60_000]]);
    const after = (await get(b, `/v1/layaways/${l.id}`)).body;
    expect(after.status).toBe("entregado");
    expect(after.saleVoid).toMatchObject({ reversalId: v.body.id, number: v.body.number });
    const listed = (await get(b, "/v1/layaways?status=entregado")).body.find((x: { id: string }) => x.id === l.id);
    expect(listed.saleVoid.reversalId).toBe(v.body.id);
    expect((await stats(b)).ventas).toBe(0);
  });

  it("reservations are enforced: shrink, archive (variant/product) and distribute → 409 STOCK_RESERVED", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const l = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 10_000))).body;
    // S: stock 2, 1 apartada → only 1 can leave.
    expectErr(await post(b, `/v1/products/${productId}/shrink`, { qty: 2, reason: "perdido", variantId: s }), 409, "STOCK_RESERVED");
    expect(await stockOf(productId, s)).toEqual({ product: 3, variant: 2 });
    expect((await post(b, `/v1/products/${productId}/shrink`, { qty: 1, reason: "perdido", variantId: s })).status).toBe(201);
    expectErr(await post(b, `/v1/products/${productId}/shrink`, { qty: 1, reason: "perdido", variantId: s }), 409, "STOCK_RESERVED");
    // M has no apartados: still free to shrink.
    expect((await post(b, `/v1/products/${productId}/shrink`, { qty: 1, reason: "perdido", variantId: m })).status).toBe(201);
    expectErr(await post(b, `/v1/products/${productId}/variants/${s}/archive`, {}), 409, "STOCK_RESERVED");
    expectErr(await post(b, `/v1/products/${productId}/archive`, {}), 409, "STOCK_RESERVED");
    expect((await post(b, `/v1/products/${productId}/variants/${m}/archive`, {})).status).toBe(201);
    await post(b, `/v1/layaways/${l.id}/cancel`, { refundAmount: 10_000, refundMethod: "Efectivo" });
    expectErr(await post(b, `/v1/products/${productId}/variants/${s}/archive`, {}), 409, "VARIANT_HAS_STOCK");
    expect((await post(b, `/v1/products/${productId}/archive`, {})).status).toBe(201);

    // Distribute: an apartado made before sizes holds product-level units.
    const p = await post(b, "/v1/products", { name: "Bolso", price: 80_000, stock: 3, avgCost: 30_000 });
    const pl = await post(b, "/v1/layaways", { customerName: "Ana", lines: [{ productId: p.body.id, qty: 1 }], deposit: { amount: 5_000, method: "Efectivo" } });
    expect(pl.status).toBe(201);
    expectErr(await post(b, `/v1/products/${p.body.id}/variants/distribute`, { variants: [{ size: "U", stock: 3 }] }), 409, "STOCK_RESERVED");
    expectErr(await post(b, `/v1/products/${p.body.id}/shrink`, { qty: 3, reason: "perdido" }), 409, "STOCK_RESERVED");
    expect(await prisma.productVariant.count({ where: { productId: p.body.id } })).toBe(0);
    await post(b, `/v1/layaways/${pl.body.id}/cancel`, { refundAmount: 5_000, refundMethod: "Efectivo" });
    expect((await post(b, `/v1/products/${p.body.id}/variants/distribute`, { variants: [{ size: "U", stock: 3 }] })).status).toBe(201);
  });

  it("concurrency: apartar vs shrink and apartar vs archive never leave available < 0", async () => {
    const b = await newBiz("fashion");
    for (let i = 0; i < 5; i++) {
      const p = await post(b, "/v1/products", { name: `Vestido ${i}`, price: 50_000, stock: 0, avgCost: 20_000 });
      const v = (await post(b, `/v1/products/${p.body.id}/variants`, { size: "S", stock: 2 })).body.id as string;
      const [lay, shr] = await Promise.all([
        post(b, "/v1/layaways", layawayBody(p.body.id, v, 2, 5_000)),
        post(b, `/v1/products/${p.body.id}/shrink`, { qty: 1, reason: "perdido", variantId: v }),
      ]);
      const ok = [lay.status, shr.status].filter((x) => x === 201).length;
      expect(ok).toBe(1);
      const st = await stockOf(p.body.id, v);
      const held = (await get(b, `/v1/products/${p.body.id}`)).body.reserved as number;
      expect(st.variant - held).toBeGreaterThanOrEqual(0);
      if (lay.status === 201) expectErr(shr, 409, "STOCK_RESERVED");
    }
    for (let i = 0; i < 5; i++) {
      const p = await post(b, "/v1/products", { name: `Top ${i}`, price: 50_000, stock: 0, avgCost: 20_000 });
      const v = (await post(b, `/v1/products/${p.body.id}/variants`, { size: "S", stock: 0 })).body.id as string;
      await post(b, `/v1/products/${p.body.id}/surtir`, { qty: 1, unitCost: 20_000, totalCost: 20_000, method: "Efectivo", variantId: v });
      await post(b, `/v1/products/${p.body.id}/shrink`, { qty: 1, reason: "perdido", variantId: v });
      // stock 0: an apartado cannot be made and the archive wins or both fail cleanly.
      const [lay, arc] = await Promise.all([
        post(b, "/v1/layaways", layawayBody(p.body.id, v, 1, 5_000)),
        post(b, `/v1/products/${p.body.id}/variants/${v}/archive`, {}),
      ]);
      expect(lay.status).not.toBe(201);
      expect(arc.status).toBe(201);
    }
  });

  it("stats stockBajo: fashion per variant with the configured threshold (default 2); candy unchanged", async () => {
    const b = await newBiz("fashion");
    await shirt(b); // S2, M1 → low
    const ok = await post(b, "/v1/products", { name: "Falda", price: 1000, stock: 0, avgCost: 500 });
    await post(b, `/v1/products/${ok.body.id}/variants`, { size: "L", stock: 5 });
    const out = await post(b, "/v1/products", { name: "Agotado", price: 1000, stock: 0 });
    await post(b, `/v1/products/${out.body.id}/variants`, { size: "L", stock: 0 });
    // lowStockAt of these products (2) is not what decides: a product with lowStockAt 9 and L5 is still ok.
    const high = await post(b, "/v1/products", { name: "Alto", price: 1000, stock: 0, avgCost: 500, lowStockAt: 9 });
    await post(b, `/v1/products/${high.body.id}/variants`, { size: "L", stock: 5 });
    expect((await stats(b)).stockBajo).toBe(2);
    await api().patch("/v1/business").set(auth(b)).send({ modesConfig: { fashion: { lowStockThreshold: 0 } } });
    expect((await stats(b)).stockBajo).toBe(1);
    await api().patch("/v1/business").set(auth(b)).send({ modesConfig: { fashion: { lowStockThreshold: 5 } } });
    expect((await stats(b)).stockBajo).toBe(4);
    const c = await newBiz("candy");
    await post(c, "/v1/products", { name: "Gomitas", price: 1000, stock: 4, avgCost: 500 }); // ≤ 5
    await post(c, "/v1/products", { name: "Chocolates", price: 1000, stock: 9, avgCost: 500 });
    expect((await stats(c)).stockBajo).toBe(1);
  });

  it("void of a delivered sale with mixed payments (cash + Nequi + transfer): one outflow per method, per-method stats back to 0, drawer not negative", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const l = (await post(b, "/v1/layaways", layawayBody(productId, s, 1, 20_000, "Efectivo"))).body;
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 10_000, method: "Efectivo" });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 45_000, method: "Nequi" });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 25_000, method: "Transferencia" });
    const d = (await post(b, `/v1/layaways/${l.id}/deliver`, {})).body;
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: d.sale.id } })).method).toBe("Nequi");
    const dry = await post(b, `/v1/sales/${d.sale.id}/void?dryRun=true`, { reasonCode: "duplicado" });
    expect(dry.status).toBe(200);
    expect(dry.body.effects.cashMoves.map((c: { method: string; amount: number }) => [c.method, c.amount])).toEqual([["Efectivo", 30_000], ["Nequi", 45_000], ["Transferencia", 25_000]]);
    const v = await post(b, `/v1/sales/${d.sale.id}/void`, { reasonCode: "duplicado" });
    expect(v.status).toBe(201);
    const out = await prisma.cashMove.findMany({ where: { businessId: b.biz, kind: "reverso", refId: v.body.id } });
    expect(out.map((x) => [x.direction, x.method, Number(x.amount)]).sort()).toEqual([
      ["out", "Efectivo", 30_000],
      ["out", "Nequi", 45_000],
      ["out", "Transferencia", 25_000],
    ]);
    const st = await stats(b);
    expect(st).toMatchObject({ ventas: 0, recibido: 0, recibidoEfectivo: 0, recibidoNequi: 0, recibidoTransferencia: 0 });
    const caja = (await get(b, "/v1/cash/today")).body;
    expect(caja.expected).toMatchObject({ efectivo: 10_000, nequi: 0 });
    expect(await stockOf(productId, s)).toEqual({ product: 3, variant: 2 });

    // A normal sale is still voided with one outflow (unchanged).
    const sale = await post(b, "/v1/sales", { lines: [{ productId, variantId: m, qty: 1 }], paymentKind: "paid", amountReceived: 100_000, method: "Nequi" });
    const v2 = await post(b, `/v1/sales/${sale.body.id}/void`, { reasonCode: "duplicado" });
    expect(v2.status).toBe(201);
    const out2 = await prisma.cashMove.findMany({ where: { businessId: b.biz, kind: "reverso", refId: v2.body.id } });
    expect(out2.map((x) => [x.method, Number(x.amount)])).toEqual([["Nequi", 100_000]]);
  });

  it("B4.2 refund-preview (dry-run): same split as the real return, ordinary sales have one part, validation and isolation", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const body = { customerName: "Laura Gómez", lines: [{ productId, variantId: s, qty: 2, unitPrice: 50_000 }], deposit: { amount: 30_000, method: "Efectivo" } };
    const l = (await post(b, "/v1/layaways", body)).body;
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 45_000, method: "Nequi" });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 25_000, method: "Transferencia" });
    const d = (await post(b, `/v1/layaways/${l.id}/deliver`, {})).body;
    const sale = (await get(b, `/v1/sales/${d.sale.id}`)).body;
    const url = `/v1/sales/${d.sale.id}/refund-preview`;
    // read-only: asking twice changes nothing
    const before = await prisma.cashMove.count({ where: { businessId: b.biz } });
    const p1 = await get(b, `${url}?amount=50000`);
    expect((await get(b, `${url}?amount=50000`)).body).toEqual(p1.body);
    expect(await prisma.cashMove.count({ where: { businessId: b.biz } })).toBe(before);
    // the real return does exactly what the preview said
    const ret = await post(b, `/v1/sales/${d.sale.id}/returns`, { lines: [{ saleLineId: sale.lines[0].id, qty: 1 }] });
    expect(ret.body.refunds).toEqual(p1.body.parts);
    // after that return the preview uses what each method has LEFT (never above it)
    const left = await get(b, `${url}?amount=30000`);
    const sum = (left.body.parts as Array<{ amount: number }>).reduce((a, x) => a + x.amount, 0);
    expect(sum).toBe(30_000);
    const nequiLeft = (left.body.parts as Array<{ method: string; amount: number }>).find((x) => x.method === "Nequi");
    expect(nequiLeft).toBeUndefined();
    for (const part of left.body.parts as Array<{ method: string; amount: number }>) {
      expect(part.method === "Efectivo" ? part.amount <= 25_000 : part.method === "Transferencia" && part.amount <= 25_000).toBe(true);
    }
    // an ordinary sale: a single part by the sale's method
    const plain = await post(b, "/v1/sales", { lines: [{ productId, variantId: m, qty: 1 }], paymentKind: "paid", amountReceived: 100_000, method: "Nequi" });
    expect(plain.status).toBe(201);
    expect((await get(b, `/v1/sales/${plain.body.id}/refund-preview?amount=50000`)).body).toEqual({ amount: 50_000, method: "Nequi", parts: [{ method: "Nequi", amount: 50_000 }] });
    // invalid amounts are 400; unknown sale 404; another business cannot see it
    for (const bad of ["", "?amount=", "?amount=0", "?amount=-5", "?amount=1.5", "?amount=abc"]) {
      expect({ bad, status: (await get(b, `${url}${bad}`)).status }).toEqual({ bad, status: 400 });
    }
    expectErr(await get(b, `/v1/sales/${randomUUID()}/refund-preview?amount=1000`), 404, "NOT_FOUND");
    const other = await newBiz("fashion");
    expectErr(await get(other, `${url}?amount=1000`), 404, "NOT_FOUND");
  });

  it("BUG-60-1: a partial return on a mixed apartado sale is refunded by the original methods (never above each net); the void then leaves every method at 0", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    const body = { customerName: "Laura Gómez", lines: [{ productId, variantId: s, qty: 2, unitPrice: 50_000 }], deposit: { amount: 30_000, method: "Efectivo" } };
    const l = (await post(b, "/v1/layaways", body)).body;
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 45_000, method: "Nequi" });
    await post(b, `/v1/layaways/${l.id}/payments`, { amount: 25_000, method: "Transferencia" });
    const d = (await post(b, `/v1/layaways/${l.id}/deliver`, {})).body;
    const sale = (await get(b, `/v1/sales/${d.sale.id}`)).body;
    expect(sale.method).toBe("Nequi");
    // B4.2 (B7 Q4): the preview before confirming gives exactly the split the return will use.
    const prev = await get(b, "/v1/sales/" + d.sale.id + "/refund-preview?amount=50000");
    expect(prev.status).toBe(200);
    expect(prev.body).toEqual({ amount: 50_000, method: "Nequi", parts: [{ method: "Nequi", amount: 45_000 }, { method: "Efectivo", amount: 5_000 }] });
    expect((await get(b, "/v1/sales/" + d.sale.id + "/refund-preview?amount=0")).status).toBe(400);
    const ret = await post(b, `/v1/sales/${d.sale.id}/returns`, { lines: [{ saleLineId: sale.lines[0].id, qty: 1 }] });
    expect(ret.status).toBe(201);
    // BUG-61-1: the breakdown is persisted and returned; sale_returns.method keeps the first part.
    expect(ret.body.refunds).toEqual([{ method: "Nequi", amount: 45_000 }, { method: "Efectivo", amount: 5_000 }]);
    expect(ret.body).toMatchObject({ refundAmount: 50_000, method: "Nequi" });
    const rows = await prisma.saleReturnRefund.findMany({ where: { saleReturnId: ret.body.id }, orderBy: { position: "asc" } });
    expect(rows.map((r) => [r.method, Number(r.amount)])).toEqual([["Nequi", 45_000], ["Efectivo", 5_000]]);
    const listed = (await get(b, "/v1/sales/" + d.sale.id + "/returns")).body;
    expect(listed[0].refunds).toEqual(ret.body.refunds);
    const rmoves = await prisma.cashMove.findMany({ where: { businessId: b.biz, kind: "devolucion" } });
    // Nequi (the sale's method) first, never more than the 45.000 it brought; the rest from Efectivo.
    expect(rmoves.map((x) => [x.direction, x.method, Number(x.amount)]).sort()).toEqual([
      ["out", "Efectivo", 5_000],
      ["out", "Nequi", 45_000],
    ]);
    const dry = await post(b, `/v1/sales/${d.sale.id}/void?dryRun=true`, { reasonCode: "duplicado" });
    expect(dry.body.effects.cashMoves.map((c: { method: string; amount: number }) => [c.method, c.amount])).toEqual([["Efectivo", 25_000], ["Transferencia", 25_000]]);
    const v = await post(b, `/v1/sales/${d.sale.id}/void`, { reasonCode: "duplicado" });
    expect(v.status).toBe(201);
    const vmoves = await prisma.cashMove.findMany({ where: { businessId: b.biz, kind: "reverso", refId: v.body.id } });
    expect(vmoves.map((x) => [x.direction, x.method, Number(x.amount)]).sort()).toEqual([
      ["out", "Efectivo", 25_000],
      ["out", "Transferencia", 25_000],
    ]);
    // Every method nets 0 over the whole cycle (abonos − return − void).
    const all = await prisma.cashMove.findMany({ where: { businessId: b.biz, kind: { in: ["apartado", "devolucion", "reverso"] } } });
    const net = new Map<string, number>();
    for (const x of all) net.set(x.method, (net.get(x.method) ?? 0) + (x.direction === "in" ? 1 : -1) * Number(x.amount));
    expect(Object.fromEntries(net)).toEqual({ Efectivo: 0, Nequi: 0, Transferencia: 0 });
    const st = await stats(b);
    // Ventas/anulado/devoluciones stay separate; recibido by method minus what the return
    // refunded by that method is 0 for every method (before the fix: Nequi -5.000, Transferencia +5.000).
    expect(st).toMatchObject({ ventas: 50_000, anulado: 50_000, devoluciones: 50_000, recibido: 50_000, recibidoApartados: 100_000 });
    expect([st.recibidoEfectivo - 5_000, st.recibidoNequi - 45_000, st.recibidoTransferencia - 0]).toEqual([0, 0, 0]);
    const caja = (await get(b, "/v1/cash/today")).body;
    expect(caja.expected).toMatchObject({ efectivo: 10_000, nequi: 0 });
  });

  it("business wipe removes apartados too", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    await post(b, "/v1/layaways", layawayBody(productId, s, 1, 1000));
    const res = await api().delete("/v1/business/data").set(auth(b));
    expect(res.status).toBe(200);
    expect(res.body.deleted.layaways).toBe(1);
    expect(await prisma.layaway.count({ where: { businessId: b.biz } })).toBe(0);
    expect(await prisma.product.count({ where: { businessId: b.biz } })).toBe(0);
  });
});
