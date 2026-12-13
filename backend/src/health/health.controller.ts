import { Controller, Get } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Public } from "../shared/http/decorators";

@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Readiness: touches the database (Render healthCheckPath). Unchanged. */
  @Public()
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { ok: true, db: "up" };
  }

  /**
   * B1: liveness only. Public, no JWT, no business header and NO database
   * access, so a keep-alive ping never wakes or loads the database.
   */
  @Public()
  @Get("live")
  live() {
    return { status: "ok" };
  }
}
