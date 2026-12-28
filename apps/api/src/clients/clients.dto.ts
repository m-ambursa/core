import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

// A contact person.
export class ContactDto {
  // Name.
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  // Job title.
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  // Email.
  @IsOptional() @IsEmail() email?: string;
  // Phone.
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
}

// A client from the screen.
export class ClientDto {
  // Name.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  // Registered name.
  @IsOptional() @IsString() @MaxLength(200) legalName?: string;
  // Company number.
  @IsOptional() @IsString() @MaxLength(40) rcNumber?: string;
  // Tax number.
  @IsOptional() @IsString() @MaxLength(40) tin?: string;
  // Industry.
  @IsOptional() @IsString() @MaxLength(80) industry?: string;
  // Address.
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  // City.
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  // Country.
  @IsOptional() @IsString() @MaxLength(80) country?: string;
  // Billing email.
  @IsOptional() @IsEmail({}, { message: 'Enter a valid billing email.' }) email?: string;
  // Phone.
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  // Currency.
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: 'NGN' | 'USD' | 'GBP' | 'EUR';
  // Days allowed to pay.
  @IsOptional() @IsInt() @Min(0) @Max(180) paymentTermsDays?: number;
  // Charge VAT.
  @IsOptional() @IsBoolean() vatApplicable?: boolean;
  // Archived.
  @IsOptional() @IsBoolean() archived?: boolean;
  /** COMPANY (B2B) needs full company details; INDIVIDUAL (B2C) needs a name and an email or phone. */
  @IsOptional() @IsIn(['COMPANY', 'INDIVIDUAL']) kind?: 'COMPANY' | 'INDIVIDUAL';
  // Main contact.
  @IsOptional() @ValidateNested() @Type(() => ContactDto) contact?: ContactDto;
}
