import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  Max,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { MAX_COP_AMOUNT, MAX_COP_MESSAGE } from "../shared/money";
import { PAY_METHODS, type PayMethod } from "../shared/pay-methods";

export class CreateProductDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ValidateIf((_, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(240)
  description?: string | null;

  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  price!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  avgCost?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockAt?: number;

  @IsOptional()
  @IsBoolean()
  gifted?: boolean;

  @IsOptional()
  @IsBoolean()
  sellable?: boolean;

  /** TICKET-A: combo forces sellable=false. Missing = standard. */
  @IsOptional()
  @IsEnum(["standard", "combo"])
  kind?: "standard" | "combo";

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class PatchProductDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ValidateIf((_, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(240)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockAt?: number;

  /** Detected so we can return STOCK_VIA_MOVES instead of a generic 400. */
  @IsOptional()
  stock?: unknown;

  @IsOptional()
  avgCost?: unknown;

  @IsOptional()
  @IsBoolean()
  sellable?: boolean;

  /** Changing kind is refused (409 KIND_LOCKED) once there is stock or any move. */
  @IsOptional()
  @IsEnum(["standard", "combo"])
  kind?: "standard" | "combo";
}

export class CreateCustomerDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}


export class CreateCustomerPaymentDto {
  @IsInt()
  @Min(1)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  amount!: number;

  @IsEnum(PAY_METHODS)
  method!: PayMethod;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class SetCustomerPinDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: "El PIN debe tener 6 dígitos." })
  pin!: string;
}

export class PatchCustomerDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  /** Detected so we can reject hand-edited debt. */
  @IsOptional()
  debt?: unknown;
}

export class CreateInitialDebtDto {
  @IsInt()
  @Min(1)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  amount!: number;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class SurtirDto {
  @IsInt()
  @Min(1)
  qty!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  unitCost!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  totalCost!: number;

  @IsEnum(PAY_METHODS)
  method!: PayMethod;

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;

  /** B4: required when the product has sizes/colors. */
  @IsOptional()
  @IsUUID()
  variantId?: string;
}

export class ShrinkDto {
  @IsInt()
  @Min(1)
  qty!: number;

  @IsEnum(["me_lo_comi", "regalar", "perdido", "adjust"])
  reason!: "me_lo_comi" | "regalar" | "perdido" | "adjust";

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;

  /** B4: required when the product has sizes/colors. */
  @IsOptional()
  @IsUUID()
  variantId?: string;
}

export class CreateSupplierDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class PatchSupplierDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreatePreparationDto {
  @IsUUID()
  sourceId!: string;

  @IsUUID()
  targetId!: string;

  @IsInt()
  @Min(1)
  qty!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  unitCost?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}
