'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { qs } from '@/lib/api';
import { date, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { payLabel, stageLabel } from '@/lib/sales';
import { hwSell } from '@/lib/roles';
import { useUser } from '@/lib/user';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { Status } from '@/components/SalesBits';
import { Card, Chip, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Flags: payment status, and overdue.
function Flags({ o }: { o: any }) {
  return (
    <>
      <Status of={payLabel(o.payment.state)} />
      {o.payment.overdue && <Chip tone="bad">Overdue</Chip>}
    </>
  );
}

// The list of hardware orders.
export default function OrdersPage() {
  const router = useRouter();
  const { user } = useUser();
  // Stage filter.
  const [stage, setStage] = useState('');
  // The orders.
  const { data, error, loading, reload } = useApi<any[]>(`/hardware/orders${qs({ stage })}`);
  return (
    <Page
      title="Hardware orders"
      eyebrow="Hardware"
      sub="Create an order here, or turn an accepted quotation into one."
      // Only sales roles can add one.
      actions={
        hwSell(user.role) && (
          <Link className="btn primary" href="/hardware/orders/new">
            <Icon name="plus" />
            New order
          </Link>
        )
      }
    >
      {/* Stage buttons. */}
      <div className="seg" role="group" aria-label="Stage">
        {[
          ['', 'All'],
          ['CONFIRMED', 'Confirmed'],
          ['PROCUREMENT', 'Buying'],
          ['COMPLETED', 'Completed'],
          ['CANCELLED', 'Cancelled'],
        ].map(([v, l]) => (
          <button key={v} aria-pressed={stage === v} onClick={() => setStage(v)}>
            {l}
          </button>
        ))}
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      <Card pad={false} className="mt16">
        {/* Loading, empty, or the list. */}
        {loading && !data ? (
          <Skeleton rows={5} />
        ) : !data?.length ? (
          <Empty title="No orders here." />
        ) : (
          <>
            {/* Table for wide screens. */}
            <div className="table-wrap wide-table">
              <table className="t">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Expected</th>
                    <th className="num">Total</th>
                    <th className="num">Balance</th>
                    <th>Stage</th>
                    <th>Money</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((o) => (
                    <tr key={o.id} className="click" onClick={() => router.push(`/hardware/orders/${o.id}`)}>
                      <td>
                        <Link className="link mono" href={`/hardware/orders/${o.id}`}>
                          {o.number}
                        </Link>
                      </td>
                      <td>{o.client.name}</td>
                      <td className="nowrap">{o.expectedDate ? date(o.expectedDate) : '—'}</td>
                      <td className="num">{money(o.total)}</td>
                      <td className="num">{money(o.payment.balance)}</td>
                      <td>
                        <Status of={stageLabel(o.stage)} />
                      </td>
                      <td>
                        <Flags o={o} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* List for phones. */}
            <div className="mobile-list">
              {data.map((o) => (
                <Link key={o.id} href={`/hardware/orders/${o.id}`} className="mobile-item">
                  <span className="mono">{o.number}</span>
                  <Status of={stageLabel(o.stage)} />
                  <span className="muted small clip">{o.client.name}</span>
                  <span className="num">{money(o.total)}</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}
