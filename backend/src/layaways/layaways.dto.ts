import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { MAX_COP_AMOUNT, MAX_COP_MESSAGE } from "../shared/money";
import { PAY_METHODS, type PayMethod } from "../shared/pay-methods";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class LayawayLineDto {
  @IsUUID()
  productId!: string;

  /** Required when the product has sizes/colors (as in a sale). */
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsInt()
  @Min(1)
  qty!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  unitPrice?: number;
}

export class LayawayMoneyDto {
  @IsInt()
  @Min(1)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  amount!: number;

  @IsIn(PAY_METHODS)
  method!: PayMethod;
}

export class CreateLayawayDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;

  @IsString()
  @MaxLength(80)
  customerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  /** Optional link to a Cliente; an apartado is never a debt. */
  @IsOptional()
  @IsUUID()
  customerId?: string;

  /** Optional fecha límite (no penalty). */
  @IsOptional()
  @Matches(DATE_RE)
  dueDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LayawayLineDto)
  lines!: LayawayLineDto[];

  /** Abono inicial (> 0, ≤ total). */
  @ValidateNested()
  @Type(() => LayawayMoneyDto)
  deposit!: LayawayMoneyDto;
}

export class LayawayPaymentDto extends LayawayMoneyDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class DeliverLayawayDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CancelLayawayDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;

  /** Explicit refund, 0..paid (0 is allowed and recorded). */
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  refundAmount!: number;

  /** Required when refundAmount > 0. */
  @IsOptional()
  @IsIn(PAY_METHODS)
  refundMethod?: PayMethod;

  /** Required when something is retained (paid − refund > 0). */
  @IsOptional()
  @IsString()
  @MaxLength(280)
  retainReason?: string;
}

export class ListLayawaysQuery {
  @IsOptional()
  @IsIn(["activo", "listo", "entregado", "cancelado", "all"])
  status?: "activo" | "listo" | "entregado" | "cancelado" | "all";
}
