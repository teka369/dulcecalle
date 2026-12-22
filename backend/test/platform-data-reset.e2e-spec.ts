import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { execFileSync } from "child_process";
import * as path from "path";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { installBigIntJson } from "../src/shared/bigint";
import { HttpErrorFilter } from "../src/shared/http/http-error.filter";
import { startLocalPostgres, type PgHandle } from "./pg-harness";
import { seedOwner } from "./seed-owner";

installBigIntJson();

describe("platform data reset guard", () => {
  let app: INestApplication;
  let pg: PgHandle | null = null;
  let prisma: PrismaService;

  beforeAll(async () => {
    pg = await startLocalPostgres();
    process.env.DATABASE_URL = pg.url;
    process.env.PLATFORM_ADMIN_EMAILS = "reset-admin@test.co";
    process.env.JWT_SECRET = "test-access-secret";
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    execFileSync("npx", ["prisma", "migrate", "deploy"], {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env },
      stdio: "inherit",
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("v1");
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    prisma = app.get(PrismaService);
    await seedOwner(app, "reset-admin@test.co", "Ventika Admin");
    await seedOwner(app, "ordinary-owner@test.co", "Tienda que se debe vaciar");
    await prisma.platformAuditLog.create({
      data: {
        id: "00000000-0000-4000-8000-000000000099",
        actorUserId: (await prisma.user.findUniqueOrThrow({ where: { email: "reset-admin@test.co" } })).id,
        action: "test.seed",
        entityType: "test",
        entityId: "seed",
      },
    });
  }, 180000);

  afterAll(async () => {
    await app?.close();
    pg?.stop();
    delete process.env.PLATFORM_ADMIN_EMAILS;
  });

  it("dry-runs first, then clears rows while preserving schema, migrations and allowlisted admins", async () => {
    const cwd = path.join(__dirname, "..");
    const targetUrl = new URL(pg!.url);
    const database = decodeURIComponent(targetUrl.pathname.startsWith("/") ? targetUrl.pathname.slice(1) : targetUrl.pathname);
    const target = `${targetUrl.hostname.toLowerCase()}:${targetUrl.port || "5432"}/${database}`;
    const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: pg!.url, PLATFORM_ADMIN_EMAILS: "reset-admin@test.co" };
    const dryRun = execFileSync("npx", ["tsx", "scripts/reset-platform-data.ts"], {
      cwd,
      env,
      encoding: "utf8",
    });
    expect(dryRun).toContain("DRY RUN");
    expect(dryRun).toContain(`Database destination: ${target}`);
    expect(dryRun).toContain("Nothing was deleted");
    expect(await prisma.business.count()).toBe(2);
    expect(await prisma.user.count()).toBe(2);

    const confirmedEnv = { ...env, VENTIKA_DATA_RESET_CONFIRM: "DELETE_ALL_VENTIKA_STORE_DATA" };
    const missingTargetEnv: NodeJS.ProcessEnv = { ...confirmedEnv };
    delete missingTargetEnv.VENTIKA_DATA_RESET_TARGET;
    let missingTargetError = "";
    try {
      execFileSync("npx", ["tsx", "scripts/reset-platform-data.ts", "--execute"], {
        cwd,
        env: missingTargetEnv,
        encoding: "utf8",
      });
    } catch (error) {
      missingTargetError = String((error as { stderr?: unknown }).stderr ?? error);
    }
    expect(missingTargetError).toContain("VENTIKA_DATA_RESET_TARGET");
    expect(await prisma.business.count()).toBe(2);

    const mismatchedTargetEnv = { ...confirmedEnv, VENTIKA_DATA_RESET_TARGET: "wrong-host:5432/wrong-db" };
    let mismatchedTargetError = "";
    try {
      execFileSync("npx", ["tsx", "scripts/reset-platform-data.ts", "--execute"], {
        cwd,
        env: mismatchedTargetEnv,
        encoding: "utf8",
      });
    } catch (error) {
      mismatchedTargetError = String((error as { stderr?: unknown }).stderr ?? error);
    }
    expect(mismatchedTargetError).toContain("does not match DATABASE_URL");
    expect(await prisma.business.count()).toBe(2);

    const targetConfirmedEnv = { ...confirmedEnv, VENTIKA_DATA_RESET_TARGET: target };
    const result = execFileSync("npx", ["tsx", "scripts/reset-platform-data.ts", "--execute"], {
      cwd,
      env: targetConfirmedEnv,
      encoding: "utf8",
    });
    expect(result).toContain("Database destination confirmed.");
    expect(result).toContain("Reset completed");
    expect(await prisma.business.count()).toBe(0);
    expect(await prisma.businessMembership.count()).toBe(0);
    expect(await prisma.registrationRequest.count()).toBe(0);
    expect(await prisma.platformAuditLog.count()).toBe(0);
    expect(await prisma.user.findMany({ select: { email: true } })).toEqual([{ email: "reset-admin@test.co" }]);
    const migrationRows = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM "_prisma_migrations"`;
    const businessRows = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM "businesses"`;
    expect(migrationRows[0]?.count ?? 0n).toBeGreaterThan(0n);
    expect(businessRows[0]?.count ?? 0n).toBe(0n);
  });
});
