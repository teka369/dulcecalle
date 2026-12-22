import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const CONFIRMATION = "DELETE_ALL_VENTIKA_STORE_DATA";
const execute = process.argv.includes("--execute");

function adminEmails(): string[] {
  return [...new Set(
    (process.env.PLATFORM_ADMIN_EMAILS ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )];
}

function databaseTarget(): string {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) throw new Error("Refusing reset: DATABASE_URL must identify the target PostgreSQL database.");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Refusing reset: DATABASE_URL is not a valid PostgreSQL URL.");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("Refusing reset: DATABASE_URL must use postgres:// or postgresql://.");
  }

  const host = url.hostname.toLowerCase();
  const port = url.port || "5432";
  const database = decodeURIComponent(url.pathname.startsWith("/") ? url.pathname.slice(1) : url.pathname);
  if (!host || !database) {
    throw new Error("Refusing reset: DATABASE_URL must include both a host and database name.");
  }

  // Excludes credentials and query parameters by design.
  return `${host}:${port}/${database}`;
}

async function main() {
  const target = databaseTarget();
  console.log(`Database destination: ${target}`);
  if (execute) {
    const expectedTarget = (process.env.VENTIKA_DATA_RESET_TARGET ?? "").trim();
    if (!expectedTarget) {
      throw new Error(`Refusing reset: review the destination above, then set VENTIKA_DATA_RESET_TARGET="${target}" exactly before --execute.`);
    }
    if (expectedTarget !== target) {
      throw new Error(`Refusing reset: VENTIKA_DATA_RESET_TARGET does not match DATABASE_URL. Expected "${target}", received "${expectedTarget}".`);
    }
    console.log("Database destination confirmed.");
  }

  const admins = adminEmails();
  if (admins.length === 0) {
    throw new Error("Refusing reset: PLATFORM_ADMIN_EMAILS is empty. Preserve a platform administrator first.");
  }
  if (execute && process.env.VENTIKA_DATA_RESET_CONFIRM !== CONFIRMATION) {
    throw new Error("Refusing reset: explicit VENTIKA_DATA_RESET_CONFIRM is required.");
  }

  const preservedAdmins = await prisma.user.findMany({
    where: { email: { in: admins } },
    select: { id: true, email: true },
    orderBy: { email: "asc" },
  });
  if (preservedAdmins.length === 0) {
    throw new Error("Refusing reset: none of PLATFORM_ADMIN_EMAILS exists in users. Create/login the admin before wiping stores.");
  }

  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN ('_prisma_migrations', 'users')
    ORDER BY tablename
  `;

  console.log(execute ? "VENTIKA DATA RESET — EXECUTION MODE" : "VENTIKA DATA RESET — DRY RUN");
  console.log("The PostgreSQL schema, enum types, users allowlisted as platform admins and Prisma migration history are preserved.");
  console.log("Preserved platform administrators:", preservedAdmins.map((admin) => admin.email).join(", "));
  console.log("The users table will retain only those allowlisted administrator accounts.");
  console.log("");

  for (const { tablename } of tables) {
    const safeName = tablename.replaceAll('"', '""');
    const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT COUNT(*)::bigint AS count FROM "public"."${safeName}"`,
    );
    console.log(`public.${tablename}: ${String(rows[0]?.count ?? 0)} rows`);
  }

  if (!execute) {
    console.log("");
    console.log("Nothing was deleted. Review the displayed host/database and table counts before deciding whether to execute.");
    console.log("To execute, rerun with --execute, VENTIKA_DATA_RESET_TARGET set to the exact destination above, and VENTIKA_DATA_RESET_CONFIRM=DELETE_ALL_VENTIKA_STORE_DATA.");
    return;
  }

  await prisma.$transaction(async (tx) => {
    const names = tables.map(({ tablename }) => {
      const safeName = tablename.replaceAll('"', '""');
      return `"public"."${safeName}"`;
    });
    if (names.length === 0) {
      throw new Error("Refusing reset: no public application tables were found.");
    }
    await tx.$executeRawUnsafe(`TRUNCATE TABLE ${names.join(", ")} RESTART IDENTITY CASCADE`);
    await tx.user.deleteMany({ where: { email: { notIn: admins } } });
  });

  const remaining = await prisma.user.findMany({
    where: { email: { in: admins } },
    select: { email: true },
    orderBy: { email: "asc" },
  });
  console.log("");
  console.log("Reset completed. Store records, registrations, products, customers, sales, cash, payments, sessions and operational audit rows were removed.");
  console.log("Preserved administrator accounts:", remaining.map((admin) => admin.email).join(", "));
  console.log("All refresh sessions were cleared; existing access JWTs expire within their normal 15-minute lifetime.");
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
