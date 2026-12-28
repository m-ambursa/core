import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Currency, ProjectStatus } from '@prisma/client';

// A project from the screen.
export class ProjectDto {
  // Client.
  @IsOptional() @IsString() clientId?: string;
  // Name.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  // Description.
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  // Currency.
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  // Contract value.
  @IsOptional() @IsNumber() @Min(0) contractValue?: number;
  // Cost budget.
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber() @Min(0) budget?: number | null;
  // Status.
  @IsOptional() @IsIn(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']) status?: ProjectStatus;
  // Start date.
  @IsOptional() @IsDateString() startDate?: string;
  // End date.
  @IsOptional() @IsDateString() endDate?: string;
  // Quotation it came from.
  @IsOptional() @IsString() quotationId?: string;
}

// A stage of a project.
export class MilestoneDto {
  // Name.
  @IsString() @MinLength(2) @MaxLength(160) name: string;
  // Share of the contract.
  @IsOptional() @IsNumber() @Min(0) @Max(100) percent?: number;
  // Or a fixed amount.
  @IsOptional() @IsNumber() @Min(0) amount?: number;
  // Due date.
  @IsOptional() @IsDateString() dueDate?: string;
}
