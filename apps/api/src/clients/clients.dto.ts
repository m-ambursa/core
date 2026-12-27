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

export class ContactDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
}

export class ClientDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @IsString() @MaxLength(40) rcNumber?: string;
  @IsOptional() @IsString() @MaxLength(40) tin?: string;
  @IsOptional() @IsString() @MaxLength(80) industry?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @IsString() @MaxLength(80) country?: string;
  @IsOptional() @IsEmail({}, { message: 'Enter a valid billing email.' }) email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: 'NGN' | 'USD' | 'GBP' | 'EUR';
  @IsOptional() @IsInt() @Min(0) @Max(180) paymentTermsDays?: number;
  @IsOptional() @IsBoolean() vatApplicable?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
  /** COMPANY (B2B) needs full company details; INDIVIDUAL (B2C) needs a name and an email or phone. */
  @IsOptional() @IsIn(['COMPANY', 'INDIVIDUAL']) kind?: 'COMPANY' | 'INDIVIDUAL';
  @IsOptional() @ValidateNested() @Type(() => ContactDto) contact?: ContactDto;
}
