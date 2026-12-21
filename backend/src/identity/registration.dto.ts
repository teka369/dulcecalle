import { IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { THEME_PALETTE_IDS } from "../shared/theme-palette";

export const BUSINESS_MODES = ["candy", "fashion", "ledger"] as const;

const STATUSES = [
  "PENDING_EMAIL_VERIFICATION",
  "PENDING_ADMIN_APPROVAL",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
] as const;

export class SubmitRegistrationDto {
  @IsString()
  @MinLength(2, { message: "Escribe tu nombre." })
  @MaxLength(80, { message: "El nombre es demasiado largo." })
  name!: string;

  @IsEmail({}, { message: "Escribe un correo válido." })
  @MaxLength(200)
  email!: string;

  @IsString()
  @MinLength(8, { message: "La contraseña debe tener al menos 8 caracteres." })
  @MaxLength(72, { message: "La contraseña es demasiado larga." })
  password!: string;

  @IsString()
  @MinLength(8, { message: "Confirma la contraseña (mínimo 8 caracteres)." })
  @MaxLength(72)
  confirmPassword!: string;

  /** B2 — the business that approval creates. */
  @IsString()
  @MinLength(2, { message: "Escribe el nombre de la tienda." })
  @MaxLength(80, { message: "El nombre de la tienda es demasiado largo." })
  storeName!: string;

  @IsIn(BUSINESS_MODES, { message: "Elige el tipo de negocio." })
  mode!: (typeof BUSINESS_MODES)[number];

  /** Business-wide UI palette; defaults to VENTIKA neutral for older clients. */
  @IsOptional()
  @IsIn(THEME_PALETTE_IDS)
  themePalette?: (typeof THEME_PALETTE_IDS)[number];

  /** IANA zone, default America/Bogota. Chosen only here; read-only afterwards. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: "Teléfono inválido." })
  contactPhone?: string;

  /** Honeypot. Humans leave it empty. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  companyWebsite?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;
}

export class VerifyRegistrationDto {
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  token!: string;
}

export class ResendRegistrationDto {
  @IsEmail({}, { message: "Escribe un correo válido." })
  @MaxLength(200)
  email!: string;
}

export class RejectRegistrationDto {
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: "La nota es demasiado larga." })
  note?: string;
}

export class ListRegistrationsDto {
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}
