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

describe("Fashion beta close (phases 2, 3, 4, 7 & 7.5)", () => {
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
  const post = (b: Biz, url: string, body: object) =>
    api().post(url).set(auth(b)).set("Idempotency-Key", randomUUID()).send(body);
  const patch = (b: Biz, url: string, body: object) =>
    api().patch(url).set(auth(b)).send(body);
  const get = (b: Biz, url: string) => api().get(url).set(auth(b));

  async function newBiz(mode: "candy" | "fashion"): Promise<Biz> {
    seq += 1;
    const s = await app.get(IdentityService).register({
      email: `beta-${seq}@test.co`,
      password: "password12",
      businessName: `Beta ${mode} ${seq}`,
    });
    await prisma.business.update({ where: { id: s.business.id }, data: { mode } });
    return { token: s.accessToken, biz: s.business.id };
  }

  it("Phase 2: fashion rejects combo creation/patch and POST /preparations; candy stays intact", async () => {
    const f = await newBiz("fashion");
    const c = await newBiz("candy");

    const badCombo = await post(f, "/v1/products", { name: "Lote", price: 0, kind: "combo" });
    expect(badCombo.status).toBe(400);
    expect(badCombo.body.error.code).toBe("PREPARATIONS_NOT_AVAILABLE_FOR_MODE");

    const std = await post(f, "/v1/products", { name: "Tenis", price: 120_000, stock: 0 });
    expect(std.status).toBe(201);
    const badPatch = await patch(f, `/v1/products/${std.body.id}`, { kind: "combo" });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe("PREPARATIONS_NOT_AVAILABLE_FOR_MODE");

    const badPrep = await post(f, "/v1/preparations", { sourceId: std.body.id, targetId: std.body.id, qty: 1 });
    expect(badPrep.status).toBe(400);
    expect(badPrep.body.error.code).toBe("PREPARATIONS_NOT_AVAILABLE_FOR_MODE");

    // GET /preparations stays readable for historical combos
    expect((await get(f, "/v1/preparations")).status).toBe(200);

    // candy still allows combos
    const candyCombo = await post(c, "/v1/products", { name: "Bolsa gomitas", price: 0, kind: "combo" });
    expect(candyCombo.status).toBe(201);
    expect(candyCombo.body.kind).toBe("combo");
  });

  it("Phase 3: gifted product stores note 'Me lo regalaron'", async () => {
    const f = await newBiz("fashion");
    const p = await post(f, "/v1/products", { name: "Blusa regalo", price: 45_000, stock: 2, avgCost: 0, gifted: true });
    expect(p.status).toBe(201);
    const moves = await get(f, `/v1/products/${p.body.id}/moves`);
    expect(moves.status).toBe(200);
    expect(moves.body[0].note).toBe("Me lo regalaron");
  });

  it("Phase 4: fashion rejects me_lo_comi, requires note on adjust, accepts adjust with note; candy keeps me_lo_comi", async () => {
    const f = await newBiz("fashion");
    const c = await newBiz("candy");

    const fp = await post(f, "/v1/products", { name: "Jean", price: 90_000, stock: 5, avgCost: 40_000 });
    expect(fp.status).toBe(201);

    const badEat = await post(f, `/v1/products/${fp.body.id}/shrink`, { qty: 1, reason: "me_lo_comi" });
    expect(badEat.status).toBe(400);

    const noNote = await post(f, `/v1/products/${fp.body.id}/shrink`, { qty: 1, reason: "adjust" });
    expect(noNote.status).toBe(400);

    const okAdj = await post(f, `/v1/products/${fp.body.id}/shrink`, { qty: 1, reason: "adjust", note: "Conteo físico" });
    expect(okAdj.status).toBe(201);
    expect(okAdj.body.reason).toBe("adjust");
    expect(okAdj.body.note).toBe("Conteo físico");

    const cp = await post(c, "/v1/products", { name: "Chicle", price: 500, stock: 5, avgCost: 200 });
    const okEat = await post(c, `/v1/products/${cp.body.id}/shrink`, { qty: 1, reason: "me_lo_comi" });
    expect(okEat.status).toBe(201);
  });

  it("Phase 7 & 7.5: category/description CRUD + public catalog lifecycle, reservation subtraction, isolation, and zero sensitive leakage", async () => {
    const f1 = await newBiz("fashion");
    const f2 = await newBiz("fashion");
    const candy = await newBiz("candy");

    // Candy cannot enable public catalog
    expect((await post(candy, "/v1/business/public-catalog/enable", {})).status).toBe(400);

    // Create products in f1 (one sellable with variants & description/category, one unsellable, one archived)
    const p1 = await post(f1, "/v1/products", {
      name: "Tenis Blanco",
      category: "Calzado",
      description: "Cuero liviano para uso diario",
      price: 150_000,
      stock: 0,
    });
    expect(p1.status).toBe(201);
    expect(p1.body.category).toBe("Calzado");
    expect(p1.body.description).toBe("Cuero liviano para uso diario");

    const patched = await patch(f1, `/v1/products/${p1.body.id}`, {
      category: "Tenis",
      description: "Suela liviana",
    });
    expect(patched.status).toBe(200);
    expect(patched.body.category).toBe("Tenis");
    expect(patched.body.description).toBe("Suela liviana");

    const v39 = await post(f1, `/v1/products/${p1.body.id}/variants`, { size: "39", color: "Blanco" });
    expect(v39.status).toBe(201);
    await post(f1, `/v1/products/${p1.body.id}/surtir`, {
      qty: 3,
      unitCost: 60_000,
      totalCost: 180_000,
      method: "Efectivo",
      variantId: v39.body.id,
    });

    // Reserve 1 unit via active layaway
    const cust = await post(f1, "/v1/customers", { name: "Cliente Prueba" });
    await post(f1, "/v1/cash/sessions", { openingFloat: 0 });
    const lay = await post(f1, "/v1/layaways", {
      customerName: "Cliente Prueba",
      customerId: cust.body.id,
      lines: [{ productId: p1.body.id, variantId: v39.body.id, qty: 1, unitPrice: 150_000 }],
      deposit: { amount: 20_000, method: "Efectivo" },
    });
    expect(lay.status).toBe(201);

    // Unsellable & archived products must not appear in public catalog
    await post(f1, "/v1/products", { name: "Bolsa empaque", price: 0, stock: 10, avgCost: 100, sellable: false });
    const pArch = await post(f1, "/v1/products", { name: "Viejo", price: 10_000, stock: 2, avgCost: 5000 });
    await post(f1, `/v1/products/${pArch.body.id}/archive`, {});

    // Product in f2 must not leak into f1 public catalog
    await post(f2, "/v1/products", { name: "Secreto F2", price: 99_000, stock: 4, avgCost: 30_000 });

    // Enable public catalog
    const enabled = await post(f1, "/v1/business/public-catalog/enable", {});
    expect(enabled.status).toBe(201);
    expect(enabled.body.enabled).toBe(true);
    const token1: string = enabled.body.token;
    expect(token1.length).toBeGreaterThanOrEqual(24);

    // GET /v1/business MUST NEVER expose publicCatalogToken
    const bizRes = await get(f1, "/v1/business");
    expect(bizRes.status).toBe(200);
    expect(bizRes.body.publicCatalogToken).toBeUndefined();
    expect(JSON.stringify(bizRes.body)).not.toContain(token1);

    // Public read without auth
    const pub = await api().get(`/v1/public/catalog/${token1}`);
    expect(pub.status).toBe(200);
    expect(pub.headers["x-robots-tag"]).toBe("noindex");
    expect(pub.body.products).toHaveLength(1);
    const item = pub.body.products[0];
    expect(item.name).toBe("Tenis Blanco");
    expect(item.category).toBe("Tenis");
    expect(item.description).toBe("Suela liviana");
    expect(item.available).toBe(2); // 3 - 1 reserved
    expect(item.variants).toEqual([{ size: "39", color: "Blanco", available: 2 }]);

    // Zero sensitive fields leaked
    const serialized = JSON.stringify(pub.body);
    expect(serialized).not.toContain("avgCost");
    expect(serialized).not.toContain("60000");
    expect(serialized).not.toContain("reserved");
    expect(serialized).not.toContain("lowStockAt");
    expect(serialized).not.toContain("Cliente Prueba");
    expect(serialized).not.toContain("Secreto F2");
    expect(serialized).not.toContain("Bolsa empaque");
    expect(serialized).not.toContain("Viejo");
    expect(item.stock).toBeUndefined();
    expect(item.variants[0].id).toBeUndefined();

    // Disable -> 410
    const dis = await post(f1, "/v1/business/public-catalog/disable", {});
    expect(dis.status).toBe(201);
    expect(dis.body.enabled).toBe(false);
    expect((await api().get(`/v1/public/catalog/${token1}`)).status).toBe(410);

    // Re-enable -> same token works again
    const re = await post(f1, "/v1/business/public-catalog/enable", {});
    expect(re.body.token).toBe(token1);
    expect((await api().get(`/v1/public/catalog/${token1}`)).status).toBe(200);

    // Rotate -> old token returns 404, new token returns 200
    const rot = await post(f1, "/v1/business/public-catalog/rotate", {});
    expect(rot.status).toBe(201);
    expect(rot.body.token).not.toBe(token1);
    expect((await api().get(`/v1/public/catalog/${token1}`)).status).toBe(404);
    expect((await api().get(`/v1/public/catalog/${rot.body.token}`)).status).toBe(200);
  });
});
