import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { execSync } from "child_process";
import * as path from "path";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";
import { seedOwner } from "./seed-owner";

installBigIntJson();

describe("platform Super Admin", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;
  let admin: Awaited<ReturnType<typeof seedOwner>>;
  let owner: Awaited<ReturnType<typeof seedOwner>>;

  beforeAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "superadmin@test.co";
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
    admin = await seedOwner(app, "superadmin@test.co", "Ventika Control");
    owner = await seedOwner(app, "owner@test.co", "Tienda de prueba");
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
    delete process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.REGISTRATION_REQUIRE_APPROVAL;
  });

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${admin.accessToken}` });
  const ownerAuth = () => ({
    Authorization: `Bearer ${owner.accessToken}`,
    "X-Business-Id": owner.business.id,
  });

  it("only an allowlisted platform admin can see the global dashboard and store directory", async () => {
    await api().get("/v1/admin/overview").expect(401);
    await api().get("/v1/admin/overview").set({ Authorization: `Bearer ${owner.accessToken}` }).expect(403);
    const overview = await api().get("/v1/admin/overview").set(adminAuth()).expect(200);
    expect(overview.body.businesses.total).toBeGreaterThanOrEqual(2);
    expect(overview.body.registrations).toMatchObject({ pending: expect.any(Number), waitingApproval: expect.any(Number) });
    const listing = await api().get("/v1/admin/businesses").query({ q: "Tienda de prueba", status: "all" }).set(adminAuth()).expect(200);
    expect(listing.body.total).toBe(1);
    expect(listing.body.items[0]).toMatchObject({ id: owner.business.id, name: "Tienda de prueba", owners: ["owner@test.co"] });
    const firstPage = await api().get("/v1/admin/businesses").query({ status: "all", page: 1, limit: 1 }).set(adminAuth()).expect(200);
    const secondPage = await api().get("/v1/admin/businesses").query({ status: "all", page: 2, limit: 1 }).set(adminAuth()).expect(200);
    expect(firstPage.body).toMatchObject({ page: 1, limit: 1, pages: 2 });
    expect(secondPage.body).toMatchObject({ page: 2, limit: 1, pages: 2 });
    expect(firstPage.body.items[0].id).not.toBe(secondPage.body.items[0].id);
  });

  it("lets an admin edit, suspend and reactivate a store with an audit trail", async () => {
    await api().patch(`/v1/admin/businesses/${owner.business.id}`).set(adminAuth())
      .send({ name: "Tienda editada", contactPhone: "+57 300 123 4567" }).expect(200);

    const detail = await api().get(`/v1/admin/businesses/${owner.business.id}`).set(adminAuth()).expect(200);
    expect(detail.body).toMatchObject({
      name: "Tienda editada",
      contactPhone: "+57 300 123 4567",
      memberships: [{ user: { email: "owner@test.co" }, role: "owner" }],
    });

    await api().post(`/v1/admin/businesses/${owner.business.id}/suspend`).set(adminAuth())
      .send({ reason: "Revisión solicitada por soporte" }).expect(201);
    await api().get("/v1/products").set(ownerAuth()).expect(403);

    const businessesBeforeAttempt = await prisma.business.count();
    await api().post("/v1/businesses")
      .set({ Authorization: `Bearer ${owner.accessToken}` })
      .send({ name: "Tienda alternativa" })
      .expect(403);
    expect(await prisma.business.count()).toBe(businessesBeforeAttempt);

    await api().post(`/v1/admin/businesses/${owner.business.id}/reactivate`).set(adminAuth())
      .send({}).expect(201);
    await api().get("/v1/products").set(ownerAuth()).expect(200);

    const logs = await api().get("/v1/admin/audit-logs").set(adminAuth()).expect(200);
    expect(logs.body.map((row: { action: string }) => row.action)).toEqual(
      expect.arrayContaining(["business.updated", "business.suspended", "business.reactivated"]),
    );
    expect(await prisma.platformAuditLog.count({ where: { businessId: owner.business.id } })).toBeGreaterThanOrEqual(3);
  });
});
