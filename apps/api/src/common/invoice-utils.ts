import { InvoiceStatus } from '@prisma/client';
import { D, Dec, r2 } from './money';
import { daysBetween, today } from './dates';

// Invoice statuses that can still be paid.
export const OPEN_STATUSES: InvoiceStatus[] = ['ISSUED', 'PARTIALLY_PAID'];

// balanceOf: what is still owed on an invoice.
export function balanceOf(inv: {
  total: Dec | number | string;
  amountPaid: Dec | number | string;
  creditedAmount?: Dec | number | string | null;
}): Dec {
  // Total, less money paid, less credit notes.
  return r2(D(inv.total).minus(D(inv.amountPaid)).minus(D(inv.creditedAmount)));
}

// isOpen: can this invoice still be paid?
export function isOpen(inv: { status: InvoiceStatus }) {
  // True for the open statuses.
  return OPEN_STATUSES.includes(inv.status);
}

// overdueDays: how many days past due, or zero.
export function overdueDays(inv: { status: InvoiceStatus; dueDate: Date }, asOf: Date = today()): number {
  // Closed invoices are never overdue.
  if (!isOpen(inv)) return 0;
  // Days from the due date to the chosen date.
  const d = daysBetween(inv.dueDate, asOf);
  // Never report a negative number.
  return d > 0 ? d : 0;
}

// One line of a quotation or invoice.
export interface LineInput {
  // How many.
  quantity: number | string | Dec;
  // Price of one.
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
  // Each line's amount: quantity times price.
  const amounts = lines.map((l) => r2(D(l.quantity).times(D(l.unitPrice))));
  // Add the line amounts.
  const subtotal = r2(amounts.reduce((a, b) => a.plus(b), D(0)));
  // A fixed discount wins if given...
  const discountAmount =
    opts.discountAmount !== undefined && opts.discountAmount !== null
      ? // ...rounded to two places.
        r2(opts.discountAmount)
      : // Otherwise work it out from the percentage.
        r2(subtotal.times(D(opts.discountPercent ?? 0)).dividedBy(100));
  // Subtotal after the discount.
  const net = r2(subtotal.minus(discountAmount));
  // VAT on the discounted amount.
  const vatAmount = r2(net.times(D(opts.vatRate)).dividedBy(100));
  // What the client pays.
  const total = r2(net.plus(vatAmount));
  // Return every figure.
  return { amounts, subtotal, discountAmount, net, vatAmount, total };
}
