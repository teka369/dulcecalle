import { Controller, Get, Param, Post, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { PublicCatalogService } from "./public-catalog.service";
import { CurrentBusiness } from "../tenancy/business.decorator";
import { ModeFeature, Public, Roles, SkipBusiness } from "../shared/http/decorators";
import type { BusinessContext } from "../identity/auth.types";

@Controller("business/public-catalog")
export class BusinessPublicCatalogController {
  constructor(private readonly catalog: PublicCatalogService) {}

  @ModeFeature("variants")
  @Get()
  getStatus(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.getStatus(ctx);
  }

  @Roles("owner")
  @ModeFeature("variants")
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post("enable")
  enable(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.enable(ctx);
  }

  @Roles("owner")
  @ModeFeature("variants")
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post("rotate")
  rotate(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.rotate(ctx);
  }

  @Roles("owner")
  @ModeFeature("variants")
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post("disable")
  disable(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.disable(ctx);
  }
}

@Controller("public/catalog")
export class PublicCatalogController {
  constructor(private readonly catalog: PublicCatalogService) {}

  @Public()
  @SkipBusiness()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get(":token")
  async getCatalog(
    @Param("token") token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader("Cache-Control", "private, max-age=30");
    res.setHeader("X-Robots-Tag", "noindex");
    return this.catalog.getPublicCatalog(token);
  }
}
