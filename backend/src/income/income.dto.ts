import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { MAX_COP_AMOUNT, MAX_COP_MESSAGE } from "../shared/money";
import { PAY_METHODS, type PayMethod } from "../shared/pay-methods";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** B7 — one asiento. `amount` is what the user typed (gross if taxes are included, net if added). */
export class IncomeEntryInputDto {
  @IsOptional()
  @Matches(DATE_RE, { message: "La fecha tiene que ser AAAA-MM-DD." })
  businessDate?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  category!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  @IsIn(PAY_METHODS)
  method!: PayMethod;

  @IsInt()
  @Min(1)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  amount!: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID("all", { each: true })
  taxRateIds?: string[];
}

export class CreateIncomeEntryDto extends IncomeEntryInputDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

/** Reverse an entry; with `replacement` it is a correction (reversal + new entry, atomic). */
export class ReverseIncomeEntryDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => IncomeEntryInputDto)
  replacement?: IncomeEntryInputDto;
}

export class IncomeFilterQuery {
  @IsOptional()
  @Matches(DATE_RE)
  from?: string;

  @IsOptional()
  @Matches(DATE_RE)
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsIn(PAY_METHODS)
  method?: PayMethod;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}

export class IncomeStatsQuery {
  @IsOptional()
  @Matches(DATE_RE)
  from?: string;

  @IsOptional()
  @Matches(DATE_RE)
  to?: string;
}

export class CreateTaxRateDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;

  /** Basis points: 1900 = 19 %. */
  @IsInt()
  @Min(1)
  @Max(10_000)
  rateBp!: number;

  @IsIn(["included", "added"])
  mode!: "included" | "added";
}

/** Rate and mode never change (entries keep a snapshot anyway): deactivate and create a new one. */
export class UpdateTaxRateDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
