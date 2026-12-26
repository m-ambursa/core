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

export class ProjectDto {
  @IsOptional() @IsString() clientId?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsIn(['NGN', 'USD', 'GBP', 'EUR']) currency?: Currency;
  @IsOptional() @IsNumber() @Min(0) contractValue?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber() @Min(0) budget?: number | null;
  @IsOptional() @IsIn(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']) status?: ProjectStatus;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() endDate?: string;
  @IsOptional() @IsString() quotationId?: string;
}

export class MilestoneDto {
  @IsString() @MinLength(2) @MaxLength(160) name: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100) percent?: number;
  @IsOptional() @IsNumber() @Min(0) amount?: number;
  @IsOptional() @IsDateString() dueDate?: string;
}
