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
import { seedOwner } from "./seed-owner";

installBigIntJson();

/**
 * B2 — docPrefix on new documents. New businesses number with 'SG'; businesses that existed
 * before B2 keep 'DC'; a document keeps the prefix it was created with, even after a PATCH,
 * and legacy rows without a stored prefix still read 'DC'. Embedded Postgres, fictitious data.
 */
describe("B2 document prefix", () => {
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

  type Biz = { token: string; biz: string; productId: string };
  const api = () => request(app.getHttpServer());
  const auth = (b: Biz) => ({ Authorization: `Bearer ${b.token}`, "X-Business-Id": b.biz });
  const post = (b: Biz, url: string, body: object) =>
    api().post(url).set(auth(b)).set("Idempotency-Key", randomUUID()).send(body);
  const get = (b: Biz, url: string) => api().get(url).set(auth(b));
  const paid = (b: Biz) =>
    post(b, "/v1/sales", { lines: [{ productId: b.productId, qty: 1, unitPrice: 1000 }], paymentKind: "paid", amountReceived: 1000, method: "Efectivo" });

  async function prepare(seeded: { accessToken: string; business: { id: string } }): Promise<Biz> {
    const b: Biz = { token: seeded.accessToken, biz: seeded.business.id, productId: "" };
    const p = await post(b, "/v1/products", { name: "Bombón", price: 1000, stock: 1000, avgCost: 400 });
    expect(p.status).toBe(201);
    b.productId = p.body.id;
    expect((await post(b, "/v1/cash/sessions", { openingFloat: 0 })).status).toBe(201);
    return b;
  }

  it("a new business (no explicit prefix) numbers sales, abonos, reversos and receipts with SG", async () => {
    const seeded = await app.get(IdentityService).register({ email: "nuevo@test.co", password: "password12", businessName: "Tienda Nueva" });
    const b = await prepare(seeded);
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.biz } })).docPrefix).toBe("SG");
    const s = await paid(b);
    expect([s.status, s.body.number]).toEqual([201, "SG-000001"]);
    const ana = (await post(b, "/v1/customers", { name: "Ana" })).body.id as string;
    await post(b, "/v1/sales", { lines: [{ productId: b.productId, qty: 2, unitPrice: 1000 }], paymentKind: "credit", customerId: ana, amountReceived: 0 });
    const p = await post(b, `/v1/customers/${ana}/payments`, { amount: 500, method: "Efectivo" });
    expect(p.body.number).toBe("SG-P-000001");
    const rv = await post(b, `/v1/customers/${ana}/payments/${p.body.id}/reverse`, { reasonCode: "duplicado" });
    expect(rv.body.number).toBe("SG-R-000001");
    const receipts = await prisma.receipt.findMany({ where: { businessId: b.biz } });
    expect(receipts.length).toBeGreaterThan(0);
    expect(receipts.every((r) => r.number.startsWith("SG-"))).toBe(true);
    const list = await get(b, "/v1/sales");
    const rows = (Array.isArray(list.body) ? list.body : list.body.items) as Array<{ number: string }>;
    expect(rows.every((r) => r.number.startsWith("SG-"))).toBe(true);
  });

  it("an existing DC business keeps DC history after its prefix changes; only new documents use the new one", async () => {
    const b = await prepare(await seedOwner(app, "viejo@test.co", "Puesto Viejo"));
    const first = await paid(b);
    expect(first.body.number).toBe("DC-000001");
    const ana = (await post(b, "/v1/customers", { name: "Ana" })).body.id as string;
    await post(b, "/v1/sales", { lines: [{ productId: b.productId, qty: 2, unitPrice: 1000 }], paymentKind: "credit", customerId: ana, amountReceived: 0 });
    const p1 = await post(b, `/v1/customers/${ana}/payments`, { amount: 500, method: "Efectivo" });
    expect(p1.body.number).toBe("DC-P-000001");
    const receiptsBefore = await prisma.receipt.findMany({ where: { businessId: b.biz }, select: { id: true, number: true } });

    const patch = await api().patch("/v1/business").set(auth(b)).send({ docPrefix: "XY" });
    expect(patch.status).toBe(200);

    const second = await paid(b);
    expect(second.body.number).toBe("XY-000003");
    const p2 = await post(b, `/v1/customers/${ana}/payments`, { amount: 500, method: "Efectivo" });
    expect(p2.body.number).toBe("XY-P-000002");
    const old = await get(b, `/v1/sales/${first.body.id}`);
    expect(old.body.number).toBe("DC-000001");
    const ledger = await get(b, `/v1/customers/${ana}/ledger`);
    expect((ledger.body.payments as Array<{ number: string }>).map((x) => x.number).sort()).toEqual(["DC-P-000001", "XY-P-000002"]);
    const receiptsAfter = await prisma.receipt.findMany({ where: { id: { in: receiptsBefore.map((r) => r.id) } }, select: { id: true, number: true } });
    expect(receiptsAfter.sort((x, y) => x.id.localeCompare(y.id))).toEqual(receiptsBefore.sort((x, y) => x.id.localeCompare(y.id)));
  });

  it("no business without config: register needs a name; POST /businesses is born configured with SG", async () => {
    await expect(
      app.get(IdentityService).register({ email: "sin-nombre@test.co", password: "password12", businessName: "   " }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await prisma.user.count({ where: { email: "sin-nombre@test.co" } })).toBe(0);
    const seeded = await app.get(IdentityService).register({ email: "dos@test.co", password: "password12", businessName: "Primera" });
    const res = await api().post("/v1/businesses").set({ Authorization: `Bearer ${seeded.accessToken}` }).send({ name: "Segunda" });
    expect(res.status).toBe(201);
    const biz = await prisma.business.findUniqueOrThrow({ where: { id: res.body.id } });
    expect([biz.docPrefix, biz.mode, biz.configuredAt instanceof Date]).toEqual(["SG", "candy", true]);
  });

  it("customer codes: a new SG business numbers SG-0001…; an existing DC business keeps DC-0001 and old codes never change", async () => {
    const sg = await prepare(await app.get(IdentityService).register({ email: "codigos-sg@test.co", password: "password12", businessName: "Códigos SG" }));
    const c1 = await post(sg, "/v1/customers", { name: "Ana" });
    const c2 = await post(sg, "/v1/customers", { name: "Beto" });
    expect([c1.body.code, c2.body.code]).toEqual(["SG-0001", "SG-0002"]);

    const dc = await prepare(await seedOwner(app, "codigos-dc@test.co", "Códigos DC"));
    const d1 = await post(dc, "/v1/customers", { name: "Ana" });
    expect(d1.body.code).toBe("DC-0001");
    // Even if the owner changes the prefix later, the existing code stays and numbering continues.
    expect((await api().patch("/v1/business").set(auth(dc)).send({ docPrefix: "XY" })).status).toBe(200);
    const d2 = await post(dc, "/v1/customers", { name: "Beto" });
    expect(d2.body.code).toBe("XY-0002");
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: d1.body.id } })).code).toBe("DC-0001");

    // The portal accepts the SG code in any casing/spacing.
    expect((await api().post(`/v1/customers/${c1.body.id}/pin`).set(auth(sg)).send({ pin: "482913" })).status).toBe(201);
    const login = await api().post("/v1/customer-access/login").send({ code: "sg 1", pin: "482913", businessId: sg.biz });
    expect(login.status).toBe(201);
    expect(login.body.business.id).toBe(sg.biz);
  });

  it("legacy rows created before B2 (no stored prefix) still read DC, whatever the business prefix is now", async () => {
    const seeded = await app.get(IdentityService).register({ email: "legado@test.co", password: "password12", businessName: "Legado" });
    const b = await prepare(seeded);
    const s = await paid(b);
    expect(s.body.number).toBe("SG-000001");
    await prisma.sale.update({ where: { id: s.body.id }, data: { docPrefix: null } });
    expect((await get(b, `/v1/sales/${s.body.id}`)).body.number).toBe("DC-000001");
  });
});
