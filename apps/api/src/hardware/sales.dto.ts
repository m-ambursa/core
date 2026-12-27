import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const money = { maxDecimalPlaces: 2 };
export const BANK_CODES = ['1100', '1110'] as const;
export const PAID_FROM = ['1100', '1110', '1150'] as const;

export class EnquiryDto {
  @IsOptional() @IsString() clientId?: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(160) company?: string;
  @IsOptional() @IsEmail({}, { message: 'Enter a valid email address.' }) email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsString() @MinLength(2) @MaxLength(4000) message: string;
}

export class EnquiryUpdateDto {
  @IsOptional() @IsIn(['NEW', 'CONTACTED', 'QUOTED', 'CLOSED']) status?:
    'NEW' | 'CONTACTED' | 'QUOTED' | 'CLOSED';
  @IsOptional() @IsString() clientId?: string;
  @IsOptional() @IsString() assigneeId?: string;
}

export class QuoteLineDto {
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsString() @MaxLength(400) description?: string;
  @IsInt() @Min(1) @Max(100_000) quantity: number;
  @IsOptional() @IsNumber(money) @Min(0) unitPrice?: number;
  /** Cost fields are honoured only for roles that may see costs. */
  @IsOptional() @IsString() supplierQuoteId?: string;
  @IsOptional() @IsNumber(money) @Min(0) supplierPrice?: number;
  @IsOptional() @IsNumber(money) @Min(0) transport?: number;
  @IsOptional() @IsNumber(money) @Min(0) handling?: number;
  @IsOptional() @IsNumber(money) @Min(0) otherCost?: number;
}

export class QuoteDto {
  @IsString() clientId: string;
  @IsOptional() @IsString() enquiryId?: string;
  @IsOptional() @IsDateString() validUntil?: string;
  @IsOptional() @IsNumber(money) @Min(0) discountAmount?: number;
  @IsOptional() @IsNumber(money) @Min(0) deliveryCharge?: number;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line.' })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  lines: QuoteLineDto[];
}

export class QuoteStatusDto {
  @IsIn(['SENT', 'ACCEPTED', 'REJECTED']) status: 'SENT' | 'ACCEPTED' | 'REJECTED';
}

export class OrderUpdateDto {
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsDateString() expectedDate?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class ReasonDto {
  @IsString() @MinLength(3, { message: 'Give a short reason.' }) @MaxLength(500) reason: string;
}

export class ProcurementDto {
  @IsString() lineId: string;
  @IsString() supplierId: string;
  @IsInt() @Min(1) @Max(100_000) quantity: number;
  @IsNumber(money) @Min(0.01) unitCost: number;
  @IsOptional() @IsNumber(money) @Min(0) transport?: number;
  @IsOptional() @IsNumber(money) @Min(0) otherCost?: number;
  @IsOptional() @IsString() @MaxLength(120) supplierInvoice?: string;
  @IsOptional() @IsDateString() purchasedOn?: string;
  /** Leave out to record it as owed to the supplier. */
  @IsOptional() @IsIn(BANK_CODES) paidFrom?: string;
}

export class PaySupplierDto {
  @IsIn(BANK_CODES) paidFrom: string;
  @IsOptional() @IsDateString() date?: string;
}

export class DeliveryDto {
  @IsOptional() @IsDateString() deliveredOn?: string;
  @IsString() @MinLength(2) @MaxLength(80) method: string;
  @IsOptional() @IsNumber(money) @Min(0) cost?: number;
  @IsOptional() @IsIn(BANK_CODES) paidFrom?: string;
  @IsString() @MinLength(2) @MaxLength(160) deliveredTo: string;
  @IsOptional() @IsString() @MaxLength(500) proofNote?: string;
  @IsOptional() @IsBoolean() isFinal?: boolean;
}

export class TransferDto {
  @IsNumber(money) @Min(0.01) amount: number;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
}

export class VerifyDto {
  @IsOptional() @IsIn(BANK_CODES) bankAccountCode?: string;
  @IsOptional() @IsDateString() date?: string;
}

export class OrderLinkDto {
  @IsOptional() @IsNumber(money) @Min(0.01) amount?: number;
  @IsOptional() @IsBoolean() allowPartial?: boolean;
  @IsOptional() @IsDateString() expiresAt?: string;
}

export class CreditNoteDto {
  /** Amount to credit, VAT included. */
  @IsNumber(money) @Min(0.01) amount: number;
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

export class RefundDto {
  @IsNumber(money) @Min(0.01) amount: number;
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

export class RefundPaidDto {
  @IsIn(PAID_FROM) paidFrom: string;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @IsOptional() @IsDateString() date?: string;
}

export class EmailDocDto {
  @IsEmail({}, { message: 'Enter a valid email address.' }) to: string;
}

export class ApiClientDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) allowedOrigins: string[];
}
