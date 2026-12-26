import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min, MinLength } from "class-validator";
import { MAX_COP_AMOUNT, MAX_COP_MESSAGE } from "../shared/money";
import { PAY_METHODS, type PayMethod, CAJA_OWNER_METHODS } from "../shared/pay-methods";

export class OpenSessionDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  openingFloat?: number;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CloseSessionDto {
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  countedEfectivo!: number;

  /** C01 — «Cerrar igual»: rejected money operations unresolved on the device. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  unresolvedCount?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT * 100, { message: MAX_COP_MESSAGE })
  unresolvedAmount?: number;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CashOwnerMoveDto {
  @IsInt()
  @Min(1)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  amount!: number;

  /** Aportes/retiros move drawer money only: never Transferencia. */
  @IsEnum(CAJA_OWNER_METHODS)
  method!: (typeof CAJA_OWNER_METHODS)[number];

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CreateExpenseDto {
  @IsInt()
  @Min(1)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  amount!: number;

  @IsString()
  @MinLength(1)
  category!: string;

  @IsEnum(PAY_METHODS)
  method!: PayMethod;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CarrySessionDto {
  @IsEnum(["counted", "assumed"])
  mode!: "counted" | "assumed";

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COP_AMOUNT, { message: MAX_COP_MESSAGE })
  countedEfectivo?: number;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class AssignMoveDto {
  @IsUUID()
  sessionId!: string;

  @IsOptional()
  @IsUUID()
  requestId?: string;
}
