import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { MediaService } from "./media.service";
import {
  PatchProductImageDto,
  RegisterProductImageDto,
  ReorderProductImagesDto,
  SignUploadDto,
} from "./media.dto";
import { CurrentBusiness } from "../tenancy/business.decorator";
import type { BusinessContext } from "../identity/auth.types";
import { resolveIdempotencyKey } from "../shared/idempotency";
import { UuidParam } from "../shared/http/params";
import { ModeFeature } from "../shared/http/decorators";

@Controller()
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("inventory")
  @Post("products/:id/image-signature")
  signUpload(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: SignUploadDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.media.signUpload(
      ctx,
      id,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("inventory")
  @Post("products/:id/images")
  registerImage(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: RegisterProductImageDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.media.registerImage(
      ctx,
      id,
      { ...dto, requestId: resolveIdempotencyKey(key, dto.requestId) },
    );
  }

  @Get("products/:id/images")
  listImages(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
  ) {
    return this.media.listImages(ctx, id);
  }

  @ModeFeature("inventory")
  @Patch("products/:id/images/reorder")
  reorderImages(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: ReorderProductImagesDto,
  ) {
    return this.media.reorderImages(ctx, id, dto.imageIds);
  }

  @ModeFeature("inventory")
  @Patch("products/:id/images/:imageId")
  patchImage(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Param("imageId", UuidParam) imageId: string,
    @Body() dto: PatchProductImageDto,
  ) {
    return this.media.patchImage(ctx, id, imageId, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("inventory")
  @Delete("products/:id/images/:imageId")
  removeImage(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Param("imageId", UuidParam) imageId: string,
  ) {
    return this.media.removeImage(ctx, id, imageId);
  }
}
