import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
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
import { Currency } from '@prisma/client';
import { LineDto } from '../invoices/invoices.dto';

// One stage of payment.
export class ScheduleItemDto {
  // Name.
  @IsString() @MinLength(1) @MaxLength(160) name: string;
  // Share of the total.
  @IsNumber() @Min(0.01) @Max(100) percent: number;
}

// A quotation from the screen.
export class QuotationDto {
  // Client.
  @IsOptional() @IsString() clientId?: string;
  // Title.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) title?: string;
  // Currency.
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  // Issue date.
  @IsOptional() @IsDateString() issueDate?: string;
  // Expiry.
  @IsOptional() @IsDateString() validUntil?: string;
  // Discount.
  @IsOptional() @IsNumber() @Min(0) @Max(100) discountPercent?: number;
  // VAT rate.
  @IsOptional() @IsNumber() @Min(0) @Max(100) vatRate?: number;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line item.' })
  @ValidateNested({ each: true })
  @Type(() => LineDto)
  // Lines.
  lines?: LineDto[];
  // Notes.
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleItemDto)
  // Payment stages.
  paymentSchedule?: ScheduleItemDto[];
}

// Turning a quotation into a project.
export class ConvertDto {
  // Cost budget.
  @IsOptional() @IsNumber() @Min(0) budget?: number;
  // First invoice due date.
  @IsOptional() @IsDateString() dueDate?: string;
}
