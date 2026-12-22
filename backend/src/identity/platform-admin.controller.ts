import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../tenancy/business.decorator";
import type { AuthedUser } from "./auth.types";
import { SkipBusiness } from "../shared/http/decorators";
import { PlatformAdminGuard } from "./platform-admin.guard";
import { PlatformAdminService } from "./platform-admin.service";
import { IdentityService } from "./identity.service";
import { ChangePlatformAdminPasswordDto } from "./change-platform-admin-password.dto";
import { PatchPlatformBusinessDto, SuspendPlatformBusinessDto } from "./platform-admin.dto";

@Controller("admin")
@SkipBusiness()
@UseGuards(PlatformAdminGuard)
export class PlatformAdminController {
  constructor(
    private readonly admin: PlatformAdminService,
    private readonly identity: IdentityService,
  ) {}

  @Patch("password")
  changePassword(@CurrentUser() actor: AuthedUser, @Body() dto: ChangePlatformAdminPasswordDto) {
    return this.identity.changePlatformAdminPassword(actor.id, dto);
  }

  @Get("overview")
  overview() {
    return this.admin.overview();
  }

  @Get("businesses")
  businesses(
    @Query("q") q?: string,
    @Query("status") status?: string,
    @Query("mode") mode?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    return this.admin.listBusinesses({ q, status, mode, page, limit });
  }

  @Get("businesses/:id")
  business(@Param("id") id: string) {
    return this.admin.getBusiness(id);
  }

  @Patch("businesses/:id")
  updateBusiness(
    @CurrentUser() actor: AuthedUser,
    @Param("id") id: string,
    @Body() dto: PatchPlatformBusinessDto,
  ) {
    return this.admin.updateBusiness(id, actor.id, dto);
  }

  @Post("businesses/:id/suspend")
  suspendBusiness(
    @CurrentUser() actor: AuthedUser,
    @Param("id") id: string,
    @Body() dto: SuspendPlatformBusinessDto,
  ) {
    return this.admin.suspendBusiness(id, actor.id, dto.reason);
  }

  @Post("businesses/:id/reactivate")
  reactivateBusiness(@CurrentUser() actor: AuthedUser, @Param("id") id: string) {
    return this.admin.reactivateBusiness(id, actor.id);
  }

  @Get("audit-logs")
  auditLogs(@Query("limit") limit?: string) {
    return this.admin.auditLogs(limit);
  }
}
