import { IsEmail, IsOptional, IsString, Matches, MinLength } from "class-validator";

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  /** Required since B2 (no brand default). */
  @IsString()
  @MinLength(1)
  businessName!: string;

  /** Internal (tests/seed only): legacy fixtures keep 'DC'; new businesses get 'SG'. */
  @IsOptional()
  @Matches(/^[A-Z]{1,4}$/)
  docPrefix?: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class CreateBusinessDto {
  @IsString()
  @MinLength(1)
  name!: string;
}

export class RefreshDto {
  @IsString()
  @MinLength(1)
  refreshToken!: string;
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  refreshToken?: string;
}
