/**
 * BUG-66-1 — /v1/customers endpoints are blocked in ledger mode
 * (400 CUSTOMERS_NOT_AVAILABLE_FOR_MODE, zero writes). candy and fashion keep
 * listing, reading, creating, editing customers and setting the portal PIN.
 */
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
import { assertModeAllows, modeAllows } from "../src/shared/mode-policy";
import { startLocalPostgres, type PgHandle } from "./pg-harness";

installBigIntJson();

describe("BUG-66-1 customers mode policy (unit)", () => {
  it("customers are allowed in candy and fashion, not in ledger", () => {
    expect(modeAllows("candy", "customers")).toBe(true);
    expect(modeAllows("fashion", "customers")).toBe(true);
    expect(modeAllows(null, "customers")).toBe(true);
    expect(modeAllows("ledger", "customers")).toBe(false);
    expect(() => assertModeAllows("ledger", "customers")).toThrow(
      expect.objectContaining({ code: "CUSTOMERS_NOT_AVAILABLE_FOR_MODE" }),
    );
  });
});

describe("BUG-66-1 /v1/customers blocked in ledger mode", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;

  beforeAll(async () => {
    pg = await startLocalPostgres();
    process.env.DATABASE_URL = pg.url;
    process.env.JWT_SECRET = "test-access-secret";
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    process.env.DISABLE_THROTTLE = "1";
    execSync("npx prisma migrate deploy", {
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
  const auth = (b: Biz) => ({ Authorization: "Bearer " + b.token, "X-Business-Id": b.biz });
  const post = (b: Biz, url: string, body: object) =>
    api().post(url).set(auth(b)).set("Idempotency-Key", randomUUID()).send(body);
  const get = (b: Biz, url: string) => api().get(url).set(auth(b));

  async function newBiz(mode: "candy" | "fashion" | "ledger"): Promise<Biz> {
    seq += 1;
    const r = await api()
      .post("/v1/auth/register")
      .send({ name: "Ana", email: "bug66-" + seq + "@test.co", password: "password12", confirmPassword: "password12", storeName: "BUG66 " + seq, companyWebsite: "", mode });
    expect(r.status).toBe(201);
    return { token: r.body.accessToken, biz: r.body.business.id };
  }

  async function snapshot(b: Biz) {
    const rows = await prisma.customer.findMany({ where: { businessId: b.biz }, orderBy: { id: "asc" } });
    return JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  }

  const expectBlocked = (res: request.Response) =>
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({
      status: 400,
      code: "CUSTOMERS_NOT_AVAILABLE_FOR_MODE",
    });

  it("ledger: every /v1/customers endpoint returns 400 and writes nothing", async () => {
    // A customer that existed before the business became ledger (mode switched in DB).
    const b = await newBiz("candy");
    const c = await post(b, "/v1/customers", { name: "Ana", phone: "3001234567" });
    expect(c.status).toBe(201);
    const id = c.body.id as string;
    await prisma.business.update({ where: { id: b.biz }, data: { mode: "ledger" } });
    const before = await snapshot(b);

    expectBlocked(await get(b, "/v1/customers"));
    expectBlocked(await get(b, "/v1/customers/" + id));
    expectBlocked(await get(b, "/v1/customers/" + id + "/ledger"));
    expectBlocked(await post(b, "/v1/customers", { name: "Probe Ledger Customer" }));
    expectBlocked(await api().patch("/v1/customers/" + id).set(auth(b)).send({ name: "Cambiada" }));
    expectBlocked(await api().post("/v1/customers/" + id + "/pin").set(auth(b)).send({ pin: "482913" }));
    // Already guarded by credit before this fix; must stay blocked.
    expect((await post(b, "/v1/customers/" + id + "/initial-debts", { amount: 500 })).status).toBe(400);

    expect(await snapshot(b)).toBe(before);
    expect(await prisma.customer.count({ where: { businessId: b.biz } })).toBe(1);
  });

  it("ledger registered directly as ledger: POST /v1/customers is rejected with 0 customers", async () => {
    const b = await newBiz("ledger");
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.biz } })).mode).toBe("ledger");
    expectBlocked(await post(b, "/v1/customers", { name: "Probe Ledger Customer" }));
    expectBlocked(await get(b, "/v1/customers"));
    expect(await prisma.customer.count({ where: { businessId: b.biz } })).toBe(0);
  });

  for (const mode of ["candy", "fashion"] as const) {
    it(mode + ": customers keep working exactly as before", async () => {
      const b = await newBiz(mode);
      const c = await post(b, "/v1/customers", { name: "Ana", phone: "3001234567" });
      expect(c.status).toBe(201);
      const id = c.body.id as string;

      const list = await get(b, "/v1/customers");
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).toContain(id);
      expect((await get(b, "/v1/customers/" + id)).status).toBe(200);
      expect((await get(b, "/v1/customers/" + id + "/ledger")).status).toBe(200);

      const patched = await api().patch("/v1/customers/" + id).set(auth(b)).send({ name: "Ana María" });
      expect(patched.status).toBe(200);
      expect(patched.body.name).toBe("Ana María");

      const pin = await api().post("/v1/customers/" + id + "/pin").set(auth(b)).send({ pin: "482913" });
      expect(pin.status).toBe(201);
      const row = await prisma.customer.findUniqueOrThrow({ where: { id } });
      expect(row.name).toBe("Ana María");
      expect(row.pinHash).toBeTruthy();
    });
  }

  it("isolation: a ledger business cannot read or change another business's customers", async () => {
    const candy = await newBiz("candy");
    const c = await post(candy, "/v1/customers", { name: "Otra" });
    expect(c.status).toBe(201);
    const ledger = await newBiz("ledger");
    const before = await snapshot(candy);
    expectBlocked(await get(ledger, "/v1/customers/" + c.body.id));
    expectBlocked(await api().patch("/v1/customers/" + c.body.id).set(auth(ledger)).send({ name: "Hack" }));
    expect(await snapshot(candy)).toBe(before);
  });
});
