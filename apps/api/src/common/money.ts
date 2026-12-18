import { Prisma } from '@prisma/client';

export const Decimal = Prisma.Decimal;
export type Dec = Prisma.Decimal;
export type DecLike = Prisma.Decimal | number | string | null | undefined;

export const ZERO = new Decimal(0);

export function D(v: DecLike): Dec {
  if (v === null || v === undefined || v === '') return new Decimal(0);
  return new Decimal(v as Prisma.Decimal.Value);
}

/** Round half-up to 2 dp. */
export function r2(v: DecLike): Dec {
  return D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function sum(values: DecLike[]): Dec {
  return values.reduce<Dec>((acc, v) => acc.plus(D(v)), new Decimal(0));
}

export function toMinor(v: DecLike): number {
  return r2(v).times(100).toNumber();
}

export function fromMinor(v: number | string): Dec {
  return r2(new Decimal(v).dividedBy(100));
}

const SYMBOL: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };

/** ₦7,900,000.00 — for API error messages and emails. */
export function fmt(v: DecLike, currency = 'NGN'): string {
  const d = r2(v);
  const neg = d.isNegative();
  const [i, f] = d.abs().toFixed(2).split('.');
  const body = `${SYMBOL[currency] ?? currency + ' '}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${f}`;
  return neg ? `−${body}` : body;
}

/** Plain formatting for PDFs (Helvetica has no naira glyph). */
export function fmtPdf(v: DecLike, currency = 'NGN'): string {
  const d = r2(v);
  const [i, f] = d.abs().toFixed(2).split('.');
  return `${d.isNegative() ? '-' : ''}${currency} ${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${f}`;
}

/** Convert a Decimal-bearing object tree into JSON-friendly strings. */
export function num(v: DecLike): number {
  return D(v).toNumber();
}
