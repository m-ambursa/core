'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { qs } from '@/lib/api';
import { date, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwSell } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { Card, Empty, ErrorBox, QuoteChip, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The list of hardware quotations.
export default function HardwareQuotesPage() {
  const router = useRouter();
  const { user } = useUser();
  // Status filter.
  const [status, setStatus] = useState('');
  // The quotations.
  const { data, error, loading, reload } = useApi<any[]>(`/hardware/quotes${qs({ status })}`);
  return (
    <Page
      title="Hardware quotations"
      eyebrow="Hardware"
      // Only sales roles can add one.
      actions={
        hwSell(user.role) && (
          <Link className="btn primary" href="/hardware/quotes/new">
            <Icon name="plus" />
            New quotation
          </Link>
        )
      }
    >
      {/* Status buttons. */}
      <div className="seg" role="group" aria-label="Status">
        {[
          ['', 'All'],
          ['DRAFT', 'Draft'],
          ['SENT', 'Sent'],
          ['ACCEPTED', 'Accepted'],
          ['CONVERTED', 'Converted'],
          ['REJECTED', 'Rejected'],
        ].map(([v, l]) => (
          <button key={v} aria-pressed={status === v} onClick={() => setStatus(v)}>
            {l}
          </button>
        ))}
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      <Card pad={false} className="mt16">
        {loading && !data ? (
          <Skeleton rows={5} />
        ) : !data?.length ? (
          <Empty title="No quotations here." />
        ) : (
          <>
            <div className="table-wrap wide-table">
              {/* Loading, empty, or the list. */}
              <table className="t">
                <thead>
                  <tr>
                    <th>Quotation</th>
                    <th>Customer</th>
                    <th>Issued</th>
                    {/* Table for wide screens. */}
                    <th>Valid until</th>
                    <th className="num">Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((q) => (
                    <tr key={q.id} className="click" onClick={() => router.push(`/hardware/quotes/${q.id}`)}>
                      <td>
                        <Link className="link mono" href={`/hardware/quotes/${q.id}`}>
                          {q.number}
                        </Link>
                      </td>
                      <td>{q.client.name}</td>
                      <td className="nowrap">{date(q.issueDate)}</td>
                      <td className="nowrap">{date(q.validUntil)}</td>
                      <td className="num">{money(q.total)}</td>
                      <td>
                        <QuoteChip status={q.expired ? 'EXPIRED' : q.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* List for phones. */}
            <div className="mobile-list">
              {data.map((q) => (
                <Link key={q.id} href={`/hardware/quotes/${q.id}`} className="mobile-item">
                  <span className="mono">{q.number}</span>
                  <QuoteChip status={q.expired ? 'EXPIRED' : q.status} />
                  <span className="muted small clip">{q.client.name}</span>
                  <span className="num">{money(q.total)}</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}
