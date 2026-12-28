'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { date, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { Card, Empty, ErrorBox, Money, QuoteChip, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The status tabs.
const TABS = ['ALL', 'DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED', 'REJECTED', 'EXPIRED'] as const;
type Tab = (typeof TABS)[number];

// The quotations list.
function Quotations() {
  const router = useRouter();
  const params = useSearchParams();
  // Chosen tab.
  const [tab, setTab] = useState<Tab>('ALL');
  // Search text.
  const [search, setSearch] = useState(params.get('search') ?? '');
  // The quotations.
  const { data, error, loading, reload } = useApi<any[]>('/quotations');
  // How many in each tab.
  const counts = useMemo(
    () =>
      Object.fromEntries(
        TABS.map((t) => [t, (data ?? []).filter((q) => t === 'ALL' || q.status === t).length]),
      ),
    [data],
  );
  // Filter by tab and search.
  const rows = (data ?? []).filter(
    (q) =>
      (tab === 'ALL' || q.status === tab) &&
      (!search || `${q.number} ${q.title} ${q.client.name}`.toLowerCase().includes(search.toLowerCase())),
  );
  return (
    <Page
      title="Quotations"
      sub="Proposals, discounts and conversion to projects"
      eyebrow="01 — Business"
      // Start a new quotation.
      actions={
        <Link className="btn primary" href="/quotations/new">
          <Icon name="plus" />
          New quotation
        </Link>
      }
    >
      {/* Tabs. */}
      <Tabs
        value={tab}
        onChange={setTab}
        items={TABS.map((t) => ({
          value: t,
          label: t === 'ALL' ? 'All' : t[0] + t.slice(1).toLowerCase(),
          count: counts[t],
        }))}
      />
      <Card
        pad={false}
        title={
          // Search box.
          <input
            className="input"
            style={{ width: 300, maxWidth: '100%' }}
            aria-label="Search quotations"
            placeholder="Search number, title or client"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        }
      >
        {/* Error, loading, empty, or the list. */}
        {error ? (
          <div className="card-body">
            <ErrorBox message={error} onRetry={reload} />
          </div>
        ) : loading ? (
          <Skeleton rows={6} cols={6} />
        ) : !rows.length ? (
          <Empty
            title="No quotations here."
            action={
              <Link className="btn primary" href="/quotations/new">
                Create a quotation
              </Link>
            }
          />
        ) : (
          <>
            {/* Table for wide screens. */}
            <div className="table-wrap wide-table">
              <table className="t">
                <thead>
                  <tr>
                    <th>Quotation</th>
                    <th>Client</th>
                    <th>Issued</th>
                    <th>Valid until</th>
                    <th className="num">Discount</th>
                    <th className="num">Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((q) => (
                    <tr key={q.id} className="click" onClick={() => router.push(`/quotations/${q.id}`)}>
                      <td>
                        <Link
                          className="mono"
                          href={`/quotations/${q.id}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {q.number}
                        </Link>
                        <div className="sub">{q.title}</div>
                      </td>
                      <td>{q.client.name}</td>
                      <td className="nowrap">{date(q.issueDate)}</td>
                      <td className="nowrap">{date(q.validUntil)}</td>
                      <td className="num">
                        {Number(q.discountPercent) ? `${Number(q.discountPercent)}%` : '—'}
                      </td>
                      <td className="num">
                        <Money v={q.total} currency={q.currency} />
                      </td>
                      <td>
                        <QuoteChip status={q.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* List for phones. */}
            <div className="mobile-list">
              {rows.map((q) => (
                <Link key={q.id} href={`/quotations/${q.id}`} className="mobile-item">
                  <span className="mono">{q.number}</span>
                  <QuoteChip status={q.status} />
                  <span className="muted small">{q.client.name}</span>
                  <span className="num small">{money(q.total, q.currency)}</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}

// The Quotations page.
export default function QuotationsPage() {
  return (
    <Suspense fallback={null}>
      <Quotations />
    </Suspense>
  );
}
