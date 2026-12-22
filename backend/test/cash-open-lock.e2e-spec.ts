import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { execSync } from "child_process";
import { randomUUID } from "crypto";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";
import { seedOwner } from "./seed-owner";

installBigIntJson();

describe("cash open advisory lock", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;
  let token = "";
  let otherToken = "";
  let biz = "";
  let otherBiz = "";
  let automaticToken = "";
  let automaticBiz = "";
  let manualToken = "";
  let manualBiz = "";
  let saleToken = "";
  let saleBiz = "";

  beforeAll(async () => {
    if (process.env.E2E_DATABASE_URL) {
      process.env.DATABASE_URL = process.env.E2E_DATABASE_URL;
    } else {
      pg = await startLocalPostgres();
      process.env.DATABASE_URL = pg.url;
    }
    process.env.JWT_SECRET = "test-access-secret";
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    execSync("npx prisma migrate deploy", {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env },
      stdio: "inherit",
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    prisma = app.get(PrismaService);
    const owner = await seedOwner(app, "open-lock@test.co", "Open Lock");
    const other = await seedOwner(app, "open-lock-other@test.co", "Otro");
    const automatic = await seedOwner(app, "cash-auto-open@test.co", "Cash Auto Open");
    const manual = await seedOwner(app, "cash-manual-open@test.co", "Cash Manual Open");
    const sale = await seedOwner(app, "cash-sale-auto@test.co", "Cash Sale Auto");
    token = owner.accessToken;
    biz = owner.business.id;
    otherToken = other.accessToken;
    otherBiz = other.business.id;
    automaticToken = automatic.accessToken;
    automaticBiz = automatic.business.id;
    manualToken = manual.accessToken;
    manualBiz = manual.business.id;
    saleToken = sale.accessToken;
    saleBiz = sale.business.id;
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
  });

  function open(access: string, business: string, requestId: string) {
    return request(app.getHttpServer())
      .post("/v1/cash/sessions")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Business-Id", business)
      .set("Idempotency-Key", requestId)
      .send({ openingFloat: 10000 });
  }

  // Contract (API_CONTRACT: POST /v1/cash/sessions): a second open on the same
  // business day returns that day's session (201). PENDING_SESSION (409) is
  // only for an unclosed session from another day. The partial unique index
  // cash_sessions_one_open_per_business (business_id WHERE closed_at IS NULL)
  // is the DB backstop for one open session per business.
  async function shiftOpenToYesterday(business: string) {
    await prisma.$executeRaw`
      UPDATE cash_sessions SET local_date = local_date - 1
      WHERE business_id = ${business}::uuid AND closed_at IS NULL`;
  }

  it("two phones opening the same business on the same day get one session", async () => {
    const [a, b] = await Promise.all([
      open(token, biz, randomUUID()),
      open(token, biz, randomUUID()),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    const openCount = await prisma.cashSession.count({
      where: { businessId: biz, closedAt: null },
    });
    expect(openCount).toBe(1);
  });

  it("returns the same session on retry and on a new request id the same day", async () => {
    const existing = await prisma.cashSession.findFirstOrThrow({
      where: { businessId: biz, closedAt: null },
    });
    const retry = await open(token, biz, existing.requestId!);
    expect(retry.status).toBe(201);
    expect(retry.body.id).toBe(existing.id);
    const other = await open(token, biz, randomUUID());
    expect(other.status).toBe(201);
    expect(other.body.id).toBe(existing.id);
  });

  it("rejects concurrent opens with 409 while a previous day is still open", async () => {
    await shiftOpenToYesterday(biz);
    const [a, b] = await Promise.all([
      open(token, biz, randomUUID()),
      open(token, biz, randomUUID()),
    ]);
    expect([a.status, b.status]).toEqual([409, 409]);
    for (const res of [a, b]) {
      expect(res.body.error.code).toBe("PENDING_SESSION");
    }
    const openCount = await prisma.cashSession.count({
      where: { businessId: biz, closedAt: null },
    });
    expect(openCount).toBe(1);
  });

  it("first cash movement automatically opens the session with an unknown initial base", async () => {
    const requestId = randomUUID();
    const move = await request(app.getHttpServer())
      .post("/v1/cash/aportes")
      .set("Authorization", `Bearer ${automaticToken}`)
      .set("X-Business-Id", automaticBiz)
      .set("Idempotency-Key", requestId)
      .send({ amount: 5000, method: "Efectivo" });

    expect(move.status).toBe(201);

    const today = await request(app.getHttpServer())
      .get("/v1/cash/today")
      .set("Authorization", `Bearer ${automaticToken}`)
      .set("X-Business-Id", automaticBiz);

    expect(today.status).toBe(200);
    expect(today.body.session).toMatchObject({
      openingFloat: 0,
      openingFloatKnown: false,
      openedAutomatically: true,
    });
    expect(today.body.expectedEfectivo).toBeNull();
    expect(today.body.expected.efectivo).toBeNull();
    expect(today.body.expected.total).toBeNull();
    expect(today.body.expected.nequi).toBe(0);

    // A physical count closes normally, but cannot produce a difference
    // when the opening cash base was unknown.
    const closed = await request(app.getHttpServer())
      .post(`/v1/cash/sessions/${today.body.session.id}/close`)
      .set("Authorization", `Bearer ${automaticToken}`)
      .set("X-Business-Id", automaticBiz)
      .set("Idempotency-Key", randomUUID())
      .send({ countedEfectivo: 80000 });

    expect(closed.status).toBe(201);
    expect(closed.body.closingCount).toBe(80000);
    expect(closed.body.expectedEfectivo).toBeNull();
    expect(closed.body.difference).toBeNull();
  });

  it("a paid sale automatically opens its session and an idempotent replay adds no second cash movement", async () => {
    const product = await request(app.getHttpServer())
      .post("/v1/products")
      .set("Authorization", `Bearer ${saleToken}`)
      .set("X-Business-Id", saleBiz)
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Producto prueba caja", price: 12000, stock: 2, avgCost: 6000 });

    expect(product.status).toBe(201);

    const requestId = randomUUID();
    const body = {
      lines: [{ productId: product.body.id, qty: 1 }],
      paymentKind: "paid",
      amountReceived: 12000,
      method: "Efectivo",
    };
    const headers = {
      Authorization: `Bearer ${saleToken}`,
      "X-Business-Id": saleBiz,
      "Idempotency-Key": requestId,
    };
    const first = await request(app.getHttpServer()).post("/v1/sales").set(headers).send(body);
    expect(first.status).toBe(201);

    const replay = await request(app.getHttpServer()).post("/v1/sales").set(headers).send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);

    const session = await prisma.cashSession.findFirstOrThrow({
      where: { businessId: saleBiz, openedAutomatically: true, closedAt: null },
      orderBy: { openedAt: "desc" },
    });
    expect(session.openedAutomatically).toBe(true);
    expect(session.openingFloatKnown).toBe(false);

    const moves = await prisma.cashMove.findMany({
      where: { businessId: saleBiz, kind: "sale", refId: first.body.id },
    });
    expect(moves).toHaveLength(1);
    expect(moves[0].sessionId).toBe(session.id);
  });

  it("manual one-tap open accepts an omitted openingFloat and does not invent a zero balance", async () => {
    const res = await request(app.getHttpServer())
      .post("/v1/cash/sessions")
      .set("Authorization", `Bearer ${manualToken}`)
      .set("X-Business-Id", manualBiz)
      .set("Idempotency-Key", randomUUID())
      .send({});

    expect(res.status).toBe(201);
    expect(res.body.openingFloat).toBe(0);
    expect(res.body.openingFloatKnown).toBe(false);
    expect(res.body.openedAutomatically).toBe(false);
  });

  it("lets another business open its own session at the same time", async () => {
    const [mine, theirs] = await Promise.all([
      open(token, biz, randomUUID()),
      open(otherToken, otherBiz, randomUUID()),
    ]);
    expect(mine.status).toBe(409);
    expect(theirs.status).toBe(201);
    const otherOpen = await prisma.cashSession.count({
      where: { businessId: otherBiz, closedAt: null },
    });
    expect(otherOpen).toBe(1);
  });

  it("the partial unique index blocks a second open row even past the service", async () => {
    await expect(
      prisma.cashSession.create({
        data: {
          id: randomUUID(),
          businessId: otherBiz,
          localDate: new Date("2020-01-01T00:00:00.000Z"),
          openedAt: new Date(),
          openingFloat: 0n,
          requestId: randomUUID(),
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    const rows = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'cash_sessions_one_open_per_business'`;
    expect(rows[0]?.indexdef).toMatch(/UNIQUE INDEX .*\(business_id\) WHERE \(closed_at IS NULL\)/);
  });
});
