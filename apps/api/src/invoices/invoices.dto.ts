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

// One invoice line.
export class LineDto {
  // What it is for.
  @IsString() @MinLength(1) @MaxLength(300) description: string;
  // Extra detail.
  @IsOptional() @IsString() @MaxLength(2000) details?: string;
  // How many.
  @IsNumber() @Min(0.0001) quantity: number;
  // Unit name.
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
  // Price each.
  @IsNumber() @Min(0) unitPrice: number;
  // Income account.
  @IsOptional() @IsIn(['4010', '4020', '4030']) incomeAccountCode?: string;
}

// An invoice from the screen.
export class InvoiceDto {
  // One-off, milestone or recurring.
  @IsOptional() @IsIn(['ONE_OFF', 'MILESTONE', 'RECURRING']) kind?: InvoiceKind;
  // Client.
  @IsOptional() @IsString() clientId?: string;
  // Project.
  @IsOptional() @IsString() projectId?: string;
  // Milestone.
  @IsOptional() @IsString() milestoneId?: string;
  // Quotation it came from.
  @IsOptional() @IsString() quotationId?: string;
  // Currency.
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  // Issue date.
  @IsOptional() @IsDateString() issueDate?: string;
  // Due date.
  @IsOptional() @IsDateString() dueDate?: string;
  // Lines.
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line item.' })
  @ValidateNested({ each: true })
  @Type(() => LineDto)
  lines?: LineDto[];
  // Discount as a percentage.
  @IsOptional() @IsNumber() @Min(0) @Max(100) discountPercent?: number;
  // Or as an amount.
  @IsOptional() @IsNumber() @Min(0) discountAmount?: number;
  // VAT rate.
  @IsOptional() @IsNumber() @Min(0) @Max(100) vatRate?: number;
  // Notes.
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  // Part payments allowed.
  @IsOptional() @IsBoolean() allowPartial?: boolean;
  // Smallest part payment.
  @IsOptional() @IsNumber() @Min(0) minPartAmount?: number;
  // Send reminders.
  @IsOptional() @IsBoolean() remindersEnabled?: boolean;
  // Issue straight away.
  @IsOptional() @IsBoolean() issue?: boolean;
}

// Voiding an invoice.
export class VoidDto {
  // A reason is required.
  @IsString()
  @MinLength(3, { message: 'Give a reason for voiding this invoice.' })
  @MaxLength(500)
  reason: string;
}

// A payment recorded by hand.
export class ManualPaymentDto {
  // Amount.
  @IsNumber() @Min(0.01) amount: number;
  // Date.
  @IsOptional() @IsDateString() date?: string;
  // How it was paid.
  @IsIn(['BANK_TRANSFER', 'CASH', 'OTHER', 'CARD']) method: PaymentMethod;
  // Reference.
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  // Account it went into.
  @IsOptional() @IsIn(['1100', '1110', '1120', '1130']) bankAccountCode?: string;
}

// A new payment link.
export class LinkDto {
  // Fixed amount.
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  // Part payments.
  @IsOptional() @IsBoolean() allowPartial?: boolean;
  // Payment methods.
  @IsOptional()
  @IsArray()
  @IsIn(['CARD', 'VIRTUAL_ACCOUNT'], { each: true })
  methods?: PaymentMethod[];
  // Expiry.
  @IsOptional() @IsDateString() expiresAt?: string;
}
