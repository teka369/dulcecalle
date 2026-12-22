import { IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

export class PatchPlatformBusinessDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: "El nombre debe tener al menos 2 caracteres." })
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: "Teléfono inválido." })
  contactPhone?: string | null;
}

export class SuspendPlatformBusinessDto {
  @IsString()
  @MinLength(5, { message: "Explica brevemente el motivo de la suspensión." })
  @MaxLength(300)
  reason!: string;
}


export class ChangePlatformAdminPasswordDto {
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @IsString()
  @MinLength(12)
  newPassword!: string;
  
  @IsString()
  @MinLength(12)
  confirmPassword!: string;
}
