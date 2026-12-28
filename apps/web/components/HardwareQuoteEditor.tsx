'use client';
import { useState } from 'react';
import { patch, post } from '@/lib/api';
import { money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwCosts, hwSell } from '@/lib/roles';
import { Icon } from './Icon';
import { ClientSelect } from './SalesBits';
import { Card, Field } from './ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// One item being typed.
type Line = {
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  supplierQuoteId?: string;
  supplierPrice: string;
  transport: string;
  handling: string;
  otherCost: string;
};

// blank: an empty item.
const blank = (): Line => ({
  productId: '',
  description: '',
  quantity: '1',
  unitPrice: '',
  supplierPrice: '',
  transport: '',
  handling: '',
  otherCost: '',
});
// text: a saved number for a box; zero shows empty.
const text = (v: unknown) => (v === null || v === undefined || Number(v) === 0 ? '' : String(Number(v)));
// opt: a typed number, or nothing.
const opt = (v: string) => (v.trim() === '' ? undefined : Number(v));

/** Create or edit a hardware quotation. The server works out the totals, costs and approvals. */
// The quotation form.
export function HardwareQuoteEditor({
  quote,
  clientId,
  enquiryId,
  onSaved,
  onCancel,
  saveLabel = 'Save quotation',
  extra,
}: {
  quote?: any;
  clientId?: string;
  enquiryId?: string;
  onSaved: (q: any) => void;
  onCancel: () => void;
  saveLabel?: string;
  /** Shown above the buttons, for choices made at the moment of saving. */
  extra?: React.ReactNode;
}) {
  // Who is signed in.
  const { user } = useUser();
  // May they see costs?
  const costs = hwCosts(user.role);
  // Products to choose.
  const { data: products } = useApi<{ rows: any[]; vatRate: number }>('/hardware/products?pageSize=200');
  // The customer.
  const [client, setClient] = useState<string>(quote?.clientId ?? clientId ?? '');
  // The items.
  const [lines, setLines] = useState<Line[]>(
    quote?.lines.map((l: any) => ({
      productId: l.productId ?? '',
      description: l.description,
      quantity: String(l.quantity),
      unitPrice: String(Number(l.unitPrice)),
      supplierQuoteId: l.supplierQuoteId ?? undefined,
      supplierPrice: text(l.supplierPrice),
      transport: text(l.transport),
      handling: text(l.handling),
      otherCost: text(l.otherCost),
    })) ?? [blank()],
  );
  // Discount.
  const [discount, setDiscount] = useState(text(quote?.discountAmount));
  // Delivery.
  const [delivery, setDelivery] = useState(text(quote?.deliveryCharge));
  // Expiry date.
  const [validUntil, setValidUntil] = useState(
    quote && !quote.expired ? String(quote.validUntil).slice(0, 10) : '',
  );
  // Note.
  const [notes, setNotes] = useState(quote?.notes ?? '');
  // Error.
  const [error, setError] = useState<string | null>(null);
  // Saving.
  const [busy, setBusy] = useState(false);

  // change: update one item.
  const change = (i: number, v: Partial<Line>) =>
    setLines(lines.map((l, k) => (k === i ? { ...l, ...v } : l)));
  // choose: fill an item from the catalogue.
  const choose = (i: number, productId: string) => {
    const p = products?.rows.find((x) => x.id === productId);
    change(i, {
      productId,
      description: p ? [p.name, p.model].filter(Boolean).join(' · ') : '',
      unitPrice: p?.currency === 'NGN' && p.sellingPrice ? String(Number(p.sellingPrice)) : '',
      supplierQuoteId: undefined,
      supplierPrice: '',
    });
  };
  // Goods total.
  const goods = lines.reduce((a, l) => a + n(l.quantity) * n(l.unitPrice), 0);

  // save: send the quotation.
  const save = async () => {
    if (!client) return setError('Choose a customer.');
    setBusy(true);
    setError(null);
    // What to send.
    const body = {
      clientId: client,
      enquiryId: quote?.enquiryId ?? enquiryId ?? undefined,
      validUntil: validUntil || undefined,
      discountAmount: opt(discount) ?? 0,
      deliveryCharge: opt(delivery) ?? 0,
      notes: notes.trim() || undefined,
      lines: lines.map((l) => ({
        productId: l.productId || undefined,
        description: l.description.trim() || undefined,
        quantity: Math.floor(n(l.quantity)),
        unitPrice: opt(l.unitPrice),
        // Costs only from people who see them.
        ...(costs
          ? {
              // A typed supplier price replaces the saved supplier quote.
              supplierQuoteId: l.supplierQuoteId,
              supplierPrice: opt(l.supplierPrice),
              transport: opt(l.transport),
              handling: opt(l.handling),
              otherCost: opt(l.otherCost),
            }
          : {}),
      })),
    };
    // Create or update.
    try {
      onSaved(
        quote ? await patch(`/hardware/quotes/${quote.id}`, body) : await post('/hardware/quotes', body),
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  // input: one box of an item.
  const input = (i: number, k: keyof Line, label: string, type = 'number') => (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          className="input"
          type={type}
          min={type === 'number' ? 0 : undefined}
          value={lines[i][k] as string}
          onChange={(e) =>
            change(i, {
              [k]: e.target.value,
              // A typed price drops the saved supplier quote.
              ...(k === 'supplierPrice' ? { supplierQuoteId: undefined } : {}),
            })
          }
        />
      )}
    </Field>
  );

  // The form.
  return (
    <div className="stack">
      {error && (
        <div className="alert bad" role="alert">
          {error}
        </div>
      )}
      {/* Customer and expiry. */}
      <Card title="Customer">
        <div className="form-grid">
          <ClientSelect value={client} onChange={setClient} canAdd={hwSell(user.role)} />
          <Field label="Valid until" hint="Two weeks from today if left empty">
            {(id) => (
              <input
                id={id}
                type="date"
                className="input"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
              />
            )}
          </Field>
        </div>
      </Card>
      {/* Each item: */}
      {lines.map((l, i) => (
        <Card
          key={i}
          title={`Item ${i + 1}`}
          actions={
            lines.length > 1 && (
              <button className="btn sm ghost" onClick={() => setLines(lines.filter((_, k) => k !== i))}>
                Remove
              </button>
            )
          }
        >
          <div className="form-grid">
            {/* product, */}
            <Field label="Product">
              {(id) => (
                <select
                  id={id}
                  className="input"
                  value={l.productId}
                  onChange={(e) => choose(i, e.target.value)}
                >
                  <option value="">Not in the catalogue</option>
                  {products?.rows.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.model ? `· ${p.model}` : ''} ({p.sku})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {/* details, price and costs. */}
            {input(i, 'description', 'Description', 'text')}
            {input(i, 'quantity', 'Quantity')}
            {input(i, 'unitPrice', 'Selling price each (₦, before VAT)')}
            {costs && input(i, 'supplierPrice', 'Supplier price each (₦)')}
            {costs && input(i, 'transport', 'Transport each')}
            {costs && input(i, 'handling', 'Handling each')}
            {costs && input(i, 'otherCost', 'Other cost each')}
          </div>
          {costs && l.productId && !l.supplierPrice && (
            <p className="small muted mt8">
              Leave the supplier price empty to use the suggested supplier’s latest price.
            </p>
          )}
        </Card>
      ))}
      {/* Add an item. */}
      <div>
        <button className="btn" onClick={() => setLines([...lines, blank()])}>
          <Icon name="plus" />
          Add item
        </button>
      </div>
      {/* Delivery, discount, note and total. */}
      <Card title="Totals">
        <div className="form-grid">
          <Field label="Delivery charge (₦)">
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                className="input"
                value={delivery}
                onChange={(e) => setDelivery(e.target.value)}
              />
            )}
          </Field>
          <Field label="Discount (₦)">
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                className="input"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            )}
          </Field>
          <Field label="Note on the quotation" className="full">
            {(id) => (
              <textarea
                id={id}
                rows={2}
                className="input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            )}
          </Field>
        </div>
        <p className="mt8">
          <strong>{money(goods + n(delivery) - n(discount))}</strong>{' '}
          <span className="muted">before VAT</span>
        </p>
      </Card>
      {extra}
      {/* Buttons. */}
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : saveLabel}
        </button>
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
