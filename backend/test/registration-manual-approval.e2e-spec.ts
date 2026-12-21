import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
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

describe("manual registration approval without SMTP", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;
  let admin: Awaited<ReturnType<typeof seedOwner>>;

  beforeAll(async () => {
    delete process.env.MAIL_HOST;
    delete process.env.MAIL_FROM;
    delete process.env.MAIL_USER;
    delete process.env.MAIL_PASSWORD;
    delete process.env.TURNSTILE_SECRET_KEY;
    process.env.PLATFORM_ADMIN_EMAILS = "admin@ventika.test";
    process.env.REGISTRATION_REQUIRE_APPROVAL = "true";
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
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }));
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    prisma = app.get(PrismaService);
    // Exercise the production-without-SMTP branch while keeping the test runner in NODE_ENV=test.
    jest.spyOn(app.get(MailService), "canSend").mockReturnValue(false);
    admin = await seedOwner(app, "admin@ventika.test", "Control Ventika");
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
    delete process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.REGISTRATION_REQUIRE_APPROVAL;
  });

  const api = () => request(app.getHttpServer());

  it("holds the new store without provisioning a user, then creates it only after an authorized approval", async () => {
    const email = "nueva-tienda@ventika.test";
    const registered = await api().post("/v1/auth/register").send({
      name: "María",
      email,
      password: "clave-segura-123",
      confirmPassword: "clave-segura-123",
      storeName: "Tienda Nueva",
      mode: "fashion",
      timezone: "America/Bogota",
      contactPhone: "+57 300 123 4567",
    }).expect(201);

    expect(registered.body).toMatchObject({ ok: true, status: "ACCEPTED" });
    const pending = await prisma.registrationRequest.findUniqueOrThrow({ where: { email } });
    expect(pending.status).toBe("PENDING_ADMIN_APPROVAL");
    expect(pending.emailTokenHash).toBeNull();
    expect(pending.passwordHash).not.toBe("clave-segura-123");
    expect(pending.passwordHash.startsWith("$2")).toBe(true);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    expect(await prisma.business.count({ where: { name: "Tienda Nueva" } })).toBe(0);

    await api().post("/v1/auth/login")
      .send({ email, password: "clave-segura-123" })
      .expect(403)
      .expect((response) => expect(response.body.error.code).toBe("PENDING_APPROVAL"));

    await api().get("/v1/admin/registrations")
      .set({ Authorization: \`Bearer ${admin.accessToken}\` })
      .expect(200)
      .expect((response) => expect(response.body.some((row: { id: string }) => row.id === pending.id)).toBe(true));

    await api().get("/v1/admin/mail-status")
      .set({ Authorization: \`Bearer ${admin.accessToken}\` })
      .expect(200)
      .expect((response) => expect(response.body.configured).toBe(false));

    const approved = await api().post(\`/v1/admin/registrations/${pending.id}/approve\`)
      .set({ Authorization: \`Bearer ${admin.accessToken}\` })
      .send({})
      .expect(200);
    expect(approved.body).toMatchObject({ status: "APPROVED", idempotent: false, mail: "not_configured" });
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect(await prisma.business.count({ where: { name: "Tienda Nueva" } })).toBe(1);

    const login = await api().post("/v1/auth/login")
      .send({ email, password: "clave-segura-123" })
      .expect(201);
    expect(login.body.accessToken).toBeTruthy();

    const audit = await prisma.platformAuditLog.findFirst({
      where: { action: "registration.approved", entityId: pending.id },
    });
    expect(audit?.actorUserId).toBe(admin.user.id);
  });
});
