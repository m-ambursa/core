import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Currency, InvoiceKind, PaymentMethod } from '@prisma/client';

export class LineDto {
  @IsString() @MinLength(1) @MaxLength(300) description: string;
  @IsOptional() @IsString() @MaxLength(2000) details?: string;
  @IsNumber() @Min(0.0001) quantity: number;
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
  @IsNumber() @Min(0) unitPrice: number;
  @IsOptional() @IsIn(['4010', '4020', '4030']) incomeAccountCode?: string;
}

export class InvoiceDto {
  @IsOptional() @IsIn(['ONE_OFF', 'MILESTONE', 'RECURRING']) kind?: InvoiceKind;
  @IsOptional() @IsString() clientId?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsString() milestoneId?: string;
  @IsOptional() @IsString() quotationId?: string;
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  @IsOptional() @IsDateString() issueDate?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line item.' })
  @ValidateNested({ each: true })
  @Type(() => LineDto)
  lines?: LineDto[];
  @IsOptional() @IsNumber() @Min(0) @Max(100) discountPercent?: number;
  @IsOptional() @IsNumber() @Min(0) discountAmount?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) vatRate?: number;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsBoolean() allowPartial?: boolean;
  @IsOptional() @IsNumber() @Min(0) minPartAmount?: number;
  @IsOptional() @IsBoolean() remindersEnabled?: boolean;
  @IsOptional() @IsBoolean() issue?: boolean;
}

export class VoidDto {
  @IsString()
  @MinLength(3, { message: 'Give a reason for voiding this invoice.' })
  @MaxLength(500)
  reason: string;
}

export class ManualPaymentDto {
  @IsNumber() @Min(0.01) amount: number;
  @IsOptional() @IsDateString() date?: string;
  @IsIn(['BANK_TRANSFER', 'CASH', 'OTHER', 'CARD']) method: PaymentMethod;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @IsOptional() @IsIn(['1100', '1110', '1120', '1130']) bankAccountCode?: string;
}

export class LinkDto {
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @IsOptional() @IsBoolean() allowPartial?: boolean;
  @IsOptional()
  @IsArray()
  @IsIn(['CARD', 'VIRTUAL_ACCOUNT', 'BANK_TRANSFER'], { each: true })
  methods?: PaymentMethod[];
  @IsOptional() @IsDateString() expiresAt?: string;
}
