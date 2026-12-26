import { IsEmail, IsOptional, IsString, Length, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail({}, { message: 'Enter a valid email address.' }) email: string;
  @IsString() @MinLength(1) @MaxLength(200) password: string;
  @IsOptional() @IsString() @Length(6, 6, { message: 'The authenticator code has 6 digits.' }) totp?: string;
}

export class TotpCodeDto {
  @IsString() @Length(6, 6, { message: 'The authenticator code has 6 digits.' }) code: string;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(200) currentPassword: string;
  @IsString()
  @MinLength(10, { message: 'Use at least 10 characters for the new password.' })
  @MaxLength(200)
  newPassword: string;
}
