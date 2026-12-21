import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { execSync } from "child_process";
import { randomUUID } from "crypto";
import * as path from "path";
import * as bcrypt from "bcrypt";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";
import { seedOwner } from "./seed-owner";
import { MediaService } from "../src/catalog/media.service";

installBigIntJson();

const CLOUD = "b1-test-cloud";

describe("B1: /v1/business config, logo and health/live (tenant-isolated)", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;
  let tokenA = "";
  let bizA = "";
  let tokenB = "";
  let bizB = "";
  let staffToken = "";
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) savedEnv[k] = process.env[k];
    process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
    process.env.CLOUDINARY_API_KEY = "b1-test-key";
    process.env.CLOUDINARY_API_SECRET = "b1-test-secret";

    pg = await startLocalPostgres();
    process.env.DATABASE_URL = pg.url;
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
    prisma = app.get(PrismaService);

    const a = await seedOwner(app, "b1-a@test.co", "Tienda A");
    tokenA = a.accessToken;
    bizA = a.business.id;
    const b = await seedOwner(app, "b1-b@test.co", "Tienda B");
    tokenB = b.accessToken;
    bizB = b.business.id;
    // B2: new businesses are born configured. These fixtures stand for businesses created
    // before B1/B2 (DC prefix, never configured), which is what this suite exercises.
    await prisma.business.updateMany({ where: { id: { in: [bizA, bizB] } }, data: { configuredAt: null } });

    const staffId = randomUUID();
    const email = `b1-staff-${staffId}@test.co`;
    await prisma.user.create({ data: { id: staffId, email, passwordHash: await bcrypt.hash("password12", 12) } });
    await prisma.businessMembership.create({ data: { id: randomUUID(), businessId: bizA, userId: staffId, role: "staff" } });
    const sl = await request(app.getHttpServer()).post("/v1/auth/login").send({ email, password: "password12" });
    staffToken = sl.body.accessToken;
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const api = () => request(app.getHttpServer());
  const authA = () => ({ Authorization: `Bearer ${tokenA}`, "X-Business-Id": bizA });
  const authB = () => ({ Authorization: `Bearer ${tokenB}`, "X-Business-Id": bizB });
  const authStaff = () => ({ Authorization: `Bearer ${staffToken}`, "X-Business-Id": bizA });
  const rowB = () => prisma.business.findUniqueOrThrow({ where: { id: bizB } });

  describe("GET /v1/health/live", () => {
    it("is public, minimal and never touches the database", async () => {
      const spy = jest.spyOn(prisma, "$queryRaw");
      const res = await api().get("/v1/health/live").expect(200);
      expect(res.body).toEqual({ status: "ok" });
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it("keeps /v1/health unchanged (DB check)", async () => {
      const res = await api().get("/v1/health").expect(200);
      expect(res.body).toEqual({ ok: true, db: "up" });
    });
  });

  describe("GET /v1/business", () => {
    it("rejects no token (401) and no X-Business-Id (403)", async () => {
      await api().get("/v1/business").expect(401);
      await api().get("/v1/business").set({ Authorization: `Bearer ${tokenA}` }).expect(403);
    });

    it("rejects another business' id in X-Business-Id (403)", async () => {
      await api().get("/v1/business").set({ Authorization: `Bearer ${tokenA}`, "X-Business-Id": bizB }).expect(403);
    });

    it("returns the active business with the additive defaults", async () => {
      const res = await api().get("/v1/business").set(authA()).expect(200);
      expect(res.body).toMatchObject({
        id: bizA,
        name: "Tienda A",
        displayName: null,
        mode: "candy",
        docPrefix: "DC",
        logoUrl: null,
        logoPublicId: null,
        contactPhone: null,
        modesConfig: {},
        configuredAt: null,
        timezone: "America/Bogota",
        role: "owner",
        logoUploadAvailable: true,
      });
    });

    it("staff can read (role staff)", async () => {
      const res = await api().get("/v1/business").set(authStaff()).expect(200);
      expect(res.body.id).toBe(bizA);
      expect(res.body.role).toBe("staff");
    });
  });

  describe("PATCH /v1/business", () => {
    it("owner updates only the active business and sets configuredAt once", async () => {
      const before = await rowB();
      const res = await api()
        .patch("/v1/business")
        .set(authA())
        .send({ displayName: "  Mi Tienda  ", contactPhone: "+57 300 123 4567", docPrefix: "SG", modesConfig: { lowStock: 2 } })
        .expect(200);
      expect(res.body).toMatchObject({ id: bizA, displayName: "Mi Tienda", contactPhone: "+57 300 123 4567", docPrefix: "SG", modesConfig: { lowStock: 2 } });
      expect(res.body.configuredAt).toEqual(expect.any(String));
      const first = res.body.configuredAt;
      const again = await api().patch("/v1/business").set(authA()).send({ name: "Tienda A2" }).expect(200);
      expect(again.body.name).toBe("Tienda A2");
      expect(again.body.configuredAt).toBe(first);
      expect(await rowB()).toEqual(before);
    });

    it("owner changes the business palette and it is returned by GET /v1/business", async () => {
      const updated = await api().patch("/v1/business").set(authA()).send({ themePalette: "ocean" }).expect(200);
      expect(updated.body.themePalette).toBe("ocean");
      const reloaded = await api().get("/v1/business").set(authA()).expect(200);
      expect(reloaded.body.themePalette).toBe("ocean");
      expect((await rowB()).themePalette).toBe("neutral");
    });

    it("staff cannot change the business palette and unknown palettes are rejected", async () => {
      await api().patch("/v1/business").set(authStaff()).send({ themePalette: "rose" }).expect(403);
      await api().patch("/v1/business").set(authA()).send({ themePalette: "neon" }).expect(400);
      expect((await rowB()).themePalette).toBe("neutral");
    });

    it("null clears optional fields", async () => {
      const res = await api().patch("/v1/business").set(authA()).send({ displayName: null, contactPhone: null }).expect(200);
      expect(res.body.displayName).toBeNull();
      expect(res.body.contactPhone).toBeNull();
    });

    it("never trusts a businessId in the body (rejected, other business untouched)", async () => {
      const before = await rowB();
      await api().patch("/v1/business").set(authA()).send({ businessId: bizB, displayName: "Hack" }).expect(400);
      await api().patch("/v1/business").set(authA()).send({ id: bizB, displayName: "Hack" }).expect(400);
      expect(await rowB()).toEqual(before);
    });

    it("rejects PATCH of another business through the header (403)", async () => {
      const before = await rowB();
      await api()
        .patch("/v1/business")
        .set({ Authorization: `Bearer ${tokenA}`, "X-Business-Id": bizB })
        .send({ displayName: "Hack" })
        .expect(403);
      expect(await rowB()).toEqual(before);
    });

    it("rejects staff (403)", async () => {
      await api().patch("/v1/business").set(authStaff()).send({ displayName: "Staff" }).expect(403);
    });

    it("timezone is read-only: any timezone in PATCH is 400 TIMEZONE_READ_ONLY and nothing changes", async () => {
      const before = await prisma.business.findUniqueOrThrow({ where: { id: bizA } });
      for (const timezone of ["America/Mexico_City", "UTC", "America/Bogota", "Mars/Olympus", null]) {
        const res = await api().patch("/v1/business").set(authA()).send({ timezone, displayName: "No debe guardarse" });
        expect({ timezone, status: res.status, code: res.body.error?.code ?? res.body.code }).toEqual({
          timezone,
          status: 400,
          code: "TIMEZONE_READ_ONLY",
        });
        expect(res.body.error?.message ?? res.body.message).toContain("zona horaria");
      }
      expect(await prisma.business.findUniqueOrThrow({ where: { id: bizA } })).toEqual(before);
    });

    it("rejects read-only and logo fields, and invalid values (400)", async () => {
      for (const body of [
        { mode: "fashion" },
        { logoUrl: "https://example.com/x.png" },
        { logoPublicId: `dulcecalle/${bizA}/branding/logo/${randomUUID()}` },
        { configuredAt: new Date().toISOString() },
        { docPrefix: "dc" },
        { docPrefix: "TOOLONG" },
        { docPrefix: null },
        { name: "   " },
        { name: null },
        { contactPhone: "abc" },
        { modesConfig: [1, 2] },
        { themePalette: "neon" },
        { modesConfig: { big: "x".repeat(9000) } },
      ]) {
        const res = await api().patch("/v1/business").set(authA()).send(body);
        expect({ body, status: res.status }).toEqual({ body, status: 400 });
      }
      const row = await prisma.business.findUniqueOrThrow({ where: { id: bizA } });
      expect(row.mode).toBe("candy");
      expect(row.logoUrl).toBeNull();
    });
  });

  describe("business logo (Cloudinary signed upload)", () => {
    const url = (publicId: string) => `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.png`;

    it("signs a public_id inside the active business' logo folder", async () => {
      const rid = randomUUID();
      const res = await api().post("/v1/business/logo-signature").set(authA()).set("Idempotency-Key", rid).send({}).expect(201);
      expect(res.body.publicId).toBe(`dulcecalle/${bizA}/branding/logo/${rid}`);
      expect(res.body.signature).toMatch(/^[0-9a-f]{40}$/);
      expect(JSON.stringify(res.body)).not.toContain("b1-test-secret");
    });

    it("staff cannot sign or set a logo (403)", async () => {
      const rid = randomUUID();
      await api().post("/v1/business/logo-signature").set(authStaff()).set("Idempotency-Key", rid).send({}).expect(403);
      const publicId = `dulcecalle/${bizA}/branding/logo/${rid}`;
      await api().put("/v1/business/logo").set(authStaff()).send({ requestId: rid, publicId, secureUrl: url(publicId) }).expect(403);
    });

    it("stores a logo whose public_id belongs to the active business", async () => {
      const rid = randomUUID();
      const publicId = `dulcecalle/${bizA}/branding/logo/${rid}`;
      const res = await api().put("/v1/business/logo").set(authA()).send({ requestId: rid, publicId, secureUrl: url(publicId) }).expect(200);
      expect(res.body.logoPublicId).toBe(publicId);
      expect(res.body.logoUrl).toBe(url(publicId));
    });

    it("rejects a logo public_id from another business; neither business changes", async () => {
      const beforeA = await prisma.business.findUniqueOrThrow({ where: { id: bizA } });
      const beforeB = await rowB();
      const rid = randomUUID();
      const foreign = `dulcecalle/${bizB}/branding/logo/${rid}`;
      await api().put("/v1/business/logo").set(authA()).send({ requestId: rid, publicId: foreign, secureUrl: url(foreign) }).expect(400);
      expect(await prisma.business.findUniqueOrThrow({ where: { id: bizA } })).toEqual(beforeA);
      expect(await rowB()).toEqual(beforeB);
    });

    it("rejects product-image ids, mismatched requestId, foreign cloud and URL/id mismatch", async () => {
      const rid = randomUUID();
      const own = `dulcecalle/${bizA}/branding/logo/${rid}`;
      const product = `dulcecalle/${bizA}/products/${randomUUID()}/${rid}`;
      for (const body of [
        { requestId: rid, publicId: product, secureUrl: url(product) },
        { requestId: randomUUID(), publicId: own, secureUrl: url(own) },
        { requestId: rid, publicId: own, secureUrl: `https://res.cloudinary.com/other-cloud/image/upload/v1/${own}.png` },
        { requestId: rid, publicId: own, secureUrl: url(`dulcecalle/${bizA}/branding/logo/${randomUUID()}`) },
        { requestId: rid, publicId: `../${own}`, secureUrl: url(own) },
        // OBS-2: the public_id may not hide in the query, the fragment or another business' asset.
        { requestId: rid, publicId: own, secureUrl: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/x.png?${own}` },
        { requestId: rid, publicId: own, secureUrl: `${url(own)}?x=1` },
        { requestId: rid, publicId: own, secureUrl: `${url(own)}#frag` },
        { requestId: rid, publicId: own, secureUrl: url(`dulcecalle/${bizB}/branding/logo/${randomUUID()}`) + `?${own}` },
        { requestId: rid, publicId: own, secureUrl: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/dulcecalle/${bizB}/branding/logo/${randomUUID()}.png` },
        { requestId: rid, publicId: own, secureUrl: `https://evil.example/${CLOUD}/image/upload/v1/${own}.png` },
        { requestId: rid, publicId: own, secureUrl: `https://res.cloudinary.com.evil.example/${CLOUD}/image/upload/v1/${own}.png` },
        { requestId: rid, publicId: own, secureUrl: `http://res.cloudinary.com/${CLOUD}/image/upload/v1/${own}.png` },
      ]) {
        const res = await api().put("/v1/business/logo").set(authA()).send(body);
        expect({ body, status: res.status }).toEqual({ body, status: 400 });
      }
    });

    it("BUG-3: a traversal that URL parsing would normalize back to our asset is rejected and nothing is stored", async () => {
      const before = await prisma.business.findUniqueOrThrow({ where: { id: bizA }, select: { logoUrl: true, logoPublicId: true } });
      const rid = randomUUID();
      const own = `dulcecalle/${bizA}/branding/logo/${rid}`;
      const base = `https://res.cloudinary.com/${CLOUD}/image/upload`;
      for (const secureUrl of [
        `${base}/v1/x/../${own}.png`,
        `${base}/v1/x/%2e%2e/${own}.png`,
        `${base}/v1/x/%2E%2E/${own}.png`,
        `${base}/v1/x/.%2E/${own}.png`,
        `${base}/v1/x\\..\\${own}.png`,
        `${base}\\v1\\${own}.png`,
        `${base}/v1/./${own}.png`,
        `https://RES.cloudinary.com/${CLOUD}/image/upload/v1/${own}.png`,
      ]) {
        const res = await api().put("/v1/business/logo").set(authA()).send({ requestId: rid, publicId: own, secureUrl });
        expect({ secureUrl, status: res.status }).toEqual({ secureUrl, status: 400 });
      }
      const after = await prisma.business.findUniqueOrThrow({ where: { id: bizA }, select: { logoUrl: true, logoPublicId: true } });
      expect(after).toEqual(before);
    });

    it("B's owner cannot read or change A's logo", async () => {
      const rid = randomUUID();
      const aPublicId = `dulcecalle/${bizA}/branding/logo/${rid}`;
      await api().put("/v1/business/logo").set(authB()).send({ requestId: rid, publicId: aPublicId, secureUrl: url(aPublicId) }).expect(400);
      await api().delete("/v1/business/logo").set({ Authorization: `Bearer ${tokenB}`, "X-Business-Id": bizA }).expect(403);
      const a = await prisma.business.findUniqueOrThrow({ where: { id: bizA } });
      expect(a.logoUrl).not.toBeNull();
    });

    it("replace/remove deletes the old logo in Cloudinary best-effort and succeeds even if destroy fails", async () => {
      const media = app.get(MediaService) as unknown as { fetchImpl: typeof fetch };
      const original = media.fetchImpl;
      const calls: string[] = [];
      let fail = false;
      media.fetchImpl = (async (_u: unknown, init?: { body?: URLSearchParams }) => {
        calls.push(String(init?.body?.get("public_id")));
        if (fail) throw new Error("cloudinary down");
        return new Response(JSON.stringify({ result: "ok" }), { status: 200 });
      }) as unknown as typeof fetch;
      try {
        const cur = await prisma.business.findUniqueOrThrow({ where: { id: bizA } });
        const old = cur.logoPublicId!;
        const rid = randomUUID();
        const publicId = `dulcecalle/${bizA}/branding/logo/${rid}`;
        const res = await api().put("/v1/business/logo").set(authA()).send({ requestId: rid, publicId, secureUrl: url(publicId) }).expect(200);
        expect(res.body.logoPublicId).toBe(publicId);
        expect(calls).toEqual([old]);
        fail = true;
        const rm = await api().delete("/v1/business/logo").set(authA()).expect(200);
        expect(rm.body.logoUrl).toBeNull();
        expect(calls).toEqual([old, publicId]);
        expect((await prisma.business.findUniqueOrThrow({ where: { id: bizA } })).logoPublicId).toBeNull();
      } finally {
        media.fetchImpl = original;
      }
    });

    it("owner clears the logo", async () => {
      const res = await api().delete("/v1/business/logo").set(authA()).expect(200);
      expect(res.body.logoUrl).toBeNull();
      expect(res.body.logoPublicId).toBeNull();
    });
  });

  describe("Cloudinary not configured (Render prod today)", () => {
    const KEYS = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;
    let saved: Record<string, string | undefined> = {};
    beforeAll(() => {
      saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
      for (const k of KEYS) delete process.env[k];
    });
    afterAll(() => {
      for (const k of KEYS) process.env[k] = saved[k];
    });

    it("logo signature and logo set answer 503 MEDIA_NOT_CONFIGURED; nothing is stored", async () => {
      const before = await prisma.business.findUniqueOrThrow({ where: { id: bizA } });
      const rid = randomUUID();
      const sig = await api().post("/v1/business/logo-signature").set(authA()).set("Idempotency-Key", rid).send({});
      expect(sig.status).toBe(503);
      expect(sig.body.error.code).toBe("MEDIA_NOT_CONFIGURED");
      const publicId = `dulcecalle/${bizA}/branding/logo/${rid}`;
      const put = await api().put("/v1/business/logo").set(authA()).send({ requestId: rid, publicId, secureUrl: `https://res.cloudinary.com/x/image/upload/${publicId}.png` });
      expect(put.status).toBe(503);
      expect(put.body.error.code).toBe("MEDIA_NOT_CONFIGURED");
      expect(await prisma.business.findUniqueOrThrow({ where: { id: bizA } })).toEqual(before);
    });

    it("GET reports logoUploadAvailable=false and PATCH of other fields keeps working", async () => {
      const g = await api().get("/v1/business").set(authA()).expect(200);
      expect(g.body.logoUploadAvailable).toBe(false);
      const p = await api().patch("/v1/business").set(authA()).send({ displayName: "Sin Cloudinary" }).expect(200);
      expect(p.body.displayName).toBe("Sin Cloudinary");
      await api().delete("/v1/business/logo").set(authA()).expect(200);
      await api().get("/v1/health/live").expect(200);
    });

    it("staff still gets 403 (role check before media config)", async () => {
      await api().post("/v1/business/logo-signature").set(authStaff()).set("Idempotency-Key", randomUUID()).send({}).expect(403);
    });
  });

  it("portal login returns the store branding (name + logo)", async () => {
    const url2 = () => `https://res.cloudinary.com/${CLOUD}/image/upload/v1/dulcecalle/${bizB}/branding/logo/x.png`;
    await prisma.business.update({ where: { id: bizB }, data: { displayName: "Boutique B", logoUrl: url2() } });
    const cust = await api().post("/v1/customers").set(authB()).set("Idempotency-Key", randomUUID()).send({ name: "Cliente Portal" }).expect(201);
    await api().post(`/v1/customers/${cust.body.id}/pin`).set(authB()).send({ pin: "135790" }).expect(201);
    const login = await api().post("/v1/customer-access/login").send({ code: cust.body.code, pin: "135790", businessId: bizB });
    expect([200, 201]).toContain(login.status);
    expect(login.body.business).toMatchObject({ id: bizB, name: "Boutique B", logoUrl: url2() });
  });
});
