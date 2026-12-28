import { BadRequestException } from '@nestjs/common';
import { D, Dec, DecLike, r2, ZERO } from '../common/money';

// A markup is a fixed amount or a percentage.
export type MarkupType = 'FIXED' | 'PERCENT';

// The costs of getting one item in.
export interface CostInput {
  // Price paid to the supplier.
  supplierPrice: DecLike;
  // Transport to us.
  transport?: DecLike;
  // Import or handling.
  handling?: DecLike;
  // Anything else.
  other?: DecLike;
}

// Costs plus how to set the price.
export interface PriceInput extends CostInput {
  /** Give a markup, or a selling price (a manual price wins over a markup). */
  // Kind of markup.
  markupType?: MarkupType;
  // Its size.
  markupValue?: DecLike;
  // Or a price typed directly.
  sellingPrice?: DecLike;
}

// The full working of a price.
export interface PriceBreakdown {
  // Supplier price.
  supplierPrice: string;
  // Transport.
  transport: string;
  // Handling.
  handling: string;
  // Other costs.
  other: string;
  // Total cost of the item.
  landedCost: string;
  // What we sell it for.
  sellingPrice: string;
  // Selling price less cost.
  grossProfit: string;
  /** Profit as a percentage of the selling price. */
  marginPercent: number | null;
  /** Profit as a percentage of landed cost. */
  markupPercent: number | null;
  // How the price was set.
  markupType: MarkupType | 'MANUAL';
}

// nonNeg: an amount that may not be negative.
const nonNeg = (v: DecLike, label: string): Dec => {
  // Round it; missing means zero.
  const d = r2(v ?? 0);
  // Refuse negatives.
  if (d.isNegative()) throw new BadRequestException(`${label} cannot be negative.`);
  // Return it.
  return d;
};

// pctOf: one amount as a percentage of another.
const pctOf = (part: Dec, whole: Dec) =>
  // No percentage of zero.
  whole.isZero() ? null : Number(part.dividedBy(whole).times(100).toDecimalPlaces(2));

/** Supplier price + transport + import/handling + other procurement costs. */
// landedCost: add up the cost of one item.
export function landedCost(c: CostInput) {
  // Check the supplier price.
  const supplierPrice = nonNeg(c.supplierPrice, 'Supplier price');
  // Check transport.
  const transport = nonNeg(c.transport, 'Transport');
  // Check handling.
  const handling = nonNeg(c.handling, 'Import or handling cost');
  // Check other costs.
  const other = nonNeg(c.other, 'Other costs');
  // Return each part and the total.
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
// price: work out price, profit and percentages.
export function price(input: PriceInput): PriceBreakdown {
  // Cost first.
  const c = landedCost(input);
  let selling: Dec;
  let markupType: PriceBreakdown['markupType'];
  // A typed price wins.
  if (input.sellingPrice !== undefined && input.sellingPrice !== null && input.sellingPrice !== '') {
    selling = nonNeg(input.sellingPrice, 'Selling price');
    markupType = 'MANUAL';
    // Percentage markup:
  } else if (input.markupType === 'PERCENT') {
    // read the percentage,
    const p = D(input.markupValue ?? 0);
    // refuse negatives,
    if (p.isNegative()) throw new BadRequestException('Markup cannot be negative.');
    // add that share to the cost.
    selling = r2(c.landed.times(p.plus(100)).dividedBy(100));
    markupType = 'PERCENT';
    // Otherwise a fixed markup:
  } else {
    // add the amount to the cost.
    selling = r2(c.landed.plus(nonNeg(input.markupValue, 'Markup')));
    markupType = 'FIXED';
  }
  // Profit per item.
  const profit = r2(selling.minus(c.landed));
  // Return the figures as text with two decimals.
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
// marginOf: profit as a share of the selling price.
export function marginOf(selling: DecLike, landed: DecLike): number | null {
  // Unknown without both figures.
  if (selling === null || selling === undefined || landed === null || landed === undefined) return null;
  // The selling price.
  const s = D(selling);
  // No margin on a zero price.
  return s.isZero() ? null : Number(s.minus(D(landed)).dividedBy(s).times(100).toDecimalPlaces(2));
}

export { ZERO };
