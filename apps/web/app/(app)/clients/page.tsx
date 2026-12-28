'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { qs } from '@/lib/api';
import { money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { canEdit } from '@/lib/roles';
import { ClientDrawer } from '@/components/ClientDrawer';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { Card, Chip, Empty, ErrorBox, Money, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// status: overdue, balance due, prospect or current.
function status(c: any) {
  if (c.overdueCount > 0) return <Chip tone="bad">Overdue {c.maxDaysOverdue}d</Chip>;
  if (Number(c.outstanding) > 0) return <Chip tone="info">Balance due</Chip>;
  if (c.invoiceCount === 0) return <Chip tone="neutral">Prospect</Chip>;
  return <Chip tone="ok">Current</Chip>;
}

// The clients list.
function Clients() {
  const params = useSearchParams();
  const router = useRouter();
  const { user } = useUser();
  // Search text.
  const [search, setSearch] = useState(params.get('search') ?? '');
  // The search after a pause.
  const [term, setTerm] = useState(search);
  // Is the new client panel open?
  const [drawer, setDrawer] = useState(params.get('new') === '1');
  // Wait until typing stops.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  // The clients.
  const { data, error, loading, reload } = useApi<any[]>(`/clients${qs({ search: term })}`);

  return (
    <Page
      title="Clients"
      sub="Billing relationships, balances and payment behaviour"
      eyebrow="01 — Business"
      actions={
        canEdit(user.role) && (
          // Only editors can add one.
          <button className="btn primary" onClick={() => setDrawer(true)}>
            <Icon name="plus" />
            New client
          </button>
        )
      }
    >
      <Card
        pad={false}
        title={
          <div className="field" style={{ width: 320, maxWidth: '100%' }}>
            <label className="sr-only" htmlFor="cs">
              Search clients
            </label>
            {/* Search box. */}
            <input
              id="cs"
              className="input"
              placeholder="Search by name, code or city"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        }
      >
        {error ? (
          <div className="card-body">
            <ErrorBox message={error} onRetry={reload} />
          </div>
        ) : // Error, loading, empty, or the list.
        loading && !data ? (
          <Skeleton rows={6} cols={6} />
        ) : !data?.length ? (
          <Empty
            title={term ? `No clients match “${term}”.` : 'No clients yet.'}
            action={
              canEdit(user.role) && (
                <button className="btn primary" onClick={() => setDrawer(true)}>
                  Add the first client
                </button>
              )
            }
          />
        ) : (
          <>
            <div className="table-wrap wide-table">
              <table className="t">
                <thead>
                  <tr>
                    {/* Table for wide screens. */}
                    <th>Client</th>
                    <th>Primary contact</th>
                    <th className="num">Projects</th>
                    <th>Currency</th>
                    <th className="num">Lifetime billed</th>
                    <th className="num">Outstanding</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((c) => (
                    <tr key={c.id} className="click" onClick={() => router.push(`/clients/${c.id}`)}>
                      <td>
                        <Link href={`/clients/${c.id}`} onClick={(e) => e.stopPropagation()}>
                          <strong>{c.name}</strong>
                        </Link>
                        <div className="sub">
                          {c.city ?? '—'} · <span className="mono">{c.code}</span>
                        </div>
                      </td>
                      <td>
                        {c.primaryContact?.name ?? <span className="muted">—</span>}
                        <div className="sub">{c.primaryContact?.email}</div>
                      </td>
                      <td className="num">{c.projectCount}</td>
                      <td className="mono">{c.currency}</td>
                      <td className="num">
                        <Money v={c.lifetimeBilled} currency={c.currency} ngn={c.lifetimeBilledNgn} />
                      </td>
                      <td className="num">
                        <Money v={c.outstanding} currency={c.currency} ngn={c.outstandingNgn} />
                      </td>
                      <td>{status(c)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {data.map((c) => (
                <Link key={c.id} href={`/clients/${c.id}`} className="mobile-item">
                  <strong>{c.name}</strong>
                  {/* List for phones. */}
                  <span>{status(c)}</span>
                  <span className="muted small">
                    {c.code} · {c.city}
                  </span>
                  <span className="num small">{money(c.outstanding, c.currency)}</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </Card>
      {drawer && <ClientDrawer onClose={() => setDrawer(false)} onSaved={reload} />}
    </Page>
  );
}
// New client panel.

export default function ClientsPage() {
  return (
    <Suspense fallback={null}>
      <Clients />
      {/* The Clients page. */}
    </Suspense>
  );
}
