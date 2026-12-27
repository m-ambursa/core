import { InvoiceStatus } from '@prisma/client';
import { D, Dec, r2 } from './money';
import { daysBetween, today } from './dates';

export const OPEN_STATUSES: InvoiceStatus[] = ['ISSUED', 'PARTIALLY_PAID'];

export function balanceOf(inv: {
  total: Dec | number | string;
  amountPaid: Dec | number | string;
  creditedAmount?: Dec | number | string | null;
}): Dec {
  return r2(D(inv.total).minus(D(inv.amountPaid)).minus(D(inv.creditedAmount)));
}

export function isOpen(inv: { status: InvoiceStatus }) {
  return OPEN_STATUSES.includes(inv.status);
}

export function overdueDays(inv: { status: InvoiceStatus; dueDate: Date }, asOf: Date = today()): number {
  if (!isOpen(inv)) return 0;
  const d = daysBetween(inv.dueDate, asOf);
  return d > 0 ? d : 0;
}

export interface LineInput {
  quantity: number | string | Dec;
  unitPrice: number | string | Dec;
}

/** Totals shared by quotations and invoices: VAT is charged on the discounted subtotal. */
export function computeTotals(
  lines: LineInput[],
  opts: {
    discountPercent?: number | Dec | string;
    discountAmount?: number | Dec | string;
    vatRate: number | Dec | string;
  },
) {
  const amounts = lines.map((l) => r2(D(l.quantity).times(D(l.unitPrice))));
  const subtotal = r2(amounts.reduce((a, b) => a.plus(b), D(0)));
  const discountAmount =
    opts.discountAmount !== undefined && opts.discountAmount !== null
      ? r2(opts.discountAmount)
      : r2(subtotal.times(D(opts.discountPercent ?? 0)).dividedBy(100));
  const net = r2(subtotal.minus(discountAmount));
  const vatAmount = r2(net.times(D(opts.vatRate)).dividedBy(100));
  const total = r2(net.plus(vatAmount));
  return { amounts, subtotal, discountAmount, net, vatAmount, total };
}
