import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { config as loadEnv } from "dotenv";
import * as bcrypt from "bcrypt";
import { PrismaClient } from "@prisma/client";
import { AppModule } from "./app.module";
import { installBigIntJson } from "./shared/bigint";
import { HttpErrorFilter } from "./shared/http/http-error.filter";
import { requireJwtSecrets } from "./identity/jwt-secrets";
import { isPlatformAdminEmail } from "./identity/platform-admin";
import { configureHttp } from "./http-setup";

installBigIntJson();
loadEnv({ path: ".env" });

/**
 * Emergency, environment-gated, idempotent admin credential recovery.
 * Both variables must be set for this to run. Remove them from Render
 * immediately after the successful deploy; with neither set this is inert.
 */
async function runOneTimeAdminPasswordReset(): Promise<void> {
  const email = process.env.VENTIKA_ADMIN_RESET_EMAIL?.trim().toLowerCase();
  const password = process.env.VENTIKA_ADMIN_RESET_PASSWORD;

  if (!email && !password) return;
  if (!email || !password || password.length < 20) {
    throw new Error("Admin reset requires both reset variables and a password of at least 20 characters.");
  }
  if (!isPlatformAdminEmail(email)) {
    throw new Error("Admin reset refused: email is not in PLATFORM_ADMIN_EMAILS.");
  }

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { email } });
      if (!user) throw new Error("Admin reset refused: allowlisted user does not exist.");

      const alreadySet = await bcrypt.compare(password, user.passwordHash);
      if (!alreadySet) {
        const passwordHash = await bcrypt.hash(password, 12);
        await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      }
      await tx.authSession.updateMany({
        where: { subjectId: user.id, kind: "owner", revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    // Never print the email, password, or password hash to deployment logs.
    console.info("One-time platform admin credential recovery completed.");
  } finally {
    await prisma.$disconnect();
  }
}

async function bootstrap() {
  requireJwtSecrets();
  await runOneTimeAdminPasswordReset();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Trust Render's proxy hop (real client IP for rate limits) + explicit CORS list.
  configureHttp(app);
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

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, "0.0.0.0");
}

void bootstrap();
