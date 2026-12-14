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
 * #59 QA follow-up. BUG-59-1: a return or void to an ARCHIVED variant reactivates
 * it in the same transaction (or gives the units to its active twin), so
 * products.stock = Σ active variants and the units are sellable again. Archive
 * takes a row lock (no race with surtir) and needs stock 0 (409). Creating a
 * variant with the same key and another body → 422. Fashion products default to
 * the fashion low-stock threshold.
 */
describe("B4 follow-up: archived variants, archive race, create idempotency, fashion threshold", () => {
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
  const expectErr = (res: request.Response, status: number, code: string) =>
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status, code });

  async function newBiz(mode: "candy" | "fashion" | "ledger"): Promise<Biz> {
    seq += 1;
    const s = await app.get(IdentityService).register({ email: `b4f-${seq}@test.co`, password: "password12", businessName: `B4F ${seq}` });
    const b: Biz = { token: s.accessToken, biz: s.business.id };
    expect((await post(b, "/v1/cash/sessions", { openingFloat: 10_000 })).status).toBe(201);
    await prisma.business.update({ where: { id: b.biz }, data: { mode } });
    return b;
  }

  async function product(b: Biz, stock = 0) {
    const p = await post(b, "/v1/products", { name: "Falda", price: 45_000, stock: 0, avgCost: 20_000 });
    expect(p.status).toBe(201);
    const u = await post(b, `/v1/products/${p.body.id}/variants`, { size: "U", color: "Negro", stock });
    expect(u.status).toBe(201);
    return { productId: p.body.id as string, u: u.body.id as string };
  }

  async function assertSum(productId: string) {
    const p = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const active = await prisma.productVariant.findMany({ where: { productId, archivedAt: null } });
    expect(p.stock).toBe(active.reduce((a, v) => a + v.stock, 0));
    return p.stock;
  }

  const sell = (b: Biz, productId: string, variantId: string, qty = 1) =>
    post(b, "/v1/sales", { lines: [{ productId, variantId, qty }], paymentKind: "paid", amountReceived: 45_000 * qty, method: "Efectivo" });

  it("return to an archived variant reactivates it in the same tx; the unit is sellable again", async () => {
    const b = await newBiz("fashion");
    const { productId, u } = await product(b, 1);
    const sale = await sell(b, productId, u);
    expect(sale.status).toBe(201);
    // Archiving is allowed even with returnable lines.
    expect((await post(b, `/v1/products/${productId}/variants/${u}/archive`, {})).status).toBe(201);
    const ret = await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: sale.body.lines[0].id, qty: 1 }] });
    expect(ret.status).toBe(201);
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { id: u } });
    expect({ archived: v.archivedAt, stock: v.stock }).toEqual({ archived: null, stock: 1 });
    expect(await assertSum(productId)).toBe(1);
    const mv = await prisma.stockMove.findFirstOrThrow({ where: { refType: "saleReturn", productId } });
    expect(mv.variantId).toBe(u);
    expect((await sell(b, productId, u)).status).toBe(201);
    expect(await assertSum(productId)).toBe(0);
  });

  it("void to an archived variant reactivates it; Σ active = product stock", async () => {
    const b = await newBiz("fashion");
    const { productId, u } = await product(b, 2);
    const sale = await sell(b, productId, u, 2);
    expect((await post(b, `/v1/products/${productId}/variants/${u}/archive`, {})).status).toBe(201);
    const v = await post(b, `/v1/sales/${sale.body.id}/void`, { reasonCode: "duplicado" });
    expect(v.status).toBe(201);
    const row = await prisma.productVariant.findUniqueOrThrow({ where: { id: u } });
    expect({ archived: row.archivedAt, stock: row.stock }).toEqual({ archived: null, stock: 2 });
    expect(await assertSum(productId)).toBe(2);
    const mv = await prisma.stockMove.findFirstOrThrow({ where: { refType: "reversal", refId: v.body.id } });
    expect(mv.variantId).toBe(u);
  });

  it("archived variant with an active twin (same size+color recreated): the units go to the twin", async () => {
    const b = await newBiz("fashion");
    const { productId, u } = await product(b, 1);
    const sale = await sell(b, productId, u);
    expect((await post(b, `/v1/products/${productId}/variants/${u}/archive`, {})).status).toBe(201);
    const twin = await post(b, `/v1/products/${productId}/variants`, { size: "u", color: "negro", stock: 0 });
    expect(twin.status).toBe(201);
    const ret = await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: sale.body.lines[0].id, qty: 1 }] });
    expect(ret.status).toBe(201);
    const old = await prisma.productVariant.findUniqueOrThrow({ where: { id: u } });
    const tw = await prisma.productVariant.findUniqueOrThrow({ where: { id: twin.body.id } });
    expect([old.archivedAt != null, old.stock, tw.archivedAt, tw.stock]).toEqual([true, 0, null, 1]);
    expect(await assertSum(productId)).toBe(1);
    const line = await prisma.saleReturnLine.findFirstOrThrow({ where: { returnId: ret.body.id } });
    expect(line.variantId).toBe(twin.body.id);
  });

  it("legacy line: an archived target of the same product is allowed and reactivated; another product is still 404", async () => {
    const b = await newBiz("fashion");
    const p = await post(b, "/v1/products", { name: "Blusa", price: 50_000, stock: 4, avgCost: 20_000 });
    const sale = await post(b, "/v1/sales", { lines: [{ productId: p.body.id, qty: 2 }], paymentKind: "paid", amountReceived: 100_000, method: "Efectivo" });
    const d = await post(b, `/v1/products/${p.body.id}/variants/distribute`, { variants: [{ size: "S", stock: 2 }, { size: "XL", stock: 0 }] });
    expect(d.status).toBe(201);
    const xl = (d.body.variants as Array<{ id: string; size: string }>).find((v) => v.size === "XL")!.id;
    expect((await post(b, `/v1/products/${p.body.id}/variants/${xl}/archive`, {})).status).toBe(201);
    const other = await product(b, 0);
    const lineId = sale.body.lines[0].id;
    expectErr(await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: lineId, qty: 1, variantId: other.u }] }), 404, "NOT_FOUND");
    const ret = await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: lineId, qty: 1, variantId: xl }] });
    expect(ret.status).toBe(201);
    const row = await prisma.productVariant.findUniqueOrThrow({ where: { id: xl } });
    expect({ archived: row.archivedAt, stock: row.stock }).toEqual({ archived: null, stock: 1 });
    expect(await assertSum(p.body.id)).toBe(3);
  });

  it("archive needs stock 0 (409 VARIANT_HAS_STOCK); archive vs concurrent surtir never strands units", async () => {
    const b = await newBiz("fashion");
    const { productId, u } = await product(b, 1);
    expectErr(await post(b, `/v1/products/${productId}/variants/${u}/archive`, {}), 409, "VARIANT_HAS_STOCK");
    let archivedWins = 0;
    let surtirWins = 0;
    for (let i = 0; i < 8; i++) {
      const v = await post(b, `/v1/products/${productId}/variants`, { size: `T${i}`, stock: 0 });
      expect(v.status).toBe(201);
      const [arc, sur] = await Promise.all([
        post(b, `/v1/products/${productId}/variants/${v.body.id}/archive`, {}),
        post(b, `/v1/products/${productId}/surtir`, { qty: 2, unitCost: 20_000, totalCost: 40_000, method: "Efectivo", variantId: v.body.id }),
      ]);
      const row = await prisma.productVariant.findUniqueOrThrow({ where: { id: v.body.id } });
      if (arc.status === 201) {
        archivedWins += 1;
        expect(sur.status).toBe(404);
        expect([row.archivedAt != null, row.stock]).toEqual([true, 0]);
      } else {
        surtirWins += 1;
        expect([arc.status, arc.body.error.code, sur.status]).toEqual([409, "VARIANT_HAS_STOCK", 201]);
        expect([row.archivedAt, row.stock]).toEqual([null, 2]);
      }
      await assertSum(productId);
    }
    expect(archivedWins + surtirWins).toBe(8);
  });

  it("create variant: same key + same body → same variant; same key + other body → 422, nothing created", async () => {
    const b = await newBiz("fashion");
    const p = await post(b, "/v1/products", { name: "Top", price: 30_000, stock: 0, avgCost: 10_000 });
    const key = randomUUID();
    const v1 = await post(b, `/v1/products/${p.body.id}/variants`, { size: "S", color: "Rojo", stock: 1 }, key);
    const v2 = await post(b, `/v1/products/${p.body.id}/variants`, { size: "S", color: "Rojo", stock: 1 }, key);
    expect(v2.body.id).toBe(v1.body.id);
    for (const other of [{ size: "M", color: "Rojo", stock: 1 }, { size: "S", color: "Rojo", stock: 2 }, { size: "S", color: "Azul", stock: 1 }]) {
      expectErr(await post(b, `/v1/products/${p.body.id}/variants`, other, key), 422, "IDEMPOTENCY_MISMATCH");
    }
    expect(await prisma.productVariant.count({ where: { productId: p.body.id } })).toBe(1);
    expect(await assertSum(p.body.id)).toBe(1);
  });

  it("fashion products default to the fashion low-stock threshold (2, or the configured one); candy keeps 5", async () => {
    const f = await newBiz("fashion");
    expect((await post(f, "/v1/products", { name: "A", price: 1000, stock: 0 })).body.lowStockAt).toBe(2);
    const ok = await api().patch("/v1/business").set(auth(f)).send({ modesConfig: { fashion: { lowStockThreshold: 3 } } });
    expect(ok.status).toBe(200);
    expect((await post(f, "/v1/products", { name: "B", price: 1000, stock: 0 })).body.lowStockAt).toBe(3);
    expect((await post(f, "/v1/products", { name: "C", price: 1000, stock: 0, lowStockAt: 7 })).body.lowStockAt).toBe(7);
    const c = await newBiz("candy");
    expect((await post(c, "/v1/products", { name: "D", price: 1000, stock: 0 })).body.lowStockAt).toBe(5);
  });
});
