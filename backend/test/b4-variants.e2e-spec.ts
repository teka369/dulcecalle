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
import { payloadHash } from "../src/shared/payload-hash";
import { startLocalPostgres, type PgHandle } from "./pg-harness";

installBigIntJson();

/**
 * B4 — product variants (size/color with own stock), fashion only.
 * Invariant: products.stock = Σ active variant stock, moved in the same tx.
 * Sales per variant are atomic and idempotent; candy products without
 * variants (and their payload hashes) are exactly as before.
 */
describe("B4 product variants", () => {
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
    const s = await app.get(IdentityService).register({ email: `b4-${seq}@test.co`, password: "password12", businessName: `B4 ${seq}` });
    const b: Biz = { token: s.accessToken, biz: s.business.id };
    expect((await post(b, "/v1/cash/sessions", { openingFloat: 10_000 })).status).toBe(201);
    await prisma.business.update({ where: { id: b.biz }, data: { mode } });
    return b;
  }

  async function shirt(b: Biz) {
    const p = await post(b, "/v1/products", { name: "Camisa lino", price: 89_000, stock: 0, avgCost: 40_000 });
    expect(p.status).toBe(201);
    const s = await post(b, `/v1/products/${p.body.id}/variants`, { size: "S", color: "Crudo", stock: 2 });
    const m = await post(b, `/v1/products/${p.body.id}/variants`, { size: "M", color: "Crudo", stock: 1 });
    expect([s.status, m.status]).toEqual([201, 201]);
    return { productId: p.body.id as string, s: s.body.id as string, m: m.body.id as string };
  }

  async function assertSum(productId: string) {
    const p = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const vs = await prisma.productVariant.findMany({ where: { productId, archivedAt: null } });
    expect(p.stock).toBe(vs.reduce((a, v) => a + v.stock, 0));
    return { product: p.stock, byId: new Map(vs.map((v) => [v.id, v.stock])) };
  }

  it("candy: variants are rejected; a product without variants sells exactly as before (same payload hash)", async () => {
    const b = await newBiz("candy");
    const p = await post(b, "/v1/products", { name: "Bombón", price: 1000, stock: 10, avgCost: 400 });
    expectErr(await post(b, `/v1/products/${p.body.id}/variants`, { size: "S" }), 400, "VARIANTS_NOT_AVAILABLE_FOR_MODE");
    const body = { lines: [{ productId: p.body.id, qty: 2, unitPrice: 1000 }], paymentKind: "paid", amountReceived: 2000, method: "Efectivo" };
    const sale = await post(b, "/v1/sales", body);
    expect(sale.status).toBe(201);
    expect(sale.body.lines[0]).not.toHaveProperty("variantId");
    expect(sale.body.lines[0].productName).toBe("Bombón");
    const row = await prisma.sale.findUniqueOrThrow({ where: { id: sale.body.id } });
    // The pre-B4 formula, verbatim.
    const legacy = payloadHash({
      lines: body.lines.map((l) => [l.productId, l.qty, l.unitPrice ?? null]),
      paymentKind: "paid", customerId: null, amountReceived: "2000", method: "Efectivo", note: null,
    });
    expect(row.payloadHash).toBe(legacy);
    const mv = await prisma.stockMove.findFirstOrThrow({ where: { refId: sale.body.id } });
    expect(mv.variantId).toBeNull();
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.body.id } })).stock).toBe(8);
    const products = await api().get("/v1/products").set(auth(b));
    expect(products.body.find((x: { id: string }) => x.id === p.body.id).variants).toEqual([]);
  });

  it("ledger: variants are rejected", async () => {
    const b = await newBiz("ledger");
    expectErr(await post(b, `/v1/products/${randomUUID()}/variants`, { size: "S" }), 400, "VARIANTS_NOT_AVAILABLE_FOR_MODE");
  });

  it("fashion: create variants with opening stock; product stock = Σ variants; duplicates and pre-stocked products rejected", async () => {
    const b = await newBiz("fashion");
    const { productId, s } = await shirt(b);
    const sum = await assertSum(productId);
    expect(sum.product).toBe(3);
    const moves = await prisma.stockMove.findMany({ where: { productId }, orderBy: { createdAt: "asc" } });
    expect(moves.map((m) => [m.reason, m.delta, m.variantId != null])).toEqual([["inicial", 2, true], ["inicial", 1, true]]);
    expectErr(await post(b, `/v1/products/${productId}/variants`, { size: "s", color: "crudo" }), 409, "VARIANT_DUPLICATE");
    expectErr(await post(b, `/v1/products/${productId}/variants`, {}), 400, "VALIDATION");
    const listed = await api().get(`/v1/products/${productId}`).set(auth(b));
    expect(listed.body.variants.map((v: { size: string; stock: number }) => [v.size, v.stock])).toEqual([["S", 2], ["M", 1]]);
    // Replay of the same creation key returns the same variant, no double stock.
    const key = randomUUID();
    const a1 = await post(b, `/v1/products/${productId}/variants`, { size: "L", color: "Crudo", stock: 4 }, key);
    const a2 = await post(b, `/v1/products/${productId}/variants`, { size: "L", color: "Crudo", stock: 4 }, key);
    expect(a2.body.id).toBe(a1.body.id);
    expect((await assertSum(productId)).product).toBe(7);
    // Units without sizes cannot be split silently.
    const old = await post(b, "/v1/products", { name: "Jean", price: 120_000, stock: 3, avgCost: 50_000 });
    expectErr(await post(b, `/v1/products/${old.body.id}/variants`, { size: "30" }), 409, "VARIANTS_NEED_ZERO_STOCK");
    // Renaming keeps stock; archiving needs 0 units.
    const ren = await api().patch(`/v1/products/${productId}/variants/${s}`).set(auth(b)).send({ sku: "CAM-S" });
    expect(ren.body).toMatchObject({ sku: "CAM-S", stock: 2 });
    expectErr(await post(b, `/v1/products/${productId}/variants/${s}/archive`, {}), 409, "VARIANT_HAS_STOCK");
  });

  it("fashion: fast sale per variant decrements the variant atomically and idempotently", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const paid = (lines: object[]) => ({ lines, paymentKind: "paid", amountReceived: 89_000 * 1, method: "Nequi" });
    expectErr(await post(b, "/v1/sales", paid([{ productId, qty: 1 }])), 400, "VARIANT_REQUIRED");
    expectErr(await post(b, "/v1/sales", paid([{ productId, variantId: randomUUID(), qty: 1 }])), 404, "NOT_FOUND");

    const key = randomUUID();
    const body = paid([{ productId, variantId: m, qty: 1 }]);
    const sale = await post(b, "/v1/sales", body, key);
    expect(sale.status).toBe(201);
    expect(sale.body.lines[0]).toMatchObject({ variantId: m, productName: "Camisa lino (M · Crudo)", qty: 1 });
    let sum = await assertSum(productId);
    expect([sum.product, sum.byId.get(m), sum.byId.get(s)]).toEqual([2, 0, 2]);
    const mv = await prisma.stockMove.findFirstOrThrow({ where: { refId: sale.body.id } });
    expect([mv.variantId, mv.delta]).toEqual([m, -1]);

    // Same key + same body → replay, no second decrement. Same key + other variant → 422.
    const again = await post(b, "/v1/sales", body, key);
    expect(again.body.id).toBe(sale.body.id);
    expectErr(await post(b, "/v1/sales", paid([{ productId, variantId: s, qty: 1 }]), key), 422, "IDEMPOTENCY_MISMATCH");
    sum = await assertSum(productId);
    expect(sum.product).toBe(2);

    // M is sold out: the whole sale is rejected, the S line is not decremented either.
    const out = await post(b, "/v1/sales", { lines: [{ productId, variantId: s, qty: 1 }, { productId, variantId: m, qty: 1 }], paymentKind: "paid", amountReceived: 178_000, method: "Efectivo" });
    expectErr(out, 409, "INSUFFICIENT_STOCK");
    expect(out.body.error.message).toMatch(/M · Crudo.*Quedó 0/);
    sum = await assertSum(productId);
    expect([sum.product, sum.byId.get(s)]).toEqual([2, 2]);

    // Fashion supports the shared credit ledger, preserving the exact size variant.
    const c = await post(b, "/v1/customers", { name: "Ana" });
    const credit = await post(b, "/v1/sales", { lines: [{ productId, variantId: s, qty: 1 }], paymentKind: "credit", customerId: c.body.id, amountReceived: 0 });
    expect(credit.status).toBe(201);
    expect(credit.body.lines[0]).toMatchObject({ variantId: s, qty: 1 });
  });

  it("fashion: returns, voids, surtir and shrink move the same variant", async () => {
    const b = await newBiz("fashion");
    const { productId, s, m } = await shirt(b);
    const sale = await post(b, "/v1/sales", { lines: [{ productId, variantId: s, qty: 2 }], paymentKind: "paid", amountReceived: 178_000, method: "Efectivo" });
    expect(sale.status).toBe(201);
    const ret = await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: sale.body.lines[0].id, qty: 1 }] });
    expect(ret.status).toBe(201);
    expect(ret.body.lines[0].variantId).toBe(s);
    let sum = await assertSum(productId);
    expect([sum.product, sum.byId.get(s)]).toEqual([2, 1]);

    const v = await post(b, `/v1/sales/${sale.body.id}/void`, { reasonCode: "duplicado" });
    expect(v.status).toBe(201);
    sum = await assertSum(productId);
    expect([sum.product, sum.byId.get(s)]).toEqual([3, 2]);
    const voidMove = await prisma.stockMove.findFirstOrThrow({ where: { productId, reason: "anulacion" } });
    expect(voidMove.variantId).toBe(s);

    expectErr(await post(b, `/v1/products/${productId}/surtir`, { qty: 1, unitCost: 40_000, totalCost: 40_000, method: "Efectivo" }), 400, "VARIANT_REQUIRED");
    const sur = await post(b, `/v1/products/${productId}/surtir`, { qty: 3, unitCost: 40_000, totalCost: 120_000, method: "Transferencia", variantId: m });
    expect(sur.status).toBe(201);
    expect(sur.body.variantId).toBe(m);
    expectErr(await post(b, `/v1/products/${productId}/shrink`, { qty: 5, reason: "perdido", variantId: m }), 409, "INSUFFICIENT_STOCK");
    expect((await post(b, `/v1/products/${productId}/shrink`, { qty: 4, reason: "perdido", variantId: m })).status).toBe(201);
    sum = await assertSum(productId);
    expect([sum.product, sum.byId.get(m), sum.byId.get(s)]).toEqual([2, 0, 2]);
    // Sold out → can be archived; the product total is unchanged.
    expect((await post(b, `/v1/products/${productId}/variants/${m}/archive`, {})).status).toBe(201);
    expect((await assertSum(productId)).product).toBe(2);
  });

  it("fashion settings: low-stock threshold and size presets are validated in modesConfig", async () => {
    const b = await newBiz("fashion");
    const bad = await api().patch("/v1/business").set(auth(b)).send({ modesConfig: { fashion: { lowStockThreshold: -1 } } });
    expectErr(bad, 400, "VALIDATION");
    const badSizes = await api().patch("/v1/business").set(auth(b)).send({ modesConfig: { fashion: { sizePresets: { Ropa: [1, 2] } } } });
    expectErr(badSizes, 400, "VALIDATION");
    const ok = await api().patch("/v1/business").set(auth(b)).send({ modesConfig: { fashion: { lowStockThreshold: 3, sizePresets: { Ropa: ["S", "M"] } } } });
    expect(ok.status).toBe(200);
    expect(ok.body.modesConfig.fashion.lowStockThreshold).toBe(3);
  });


  describe("distribute existing stock across the first variants", () => {
    async function stocked(b: Biz, stock = 6) {
      const p = await post(b, "/v1/products", { name: "Blusa", price: 50_000, stock, avgCost: 20_000 });
      expect(p.status).toBe(201);
      return p.body.id as string;
    }
    const dist = (b: Biz, productId: string, variants: object[], key: string = randomUUID()) =>
      post(b, `/v1/products/${productId}/variants/distribute`, { variants }, key);

    it("exact sum: variants get the units, product total unchanged, no cash, moves carry variantId", async () => {
      const b = await newBiz("fashion");
      const productId = await stocked(b);
      const cashBefore = await prisma.cashMove.count({ where: { businessId: b.biz } });
      const res = await dist(b, productId, [{ size: "S", color: "Azul", stock: 2 }, { size: "M", color: "Azul", stock: 4 }]);
      expect(res.status).toBe(201);
      expect(res.body.variants.map((v: { size: string; stock: number }) => [v.size, v.stock])).toEqual([["S", 2], ["M", 4]]);
      const sum = await assertSum(productId);
      expect(sum.product).toBe(6);
      expect(await prisma.cashMove.count({ where: { businessId: b.biz } })).toBe(cashBefore);
      const moves = await prisma.stockMove.findMany({ where: { productId, refType: "variant_distribute" }, orderBy: { delta: "asc" } });
      expect(moves.map((m) => [m.delta, m.variantId != null, m.reason])).toEqual([[-6, false, "adjust"], [2, true, "adjust"], [4, true, "adjust"]]);
      // The product's moves still add up to its stock.
      const all = await prisma.stockMove.findMany({ where: { productId } });
      expect(all.reduce((a, m) => a + m.delta, 0)).toBe(6);
      const avg = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).avgCost;
      expect(avg).toBe(20_000n);
    });

    it("a mismatched sum is rejected and nothing is created; single create with stock still 409", async () => {
      const b = await newBiz("fashion");
      const productId = await stocked(b);
      expectErr(await dist(b, productId, [{ size: "S", stock: 2 }, { size: "M", stock: 3 }]), 409, "STOCK_DISTRIBUTION_MISMATCH");
      expectErr(await dist(b, productId, [{ size: "S", stock: 9 }]), 409, "STOCK_DISTRIBUTION_MISMATCH");
      expectErr(await dist(b, productId, [{ size: "S", stock: 3 }, { size: "s", stock: 3 }]), 409, "VARIANT_DUPLICATE");
      expectErr(await dist(b, productId, [{ stock: 6 }]), 400, "VALIDATION");
      expect(await prisma.productVariant.count({ where: { productId } })).toBe(0);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(6);
      expectErr(await post(b, `/v1/products/${productId}/variants`, { size: "S", stock: 1 }), 409, "VARIANTS_NEED_ZERO_STOCK");
      const ok = await dist(b, productId, [{ size: "S", stock: 6 }]);
      expect(ok.status).toBe(201);
      // Already has variants: spreading again is refused.
      expectErr(await dist(b, productId, [{ size: "M", stock: 6 }]), 400, "VALIDATION");
    });

    it("idempotent: the same key returns the same variants and never distributes twice", async () => {
      const b = await newBiz("fashion");
      const productId = await stocked(b);
      const key = randomUUID();
      const rows = [{ size: "S", stock: 1 }, { size: "M", stock: 5 }];
      const a = await dist(b, productId, rows, key);
      const c = await dist(b, productId, rows, key);
      expect([a.status, c.status]).toEqual([201, 201]);
      expect(c.body.variants.map((v: { id: string }) => v.id)).toEqual(a.body.variants.map((v: { id: string }) => v.id));
      expect(await prisma.productVariant.count({ where: { productId } })).toBe(2);
      expect(await prisma.stockMove.count({ where: { productId, refType: "variant_distribute" } })).toBe(3);
      expect((await assertSum(productId)).product).toBe(6);
    });

    it("OBS-59-3: same key + same body → same variants; same key + other body (or other product) → 422, nothing changes", async () => {
      const b = await newBiz("fashion");
      const productId = await stocked(b);
      const key = randomUUID();
      const rows = [{ size: "S", stock: 2 }, { size: "M", stock: 4 }];
      const a = await dist(b, productId, rows, key);
      expect(a.status).toBe(201);
      const again = await dist(b, productId, rows, key);
      expect(again.status).toBe(201);
      expect(again.body.variants.map((v: { id: string }) => v.id)).toEqual(a.body.variants.map((v: { id: string }) => v.id));
      const stored = await prisma.productVariant.findMany({ where: { productId } });
      expect(stored.every((v) => v.distributeKey === key && v.payloadHash != null)).toBe(true);
      for (const other of [
        [{ size: "S", stock: 3 }, { size: "M", stock: 3 }],
        [{ size: "S", stock: 2 }, { size: "L", stock: 4 }],
        [{ size: "M", stock: 4 }, { size: "S", stock: 2 }],
        [{ size: "S", stock: 6 }],
      ]) {
        expectErr(await dist(b, productId, other, key), 422, "IDEMPOTENCY_MISMATCH");
      }
      const otherProduct = await stocked(b, 6);
      expectErr(await dist(b, otherProduct, rows, key), 422, "IDEMPOTENCY_MISMATCH");
      expect(await prisma.productVariant.count({ where: { productId: otherProduct } })).toBe(0);
      expect(await prisma.productVariant.count({ where: { productId } })).toBe(2);
      expect(await prisma.stockMove.count({ where: { productId, refType: "variant_distribute" } })).toBe(3);
      expect((await assertSum(productId)).product).toBe(6);
      // Concurrent retries with the same key and another body: all 422, still one distribution.
      const par = await Promise.all([1, 2].map(() => dist(b, productId, [{ size: "S", stock: 1 }, { size: "M", stock: 5 }], key)));
      expect(par.map((r) => [r.status, r.body.error?.code])).toEqual([[422, "IDEMPOTENCY_MISMATCH"], [422, "IDEMPOTENCY_MISMATCH"]]);
    });

    it("OBS-59-3: a distribution made before the key was stored (no key, no hash) still replays by key + same body", async () => {
      const b = await newBiz("fashion");
      const productId = await stocked(b);
      const key = randomUUID();
      const rows = [{ size: "S", stock: 2 }, { size: "M", stock: 4 }];
      const a = await dist(b, productId, rows, key);
      expect(a.status).toBe(201);
      await prisma.productVariant.updateMany({ where: { productId }, data: { distributeKey: null, payloadHash: null } });
      const again = await dist(b, productId, rows, key);
      expect(again.status).toBe(201);
      expect(again.body.variants.map((v: { id: string }) => v.id)).toEqual(a.body.variants.map((v: { id: string }) => v.id));
      expect(await prisma.productVariant.count({ where: { productId } })).toBe(2);
      expect(await prisma.stockMove.count({ where: { productId, refType: "variant_distribute" } })).toBe(3);
    });

    it("concurrency: parallel retries of one key and parallel different keys end in exactly one distribution", async () => {
      const b = await newBiz("fashion");
      const p1 = await stocked(b, 8);
      const key = randomUUID();
      const rows = [{ size: "S", stock: 3 }, { size: "L", stock: 5 }];
      const same = await Promise.all([dist(b, p1, rows, key), dist(b, p1, rows, key), dist(b, p1, rows, key)]);
      expect(same.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(new Set(same.map((r) => r.body.variants.map((v: { id: string }) => v.id).join(","))).size).toBe(1);
      expect(await prisma.productVariant.count({ where: { productId: p1 } })).toBe(2);
      expect(await prisma.stockMove.count({ where: { productId: p1, refType: "variant_distribute" } })).toBe(3);
      await assertSum(p1);

      const p2 = await stocked(b, 4);
      const diff = await Promise.all([
        dist(b, p2, [{ size: "S", stock: 4 }]),
        dist(b, p2, [{ size: "M", stock: 4 }]),
      ]);
      expect(diff.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(await prisma.productVariant.count({ where: { productId: p2 } })).toBe(1);
      expect((await assertSum(p2)).product).toBe(4);
    });

    it("a sale made before the variants needs a target variant to be voided or returned (without it: 409, keeps stock = Σ variants)", async () => {
      const b = await newBiz("fashion");
      const productId = await stocked(b, 6);
      const sale = await post(b, "/v1/sales", { lines: [{ productId, qty: 1 }], paymentKind: "paid", amountReceived: 50_000, method: "Efectivo" });
      expect(sale.status).toBe(201);
      expect((await dist(b, productId, [{ size: "S", stock: 2 }, { size: "M", stock: 3 }])).status).toBe(201);
      expectErr(await post(b, `/v1/sales/${sale.body.id}/void`, { reasonCode: "duplicado" }), 409, "LEGACY_LINE_HAS_VARIANTS");
      expectErr(await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: sale.body.lines[0].id, qty: 1 }] }), 409, "LEGACY_LINE_HAS_VARIANTS");
      expect((await assertSum(productId)).product).toBe(5);
    });
  });

  describe("legacy lines: returning/voiding a sale made before the product had variants", () => {
    /** Product sold without variants, then given S / M. */
    async function legacySale(b: Biz, qty = 2) {
      const p = await post(b, "/v1/products", { name: "Blusa", price: 50_000, stock: 6, avgCost: 20_000 });
      expect(p.status).toBe(201);
      const productId = p.body.id as string;
      const sale = await post(b, "/v1/sales", { lines: [{ productId, qty }], paymentKind: "paid", amountReceived: 50_000 * qty, method: "Efectivo" });
      expect(sale.status).toBe(201);
      const left = 6 - qty;
      const d = await post(b, `/v1/products/${productId}/variants/distribute`, {
        variants: [{ size: "S", stock: Math.floor(left / 2) }, { size: "M", stock: left - Math.floor(left / 2) }],
      });
      expect(d.status).toBe(201);
      const vs = d.body.variants as Array<{ id: string; size: string }>;
      return { productId, saleId: sale.body.id as string, lineId: sale.body.lines[0].id as string, s: vs.find((v) => v.size === "S")!.id, m: vs.find((v) => v.size === "M")!.id };
    }

    it("return with a chosen variant: the variant and the product go up together, move carries variantId, money as today", async () => {
      const b = await newBiz("fashion");
      const x = await legacySale(b);
      const cashBefore = await prisma.cashMove.count({ where: { businessId: b.biz } });
      const before = await assertSum(x.productId);
      const ret = await post(b, `/v1/sales/${x.saleId}/returns`, { lines: [{ saleLineId: x.lineId, qty: 1, variantId: x.m }] });
      expect(ret.status).toBe(201);
      expect(ret.body.refundAmount).toBe(50_000);
      const after = await assertSum(x.productId);
      expect(after.product).toBe(before.product + 1);
      expect(after.byId.get(x.m)).toBe((before.byId.get(x.m) ?? 0) + 1);
      expect(after.byId.get(x.s)).toBe(before.byId.get(x.s));
      const rl = await prisma.saleReturnLine.findMany({ where: { saleLineId: x.lineId } });
      expect(rl.map((l) => l.variantId)).toEqual([x.m]);
      const mv = await prisma.stockMove.findMany({ where: { refType: "saleReturn", refId: ret.body.id } });
      expect(mv.map((m) => [m.delta, m.variantId])).toEqual([[1, x.m]]);
      expect(await prisma.cashMove.count({ where: { businessId: b.biz } })).toBe(cashBefore + 1);
    });

    it("void with a chosen variant per line (dry-run too): remaining units go to that variant", async () => {
      const b = await newBiz("fashion");
      const x = await legacySale(b);
      const before = await assertSum(x.productId);
      const body = { reasonCode: "duplicado", lines: [{ saleLineId: x.lineId, variantId: x.s }] };
      const dry = await post(b, `/v1/sales/${x.saleId}/void?dryRun=true`, body);
      expect(dry.status).toBe(200);
      expect((await assertSum(x.productId)).product).toBe(before.product);
      const v = await post(b, `/v1/sales/${x.saleId}/void`, body);
      expect(v.status).toBe(201);
      const after = await assertSum(x.productId);
      expect(after.product).toBe(before.product + 2);
      expect(after.byId.get(x.s)).toBe((before.byId.get(x.s) ?? 0) + 2);
      const mv = await prisma.stockMove.findMany({ where: { refType: "reversal", refId: v.body.id, productId: x.productId } });
      expect(mv.map((m) => [m.delta, m.variantId])).toEqual([[2, x.s]]);
    });

    it("a variant of another product or another business is rejected; nothing changes (archived: see b4-archived-variants)", async () => {
      const b = await newBiz("fashion");
      const x = await legacySale(b);
      const other = await shirt(b);
      const foreign = await newBiz("fashion");
      const fp = await post(foreign, "/v1/products", { name: "Ajena", price: 1000, stock: 0 });
      const fv = await post(foreign, `/v1/products/${fp.body.id}/variants`, { size: "S", stock: 0 });
      expect(fv.status).toBe(201);
      const before = await assertSum(x.productId);
      for (const bad of [other.s, fv.body.id as string, randomUUID()]) {
        expectErr(await post(b, `/v1/sales/${x.saleId}/returns`, { lines: [{ saleLineId: x.lineId, qty: 1, variantId: bad }] }), 404, "NOT_FOUND");
        expectErr(await post(b, `/v1/sales/${x.saleId}/void`, { reasonCode: "duplicado", lines: [{ saleLineId: x.lineId, variantId: bad }] }), 404, "NOT_FOUND");
      }
      expect((await assertSum(x.productId)).product).toBe(before.product);
      expect(await prisma.saleReturn.count({ where: { saleId: x.saleId } })).toBe(0);
    });

    it("idempotent retry: same key returns the same return/void; a void replay with another target is a mismatch", async () => {
      const b = await newBiz("fashion");
      const x = await legacySale(b, 3);
      const rk = randomUUID();
      const r1 = await post(b, `/v1/sales/${x.saleId}/returns`, { lines: [{ saleLineId: x.lineId, qty: 1, variantId: x.s }] }, rk);
      const r2 = await post(b, `/v1/sales/${x.saleId}/returns`, { lines: [{ saleLineId: x.lineId, qty: 1, variantId: x.s }] }, rk);
      expect([r1.status, r2.status]).toEqual([201, 201]);
      expect(r2.body.id).toBe(r1.body.id);
      expect(await prisma.saleReturn.count({ where: { saleId: x.saleId } })).toBe(1);
      const mid = await assertSum(x.productId);

      const vk = randomUUID();
      const body = { reasonCode: "duplicado", lines: [{ saleLineId: x.lineId, variantId: x.m }] };
      const both = await Promise.all([
        post(b, `/v1/sales/${x.saleId}/void`, body, vk),
        post(b, `/v1/sales/${x.saleId}/void`, body, vk),
      ]);
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      expect(both[0].body.id).toBe(both[1].body.id);
      expect(await prisma.reversal.count({ where: { targetId: x.saleId } })).toBe(1);
      const after = await assertSum(x.productId);
      expect(after.product).toBe(mid.product + 2);
      expect(after.byId.get(x.m)).toBe((mid.byId.get(x.m) ?? 0) + 2);
      expectErr(
        await post(b, `/v1/sales/${x.saleId}/void`, { reasonCode: "duplicado", lines: [{ saleLineId: x.lineId, variantId: x.s }] }, vk),
        422,
        "IDEMPOTENCY_MISMATCH",
      );
    });

    it("candy: returns and voids of products without variants are unchanged (variantId on the line is ignored)", async () => {
      const b = await newBiz("candy");
      const p = await post(b, "/v1/products", { name: "Bombón", price: 1000, stock: 10, avgCost: 400 });
      const sale = await post(b, "/v1/sales", { lines: [{ productId: p.body.id, qty: 3 }], paymentKind: "paid", amountReceived: 3000, method: "Efectivo" });
      expect(sale.status).toBe(201);
      const ret = await post(b, `/v1/sales/${sale.body.id}/returns`, { lines: [{ saleLineId: sale.body.lines[0].id, qty: 1, variantId: randomUUID() }] });
      expect(ret.status).toBe(201);
      expect(ret.body.refundAmount).toBe(1000);
      const v = await post(b, `/v1/sales/${sale.body.id}/void`, { reasonCode: "duplicado", lines: [{ saleLineId: sale.body.lines[0].id, variantId: randomUUID() }] });
      expect(v.status).toBe(201);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: p.body.id } })).stock).toBe(10);
      const mv = await prisma.stockMove.findMany({ where: { productId: p.body.id, reason: { in: ["devolucion", "anulacion"] } } });
      expect(mv.map((m) => [m.delta, m.variantId]).sort()).toEqual([[1, null], [2, null]]);
    });

    it("void without lines keeps the pre-B4 payload hash", async () => {
      const b = await newBiz("candy");
      const p = await post(b, "/v1/products", { name: "Chicle", price: 500, stock: 5, avgCost: 200 });
      const sale = await post(b, "/v1/sales", { lines: [{ productId: p.body.id, qty: 1 }], paymentKind: "paid", amountReceived: 500, method: "Efectivo" });
      const v = await post(b, `/v1/sales/${sale.body.id}/void`, { reasonCode: "duplicado" });
      expect(v.status).toBe(201);
      const row = await prisma.reversal.findUniqueOrThrow({ where: { id: v.body.id } });
      expect(row.payloadHash).toBe(payloadHash({ targetType: "sale", targetId: sale.body.id, reasonCode: "duplicado", reasonText: null, confirmOld: false }));
    });
  });
});
