'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { post } from '@/lib/api';
import { date, money, n, pct } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwCosts, hwSell } from '@/lib/roles';
import { whatsapp } from '@/lib/sales';
import { Activity } from '@/components/Activity';
import { Page } from '@/components/Page';
import { HardwareQuoteEditor } from '@/components/HardwareQuoteEditor';
import { DocButtons } from '@/components/SalesBits';
import { useToast } from '@/components/Toast';
import { Card, ErrorBox, QuoteChip, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function HardwareQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const { user } = useUser();
  const sell = hwSell(user.role);
  const costs = hwCosts(user.role);
  const { data: q, error, loading, reload, setData } = useApi<any>(`/hardware/quotes/${id}`);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const crumbs = [{ label: 'Hardware quotations', href: '/hardware/quotes' }, { label: q?.number ?? 'Quotation' }];
  if (error)
    return (
      <Page title="Quotation" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  if (!q || loading)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </Page>
    );

  const run = async (f: () => Promise<any>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
    setBusy(false);
  };
  const mark = (status: string) => run(async () => setData(await post(`/hardware/quotes/${id}/status`, { status })));
  const convert = () =>
    run(async () => {
      const o = await post<any>(`/hardware/quotes/${id}/convert`);
      router.push(`/hardware/orders/${o.id}`);
    });

  if (editing)
    return (
      <Page title={`Edit ${q.number}`} crumbs={crumbs}>
        <HardwareQuoteEditor
          quote={q}
          onSaved={(saved) => {
            setData(saved);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </Page>
    );

  const waiting = q.approval?.status === 'PENDING';
  return (
    <Page
      crumbs={crumbs}
      title={q.number}
      sub={q.client.name}
      actions={
        <>
          <QuoteChip status={q.expired ? 'EXPIRED' : q.status} />
          <DocButtons kind="quotation" id={q.id} label="Quotation PDF" email={q.client.email} />
          {sell && ['DRAFT', 'SENT', 'REJECTED'].includes(q.status) && (
            <button className="btn" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          {sell && q.status === 'DRAFT' && (
            <button className="btn primary" disabled={busy || waiting} onClick={() => mark('SENT')}>
              Mark sent
            </button>
          )}
          {sell && q.status === 'SENT' && (
            <>
              <button className="btn" disabled={busy} onClick={() => mark('REJECTED')}>
                Customer said no
              </button>
              <button className="btn primary" disabled={busy || q.expired} onClick={() => mark('ACCEPTED')}>
                Customer accepted
              </button>
            </>
          )}
          {sell && q.status === 'ACCEPTED' && (
            <button className="btn primary" disabled={busy} onClick={convert}>
              Create order
            </button>
          )}
        </>
      }
    >
      {waiting && <div className="alert warn">A price is below the minimum margin. Waiting for the Founder’s approval.</div>}
      {q.approval?.status === 'REJECTED' && q.status === 'DRAFT' && (
        <div className="alert bad">The price was not approved{q.approval.comment ? `: ${q.approval.comment}` : '.'}</div>
      )}
      {q.order && (
        <div className="alert ok">
          <div>
            This quotation became order{' '}
            <Link className="link mono" href={`/hardware/orders/${q.order.id}`}>
              {q.order.number}
            </Link>
            .
          </div>
        </div>
      )}
      <div className="grid g-2-1" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Card pad={false} title="Items" sub={`Valid until ${date(q.validUntil)}`}>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Price each</th>
                    {costs && <th className="num">Landed cost each</th>}
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {q.lines.map((l: any) => (
                    <tr key={l.id}>
                      <td>{l.description}</td>
                      <td className="num">{l.quantity}</td>
                      <td className="num">{money(l.unitPrice)}</td>
                      {costs && <td className="num">{l.landedCost === null ? '—' : money(l.landedCost)}</td>}
                      <td className="num">{money(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {q.notes && <Card title="Note">{q.notes}</Card>}
          <Card title="History">
            <Activity items={q.activity} />
          </Card>
        </div>
        <div className="stack">
          <Card title="Totals">
            <dl className="kv">
              <dt>Goods</dt>
              <dd>{money(q.lines.reduce((a: number, l: any) => a + n(l.amount), 0))}</dd>
              <dt>Delivery</dt>
              <dd>{money(q.deliveryCharge)}</dd>
              <dt>Discount</dt>
              <dd>{money(q.discountAmount)}</dd>
              <dt>VAT {n(q.vatRate)}%</dt>
              <dd>{money(q.vatAmount)}</dd>
              <dt>Total</dt>
              <dd>
                <strong>{money(q.total)}</strong>
              </dd>
            </dl>
          </Card>
          {costs && q.estimate && (
            <Card title="Estimated profit" sub="From the costs saved on this quotation. Not shown to the customer.">
              <dl className="kv">
                <dt>Cost</dt>
                <dd>{q.estimate.cost === null ? 'A cost is missing' : money(q.estimate.cost)}</dd>
                <dt>Profit</dt>
                <dd>{q.estimate.profit === null ? '—' : money(q.estimate.profit)}</dd>
                <dt>Margin</dt>
                <dd>{pct(q.estimate.margin)}</dd>
              </dl>
            </Card>
          )}
          {q.client.phone && (
            <a
              className="btn"
              target="_blank"
              rel="noreferrer"
              href={whatsapp(q.client.phone, `Hello ${q.client.name}, your NexCove quotation ${q.number} for ${money(q.total)} is ready. It is valid until ${date(q.validUntil)}.`)}
            >
              Message on WhatsApp
            </a>
          )}
        </div>
      </div>
    </Page>
  );
}
