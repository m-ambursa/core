import { IsEmail, IsOptional, IsString, Length, MaxLength, MinLength } from 'class-validator';

// Sign-in details.
export class LoginDto {
  // Email.
  @IsEmail({}, { message: 'Enter a valid email address.' }) email: string;
  // Password.
  @IsString() @MinLength(1) @MaxLength(200) password: string;
  // Authenticator code.
  @IsOptional() @IsString() @Length(6, 6, { message: 'The authenticator code has 6 digits.' }) totp?: string;
}

// A code to turn two-step on.
export class TotpCodeDto {
  // The 6 digits.
  @IsString() @Length(6, 6, { message: 'The authenticator code has 6 digits.' }) code: string;
}

// A password change.
export class ChangePasswordDto {
  // Current password.
  @IsString() @MaxLength(200) currentPassword: string;
  // New password, 10 characters or more.
  @IsString()
  @MinLength(10, { message: 'Use at least 10 characters for the new password.' })
  @MaxLength(200)
  newPassword: string;
}
