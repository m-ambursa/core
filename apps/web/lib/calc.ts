// Display-side mirror of the API's totals (the API is the source of truth).
export const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

export interface Line {
  description: string;
  details?: string;
  quantity: string;
  unit?: string;
  unitPrice: string;
  incomeAccountCode?: string;
}

export function totals(lines: Line[], discountPercent: number, vatRate: number, discountAmount?: number) {
  const amounts = lines.map((l) => r2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)));
  const subtotal = r2(amounts.reduce((a, b) => a + b, 0));
  const discount =
    discountAmount !== undefined ? r2(discountAmount) : r2((subtotal * (discountPercent || 0)) / 100);
  const net = r2(subtotal - discount);
  const vat = r2((net * (vatRate || 0)) / 100);
  return { amounts, subtotal, discount, net, vat, total: r2(net + vat) };
}

export const blankLine = (): Line => ({
  description: '',
  quantity: '1',
  unitPrice: '',
  incomeAccountCode: '4010',
});
