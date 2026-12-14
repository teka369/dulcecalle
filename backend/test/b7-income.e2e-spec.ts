import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { execSync } from "child_process";
import { randomUUID } from "crypto";
import * as path from "path";
import * as bcrypt from "bcrypt";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { IdentityService } from "../src/identity/identity.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";

installBigIntJson();

/**
 * B7 — libreta de ingresos (ledger mode only). Integer COP, half-up per entry,
 * tax snapshot, corrections only by reversal (+ new entry), idempotent writes,
 * business isolation, CSV built on the server, separate from ventas/caja/fiado.
 */
describe("B7 libreta de ingresos", () => {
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
  const get = (b: Biz, url: string) => api().get(url).set(auth(b));
  const expectErr = (res: request.Response, status: number, code: string) =>
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status, code });

  async function newBiz(mode: "candy" | "fashion" | "ledger"): Promise<Biz> {
    seq += 1;
    const s = await app.get(IdentityService).register({ email: `b7-${seq}@test.co`, password: "password12", businessName: `B7 ${seq}` });
    await prisma.business.update({ where: { id: s.business.id }, data: { mode } });
    return { token: s.accessToken, biz: s.business.id };
  }

  async function staffOf(b: Biz): Promise<Biz> {
    const id = randomUUID();
    const email = `b7-staff-${id}@test.co`;
    await prisma.user.create({ data: { id, email, passwordHash: await bcrypt.hash("password12", 4) } });
    await prisma.businessMembership.create({ data: { id: randomUUID(), businessId: b.biz, userId: id, role: "staff" } });
    const sl = await api().post("/v1/auth/login").send({ email, password: "password12" });
    return { token: sl.body.accessToken, biz: b.biz };
  }

  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  const entry = (over: object = {}) => ({ category: "Servicios", method: "Efectivo", amount: 50_000, ...over });

  it("candy and fashion get 400 INGRESOS_NOT_AVAILABLE_FOR_MODE on every libreta route", async () => {
    for (const mode of ["candy", "fashion"] as const) {
      const b = await newBiz(mode);
      for (const url of ["/v1/income-entries", "/v1/income-entries/categories", "/v1/income-entries/export.csv", "/v1/income/stats", "/v1/tax-rates"]) {
        expectErr(await get(b, url), 400, "INGRESOS_NOT_AVAILABLE_FOR_MODE");
      }
      expectErr(await post(b, "/v1/income-entries", entry()), 400, "INGRESOS_NOT_AVAILABLE_FOR_MODE");
      expectErr(await post(b, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" }), 400, "INGRESOS_NOT_AVAILABLE_FOR_MODE");
      expect(await prisma.incomeEntry.count({ where: { businessId: b.biz } })).toBe(0);
    }
  });

  it("tax rates: none predefined; owner creates/renames/deactivates, staff only reads; no delete", async () => {
    const b = await newBiz("ledger");
    expect((await get(b, "/v1/tax-rates")).body).toEqual([]);
    const staff = await staffOf(b);
    expectErr(await post(staff, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" }), 403, "FORBIDDEN");
    const iva = await post(b, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" });
    expect(iva.status).toBe(201);
    expect(iva.body).toMatchObject({ name: "IVA", rateBp: 1900, mode: "included", active: true });
    expectErr(await post(b, "/v1/tax-rates", { name: "iva", rateBp: 500, mode: "added" }), 409, "CONFLICT");
    expect((await post(b, "/v1/tax-rates", { name: "X", rateBp: 0, mode: "added" })).status).toBe(400);
    expect((await post(b, "/v1/tax-rates", { name: "X", rateBp: 10_001, mode: "added" })).status).toBe(400);
    expect((await post(b, "/v1/tax-rates", { name: "X", rateBp: 100, mode: "otro" })).status).toBe(400);
    // rate/mode are not editable (whitelist rejects them)
    expect((await api().patch(`/v1/tax-rates/${iva.body.id}`).set(auth(b)).send({ rateBp: 500 })).status).toBe(400);
    expect((await get(staff, "/v1/tax-rates")).body).toHaveLength(1);
    expectErr(await api().patch(`/v1/tax-rates/${iva.body.id}`).set(auth(staff)).send({ active: false }), 403, "FORBIDDEN");
    const off = await api().patch(`/v1/tax-rates/${iva.body.id}`).set(auth(b)).send({ active: false });
    expect(off.body.active).toBe(false);
    expect((await api().delete(`/v1/tax-rates/${iva.body.id}`).set(auth(b))).status).toBe(404);
  });

  it("amounts: no tax (tax 0, net = gross), included, added, half-up per entry, multiple taxes", async () => {
    const b = await newBiz("ledger");
    const mk = async (name: string, rateBp: number, mode: string) => (await post(b, "/v1/tax-rates", { name, rateBp, mode })).body.id as string;
    const iva = await mk("IVA", 1900, "included");
    const inc = await mk("INC", 800, "included");
    const ivaAdd = await mk("IVA adicional", 1900, "added");
    const tasa = await mk("Tasa", 100, "added");
    const half = await mk("Mitad", 5000, "added");
    const cases: Array<[number, string[], [number, number, number], number[]]> = [
      [50_000, [], [50_000, 0, 50_000], []],
      [119_000, [iva], [119_000, 19_000, 100_000], [19_000]],
      [1_000, [iva], [1_000, 160, 840], [160]],
      [100_000, [ivaAdd], [119_000, 19_000, 100_000], [19_000]],
      [3, [half], [5, 2, 3], [2]],
      [127_000, [iva, inc], [127_000, 27_000, 100_000], [8_000, 19_000]],
      [119_000, [iva, tasa], [120_000, 20_000, 100_000], [1_000, 19_000]],
    ];
    for (const [amount, taxRateIds, [g, t, n], parts] of cases) {
      const r = await post(b, "/v1/income-entries", entry({ amount, taxRateIds }));
      expect(r.status).toBe(201);
      expect([r.body.grossCOP, r.body.taxCOP, r.body.netCOP]).toEqual([g, t, n]);
      expect(r.body.grossCOP).toBe(r.body.netCOP + r.body.taxCOP);
      // snapshot order: added first then included (mode asc), each by name
      expect(r.body.taxes.map((x: { taxCOP: number }) => x.taxCOP).sort((a: number, z: number) => a - z)).toEqual([...parts].sort((a, z) => a - z));
      const row = await prisma.incomeEntry.findUniqueOrThrow({ where: { id: r.body.id } });
      expect(typeof row.grossCOP).toBe("bigint");
    }
    // the snapshot survives renaming and deactivating the rate
    const one = await post(b, "/v1/income-entries", entry({ amount: 119_000, taxRateIds: [iva] }));
    await api().patch(`/v1/tax-rates/${iva}`).set(auth(b)).send({ name: "IVA viejo", active: false });
    const again = await get(b, `/v1/income-entries/${one.body.id}`);
    expect(again.body.taxes).toEqual([{ taxRateId: iva, name: "IVA", rateBp: 1900, mode: "included", taxCOP: 19_000 }]);
    // an inactive rate cannot be used
    expectErr(await post(b, "/v1/income-entries", entry({ taxRateIds: [iva] })), 400, "VALIDATION");
  });

  it("validation: positive integer COP, category and method required, no future date; number with docPrefix", async () => {
    const b = await newBiz("ledger");
    for (const bad of [{ amount: 0 }, { amount: 10.5 }, { amount: -5 }, { category: "" }, { category: "   " }, { method: "Fiado" }, { businessDate: "2026-02-30" }]) {
      expect((await post(b, "/v1/income-entries", entry(bad))).status).toBe(400);
    }
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    expectErr(await post(b, "/v1/income-entries", entry({ businessDate: future })), 400, "VALIDATION");
    const r = await post(b, "/v1/income-entries", entry({ category: "  Arreglos   ropa ", description: "  Pedido 22 " }));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ category: "Arreglos ropa", description: "Pedido 22", businessDate: today(), status: "vigente" });
    expect(r.body.number).toMatch(/^(DC|SG)-IN-0001$/);
    const past = await post(b, "/v1/income-entries", entry({ businessDate: "2026-01-15" }));
    expect(past.body.businessDate).toBe("2026-01-15");
    expect(past.body.number).toMatch(/^(DC|SG)-IN-0002$/);
  });

  it("idempotent: same key + same payload → same entry; same key + other payload → 422 IDEMPOTENCY_MISMATCH", async () => {
    const b = await newBiz("ledger");
    const key = randomUUID();
    const a = await post(b, "/v1/income-entries", entry({ amount: 70_000 }), key);
    const again = await post(b, "/v1/income-entries", entry({ amount: 70_000 }), key);
    expect(again.body.id).toBe(a.body.id);
    expectErr(await post(b, "/v1/income-entries", entry({ amount: 71_000 }), key), 422, "IDEMPOTENCY_MISMATCH");
    // concurrent sends of the same op → one entry
    const k2 = randomUUID();
    const [x, y] = await Promise.all([post(b, "/v1/income-entries", entry(), k2), post(b, "/v1/income-entries", entry(), k2)]);
    expect(x.body.id).toBe(y.body.id);
    expect(await prisma.incomeEntry.count({ where: { businessId: b.biz } })).toBe(2);
    // an offline replay is refused (online only)
    const off = await api().post("/v1/income-entries").set(auth(b)).set("Idempotency-Key", randomUUID()).set("X-Offline-Replay", "true").send(entry());
    expectErr(off, 409, "INCOME_ONLINE_ONLY");
  });

  it("reversal: negative twin booked on the day it is made (past days never change), never twice, never of a reversal; correction = reversal + new entry; nothing edited or deleted", async () => {
    const b = await newBiz("ledger");
    const iva = (await post(b, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" })).body.id;
    const orig = await post(b, "/v1/income-entries", entry({ amount: 119_000, taxRateIds: [iva], businessDate: "2026-12-01", category: "Ventas" }));
    const staff = await staffOf(b);
    expectErr(await post(staff, `/v1/income-entries/${orig.body.id}/reverse`, {}), 403, "FORBIDDEN");
    const key = randomUUID();
    const rev = await post(b, `/v1/income-entries/${orig.body.id}/reverse`, { reason: "Valor equivocado" }, key);
    expect(rev.status).toBe(201);
    expect(rev.body.reversal).toMatchObject({ grossCOP: -119_000, taxCOP: -19_000, netCOP: -100_000, businessDate: today(), status: "reverso", reversalOfId: orig.body.id, reason: "Valor equivocado" });
    expect(rev.body.reversal.taxes[0].taxCOP).toBe(-19_000);
    expect(rev.body.reversed.status).toBe("reversado");
    expect(rev.body.reversed.reversedBy.id).toBe(rev.body.reversal.id);
    expect(rev.body.replacement).toBeNull();
    // replay is the same; other payload under the same key is 422
    expect((await post(b, `/v1/income-entries/${orig.body.id}/reverse`, { reason: "Valor equivocado" }, key)).body.reversal.id).toBe(rev.body.reversal.id);
    expectErr(await post(b, `/v1/income-entries/${orig.body.id}/reverse`, { reason: "otro" }, key), 422, "IDEMPOTENCY_MISMATCH");
    expectErr(await post(b, `/v1/income-entries/${orig.body.id}/reverse`, {}), 409, "INCOME_ALREADY_REVERSED");
    expectErr(await post(b, `/v1/income-entries/${rev.body.reversal.id}/reverse`, {}), 409, "INCOME_ALREADY_REVERSED");

    // correction: reversal + new entry in one request
    const second = await post(b, "/v1/income-entries", entry({ amount: 20_000, businessDate: "2026-12-02" }));
    const fix = await post(b, `/v1/income-entries/${second.body.id}/reverse`, { reason: "Era Nequi", replacement: entry({ amount: 25_000, method: "Nequi" }) });
    expect(fix.status).toBe(201);
    expect(fix.body.replacement).toMatchObject({ grossCOP: 25_000, method: "Nequi", businessDate: today(), correctsId: second.body.id, status: "vigente" });
    expect(fix.body.reversed.correctedBy.id).toBe(fix.body.replacement.id);
    // concurrent reversals of the same entry → exactly one
    const third = await post(b, "/v1/income-entries", entry({ amount: 5_000 }));
    const rs = await Promise.all([1, 2, 3].map(() => post(b, `/v1/income-entries/${third.body.id}/reverse`, {})));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(2);

    // past days never change: 1–2 dic keep both originals (their reversals live on today)
    const past = await get(b, "/v1/income-entries?from=2026-12-01&to=2026-12-02");
    expect(past.body.totals).toEqual({ grossCOP: 139_000, taxCOP: 19_000, netCOP: 120_000, count: 2 });
    expect(past.body.entries).toHaveLength(2);
    // over the whole range the pairs add 0; «asientos» counts recorded entries, never reversals
    const list = await get(b, "/v1/income-entries?from=2026-12-01&to=" + today());
    expect(list.body.totals).toEqual({ grossCOP: 25_000, taxCOP: 0, netCOP: 25_000, count: 4 });
    expect(list.body.entries).toHaveLength(7);
    // no edit/delete routes
    expect((await api().patch(`/v1/income-entries/${orig.body.id}`).set(auth(b)).send({ amount: 1 })).status).toBe(404);
    expect((await api().delete(`/v1/income-entries/${orig.body.id}`).set(auth(b))).status).toBe(404);
    const stored = await prisma.incomeEntry.findUniqueOrThrow({ where: { id: orig.body.id } });
    expect(stored.grossCOP).toBe(119_000n);
  });

  it("isolation: another business never sees, reverses or uses this business's entries and rates", async () => {
    const a = await newBiz("ledger");
    const b = await newBiz("ledger");
    const rateA = (await post(a, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" })).body.id;
    const eA = await post(a, "/v1/income-entries", entry({ amount: 119_000, taxRateIds: [rateA], category: "Secreto" }));
    expectErr(await get(b, `/v1/income-entries/${eA.body.id}`), 404, "NOT_FOUND");
    expectErr(await post(b, `/v1/income-entries/${eA.body.id}/reverse`, {}), 404, "NOT_FOUND");
    expectErr(await post(b, "/v1/income-entries", entry({ taxRateIds: [rateA] })), 400, "VALIDATION");
    expectErr(await api().patch(`/v1/tax-rates/${rateA}`).set(auth(b)).send({ active: false }), 404, "NOT_FOUND");
    expect((await get(b, "/v1/income-entries")).body.entries).toEqual([]);
    expect((await get(b, "/v1/income-entries/categories")).body).toEqual([]);
    expect((await get(b, "/v1/tax-rates")).body).toEqual([]);
    expect((await get(b, "/v1/income/stats")).body.totals.grossCOP).toBe(0);
    const csv = await get(b, "/v1/income-entries/export.csv");
    expect(csv.text).not.toContain("Secreto");
    // a business header the user is not a member of is refused
    const foreign = await api().get("/v1/income-entries").set({ Authorization: `Bearer ${b.token}`, "X-Business-Id": a.biz });
    expect(foreign.status).toBe(403);
  });

  it("CSV: UTF-8 BOM, Spanish columns, ';' separated, integer amounts, filters applied, formula-safe", async () => {
    const b = await newBiz("ledger");
    const iva = (await post(b, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" })).body.id;
    await post(b, "/v1/income-entries", entry({ amount: 119_000, taxRateIds: [iva], businessDate: "2026-12-10", description: "=HYPERLINK(1)" }));
    await post(b, "/v1/income-entries", entry({ amount: 30_000, method: "Nequi", businessDate: "2026-12-11", description: "Pedido; con \"comillas\"" }));
    const res = await get(b, "/v1/income-entries/export.csv?from=2026-12-01&to=2026-12-31");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain('filename="ingresos-2026-12-01_2026-12-31.csv"');
    const text = Buffer.from(res.text, "utf8").toString("utf8");
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Número;Fecha;Categoría;Descripción;Medio;Bruto;Impuesto;Neto;Impuestos aplicados;Estado;Reverso de;Corrige a;Motivo");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(";2026-12-10;Servicios;'=HYPERLINK(1);Efectivo;119000;19000;100000;IVA 19 % incluido: 19000;Vigente;;;");
    expect(lines[2]).toContain(';"Pedido; con ""comillas""";Nequi;30000;0;30000;;Vigente');
    const nequi = await get(b, "/v1/income-entries/export.csv?method=Nequi");
    expect(nequi.text.trimEnd().split("\r\n")).toHaveLength(2);
    expect(nequi.text).not.toContain("HYPERLINK");
  });

  it("stats: totals, previous period, by day/category/method/tax/month; reversals subtract; ventas/caja untouched", async () => {
    const b = await newBiz("ledger");
    const iva = (await post(b, "/v1/tax-rates", { name: "IVA", rateBp: 1900, mode: "included" })).body.id;
    await post(b, "/v1/income-entries", entry({ amount: 119_000, taxRateIds: [iva], businessDate: "2026-11-05", category: "Servicios" }));
    await post(b, "/v1/income-entries", entry({ amount: 40_000, method: "Nequi", businessDate: "2026-11-06", category: "Arreglos" }));
    const bad = await post(b, "/v1/income-entries", entry({ amount: 999_000, method: "Transferencia", businessDate: "2026-11-06", category: "Arreglos" }));
    await post(b, `/v1/income-entries/${bad.body.id}/reverse`, {});
    await post(b, "/v1/income-entries", entry({ amount: 10_000, businessDate: "2026-10-20", category: "Servicios" }));
    const s = (await get(b, "/v1/income/stats?from=2026-11-01&to=2026-11-30")).body;
    // The reversed 999.000 stays on 6 nov (past days never change); its reversal is on today.
    expect(s.totals).toEqual({ grossCOP: 1_158_000, taxCOP: 19_000, netCOP: 1_139_000, count: 3 });
    expect(s.previous).toMatchObject({ from: "2026-10-02", to: "2026-10-31", totals: { grossCOP: 10_000, netCOP: 10_000, count: 1 } });
    expect(s.byDay).toHaveLength(30);
    expect(s.byDay.find((d: { date: string }) => d.date === "2026-11-05").netCOP).toBe(100_000);
    expect(s.byDay.find((d: { date: string }) => d.date === "2026-11-06").netCOP).toBe(1_039_000);
    expect(s.byCategory.map((c: { category: string; netCOP: number }) => [c.category, c.netCOP])).toEqual([["Arreglos", 1_039_000], ["Servicios", 100_000]]);
    expect(s.byMethod).toEqual([
      { method: "Efectivo", grossCOP: 119_000, taxCOP: 19_000, netCOP: 100_000 },
      { method: "Nequi", grossCOP: 40_000, taxCOP: 0, netCOP: 40_000 },
      { method: "Transferencia", grossCOP: 999_000, taxCOP: 0, netCOP: 999_000 },
    ]);
    expect(s.byTax).toEqual([{ taxRateId: iva, name: "IVA", rateBp: 1900, mode: "included", taxCOP: 19_000 }]);
    expect(s.byMonth.map((m: { month: string; netCOP: number }) => [m.month, m.netCOP])).toEqual([
      ["2026-06", 0], ["2026-07", 0], ["2026-08", 0], ["2026-09", 0], ["2026-10", 10_000], ["2026-11", 1_139_000],
    ]);
    expect(s.monthCumulative.month).toBe("2026-11");
    expect(s.monthCumulative.current[4]).toBe(100_000);
    expect(s.monthCumulative.current[29]).toBe(1_139_000);
    expect(s.monthCumulative.previous[30]).toBe(10_000);
    expect(s.hasTaxRates).toBe(true);
    expect((await get(b, "/v1/income/stats?from=2026-11-30&to=2026-11-01")).status).toBe(400);
    // ...and the reversal shows on its own date (today): −999.000, not an asiento.
    const t = (await get(b, "/v1/income/stats?from=" + today() + "&to=" + today())).body;
    expect(t.totals).toEqual({ grossCOP: -999_000, taxCOP: 0, netCOP: -999_000, count: 0 });
    const rev = (await get(b, "/v1/income-entries?from=" + today() + "&to=" + today())).body.entries[0];
    expect(rev).toMatchObject({ status: "reverso", reversalOf: { id: bad.body.id } });
    expect((await get(b, "/v1/income-entries/" + bad.body.id)).body.reversedBy.id).toBe(rev.id);
    // the libreta is not ventas, caja or fiado
    expect(await prisma.sale.count({ where: { businessId: b.biz } })).toBe(0);
    expect(await prisma.cashMove.count({ where: { businessId: b.biz } })).toBe(0);
  });
});
