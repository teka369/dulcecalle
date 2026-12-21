import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { CatalogService } from "./catalog.service";
import {
  CreateCustomerDto,
  CreateInitialDebtDto,
  CreatePreparationDto,
  CreateProductDto,
  CreateSupplierDto,
  PatchCustomerDto,
  PatchProductDto,
  PatchSupplierDto,
  SetCustomerPinDto,
  ShrinkDto,
  SurtirDto,
} from "./catalog.dto";
import { CurrentBusiness } from "../tenancy/business.decorator";
import { Roles, ModeFeature } from "../shared/http/decorators";
import type { BusinessContext } from "../identity/auth.types";
import { resolveIdempotencyKey } from "../shared/idempotency";
import { UuidParam, optionalUuidQuery } from "../shared/http/params";

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("products")
  listProducts(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.listProducts(ctx);
  }

  @Get("products/:id")
  getProduct(@CurrentBusiness() ctx: BusinessContext, @Param("id", UuidParam) id: string) {
    return this.catalog.getProduct(ctx, id);
  }

  @ModeFeature("inventory")
  @Get("products/:id/moves")
  listProductMoves(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
  ) {
    return this.catalog.listProductMoves(ctx, id, { limit, cursor });
  }

  @ModeFeature("inventory")
  @Post("products")
  createProduct(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: CreateProductDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.createProduct(
      ctx,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @ModeFeature("inventory")
  @Patch("products/:id")
  patchProduct(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: PatchProductDto,
  ) {
    return this.catalog.patchProduct(ctx, id, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("preparations")
  @Post("preparations")
  createPreparation(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: CreatePreparationDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.createPreparation(
      ctx,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @ModeFeature("inventory")
  @Get("preparations")
  listPreparations(
    @CurrentBusiness() ctx: BusinessContext,
    @Query("sourceId") sourceId?: string,
    @Query("targetId") targetId?: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
  ) {
    return this.catalog.listPreparations(
      ctx,
      {
        sourceId: optionalUuidQuery(sourceId, "sourceId"),
        targetId: optionalUuidQuery(targetId, "targetId"),
      },
      { limit, cursor },
    );
  }

  @Roles("owner")
  @ModeFeature("inventory")
  @Post("products/:id/archive")
  archiveProduct(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
  ) {
    return this.catalog.archiveProduct(ctx, id);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("inventory")
  @Post("products/:id/surtir")
  surtir(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: SurtirDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.surtir(
      ctx,
      id,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("inventory")
  @Post("products/:id/shrink")
  shrink(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: ShrinkDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.shrink(
      ctx,
      id,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @ModeFeature("customers")
  @Get("customers")
  listCustomers(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.listCustomers(ctx);
  }

  @ModeFeature("customers")
  @Get("customers/:id")
  getCustomer(@CurrentBusiness() ctx: BusinessContext, @Param("id", UuidParam) id: string) {
    return this.catalog.getCustomer(ctx, id);
  }

  @ModeFeature("customers")
  @Get("customers/:id/ledger")
  customerLedger(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
  ) {
    return this.catalog.customerLedger(ctx, id);
  }

  @ModeFeature("customers")
  @Post("customers")
  createCustomer(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: CreateCustomerDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.createCustomer(
      ctx,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @ModeFeature("customers")
  @Patch("customers/:id")
  patchCustomer(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: PatchCustomerDto,
  ) {
    return this.catalog.patchCustomer(ctx, id, dto);
  }

  @ModeFeature("customers")
  @Post("customers/:id/pin")
  setCustomerPin(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: SetCustomerPinDto,
  ) {
    return this.catalog.setCustomerPin(ctx, id, dto.pin);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ModeFeature("credit")
  @Post("customers/:id/initial-debts")
  recordInitialDebt(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: CreateInitialDebtDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.recordInitialDebt(
      ctx,
      id,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @Get("suppliers")
  listSuppliers(@CurrentBusiness() ctx: BusinessContext) {
    return this.catalog.listSuppliers(ctx);
  }

  @Get("suppliers/:id")
  getSupplier(@CurrentBusiness() ctx: BusinessContext, @Param("id", UuidParam) id: string) {
    return this.catalog.getSupplier(ctx, id);
  }

  @ModeFeature("inventory")
  @Get("suppliers/:id/surtidas")
  supplierSurtidas(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
  ) {
    return this.catalog.listSupplierSurtidas(ctx, id);
  }

  @ModeFeature("inventory")
  @Post("suppliers")
  createSupplier(
    @CurrentBusiness() ctx: BusinessContext,
    @Body() dto: CreateSupplierDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.createSupplier(
      ctx,
      dto,
      resolveIdempotencyKey(key, dto.requestId),
    );
  }

  @ModeFeature("inventory")
  @Patch("suppliers/:id")
  patchSupplier(
    @CurrentBusiness() ctx: BusinessContext,
    @Param("id", UuidParam) id: string,
    @Body() dto: PatchSupplierDto,
  ) {
    return this.catalog.patchSupplier(ctx, id, dto);
  }
}
