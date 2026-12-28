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

// Stock states a product can show.
export const AVAILABILITY = [
  'AVAILABLE_FOR_QUOTATION',
  'SUPPLIER_CONFIRMATION_REQUIRED',
  'TEMPORARILY_UNAVAILABLE',
  'DISCONTINUED',
] as const;
// What a supplier can say about supply.
export const SUPPLIER_AVAILABILITY = ['CONFIRMED', 'UNCONFIRMED', 'UNAVAILABLE'] as const;
// Currencies accepted.
export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'] as const;
// One of those currencies.
type Cur = (typeof CURRENCIES)[number];

// A category sent from the screen.
export class CategoryDto {
  // Its name.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  // The category above it.
  @IsOptional() @IsString() parentId?: string | null;
  // Description.
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  // Position in lists.
  @IsOptional() @IsInt() @Min(0) @Max(10000) sort?: number;
  // Shown to the public.
  @IsOptional() @IsBoolean() publicVisible?: boolean;
}

// One specification row.
export class SpecDto {
  // Name, such as "RAM".
  @IsString() @MinLength(1) @MaxLength(80) key: string;
  // Value, such as "8 GB".
  @IsString() @MaxLength(300) value: string;
}

// A product sent from the screen.
export class ProductDto {
  // Stock code.
  @IsOptional() @IsString() @MaxLength(40) sku?: string;
  // Name.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  // Brand.
  @IsOptional() @IsString() @MaxLength(80) brand?: string;
  // Model.
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  // Category.
  @IsOptional() @IsString() categoryId?: string;
  // Description.
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  // Specification rows, up to 60.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => SpecDto)
  specs?: SpecDto[];
  // Stock state.
  @IsOptional() @IsIn(AVAILABILITY) availability?: (typeof AVAILABILITY)[number];
  // Shown to the public.
  @IsOptional() @IsBoolean() publicVisible?: boolean;
  // Price shown to the public.
  @IsOptional() @IsBoolean() showPublicPrice?: boolean;
  // Price currency.
  @IsOptional() @IsIn(CURRENCIES) currency?: Cur;
  /** null clears the price. Only Founder and Finance Admin may change it. */
  // Selling price.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) sellingPrice?: number | null;
  // Why the price changed.
  @IsOptional() @IsString() @MaxLength(300) priceReason?: string;
  // Notes for staff only.
  @IsOptional() @IsString() @MaxLength(4000) internalNotes?: string;
}

// Archive or restore.
export class StatusDto {
  // The new status.
  @IsIn(['ACTIVE', 'ARCHIVED']) status: 'ACTIVE' | 'ARCHIVED';
}

// A spreadsheet import.
export class ImportDto {
  // The file's text.
  @IsString() @MaxLength(3_000_000) csv: string;
  // Save it, or only preview.
  @IsOptional() @IsBoolean() commit?: boolean;
  /** Create categories that do not exist yet (default true). */
  // Make missing categories.
  @IsOptional() @IsBoolean() createCategories?: boolean;
}

// A supplier.
export class SupplierDto {
  // Name.
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  // Contact person.
  @IsOptional() @IsString() @MaxLength(120) contactPerson?: string;
  // Phone.
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  // Email.
  @IsOptional() @IsEmail({}, { message: 'Enter a valid email address.' }) email?: string;
  // Where they are.
  @IsOptional() @IsString() @MaxLength(200) location?: string;
  // Website.
  @IsOptional()
  @IsUrl({ require_protocol: false }, { message: 'Enter a valid website address.' })
  website?: string;
  // Payment terms.
  @IsOptional() @IsString() @MaxLength(200) paymentTerms?: string;
  // How they deliver.
  @IsOptional() @IsString() @MaxLength(500) deliveryArrangements?: string;
  // How reliable they are.
  @IsOptional() @IsString() @MaxLength(1000) reliabilityNotes?: string;
  // Other remarks.
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string;
  // Still in use.
  @IsOptional() @IsBoolean() active?: boolean;
  // What they supply.
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) categoryIds?: string[];
}

// A product as one supplier sells it.
export class SupplierProductDto {
  // The supplier.
  @IsOptional() @IsString() supplierId?: string;
  // Our product.
  @IsOptional() @IsString() productId?: string;
  // Their model name.
  @IsOptional() @IsString() @MaxLength(120) supplierModel?: string;
  // Their stock code.
  @IsOptional() @IsString() @MaxLength(80) supplierSku?: string;
  // Smallest order.
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) minOrderQty?: number | null;
  // Days to supply.
  @IsOptional() @IsInt() @Min(0) @Max(365) leadTimeDays?: number | null;
  // Whether they have it.
  @IsOptional() @IsIn(SUPPLIER_AVAILABILITY) availability?: (typeof SUPPLIER_AVAILABILITY)[number];
  // Still offered.
  @IsOptional() @IsBoolean() active?: boolean;
  // Notes.
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

// A price a supplier gave.
export class SupplierQuoteDto {
  // The price.
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) price: number;
  // Currency.
  @IsOptional() @IsIn(CURRENCIES) currency?: Cur;
  // Date given.
  @IsDateString() quotedOn: string;
  // Good until.
  @IsOptional() @IsDateString() validUntil?: string;
  // Their reference.
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
  // Stock confirmed.
  @IsOptional() @IsBoolean() availabilityConfirmed?: boolean;
  // Smallest order.
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) minOrderQty?: number;
  // Days to supply.
  @IsOptional() @IsInt() @Min(0) @Max(365) leadTimeDays?: number;
  // Notes.
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

// Input to the price calculator.
export class PriceCalcDto {
  // Supplier price.
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) supplierPrice: number;
  // Transport.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) transport?: number;
  // Handling.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) handling?: number;
  // Other costs.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) other?: number;
  // Kind of markup.
  @IsOptional() @IsIn(['FIXED', 'PERCENT']) markupType?: 'FIXED' | 'PERCENT';
  // Size of markup.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) markupValue?: number;
  // Or a set price.
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) sellingPrice?: number;
}

// Hardware settings.
export class HardwareSettingsDto {
  // Lowest margin allowed without approval.
  @IsOptional() @IsNumber() @Min(0) @Max(90) minMarginPercent?: number;
  // Days before a supplier price is stale.
  @IsOptional() @IsInt() @Min(1) @Max(365) staleQuoteDays?: number;
}
