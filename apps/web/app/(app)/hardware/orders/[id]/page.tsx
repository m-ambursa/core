'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { patch, post } from '@/lib/api';
import { date, money, n, pct } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwBuy, hwCollect, hwCosts, hwLinks, hwSell, isFounder } from '@/lib/roles';
import { payLabel, refundLabel, stageLabel, whatsapp } from '@/lib/sales';
import { Activity } from '@/components/Activity';
import { Page } from '@/components/Page';
import { ActionModal, DocButtons, FieldDef, Status } from '@/components/SalesBits';
import { useToast } from '@/components/Toast';
import { Card, Chip, ErrorBox, PaymentChip, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Action = {
  title: string;
  submit: string;
  note?: string;
  destructive?: boolean;
  fields: FieldDef[];
  send: (body: Record<string, any>) => Promise<unknown>;
};

const ACCOUNTS: [string, string][] = [
  ['1100', 'Bank (1100)'],
  ['1110', 'Petty cash (1110)'],
];

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const { user } = useUser();
  const [sell, buy, collect, costs, links] = [hwSell, hwBuy, hwCollect, hwCosts, hwLinks].map((f) => f(user.role));
  const { data: o, error, loading, reload } = useApi<any>(`/hardware/orders/${id}`);
  // Only those who record purchases need the supplier list.
  const { data: suppliers } = useApi<any[]>(buy ? '/hardware/suppliers' : null);
  const [action, setAction] = useState<Action | null>(null);
  const crumbs = [{ label: 'Hardware orders', href: '/hardware/orders' }, { label: o?.number ?? 'Order' }];
  if (error)
    return (
      <Page title="Order" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  if (!o || (loading && o.id !== id))
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={8} />
        </div>
      </Page>
    );

  const open = o.stage !== 'CANCELLED' && !o.invoice;
  const act = (a: Action) => setAction(a);
  const done = async (p: Promise<unknown>, message: string) => {
    await p;
    toast(message);
    reload();
  };
  const activeLink = o.links.find((l: any) => l.usable);
  const phone = o.client.phone;

  const buyLine = (l: any) =>
    act({
      title: `Record purchase: ${l.description}`,
      submit: 'Record purchase',
      note: 'Choose the account if already paid. Leave it empty if the supplier is still owed.',
      fields: [
        { name: 'supplierId', label: 'Supplier', type: 'select', required: true, value: l.supplierId ?? '', options: (suppliers ?? []).map((s) => [s.id, s.name]) },
        { name: 'quantity', label: 'Quantity', type: 'number', required: true, value: String(Math.max(1, l.quantity - l.procuredQty)) },
        { name: 'unitCost', label: 'Cost each (₦)', type: 'number', required: true },
        { name: 'transport', label: 'Transport, total (₦)', type: 'number' },
        { name: 'otherCost', label: 'Other costs, total (₦)', type: 'number' },
        { name: 'supplierInvoice', label: 'Supplier invoice number' },
        { name: 'purchasedOn', label: 'Purchase date', type: 'date' },
        { name: 'paidFrom', label: 'Paid from', type: 'select', options: ACCOUNTS },
      ],
      send: (b) => done(post(`/hardware/orders/${id}/procurement`, { ...b, lineId: l.id }), 'Purchase recorded.'),
    });

  const deliver = () =>
    act({
      title: 'Record delivery',
      submit: 'Record delivery',
      note: 'The final delivery raises the invoice, applies any deposit and books the cost of the goods. It cannot be undone: a mistake is corrected with a credit note.',
      fields: [
        { name: 'deliveredTo', label: 'Received by', required: true },
        { name: 'method', label: 'How it was delivered', required: true, value: 'Delivery' },
        { name: 'deliveredOn', label: 'Date', type: 'date' },
        { name: 'cost', label: 'Delivery cost we paid (₦)', type: 'number' },
        { name: 'paidFrom', label: 'Cost paid from', type: 'select', options: ACCOUNTS },
        { name: 'proofNote', label: 'Proof of delivery note', type: 'area' },
        { name: 'isFinal', label: 'This completes the order', type: 'check', value: true },
      ],
      send: (b) => done(post(`/hardware/orders/${id}/delivery`, b), 'Delivery recorded.'),
    });

  return (
    <Page
      crumbs={crumbs}
      title={o.number}
      sub={o.client.name}
      actions={
        <>
          <Status of={stageLabel(o.stage)} />
          <Status of={payLabel(o.payment.state)} />
          {o.payment.overdue && <Chip tone="bad">Overdue</Chip>}
          {o.proformaNumber && <DocButtons kind="proforma" id={o.id} label="Proforma" email={o.client.email} />}
          {!o.proformaNumber && open && (sell || collect) && (
            <button className="btn" onClick={() => done(post(`/hardware/orders/${id}/proforma`), 'Proforma ready.').catch((e) => toast(e.message, 'bad'))}>
              Issue proforma
            </button>
          )}
          {o.invoice && <DocButtons kind="invoice" id={o.id} label="Invoice" email={o.client.email} />}
          {open && buy && (
            <button className="btn primary" onClick={deliver}>
              Record delivery
            </button>
          )}
        </>
      }
    >
      <div className="grid g-2-1" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Card pad={false} title="Items" sub={o.quote ? `From quotation ${o.quote.number}` : undefined}>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Bought</th>
                    <th className="num">Price each</th>
                    <th className="num">Amount</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {o.lines.map((l: any) => (
                    <tr key={l.id}>
                      <td>{l.description}</td>
                      <td className="num">{l.quantity}</td>
                      <td className="num">{l.procuredQty}</td>
                      <td className="num">{money(l.unitPrice)}</td>
                      <td className="num">{money(l.amount)}</td>
                      <td>
                        {open && buy && (
                          <button className="btn sm" onClick={() => buyLine(l)}>
                            Buy
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {costs && !!o.procurements?.length && (
            <Card pad={false} title="Purchases">
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Supplier</th>
                      <th className="num">Qty</th>
                      <th className="num">Total</th>
                      <th>Payment</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {o.procurements.map((p: any) => (
                      <tr key={p.id} className={p.reversedAt ? 'muted' : undefined}>
                        <td className="nowrap">{date(p.purchasedOn)}</td>
                        <td>{p.supplierName}</td>
                        <td className="num">{p.quantity}</td>
                        <td className="num">{money(p.total)}</td>
                        <td>{p.reversedAt ? 'Reversed' : p.paidOn ? `Paid ${date(p.paidOn)}` : 'Owed'}</td>
                        <td className="nowrap">
                          {!p.reversedAt && !p.paidOn && collect && (
                            <button
                              className="btn sm"
                              onClick={() =>
                                act({
                                  title: `Pay ${p.supplierName}`,
                                  submit: 'Record payment',
                                  note: 'Send the money yourself first. This records it in the books.',
                                  fields: [
                                    { name: 'paidFrom', label: 'Paid from', type: 'select', options: ACCOUNTS, required: true },
                                    { name: 'date', label: 'Date', type: 'date' },
                                  ],
                                  send: (b) => done(post(`/hardware/procurement/${p.id}/pay`, b), 'Supplier payment recorded.'),
                                })
                              }
                            >
                              Pay
                            </button>
                          )}
                          {!p.reversedAt && open && buy && (
                            <button
                              className="btn sm ghost"
                              onClick={() =>
                                act({
                                  title: 'Reverse this purchase',
                                  submit: 'Reverse',
                                  destructive: true,
                                  fields: [{ name: 'reason', label: 'Why', required: true }],
                                  send: (b) => done(post(`/hardware/procurement/${p.id}/reverse`, b), 'Purchase reversed.'),
                                })
                              }
                            >
                              Reverse
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {!!o.deliveries.length && (
            <Card title="Deliveries">
              {o.deliveries.map((d: any) => (
                <div key={d.id} className="mt8">
                  <strong>{date(d.deliveredOn)}</strong> · {d.method} · received by {d.deliveredTo}
                  {costs && n(d.cost) > 0 && <> · cost {money(d.cost)}</>}
                  {d.proofNote && <div className="small muted">{d.proofNote}</div>}
                </div>
              ))}
            </Card>
          )}

          <Card pad={false} title="Money received">
            {!o.payments.length ? (
              <div className="card-body muted">Nothing received yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th className="num">Amount</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {o.payments.map((p: any) => (
                      <tr key={p.id}>
                        <td className="mono">{p.receiptNumber ?? p.providerRef ?? '—'}</td>
                        <td className="nowrap">{date(p.paidAt ?? p.createdAt)}</td>
                        <td className="num">{money(p.amount)}</td>
                        <td>
                          <PaymentChip status={p.status} />
                        </td>
                        <td className="nowrap">
                          {p.status === 'SUCCESSFUL' && <DocButtons kind="receipt" id={p.id} label="Receipt" email={o.client.email} />}
                          {p.status === 'PENDING_VERIFICATION' && collect && (
                            <>
                              <button
                                className="btn sm primary"
                                onClick={() =>
                                  act({
                                    title: `Verify ${money(p.amount)}`,
                                    submit: 'I have seen it in the bank',
                                    note: 'Check the bank statement first. Verifying posts the money. If you also import that statement line, match it to this payment and do not record it again.',
                                    fields: [{ name: 'date', label: 'Date it arrived', type: 'date' }],
                                    send: (b) => done(post(`/hardware/transfers/${p.id}/verify`, b), 'Transfer verified.'),
                                  })
                                }
                              >
                                Verify
                              </button>
                              <button
                                className="btn sm ghost"
                                onClick={() =>
                                  act({
                                    title: 'Reject this transfer',
                                    submit: 'Reject',
                                    destructive: true,
                                    fields: [{ name: 'reason', label: 'Why', required: true }],
                                    send: (b) => done(post(`/hardware/transfers/${p.id}/reject`, b), 'Transfer rejected.'),
                                  })
                                }
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {(!!o.invoice?.creditNotes.length || !!o.refunds.length) && costs && (
            <Card title="Credit notes and refunds">
              {o.invoice?.creditNotes.map((c: any) => (
                <div key={c.id} className="row wrap mt8">
                  <span className="mono">{c.number}</span>
                  <span>{money(c.total)}</span>
                  <span className="muted small grow">{c.reason}</span>
                  <DocButtons kind="credit-note" id={c.id} label="Credit note" email={o.client.email} />
                </div>
              ))}
              {o.refunds.map((r: any) => (
                <div key={r.id} className="row wrap mt8">
                  <span className="mono">{r.number}</span>
                  <span>{money(r.amount)} refund</span>
                  <Status of={refundLabel(r.status)} />
                  <span className="muted small grow">{r.reason}</span>
                  {r.status === 'APPROVED' && collect && (
                    <button
                      className="btn sm"
                      onClick={() =>
                        act({
                          title: `Record refund ${r.number} as sent`,
                          submit: 'Record as sent',
                          note: 'Send the money yourself first. This records it in the books.',
                          fields: [
                            { name: 'paidFrom', label: 'Sent from', type: 'select', required: true, options: [...ACCOUNTS, ['1150', 'Bachs balance (1150)']] },
                            { name: 'reference', label: 'Bank reference' },
                            { name: 'date', label: 'Date', type: 'date' },
                          ],
                          send: (b) => done(post(`/hardware/refunds/${r.id}/paid`, b), 'Refund recorded.'),
                        })
                      }
                    >
                      Record as sent
                    </button>
                  )}
                  <DocButtons kind="refund-note" id={r.id} label="Refund note" email={o.client.email} />
                </div>
              ))}
            </Card>
          )}

          <Card title="History">
            <Activity items={o.activity} />
          </Card>
        </div>

        <div className="stack">
          <Card title="Money">
            <dl className="kv">
              <dt>Order total</dt>
              <dd>{money(o.total)}</dd>
              <dt>of which VAT</dt>
              <dd>{money(o.vatAmount)}</dd>
              <dt>Received</dt>
              <dd>{money(o.payment.paid)}</dd>
              <dt>Balance</dt>
              <dd>
                <strong>{money(o.payment.balance)}</strong>
              </dd>
              {o.invoice && (
                <>
                  <dt>Invoice</dt>
                  <dd className="mono">{o.invoice.number}</dd>
                  <dt>Due</dt>
                  <dd>{date(o.invoice.dueDate)}</dd>
                </>
              )}
            </dl>
            {o.stage !== 'CANCELLED' && n(o.payment.balance) > 0 && (
              <div className="row wrap mt12">
                {links && (
                  <button
                    className="btn sm primary"
                    onClick={() =>
                      act({
                        title: 'Create payment link',
                        submit: 'Create link',
                        note: 'For a deposit, enter the deposit amount. Leave it empty to ask for the whole balance.',
                        fields: [
                          { name: 'amount', label: 'Amount (₦)', type: 'number' },
                          { name: 'allowPartial', label: 'Let the customer pay part of it', type: 'check' },
                        ],
                        send: (b) => done(post(`/hardware/orders/${id}/links`, b), 'Payment link created.'),
                      })
                    }
                  >
                    Payment link
                  </button>
                )}
                {(sell || collect) && (
                  <button
                    className="btn sm"
                    onClick={() =>
                      act({
                        title: 'Customer says they transferred',
                        submit: 'Send for checking',
                        note: 'Nothing is posted until Finance sees it in the bank.',
                        fields: [
                          { name: 'amount', label: 'Amount (₦)', type: 'number', required: true },
                          { name: 'reference', label: 'Reference or sender' },
                          { name: 'date', label: 'Date', type: 'date' },
                        ],
                        send: (b) => done(post(`/hardware/orders/${id}/transfers`, b), 'Sent to Finance to check.'),
                      })
                    }
                  >
                    Bank transfer
                  </button>
                )}
              </div>
            )}
            {activeLink && (
              <div className="row wrap mt8">
                <button
                  className="btn sm"
                  onClick={async () => {
                    await navigator.clipboard.writeText(activeLink.url).catch(() => undefined);
                    toast('Payment link copied.');
                  }}
                >
                  Copy link
                </button>
                {phone && (
                  <a
                    className="btn sm"
                    target="_blank"
                    rel="noreferrer"
                    href={whatsapp(phone, `Hello ${o.client.name}, here is the payment link for NexCove order ${o.number}: ${activeLink.url}`)}
                  >
                    Send on WhatsApp
                  </a>
                )}
              </div>
            )}
          </Card>

          {o.profit && (
            <Card title="Profit" sub="Before VAT. Each figure uses the costs recorded at that time.">
              <dl className="kv">
                {[
                  ['estimated', 'Quoted'],
                  ['expected', 'Ordered'],
                  ['actual', 'Actual'],
                ].map(([k, label]) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <dt>{label}</dt>
                    <dd>{o.profit[k] ? `${money(o.profit[k].profit)} (${pct(o.profit[k].margin)})` : 'Not known yet'}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}

          <Card title="Details">
            <dl className="kv">
              <dt>Expected</dt>
              <dd>{o.expectedDate ? date(o.expectedDate) : '—'}</dd>
              <dt>Notes</dt>
              <dd>{o.notes || '—'}</dd>
              {o.cancelReason && (
                <>
                  <dt>Cancelled because</dt>
                  <dd>{o.cancelReason}</dd>
                </>
              )}
            </dl>
            <div className="row wrap mt12">
              {sell && o.stage !== 'CANCELLED' && (
                <button
                  className="btn sm"
                  onClick={() =>
                    act({
                      title: 'Edit details',
                      submit: 'Save',
                      fields: [
                        { name: 'expectedDate', label: 'Expected delivery', type: 'date', value: o.expectedDate?.slice(0, 10) ?? '' },
                        { name: 'notes', label: 'Notes', type: 'area', value: o.notes ?? '' },
                      ],
                      send: (b) => done(patch(`/hardware/orders/${id}`, b), 'Saved.'),
                    })
                  }
                >
                  Edit details
                </button>
              )}
              {collect && o.invoice && (
                <button
                  className="btn sm"
                  onClick={() =>
                    act({
                      title: `Credit ${o.invoice.number}`,
                      submit: 'Raise credit note',
                      note: 'Enter the amount including VAT. It reduces what the customer owes; anything already paid can then be refunded.',
                      fields: [
                        { name: 'amount', label: 'Amount (₦)', type: 'number', required: true },
                        { name: 'reason', label: 'Why', required: true },
                      ],
                      send: (b) => done(post(`/hardware/orders/${id}/credit-notes`, b), 'Credit note raised.'),
                    })
                  }
                >
                  Credit note
                </button>
              )}
              {collect && n(o.payment.paid) > 0 && (
                <button
                  className="btn sm"
                  onClick={() =>
                    act({
                      title: 'Ask for a refund',
                      submit: 'Request refund',
                      note: 'The Founder approves it. Nothing is sent automatically.',
                      fields: [
                        { name: 'amount', label: 'Amount (₦)', type: 'number', required: true },
                        { name: 'reason', label: 'Why', required: true },
                      ],
                      send: (b) => done(post(`/hardware/orders/${id}/refunds`, b), 'Refund recorded for approval.'),
                    })
                  }
                >
                  Refund
                </button>
              )}
              {isFounder(user.role) && open && (
                <button
                  className="btn sm danger"
                  onClick={() =>
                    act({
                      title: `Cancel ${o.number}`,
                      submit: 'Cancel order',
                      destructive: true,
                      note: 'Reverse any purchases first. A deposit stays held until you refund it.',
                      fields: [{ name: 'reason', label: 'Why', required: true }],
                      send: (b) => done(post(`/hardware/orders/${id}/cancel`, b), 'Order cancelled.'),
                    })
                  }
                >
                  Cancel order
                </button>
              )}
            </div>
            {o.quote && (
              <p className="mt12">
                <Link className="link" href={`/hardware/quotes/${o.quote.id}`}>
                  Open the quotation
                </Link>
              </p>
            )}
          </Card>
        </div>
      </div>
      {action && (
        <ActionModal
          title={action.title}
          note={action.note}
          destructive={action.destructive}
          submitLabel={action.submit}
          fields={action.fields}
          onSubmit={action.send}
          onClose={() => setAction(null)}
        />
      )}
    </Page>
  );
}
