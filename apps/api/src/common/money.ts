// Money is handled with Prisma's exact decimal type, never floating point.
import { Prisma } from '@prisma/client';

// The decimal class, re-exported so the rest of the code has one place to get it.
export const Decimal = Prisma.Decimal;
// Short name for a single decimal value.
export type Dec = Prisma.Decimal;
// Anything we accept as an amount, including "nothing".
export type DecLike = Prisma.Decimal | number | string | null | undefined;

// A ready-made zero.
export const ZERO = new Decimal(0);

// D: turn any accepted value into a decimal.
export function D(v: DecLike): Dec {
  // Treat a missing or empty value as zero.
  if (v === null || v === undefined || v === '') return new Decimal(0);
  // Otherwise convert the value as it is.
  return new Decimal(v as Prisma.Decimal.Value);
}

/** Round half-up to 2 dp. */
export function r2(v: DecLike): Dec {
  // Round to two places, with halves going up.
  return D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

// sum: add a list of amounts exactly.
export function sum(values: DecLike[]): Dec {
  // Start at zero and add each value in turn.
  return values.reduce<Dec>((acc, v) => acc.plus(D(v)), new Decimal(0));
}

// toMinor: naira to kobo (or dollars to cents), as a whole number.
export function toMinor(v: DecLike): number {
  // Round first, then multiply by 100.
  return r2(v).times(100).toNumber();
}

// fromMinor: kobo back to naira.
export function fromMinor(v: number | string): Dec {
  // Divide by 100 and keep two places.
  return r2(new Decimal(v).dividedBy(100));
}

// Currency signs used when showing amounts to people.
const SYMBOL: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };

/** ₦7,900,000.00 — for API error messages and emails. */
// fmt: build the text a person reads.
export function fmt(v: DecLike, currency = 'NGN'): string {
  // Round to two places first.
  const d = r2(v);
  // Remember whether the amount is below zero.
  const neg = d.isNegative();
  // Split the unsigned amount into whole and decimal parts.
  const [i, f] = d.abs().toFixed(2).split('.');
  // Add the currency sign (or code) and a comma every three digits.
  const body = `${SYMBOL[currency] ?? currency + ' '}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${f}`;
  // Put the minus sign in front for negative amounts.
  return neg ? `−${body}` : body;
}

/** Plain formatting for PDFs (Helvetica has no naira glyph). */
// fmtPdf: like fmt, but writes the currency code instead of the sign.
export function fmtPdf(v: DecLike, currency = 'NGN'): string {
  // Round to two places first.
  const d = r2(v);
  // Split into whole and decimal parts.
  const [i, f] = d.abs().toFixed(2).split('.');
  // Sign, currency code, then the number with commas.
  return `${d.isNegative() ? '-' : ''}${currency} ${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${f}`;
}

/** Convert a Decimal-bearing object tree into JSON-friendly strings. */
// num: a decimal as a plain number, for JSON.
export function num(v: DecLike): number {
  // Convert, treating a missing value as zero.
  return D(v).toNumber();
}
