import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "crypto";
import { execSync } from "child_process";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/identity/mail.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";
import { seedOwner } from "./seed-owner";

installBigIntJson();

/**
 * Normal signup with NO external services: no SMTP, no Turnstile, no approval flag.
 * email + password -> business active -> session, in one call.
 */
describe("registration without external services", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let mail: MailService;
  let prisma: PrismaService;

  beforeAll(async () => {
    for (const key of [
      "MAIL_HOST",
      "MAIL_FROM",
      "MAIL_USER",
      "MAIL_PASSWORD",
      "TURNSTILE_SECRET_KEY",
      "REGISTRATION_ADMIN_EMAIL",
      "PLATFORM_ADMIN_EMAILS",
    ]) {
      delete process.env[key];
    }
    // Development/test fixture explicitly exercises immediate signup.
    // Production cannot disable approval because registration-mode enforces it.
    process.env.REGISTRATION_REQUIRE_APPROVAL = "false";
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
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    mail = app.get(MailService);
    prisma = app.get(PrismaService);
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
  });

  const api = () => request(app.getHttpServer());

  function body(email: string, extra: Record<string, string> = {}) {
    return {
      name: "Ana Pérez",
      email,
      password: "clave1234",
      confirmPassword: "clave1234",
      storeName: "Tienda Ana",
      mode: "fashion",
      companyWebsite: "",
      ...extra,
    };
  }

  async function signup(email: string, extra: Record<string, string> = {}) {
    const res = await api().post("/v1/auth/register").send(body(email, extra)).expect(201);
    return {
      token: res.body.accessToken as string,
      refresh: res.body.refreshToken as string,
      biz: res.body.business.id as string,
      userId: res.body.user.id as string,
      res,
    };
  }

  const auth = (s: { token: string; biz: string }) => ({
    Authorization: `Bearer ${s.token}`,
    "X-Business-Id": s.biz,
  });

  const post = (s: { token: string; biz: string }, url: string, payload: object) =>
    api().post(url).set(auth(s)).set("Idempotency-Key", randomUUID()).send(payload);

  it("signup -> business active -> session, with no SMTP, no Turnstile and no approval; sends no mail", async () => {
    expect(mail.configured()).toBe(false);
    const sentBefore = mail.sent.length;
    const outboxBefore = await prisma.emailOutbox.count();
    const s = await signup("nueva@test.co", { storeName: "  Mi Tienda ", timezone: "america/lima", contactPhone: "+57 300 123 4567" });
    expect(s.res.body.status).toBe("ACTIVE");
    expect(s.res.body.user.email).toBe("nueva@test.co");
    expect(s.res.body.business).toMatchObject({ name: "Mi Tienda", mode: "fashion", themePalette: "neutral", timezone: "America/Lima" });
    expect(s.token).toBeTruthy();
    expect(s.refresh).toBeTruthy();

    // The business is active and configured, with 'SG' and an owner membership.
    const business = await prisma.business.findUniqueOrThrow({ where: { id: s.biz } });
    expect(business).toMatchObject({
      name: "Mi Tienda",
      mode: "fashion",
      themePalette: "neutral",
      timezone: "America/Lima",
      docPrefix: "SG",
      contactPhone: "+57 300 123 4567",
    });
    expect(business.configuredAt).not.toBeNull();
    const membership = await prisma.businessMembership.findFirstOrThrow({ where: { businessId: s.biz } });
    expect(membership).toMatchObject({ userId: s.userId, role: "owner" });

    // Password is hashed (bcrypt), never stored in clear.
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "nueva@test.co" } });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(user.passwordHash).not.toContain("clave1234");

    // The session from the signup works right away.
    const me = await api().get("/v1/me").set("Authorization", `Bearer ${s.token}`).expect(200);
    expect(me.body.memberships).toHaveLength(1);
    expect(me.body.memberships[0].businessId).toBe(s.biz);
    const cfg = await api().get("/v1/business").set(auth(s)).expect(200);
    expect(cfg.body.mode).toBe("fashion");
    // ...and so does the refresh token.
    await api().post("/v1/auth/refresh").send({ refreshToken: s.refresh }).expect(201);

    // Login with the same credentials works immediately (no verification, no approval).
    const login = await api().post("/v1/auth/login").send({ email: "nueva@test.co", password: "clave1234" }).expect(201);
    expect(login.body.accessToken).toBeTruthy();

    // No request row, no mail, nothing queued.
    expect(await prisma.registrationRequest.count({ where: { email: "nueva@test.co" } })).toBe(0);
    expect(mail.sent.length).toBe(sentBefore);
    expect(await prisma.emailOutbox.count()).toBe(outboxBefore);
  });

  it("never answers 503 MAIL_NOT_CONFIGURED in signup, resend, verify or login, even outside tests", async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";
    try {
      const signupRes = await api().post("/v1/auth/register").send(body("dev@test.co")).expect(201);
      expect(signupRes.body.status).toBe("ACTIVE");
      await api().post("/v1/auth/login").send({ email: "dev@test.co", password: "clave1234" }).expect(201);
      const resend = await api().post("/v1/auth/register/resend").send({ email: "dev@test.co" }).expect(200);
      expect(resend.body).toEqual({ ok: true });
      const verify = await api().post("/v1/auth/register/verify").send({ token: "x".repeat(43) });
      expect(verify.status).toBe(400);
      expect(verify.body.error.code).not.toBe("MAIL_NOT_CONFIGURED");
      // An unknown login stays generic: no pending/verification states leak.
      const bad = await api().post("/v1/auth/login").send({ email: "nadie@test.co", password: "clave1234" }).expect(401);
      expect(bad.body.error.code).toBe("UNAUTHORIZED");
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("REGISTRATION_REQUIRE_APPROVAL=true without SMTP waits for manual approval", async () => {
    const previous = { flag: process.env.REGISTRATION_REQUIRE_APPROVAL, env: process.env.NODE_ENV };
    const email = "flag-sin-correo@test.co";
    process.env.REGISTRATION_REQUIRE_APPROVAL = "true";
    process.env.NODE_ENV = "development";
    try {
      const result = await api().post("/v1/auth/register").send(body(email)).expect(201);
      expect(result.body).toMatchObject({ ok: true, status: "ACCEPTED" });
      const pending = await prisma.registrationRequest.findUniqueOrThrow({ where: { email } });
      expect(pending.status).toBe("PENDING_ADMIN_APPROVAL");
      expect(pending.userId).toBeNull();
      expect(pending.businessId).toBeNull();
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    } finally {
      if (previous.flag === undefined) delete process.env.REGISTRATION_REQUIRE_APPROVAL;
      else process.env.REGISTRATION_REQUIRE_APPROVAL = previous.flag;
      process.env.NODE_ENV = previous.env;
    }
  });

  it("ignores a Turnstile token when no secret is set", async () => {
    const res = await api()
      .post("/v1/auth/register")
      .send(body("captcha@test.co", { turnstileToken: "cualquier-cosa" }))
      .expect(201);
    expect(res.body.status).toBe("ACTIVE");
  });

  it("persists a valid palette chosen at registration on the business", async () => {
    const selected = await signup("palette@test.co", { themePalette: "ocean" });
    const business = await prisma.business.findUniqueOrThrow({ where: { id: selected.biz } });
    expect(business.themePalette).toBe("ocean");
    expect(selected.res.body.business.themePalette).toBe("ocean");
    const cfg = await api().get("/v1/business").set(auth(selected)).expect(200);
    expect(cfg.body.themePalette).toBe("ocean");
  });

  it("rejects an unknown registration palette instead of silently accepting it", async () => {
    await api().post("/v1/auth/register").send(body("palette-invalid@test.co", { themePalette: "neon" })).expect(400);
  });

  it("answers 409 for a taken email and keeps the original account untouched", async () => {
    await signup("repetido@test.co");
    const again = await api()
      .post("/v1/auth/register")
      .send(body("REPETIDO@test.co", { password: "otraclave99", confirmPassword: "otraclave99", storeName: "Otra" }))
      .expect(409);
    expect(again.body.error.code).toBe("CONFLICT");
    expect(await prisma.user.count({ where: { email: "repetido@test.co" } })).toBe(1);
    expect(await prisma.business.count({ where: { name: "Otra" } })).toBe(0);
    await api().post("/v1/auth/login").send({ email: "repetido@test.co", password: "clave1234" }).expect(201);
    await api().post("/v1/auth/login").send({ email: "repetido@test.co", password: "otraclave99" }).expect(401);
    // An owner created before this flow (legacy 'DC') is protected the same way.
    await seedOwner(app, "viejo@test.co", "Puesto Viejo");
    await api().post("/v1/auth/register").send(body("viejo@test.co")).expect(409);
  });

  it("validates the form and stores nothing when it is invalid; the honeypot fakes success", async () => {
    const usersBefore = await prisma.user.count();
    const bizBefore = await prisma.business.count();
    await api().post("/v1/auth/register").send(body("v1@test.co", { password: "short", confirmPassword: "short" })).expect(400);
    await api().post("/v1/auth/register").send(body("v2@test.co", { confirmPassword: "otra-clave" })).expect(400);
    await api().post("/v1/auth/register").send(body("v3@test.co", { mode: "otro" })).expect(400);
    await api().post("/v1/auth/register").send(body("v4@test.co", { timezone: "Mars/Olympus" })).expect(400);
    await api().post("/v1/auth/register").send(body("v5@test.co", { storeName: " " })).expect(400);
    const honeypot = await api().post("/v1/auth/register").send(body("bot@test.co", { companyWebsite: "http://spam.test" })).expect(201);
    expect(honeypot.body.accessToken).toBeUndefined();
    expect(await prisma.user.count()).toBe(usersBefore);
    expect(await prisma.business.count()).toBe(bizBefore);
  });

  it("applies the chosen mode: ledger has no inventory, candy has no apartados, fashion keeps inventory but no fiado", async () => {
    const ledger = await signup("ledger@test.co", { mode: "ledger" });
    const inv = await post(ledger, "/v1/products", { name: "X", price: 1000, stock: 1, avgCost: 1 });
    expect(inv.status).toBe(400);
    expect(inv.body.error.code).toBe("INVENTORY_NOT_AVAILABLE_FOR_MODE");

    const candy = await signup("candy@test.co", { mode: "candy" });
    expect((await post(candy, "/v1/products", { name: "Dulce", price: 1000, stock: 5, avgCost: 400 })).status).toBe(201);
    const lay = await post(candy, "/v1/layaways", {});
    expect(lay.status).toBe(400);
    expect(lay.body.error.code).toBe("APARTADOS_NOT_AVAILABLE_FOR_MODE");

    const fashion = await signup("fashion@test.co", { mode: "fashion" });
    expect((await post(fashion, "/v1/products", { name: "Camisa", price: 50000, stock: 3, avgCost: 20000 })).status).toBe(201);
    const customer = await post(fashion, "/v1/customers", { name: "Cliente moda" });
    expect(customer.status).toBe(201);
    const credit = await post(fashion, `/v1/customers/${customer.body.id}/initial-debts`, { amount: 500 });
    expect(credit.status).toBe(201);

    expect((await prisma.business.findUniqueOrThrow({ where: { id: ledger.biz } })).mode).toBe("ledger");
    expect((await prisma.business.findUniqueOrThrow({ where: { id: candy.biz } })).mode).toBe("candy");
  });

  it("isolates businesses: each signup sees only its own data and cannot borrow another business id", async () => {
    const a = await signup("aislado-a@test.co", { mode: "candy", storeName: "Negocio A" });
    const b = await signup("aislado-b@test.co", { mode: "candy", storeName: "Negocio B" });
    expect(a.biz).not.toBe(b.biz);
    const made = await post(a, "/v1/products", { name: "Solo de A", price: 1000, stock: 2, avgCost: 300 }).expect(201);
    const listA = await api().get("/v1/products").set(auth(a)).expect(200);
    const listB = await api().get("/v1/products").set(auth(b)).expect(200);
    expect(JSON.stringify(listA.body)).toContain("Solo de A");
    expect(JSON.stringify(listB.body)).not.toContain("Solo de A");
    // B's session cannot act inside A's business.
    const cross = await api().get("/v1/products").set({ Authorization: `Bearer ${b.token}`, "X-Business-Id": a.biz });
    expect([403, 404]).toContain(cross.status);
    expect(JSON.stringify(cross.body)).not.toContain("Solo de A");
    expect((await api().get(`/v1/products/${made.body.id}`).set(auth(b))).status).toBe(404);
    // The signup does not touch any pre-existing business.
    expect(await prisma.businessMembership.count({ where: { userId: a.userId } })).toBe(1);
    expect(await prisma.businessMembership.count({ where: { businessId: b.biz } })).toBe(1);
  });

  it("closes a request left open by the old approval flow when the same email signs up", async () => {
    const created = await prisma.registrationRequest.create({
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Vieja",
        storeName: "Tienda vieja",
        mode: "candy",
        timezone: "America/Bogota",
        email: "pendiente@test.co",
        passwordHash: "x",
        status: "PENDING_ADMIN_APPROVAL",
        tokenGeneration: 0,
        resendCount: 0,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await signup("pendiente@test.co");
    const row = await prisma.registrationRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.status).toBe("EXPIRED");
    expect(await prisma.registrationDecisionLog.count({ where: { requestId: created.id, action: "superseded_by_direct_signup" } })).toBe(1);
  });
});
