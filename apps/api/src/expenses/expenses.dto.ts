import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Currency, ExpenseCategory } from '@prisma/client';

const CATS = [
  'OFFICE',
  'SOFTWARE',
  'CLOUD',
  'SALARIES',
  'CONTRACTOR',
  'MARKETING',
  'TRAVEL',
  'EQUIPMENT',
  'UTILITIES',
  'PROFESSIONAL',
  'MISC',
];

export class ExpenseDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) payee?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(500) description?: string;
  @IsOptional() @IsIn(CATS) category?: ExpenseCategory;
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  @IsOptional() @IsDateString() expenseDate?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsIn(['1100', '1110', '1120', '1130']) paidFrom?: string;
  @IsOptional() @IsBoolean() submit?: boolean;
}

export class PayExpenseDto {
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsIn(['1100', '1110', '1120', '1130']) bankAccountCode?: string;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
}
