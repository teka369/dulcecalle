import { Body, Controller, Get, Headers, Param, Post, Query } from "@nestjs/common";
import { CurrentBusiness } from "../tenancy/business.decorator";
import { ModeFeature } from "../shared/http/decorators";
import type { BusinessContext } from "../identity/auth.types";
import { resolveIdempotencyKey } from "../shared/idempotency";
import { UuidParam } from "../shared/http/params";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { LayawaysService } from "./layaways.service";
import {
  CancelLayawayDto,
  CreateLayawayDto,
  DeliverLayawayDto,
  LayawayPaymentDto,
  ListLayawaysQuery,
} from "./layaways.dto";

/** B5 — apartados never come from the offline queue. */
function onlineOnly(replay?: string) {
  if (replay != null && replay !== "") {
    throw new AppError(ERROR_CODES.LAYAWAY_ONLINE_ONLY, MESSAGES.layawayOnlineOnly);
  }
}

/** B5 — apartados (fashion only). Online only; every write is idempotent. */
@ModeFeature("layaways")
@Controller("layaways")
export class LayawaysController {
  constructor(private readonly layaways: LayawaysService) {}

  @Get()
  list(@CurrentBusiness() ctx: BusinessContext, @Query() q: ListLayawaysQuery) {
    return this.layaways.list(ctx, q.status ?? "all");
  }

  @Get(":id")
  get(@CurrentBusiness() ctx: BusinessContext, @Param("id", UuidParam) id: string) {
    return this.layaways.get(ctx, id);
  }

  @Post()
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: CreateLayawayDto,
    @Headers("idempotency-key") key?: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    return this.layaways.create(ctx, dto, resolveIdempotencyKey(key, dto.requestId));
  }

  @Post(":id/payments")
  pay(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: LayawayPaymentDto,
    @Headers("idempotency-key") key?: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    return this.layaways.pay(ctx, id, dto, resolveIdempotencyKey(key, dto.requestId));
  }

  @Post(":id/ready")
  ready(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    return this.layaways.ready(ctx, id);
  }

  @Post(":id/deliver")
  deliver(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: DeliverLayawayDto,
    @Headers("idempotency-key") key?: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    return this.layaways.deliver(ctx, id, resolveIdempotencyKey(key, dto.requestId));
  }

  @Post(":id/cancel")
  cancel(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: CancelLayawayDto,
    @Headers("idempotency-key") key?: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    return this.layaways.cancel(ctx, id, dto, resolveIdempotencyKey(key, dto.requestId));
  }
}
