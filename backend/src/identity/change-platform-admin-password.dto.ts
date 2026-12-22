import { IsString, MinLength } from "class-validator";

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
