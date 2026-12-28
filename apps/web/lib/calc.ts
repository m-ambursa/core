// Display-side mirror of the API's totals (the API is the source of truth).
// r2: round to 2 decimals.
export const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

// A line being typed.
export interface Line {
  description: string;
  details?: string;
  quantity: string;
  unit?: string;
  unitPrice: string;
  incomeAccountCode?: string;
}

// totals: subtotal, discount, VAT and total.
export function totals(lines: Line[], discountPercent: number, vatRate: number, discountAmount?: number) {
  // Each line.
  const amounts = lines.map((l) => r2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)));
  // Subtotal.
  const subtotal = r2(amounts.reduce((a, b) => a + b, 0));
  // Discount, as an amount or percentage.
  const discount =
    discountAmount !== undefined ? r2(discountAmount) : r2((subtotal * (discountPercent || 0)) / 100);
  // After discount.
  const net = r2(subtotal - discount);
  // VAT.
  const vat = r2((net * (vatRate || 0)) / 100);
  return { amounts, subtotal, discount, net, vat, total: r2(net + vat) };
}

// blankLine: an empty line.
export const blankLine = (): Line => ({
  description: '',
  quantity: '1',
  unitPrice: '',
  incomeAccountCode: '4010',
});
