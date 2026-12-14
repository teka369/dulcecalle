import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { CurrentBusiness } from "../tenancy/business.decorator";
import { ModeFeature, Roles } from "../shared/http/decorators";
import type { BusinessContext } from "../identity/auth.types";
import { resolveIdempotencyKey } from "../shared/idempotency";
import { UuidParam } from "../shared/http/params";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { IncomeService } from "./income.service";
import {
  CreateIncomeEntryDto,
  CreateTaxRateDto,
  IncomeFilterQuery,
  IncomeStatsQuery,
  ReverseIncomeEntryDto,
  UpdateTaxRateDto,
} from "./income.dto";

/** B7 — the libreta is online only (no offline queue). */
function onlineOnly(replay?: string) {
  if (replay != null && replay !== "") throw new AppError(ERROR_CODES.INCOME_ONLINE_ONLY, MESSAGES.incomeOnlineOnly);
}

/** B7 — libreta de ingresos (ledger mode only). Every write is idempotent; nothing is edited or deleted. */
@ModeFeature("ingresos")
@Controller("income-entries")
export class IncomeEntriesController {
  constructor(private readonly income: IncomeService) {}

  @Get()
  list(@CurrentBusiness() ctx: BusinessContext, @Query() q: IncomeFilterQuery) {
    return this.income.list(ctx, q);
  }

  @Get("categories")
  categories(@CurrentBusiness() ctx: BusinessContext) {
    return this.income.categories(ctx);
  }

  /** CSV of the current filter, built here (business guard + mode guard apply). */
  @Get("export.csv")
  async csv(@CurrentBusiness() ctx: BusinessContext, @Query() q: IncomeFilterQuery, @Res({ passthrough: true }) res: Response) {
    const out = await this.income.csv(ctx, q);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="' + out.filename + '"');
    res.setHeader("Cache-Control", "no-store");
    return out.body;
  }

  @Get(":id")
  get(@CurrentBusiness() ctx: BusinessContext, @Param("id", UuidParam) id: string) {
    return this.income.get(ctx, id);
  }

  @Post()
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: CreateIncomeEntryDto,
    @Headers("idempotency-key") key?: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    const { requestId, ...input } = dto;
    return this.income.create(ctx, input, resolveIdempotencyKey(key, requestId));
  }

  /** Reversal (and, with `replacement`, the corrected entry) — owner only, like other reversals. */
  @Roles("owner")
  @Post(":id/reverse")
  reverse(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: ReverseIncomeEntryDto,
    @Headers("idempotency-key") key?: string,
    @Headers("x-offline-replay") replay?: string,
  ) {
    onlineOnly(replay);
    return this.income.reverse(ctx, id, dto, resolveIdempotencyKey(key, dto.requestId));
  }
}

@ModeFeature("ingresos")
@Controller("income")
export class IncomeStatsController {
  constructor(private readonly income: IncomeService) {}

  @Get("stats")
  stats(@CurrentBusiness() ctx: BusinessContext, @Query() q: IncomeStatsQuery) {
    return this.income.stats(ctx, q);
  }
}

/** B7 — tax rates: none predefined; the owner configures them. Never deleted (deactivate). */
@ModeFeature("ingresos")
@Controller("tax-rates")
export class TaxRatesController {
  constructor(private readonly income: IncomeService) {}

  @Get()
  list(@CurrentBusiness() ctx: BusinessContext) {
    return this.income.listTaxRates(ctx);
  }

  @Roles("owner")
  @Post()
  create(@CurrentBusiness() ctx: BusinessContext, @Body() dto: CreateTaxRateDto) {
    return this.income.createTaxRate(ctx, dto);
  }

  @Roles("owner")
  @Patch(":id")
  update(@CurrentBusiness() ctx: BusinessContext, @Param("id", UuidParam) id: string, @Body() dto: UpdateTaxRateDto) {
    return this.income.updateTaxRate(ctx, id, dto);
  }
}
