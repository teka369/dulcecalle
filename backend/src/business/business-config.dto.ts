import {
  IsObject,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";
import { THEME_PALETTE_IDS } from "../shared/theme-palette";

/**
 * PATCH /v1/business. Only these fields are accepted: the global
 * ValidationPipe (whitelist + forbidNonWhitelisted) rejects anything else,
 * including a `businessId`, `mode` or logo fields. `timezone` is declared
 * but read-only: sending it is refused with 400 TIMEZONE_READ_ONLY. The business always
 * comes from BusinessGuard. `null` clears an optional field.
 */
export class PatchBusinessDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  displayName?: string | null;

  @IsOptional()
  @IsIn(THEME_PALETTE_IDS)
  themePalette?: (typeof THEME_PALETTE_IDS)[number];

  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: "Teléfono inválido." })
  contactPhone?: string | null;

  /**
   * Read-only after creation (v1). Declared only so the controller can answer
   * 400 TIMEZONE_READ_ONLY with a clear message instead of "should not exist".
   */
  @IsOptional()
  timezone?: unknown;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{1,4}$/, { message: "El prefijo debe tener de 1 a 4 letras mayúsculas." })
  docPrefix?: string;

  @IsOptional()
  @IsObject()
  modesConfig?: Record<string, unknown>;
}

export class SignLogoDto {
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class SetLogoDto {
  @IsUUID()
  requestId!: string;

  @IsString()
  @MaxLength(512)
  publicId!: string;

  @IsUrl({ require_protocol: true })
  @MaxLength(1024)
  secureUrl!: string;
}
