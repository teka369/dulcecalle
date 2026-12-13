import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from "class-validator";
import { MAX_COP_AMOUNT, MAX_COP_MESSAGE } from "../shared/money";

/** B4 — a size/color of a product. At least one of size/color. */
export class CreateVariantDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  size?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sku?: string;

  /** Opening units of this variant (an «inicial» stock move, no cash). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  stock?: number;

  /** Unit cost of the opening units; defaults to the product's average cost. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  unitCost?: number;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

/** B4 — rename size/color/SKU. Stock only changes through moves. */
export class PatchVariantDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  size?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  color?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sku?: string | null;
}

export class DistributeVariantDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  size?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sku?: string;

  @IsInt()
  @Min(0)
  @Max(100000)
  stock!: number;
}

/** B4 — first variants of a product that already has stock: its units are spread across them (sum must match exactly). */
export class DistributeVariantsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => DistributeVariantDto)
  variants!: DistributeVariantDto[];

  @IsOptional()
  @IsUUID()
  requestId?: string;
}
