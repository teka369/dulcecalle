import { Body, Controller, Delete, Get, Headers, Patch, Post, Put } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { BusinessConfigService } from "./business-config.service";
import { PatchBusinessDto, SetLogoDto, SignLogoDto } from "./business-config.dto";
import { CurrentBusiness } from "../tenancy/business.decorator";
import { Roles } from "../shared/http/decorators";
import { resolveIdempotencyKey } from "../shared/idempotency";
import type { BusinessContext } from "../identity/auth.types";

/**
 * B1: GET/PATCH /v1/business for the active business. Every route runs
 * behind BusinessGuard (membership of X-Business-Id); writes are owner-only.
 */
@Controller("business")
export class BusinessConfigController {
  constructor(private readonly config: BusinessConfigService) {}

  @Get()
  get(@CurrentBusiness() ctx: BusinessContext) {
    return this.config.get(ctx);
  }

  @Roles("owner")
  @Patch()
  patch(@CurrentBusiness() ctx: BusinessContext, @Body() dto: PatchBusinessDto) {
    return this.config.patch(ctx, dto);
  }

  @Roles("owner")
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post("logo-signature")
  signLogo(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: SignLogoDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.config.signLogo(ctx, resolveIdempotencyKey(key, dto.requestId));
  }

  @Roles("owner")
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Put("logo")
  setLogo(@CurrentBusiness() ctx: BusinessContext, @Body() dto: SetLogoDto) {
    return this.config.setLogo(ctx, dto);
  }

  @Roles("owner")
  @Delete("logo")
  clearLogo(@CurrentBusiness() ctx: BusinessContext) {
    return this.config.clearLogo(ctx);
  }
}
