'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { post } from '@/lib/api';
import { Page } from '@/components/Page';
import { HardwareQuoteEditor } from '@/components/HardwareQuoteEditor';
import { useToast } from '@/components/Toast';
import { Card, Field } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * A sale agreed on the spot. It goes through the same steps as any other: a quotation, accepted,
 * turned into an order. So prices below the minimum margin still wait for the Founder.
 */
// NewOrder: make an order straight away.
function NewOrder() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  // Also make a proforma?
  const [proforma, setProforma] = useState(true);
  // Also make a payment link?
  const [link, setLink] = useState(true);
  // Amount on the link.
  const [amount, setAmount] = useState('');

  // create: turn the saved quotation into an order.
  const create = async (quote: any) => {
    const quotePage = `/hardware/quotes/${quote.id}`;
    // A low price waits for the Founder.
    if (quote.approval?.status === 'PENDING') {
      toast('Saved as a quotation. The price needs the Founder’s approval before it can be an order.', 'bad');
      return router.push(quotePage);
    }
    // The new order.
    let order: any;
    try {
      // Mark it sent and accepted, then convert it.
      await post(`/hardware/quotes/${quote.id}/status`, { status: 'SENT' });
      await post(`/hardware/quotes/${quote.id}/status`, { status: 'ACCEPTED' });
      order = await post(`/hardware/quotes/${quote.id}/convert`);
    } catch (e) {
      toast(`Saved as a quotation, but no order was made. ${(e as Error).message}`, 'bad');
      return router.push(quotePage);
    }
    try {
      // Make the proforma and payment link.
      if (proforma) await post(`/hardware/orders/${order.id}/proforma`);
      if (link)
        await post(`/hardware/orders/${order.id}/links`, {
          amount: amount.trim() ? Number(amount) : undefined,
          allowPartial: false,
        });
      toast(`Order ${order.number} created.`);
    } catch (e) {
      toast(`Order ${order.number} was created, but not everything with it. ${(e as Error).message}`, 'bad');
    }
    // Open the order.
    router.push(`/hardware/orders/${order.id}`);
  };

  // The form.
  return (
    <HardwareQuoteEditor
      clientId={params.get('clientId') ?? undefined}
      saveLabel="Create order"
      onSaved={create}
      onCancel={() => router.push('/hardware/orders')}
      // Extra choices for this order.
      extra={
        <Card title="With this order">
          <label className="check">
            <input type="checkbox" checked={proforma} onChange={(e) => setProforma(e.target.checked)} />
            Proforma invoice
          </label>
          <label className="check">
            <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
            Payment link
          </label>
          {link && (
            <div className="form-grid mt8">
              <Field label="Amount on the link (₦)" hint="Leave empty for the full total, or enter a deposit">
                {(id) => (
                  <input
                    id={id}
                    type="number"
                    min={0}
                    className="input"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                )}
              </Field>
            </div>
          )}
          <p className="small muted mt8">The final invoice is made when the order is delivered.</p>
        </Card>
      }
    />
  );
}

// The New order page.
export default function NewOrderPage() {
  return (
    <Page
      title="New order"
      crumbs={[{ label: 'Hardware orders', href: '/hardware/orders' }, { label: 'New' }]}
    >
      <Suspense>
        <NewOrder />
      </Suspense>
    </Page>
  );
}
