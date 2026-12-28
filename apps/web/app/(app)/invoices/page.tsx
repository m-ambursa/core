'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { qs } from '@/lib/api';
import { date, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { Card, Empty, ErrorBox, InvoiceChip, Money, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The status tabs.
const TABS = [
  ['ALL', 'All'],
  ['DRAFT', 'Drafts'],
  ['ISSUED', 'Issued'],
  ['PARTIALLY_PAID', 'Part-paid'],
  ['OVERDUE', 'Overdue'],
  ['PAID', 'Paid'],
  ['VOID', 'Void'],
] as const;
type Tab = (typeof TABS)[number][0];

// The invoices list.
function Invoices() {
  const router = useRouter();
  const params = useSearchParams();
  // Chosen tab, taken from the address.
  const [tab, setTab] = useState<Tab>((params.get('status') as Tab) ?? 'ALL');
  // Search text.
  const [search, setSearch] = useState(params.get('search') ?? '');
  // The search after a pause.
  const [term, setTerm] = useState(search);
  // Wait until typing stops.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  // The invoices.
  const { data, error, loading, reload } = useApi<any>(
    `/invoices${qs({ status: tab === 'ALL' ? undefined : tab, search: term })}`,
  );
  // Counts per tab.
  const counts = data?.counts ?? {};
  // Total for All (overdue is already counted).
  const all = Object.entries(counts)
    .filter(([k]) => k !== 'OVERDUE')
    .reduce((a, [, v]) => a + Number(v), 0);
  const rows: any[] = data?.rows ?? [];
  return (
    <Page
      title="Invoices"
      sub="Issue, collect and track every receivable"
      eyebrow="01 — Business"
      // Start a new invoice.
      actions={
        <Link className="btn primary" href="/invoices/new">
          <Icon name="plus" />
          New invoice
        </Link>
      }
    >
      {/* Tabs. */}
      <Tabs
        value={tab}
        onChange={setTab}
        items={TABS.map(([v, l]) => ({ value: v, label: l, count: v === 'ALL' ? all : (counts[v] ?? 0) }))}
      />
      <Card
        pad={false}
        title={
          // Search box.
          <input
            className="input"
            style={{ width: 300, maxWidth: '100%' }}
            aria-label="Search invoices"
            placeholder="Search number or client"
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
        ) : loading && !data ? (
          <Skeleton rows={6} cols={7} />
        ) : !rows.length ? (
          <Empty
            title={term ? `No invoices match “${term}”.` : 'No invoices in this view.'}
            action={
              <Link className="btn primary" href="/invoices/new">
                Create an invoice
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
                    <th>Invoice</th>
                    <th>Client</th>
                    <th>Issued</th>
                    <th>Due</th>
                    <th className="num">Total</th>
                    <th className="num">Balance</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} className="click" onClick={() => router.push(`/invoices/${i.id}`)}>
                      <td>
                        <Link
                          className="mono"
                          href={`/invoices/${i.id}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {i.number}
                        </Link>
                        <div className="sub">
                          {i.project?.name ?? (i.kind === 'ONE_OFF' ? 'One-off' : i.kind.toLowerCase())}
                        </div>
                      </td>
                      <td>{i.client.name}</td>
                      <td className="nowrap">{date(i.issueDate)}</td>
                      <td className="nowrap">{date(i.dueDate)}</td>
                      <td className="num">
                        <Money v={i.total} currency={i.currency} ngn={i.totalNgn} rate={i.fxRate} />
                      </td>
                      <td className="num">{money(i.balance, i.currency)}</td>
                      <td>
                        <InvoiceChip status={i.status} overdueDays={i.overdueDays} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* List for phones. */}
            <div className="mobile-list">
              {rows.map((i) => (
                <Link key={i.id} href={`/invoices/${i.id}`} className="mobile-item">
                  <span className="mono">{i.number}</span>
                  <InvoiceChip status={i.status} overdueDays={i.overdueDays} />
                  <span className="muted small">
                    {i.client.name} · due {date(i.dueDate)}
                  </span>
                  <span className="num">{money(i.balance, i.currency)}</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}

// The Invoices page.
export default function InvoicesPage() {
  return (
    <Suspense fallback={null}>
      <Invoices />
    </Suspense>
  );
}
