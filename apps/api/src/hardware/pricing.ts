import { BadRequestException } from '@nestjs/common';
import { D, Dec, DecLike, r2, ZERO } from '../common/money';

export type MarkupType = 'FIXED' | 'PERCENT';

export interface CostInput {
  supplierPrice: DecLike;
  transport?: DecLike;
  handling?: DecLike;
  other?: DecLike;
}

export interface PriceInput extends CostInput {
  /** Give a markup, or a selling price (a manual price wins over a markup). */
  markupType?: MarkupType;
  markupValue?: DecLike;
  sellingPrice?: DecLike;
}

export interface PriceBreakdown {
  supplierPrice: string;
  transport: string;
  handling: string;
  other: string;
  landedCost: string;
  sellingPrice: string;
  grossProfit: string;
  /** Profit as a percentage of the selling price. */
  marginPercent: number | null;
  /** Profit as a percentage of landed cost. */
  markupPercent: number | null;
  markupType: MarkupType | 'MANUAL';
}

const nonNeg = (v: DecLike, label: string): Dec => {
  const d = r2(v ?? 0);
  if (d.isNegative()) throw new BadRequestException(`${label} cannot be negative.`);
  return d;
};

const pctOf = (part: Dec, whole: Dec) =>
  whole.isZero() ? null : Number(part.dividedBy(whole).times(100).toDecimalPlaces(2));

/** Supplier price + transport + import/handling + other procurement costs. */
export function landedCost(c: CostInput) {
  const supplierPrice = nonNeg(c.supplierPrice, 'Supplier price');
  const transport = nonNeg(c.transport, 'Transport');
  const handling = nonNeg(c.handling, 'Import or handling cost');
  const other = nonNeg(c.other, 'Other costs');
  return {
    supplierPrice,
    transport,
    handling,
    other,
    landed: r2(supplierPrice.plus(transport).plus(handling).plus(other)),
  };
}

/**
 * The pricing engine. Example from the brief: 40,000 + 2,000 transport = 42,000 landed;
 * selling at 50,000 gives 8,000 profit, a 16% margin and a 19.05% markup.
 */
export function price(input: PriceInput): PriceBreakdown {
  const c = landedCost(input);
  let selling: Dec;
  let markupType: PriceBreakdown['markupType'];
  if (input.sellingPrice !== undefined && input.sellingPrice !== null && input.sellingPrice !== '') {
    selling = nonNeg(input.sellingPrice, 'Selling price');
    markupType = 'MANUAL';
  } else if (input.markupType === 'PERCENT') {
    const p = D(input.markupValue ?? 0);
    if (p.isNegative()) throw new BadRequestException('Markup cannot be negative.');
    selling = r2(c.landed.times(p.plus(100)).dividedBy(100));
    markupType = 'PERCENT';
  } else {
    selling = r2(c.landed.plus(nonNeg(input.markupValue, 'Markup')));
    markupType = 'FIXED';
  }
  const profit = r2(selling.minus(c.landed));
  return {
    supplierPrice: c.supplierPrice.toFixed(2),
    transport: c.transport.toFixed(2),
    handling: c.handling.toFixed(2),
    other: c.other.toFixed(2),
    landedCost: c.landed.toFixed(2),
    sellingPrice: selling.toFixed(2),
    grossProfit: profit.toFixed(2),
    marginPercent: pctOf(profit, selling),
    markupPercent: pctOf(profit, c.landed),
    markupType,
  };
}

/** Margin of a selling price over a landed cost, or null when either is missing. */
export function marginOf(selling: DecLike, landed: DecLike): number | null {
  if (selling === null || selling === undefined || landed === null || landed === undefined) return null;
  const s = D(selling);
  return s.isZero() ? null : Number(s.minus(D(landed)).dividedBy(s).times(100).toDecimalPlaces(2));
}

export { ZERO };
