import { Body, Controller, Headers, Param, Patch, Post } from "@nestjs/common";
import { CurrentBusiness } from "../tenancy/business.decorator";
import { ModeFeature, Roles } from "../shared/http/decorators";
import type { BusinessContext } from "../identity/auth.types";
import { resolveIdempotencyKey } from "../shared/idempotency";
import { UuidParam } from "../shared/http/params";
import { VariantsService } from "./variants.service";
import { CreateVariantDto, DistributeVariantsDto, PatchVariantDto } from "./variants.dto";

/** B4 — sizes/colors (fashion only). Stock changes go through surtir/shrink with variantId. */
@Controller()
export class VariantsController {
  constructor(private readonly variants: VariantsService) {}

  @ModeFeature("variants")
  @Post("products/:id/variants")
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: CreateVariantDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.variants.create(ctx, id, dto, resolveIdempotencyKey(key, dto.requestId));
  }

  @ModeFeature("variants")
  @Post("products/:id/variants/distribute")
  distribute(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: DistributeVariantsDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.variants.distribute(ctx, id, dto, resolveIdempotencyKey(key, dto.requestId));
  }

  @ModeFeature("variants")
  @Patch("products/:id/variants/:variantId")
  patch(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Param("variantId", UuidParam) variantId: string,
    @Body() dto: PatchVariantDto,
  ) {
    return this.variants.patch(ctx, id, variantId, dto);
  }

  @Roles("owner")
  @ModeFeature("variants")
  @Post("products/:id/variants/:variantId/archive")
  archive(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Param("variantId", UuidParam) variantId: string,
  ) {
    return this.variants.archive(ctx, id, variantId);
  }
}
