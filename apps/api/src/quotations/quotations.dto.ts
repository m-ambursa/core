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

export class ScheduleItemDto {
  @IsString() @MinLength(1) @MaxLength(160) name: string;
  @IsNumber() @Min(0.01) @Max(100) percent: number;
}

export class QuotationDto {
  @IsOptional() @IsString() clientId?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) title?: string;
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  @IsOptional() @IsDateString() issueDate?: string;
  @IsOptional() @IsDateString() validUntil?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100) discountPercent?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) vatRate?: number;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line item.' })
  @ValidateNested({ each: true })
  @Type(() => LineDto)
  lines?: LineDto[];
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleItemDto)
  paymentSchedule?: ScheduleItemDto[];
}

export class ConvertDto {
  @IsOptional() @IsNumber() @Min(0) budget?: number;
  @IsOptional() @IsDateString() dueDate?: string;
}
