'use client';
import Link from 'next/link';
import { useState } from 'react';
import { date, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Card, Empty, ErrorBox, Kpi, PaymentChip, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Payment method names.
const METHOD: Record<string, string> = {
  CARD: 'Card',
  VIRTUAL_ACCOUNT: 'Virtual account',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
  OTHER: 'Other',
};

// The payments page.
export default function PaymentsPage() {
  const toast = useToast();
  // Payments and links.
  const { data, error, loading, reload } = useApi<any>('/payments');
  // Which tab.
  const [tab, setTab] = useState<'payments' | 'links'>('payments');
  const payments: any[] = data?.payments ?? [];
  const links: any[] = data?.links ?? [];
  // Successful payments only.
  const ok = payments.filter((p) => p.status === 'SUCCESSFUL');
  // Those from this month.
  const thisMonth = ok.filter(
    (p) => (p.paidAt ?? p.createdAt).slice(0, 7) === new Date().toISOString().slice(0, 7),
  );
  // Those paid through Bachs.
  const online = ok.filter((p) => p.provider === 'bachs');
  // Those still waiting.
  const review = payments.filter(
    (p) => p.status === 'PENDING' || p.status === 'PENDING_VERIFICATION' || p.status === 'REVIEW',
  );
  return (
    <Page
      title="Payments"
      sub="Money received against invoices, and the links clients pay through"
      eyebrow="01 — Business"
      actions={
        // Money not yet in the bank.
        <Link className="btn" href="/transactions?view=settlement">
          <Icon name="bank" />
          Awaiting settlement
        </Link>
      }
    >
      {error && <ErrorBox message={error} onRetry={reload} />}
      <div className="grid g4">
        <Kpi
          // Headline numbers.
          loading={loading}
          label="Received this month"
          value={money(
            thisMonth.reduce((a, p) => a + n(p.amount) * n(p.fxRate || 1), 0),
            'NGN',
            { dp: 0 },
          )}
          foot={`${thisMonth.length} payments`}
        />
        <Kpi
          loading={loading}
          label="Paid online"
          value={String(online.length)}
          foot={`Fees ${money(online.reduce((a, p) => a + n(p.fee), 0))}`}
        />
        <Kpi
          loading={loading}
          label="Active payment links"
          value={String(links.length)}
          foot="Open invoices only"
        />
        <Kpi
          loading={loading}
          label="Needs review"
          value={String(review.length)}
          foot={review.length ? 'Client-reported transfers' : 'Nothing waiting'}
        />
      </div>
      <div className="mt16">
        <Tabs
          value={tab}
          // Tabs.
          onChange={setTab}
          items={[
            { value: 'payments', label: 'Payments', count: payments.length },
            { value: 'links', label: 'Payment links', count: links.length },
          ]}
        />
      </div>
      <Card pad={false}>
        {loading && !data ? (
          <Skeleton rows={6} cols={6} />
        ) : tab === 'payments' ? (
          !payments.length ? (
            // Payments tab.
            <Empty title="No payments yet. They appear here when a client pays or you record a payment." />
          ) : (
            <>
              <div className="table-wrap wide-table">
                <table className="t">
                  {/* Table for wide screens. */}
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th>Client</th>
                      <th>Invoice</th>
                      <th>Method</th>
                      <th className="num">Fee</th>
                      <th className="num">Amount</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="mono">{p.receiptNumber ?? '—'}</td>
                        <td className="nowrap">{date(p.paidAt ?? p.createdAt)}</td>
                        <td>{p.client?.name}</td>
                        <td>
                          {p.invoice ? (
                            <Link className="link mono" href={`/invoices/${p.invoice.id}`}>
                              {p.invoice.number}
                            </Link>
                          ) : (
                            <Link className="link" href={`/hardware/orders/${p.hardwareOrderId}`}>
                              Hardware deposit
                            </Link>
                          )}
                        </td>
                        <td>
                          {METHOD[p.method]}
                          <div className="sub mono">{p.providerRef ?? p.metadata?.reference ?? ''}</div>
                        </td>
                        <td className="num">{n(p.fee) ? money(p.fee) : '—'}</td>
                        <td className="num">{money(p.amount, p.currency)}</td>
                        <td>
                          <PaymentChip status={p.status} />
                        </td>
                        <td>
                          {p.status === 'SUCCESSFUL' && (
                            <a
                              className="btn sm"
                              href={`/api/invoices/receipts/${p.id}/pdf`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Receipt
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-list">
                {payments.map((p) => (
                  // List for phones.
                  <Link
                    key={p.id}
                    href={p.invoice ? `/invoices/${p.invoice.id}` : `/hardware/orders/${p.hardwareOrderId}`}
                    className="mobile-item"
                  >
                    <span className="mono">{p.receiptNumber ?? p.invoice?.number ?? 'Deposit'}</span>
                    <PaymentChip status={p.status} />
                    <span className="muted small">
                      {p.client?.name} · {METHOD[p.method]} · {date(p.paidAt ?? p.createdAt)}
                    </span>
                    <span className="num">{money(p.amount, p.currency)}</span>
                  </Link>
                ))}
              </div>
            </>
          )
        ) : !links.length ? (
          <Empty
            // Links tab.
            title="No active payment links. Generate one from an issued invoice."
            action={
              <Link className="btn" href="/invoices?status=ISSUED">
                Open issued invoices
              </Link>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Client</th>
                  <th>Methods</th>
                  <th>Expires</th>
                  <th className="num">Balance</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {links.map((l) => (
                  <tr key={l.id}>
                    <td>
                      {l.invoice ? (
                        // What each link pays for.
                        <Link className="link mono" href={`/invoices/${l.invoice.id}`}>
                          {l.invoice.number}
                        </Link>
                      ) : (
                        <Link className="link mono" href={`/hardware/orders/${l.hardwareOrderId}`}>
                          {l.hardwareOrder?.number ?? 'Hardware order'}
                        </Link>
                      )}
                    </td>
                    <td>{l.invoice?.client.name ?? l.hardwareOrder?.client.name}</td>
                    <td className="small">{l.methods.map((m: string) => METHOD[m]).join(' · ')}</td>
                    <td className="nowrap">{date(l.expiresAt)}</td>
                    <td className="num">
                      {l.invoice
                        ? money(
                            n(l.invoice.total) - n(l.invoice.amountPaid) - n(l.invoice.creditedAmount),
                            l.invoice.currency,
                          )
                        : money(l.amount ?? l.hardwareOrder?.total)}
                    </td>
                    <td className="nowrap">
                      <button
                        className="btn sm"
                        // Copy the link.
                        onClick={async () => {
                          await navigator.clipboard.writeText(l.url).catch(() => undefined);
                          toast('Payment link copied.');
                        }}
                      >
                        <Icon name="copy" size={14} />
                        Copy
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
