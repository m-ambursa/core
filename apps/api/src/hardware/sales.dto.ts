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

// Money has at most two decimals.
const money = { maxDecimalPlaces: 2 };
// Accounts that money can be kept in.
export const BANK_CODES = ['1100', '1110'] as const;
// Accounts a refund can come from.
export const PAID_FROM = ['1100', '1110', '1150'] as const;

// A customer enquiry.
export class EnquiryDto {
  // Existing client, if any.
  @IsOptional() @IsString() clientId?: string;
  // Person's name.
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  // Company.
  @IsOptional() @IsString() @MaxLength(160) company?: string;
  // Email.
  @IsOptional() @IsEmail({}, { message: 'Enter a valid email address.' }) email?: string;
  // Phone.
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  // What they asked for.
  @IsString() @MinLength(2) @MaxLength(4000) message: string;
}

// Changes to an enquiry.
export class EnquiryUpdateDto {
  // Where it has got to.
  @IsOptional() @IsIn(['NEW', 'CONTACTED', 'QUOTED', 'CLOSED']) status?:
    'NEW' | 'CONTACTED' | 'QUOTED' | 'CLOSED';
  // Client it belongs to.
  @IsOptional() @IsString() clientId?: string;
  // Who is handling it.
  @IsOptional() @IsString() assigneeId?: string;
}

// One line of a quotation.
export class QuoteLineDto {
  // Catalogue product, if any.
  @IsOptional() @IsString() productId?: string;
  // Description.
  @IsOptional() @IsString() @MaxLength(400) description?: string;
  // How many.
  @IsInt() @Min(1) @Max(100_000) quantity: number;
  // Price each, before VAT.
  @IsOptional() @IsNumber(money) @Min(0) unitPrice?: number;
  /** Cost fields are honoured only for roles that may see costs. */
  // Supplier price used.
  @IsOptional() @IsString() supplierQuoteId?: string;
  // Or a typed supplier price.
  @IsOptional() @IsNumber(money) @Min(0) supplierPrice?: number;
  // Transport each.
  @IsOptional() @IsNumber(money) @Min(0) transport?: number;
  // Handling each.
  @IsOptional() @IsNumber(money) @Min(0) handling?: number;
  // Other cost each.
  @IsOptional() @IsNumber(money) @Min(0) otherCost?: number;
}

// A quotation.
export class QuoteDto {
  // Customer.
  @IsString() clientId: string;
  // Enquiry it answers.
  @IsOptional() @IsString() enquiryId?: string;
  // Valid until.
  @IsOptional() @IsDateString() validUntil?: string;
  // Discount.
  @IsOptional() @IsNumber(money) @Min(0) discountAmount?: number;
  // Delivery charge.
  @IsOptional() @IsNumber(money) @Min(0) deliveryCharge?: number;
  // Note printed on it.
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  // Between 1 and 100 lines.
  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one line.' })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  lines: QuoteLineDto[];
}

// Marking a quotation.
export class QuoteStatusDto {
  // Sent, accepted or rejected.
  @IsIn(['SENT', 'ACCEPTED', 'REJECTED']) status: 'SENT' | 'ACCEPTED' | 'REJECTED';
}

// Changes to an order.
export class OrderUpdateDto {
  // Who is handling it.
  @IsOptional() @IsString() assigneeId?: string;
  // When it is expected.
  @IsOptional() @IsDateString() expectedDate?: string;
  // Notes.
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

// A reason for an action.
export class ReasonDto {
  // The reason.
  @IsString() @MinLength(3, { message: 'Give a short reason.' }) @MaxLength(500) reason: string;
}

// Buying goods for an order.
export class ProcurementDto {
  // Order line.
  @IsString() lineId: string;
  // Supplier.
  @IsString() supplierId: string;
  // How many.
  @IsInt() @Min(1) @Max(100_000) quantity: number;
  // Cost each.
  @IsNumber(money) @Min(0.01) unitCost: number;
  // Transport.
  @IsOptional() @IsNumber(money) @Min(0) transport?: number;
  // Other cost.
  @IsOptional() @IsNumber(money) @Min(0) otherCost?: number;
  // Supplier's invoice number.
  @IsOptional() @IsString() @MaxLength(120) supplierInvoice?: string;
  // Date bought.
  @IsOptional() @IsDateString() purchasedOn?: string;
  /** Leave out to record it as owed to the supplier. */
  // Account it was paid from.
  @IsOptional() @IsIn(BANK_CODES) paidFrom?: string;
}

// Paying a supplier later.
export class PaySupplierDto {
  // From which account.
  @IsIn(BANK_CODES) paidFrom: string;
  // On what date.
  @IsOptional() @IsDateString() date?: string;
}

// A delivery.
export class DeliveryDto {
  // Date delivered.
  @IsOptional() @IsDateString() deliveredOn?: string;
  // How it was sent.
  @IsString() @MinLength(2) @MaxLength(80) method: string;
  // Delivery cost to us.
  @IsOptional() @IsNumber(money) @Min(0) cost?: number;
  // Account that paid it.
  @IsOptional() @IsIn(BANK_CODES) paidFrom?: string;
  // Who received it.
  @IsString() @MinLength(2) @MaxLength(160) deliveredTo: string;
  // Proof of delivery.
  @IsOptional() @IsString() @MaxLength(500) proofNote?: string;
  // Whether this completes the order.
  @IsOptional() @IsBoolean() isFinal?: boolean;
}

// A payment link for an order.
export class OrderLinkDto {
  // Amount; all that is owed if empty.
  @IsOptional() @IsNumber(money) @Min(0.01) amount?: number;
  // Allow part payments.
  @IsOptional() @IsBoolean() allowPartial?: boolean;
  // Expiry date.
  @IsOptional() @IsDateString() expiresAt?: string;
}

// A credit note.
export class CreditNoteDto {
  /** Amount to credit, VAT included. */
  // Amount.
  @IsNumber(money) @Min(0.01) amount: number;
  // Why.
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

// A refund request.
export class RefundDto {
  // Amount.
  @IsNumber(money) @Min(0.01) amount: number;
  // Why.
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

// Recording a refund as paid.
export class RefundPaidDto {
  // Account used.
  @IsIn(PAID_FROM) paidFrom: string;
  // Reference.
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  // Date.
  @IsOptional() @IsDateString() date?: string;
}

// Emailing a document.
export class EmailDocDto {
  // Recipient.
  @IsEmail({}, { message: 'Enter a valid email address.' }) to: string;
}

// A website allowed to use the public catalogue.
export class ApiClientDto {
  // Its name.
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  // Its web addresses.
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) allowedOrigins: string[];
}
