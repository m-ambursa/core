import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const AVAILABILITY = [
  'AVAILABLE_FOR_QUOTATION',
  'SUPPLIER_CONFIRMATION_REQUIRED',
  'TEMPORARILY_UNAVAILABLE',
  'DISCONTINUED',
] as const;
export const SUPPLIER_AVAILABILITY = ['CONFIRMED', 'UNCONFIRMED', 'UNAVAILABLE'] as const;
export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'] as const;
type Cur = (typeof CURRENCIES)[number];

export class CategoryDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @IsString() parentId?: string | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sort?: number;
  @IsOptional() @IsBoolean() publicVisible?: boolean;
}

export class SpecDto {
  @IsString() @MinLength(1) @MaxLength(80) key: string;
  @IsString() @MaxLength(300) value: string;
}

export class ProductDto {
  @IsOptional() @IsString() @MaxLength(40) sku?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(80) brand?: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => SpecDto)
  specs?: SpecDto[];
  @IsOptional() @IsIn(AVAILABILITY) availability?: (typeof AVAILABILITY)[number];
  @IsOptional() @IsBoolean() publicVisible?: boolean;
  @IsOptional() @IsBoolean() showPublicPrice?: boolean;
  @IsOptional() @IsIn(CURRENCIES) currency?: Cur;
  /** null clears the price. Only Founder and Finance Admin may change it. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) sellingPrice?: number | null;
  @IsOptional() @IsString() @MaxLength(300) priceReason?: string;
  @IsOptional() @IsString() @MaxLength(4000) internalNotes?: string;
}

export class StatusDto {
  @IsIn(['ACTIVE', 'ARCHIVED']) status: 'ACTIVE' | 'ARCHIVED';
}

export class ImportDto {
  @IsString() @MaxLength(3_000_000) csv: string;
  @IsOptional() @IsBoolean() commit?: boolean;
  /** Create categories that do not exist yet (default true). */
  @IsOptional() @IsBoolean() createCategories?: boolean;
}

export class SupplierDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(120) contactPerson?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsEmail({}, { message: 'Enter a valid email address.' }) email?: string;
  @IsOptional() @IsString() @MaxLength(200) location?: string;
  @IsOptional()
  @IsUrl({ require_protocol: false }, { message: 'Enter a valid website address.' })
  website?: string;
  @IsOptional() @IsString() @MaxLength(200) paymentTerms?: string;
  @IsOptional() @IsString() @MaxLength(500) deliveryArrangements?: string;
  @IsOptional() @IsString() @MaxLength(1000) reliabilityNotes?: string;
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) categoryIds?: string[];
}

export class SupplierProductDto {
  @IsOptional() @IsString() supplierId?: string;
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsString() @MaxLength(120) supplierModel?: string;
  @IsOptional() @IsString() @MaxLength(80) supplierSku?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) minOrderQty?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(365) leadTimeDays?: number | null;
  @IsOptional() @IsIn(SUPPLIER_AVAILABILITY) availability?: (typeof SUPPLIER_AVAILABILITY)[number];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class SupplierQuoteDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) price: number;
  @IsOptional() @IsIn(CURRENCIES) currency?: Cur;
  @IsDateString() quotedOn: string;
  @IsOptional() @IsDateString() validUntil?: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
  @IsOptional() @IsBoolean() availabilityConfirmed?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) minOrderQty?: number;
  @IsOptional() @IsInt() @Min(0) @Max(365) leadTimeDays?: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class PriceCalcDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) supplierPrice: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) transport?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) handling?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) other?: number;
  @IsOptional() @IsIn(['FIXED', 'PERCENT']) markupType?: 'FIXED' | 'PERCENT';
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) markupValue?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) sellingPrice?: number;
}

export class HardwareSettingsDto {
  @IsOptional() @IsNumber() @Min(0) @Max(90) minMarginPercent?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) staleQuoteDays?: number;
}
