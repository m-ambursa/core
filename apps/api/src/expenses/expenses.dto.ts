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

// Expense categories.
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

// An expense from the screen.
export class ExpenseDto {
  // Who is paid.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) payee?: string;
  // What for.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(500) description?: string;
  // Category.
  @IsOptional() @IsIn(CATS) category?: ExpenseCategory;
  // Amount.
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  // Currency.
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  // Date.
  @IsOptional() @IsDateString() expenseDate?: string;
  // Project.
  @IsOptional() @IsString() projectId?: string;
  // Account it is paid from.
  @IsOptional() @IsIn(['1100', '1110', '1120', '1130']) paidFrom?: string;
  // Send for approval straight away.
  @IsOptional() @IsBoolean() submit?: boolean;
}

// Paying an approved expense.
export class PayExpenseDto {
  // Date.
  @IsOptional() @IsDateString() date?: string;
  // Account.
  @IsOptional() @IsIn(['1100', '1110', '1120', '1130']) bankAccountCode?: string;
  // Reference.
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
}
