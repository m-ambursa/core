'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { qs } from '@/lib/api';
import { date } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwEdit } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { SupplierDrawer } from '@/components/SupplierDrawer';
import { Card, Chip, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function SuppliersPage() {
  const router = useRouter();
  const { user } = useUser();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState('active');
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTerm(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  const { data, error, loading, reload } = useApi<any[]>(
    `/hardware/suppliers${qs({ search: term, status })}`,
  );
  const cats = (s: any) => s.categories.map((c: any) => c.name).join(', ') || '—';
  return (
    <Page
      title="Suppliers"
      eyebrow="Hardware"
      sub="Who we buy from, their terms and how reliable they have been. Visible to Procurement and management only."
      actions={
        hwEdit(user.role) && (
          <button className="btn primary" onClick={() => setDrawer(true)}>
            <Icon name="plus" />
            New supplier
          </button>
        )
      }
    >
      <Card
        pad={false}
        title={
          <div className="row wrap">
            <div className="field" style={{ width: 280, maxWidth: '100%' }}>
              <label className="sr-only" htmlFor="ss">
                Search suppliers
              </label>
              <input
                id="ss"
                className="input"
                placeholder="Search name, code, contact or location"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="seg" role="group" aria-label="Status">
              {[
                ['active', 'Active'],
                ['inactive', 'Inactive'],
                ['all', 'All'],
              ].map(([v, l]) => (
                <button key={v} aria-pressed={status === v} onClick={() => setStatus(v)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {error ? (
          <div className="card-body">
            <ErrorBox message={error} onRetry={reload} />
          </div>
        ) : loading && !data ? (
          <Skeleton rows={5} cols={5} />
        ) : !data?.length ? (
          <Empty
            title={
              term
                ? `No suppliers match “${term}”.`
                : status === 'active'
                  ? 'No suppliers yet.'
                  : 'No suppliers here.'
            }
            action={
              !term &&
              status === 'active' &&
              hwEdit(user.role) && (
                <button className="btn primary" onClick={() => setDrawer(true)}>
                  Add the first supplier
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
                    <th>Supplier</th>
                    <th>Contact</th>
                    <th>Supplies</th>
                    <th className="num">Products</th>
                    <th>Last price</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((s) => (
                    <tr
                      key={s.id}
                      className="click"
                      onClick={() => router.push(`/hardware/suppliers/${s.id}`)}
                    >
                      <td>
                        <Link href={`/hardware/suppliers/${s.id}`} onClick={(e) => e.stopPropagation()}>
                          <strong>{s.name}</strong>
                        </Link>
                        <div className="sub">
                          <span className="mono">{s.code}</span> · {s.location ?? '—'}
                        </div>
                      </td>
                      <td>
                        {s.contactPerson ?? <span className="muted">—</span>}
                        <div className="sub">{s.phone}</div>
                      </td>
                      <td className="small">{cats(s)}</td>
                      <td className="num">{s.productCount}</td>
                      <td className="small nowrap">{s.lastQuotedOn ? date(s.lastQuotedOn) : '—'}</td>
                      <td>
                        {s.active ? (
                          <Chip tone="ok" plain>
                            Active
                          </Chip>
                        ) : (
                          <Chip>Inactive</Chip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {data.map((s) => (
                <Link key={s.id} href={`/hardware/suppliers/${s.id}`} className="mobile-item">
                  <strong className="clip">{s.name}</strong>
                  <span className="small">{s.productCount} products</span>
                  <span className="muted small clip">
                    {s.code} · {s.location ?? '—'}
                  </span>
                  <span className="small muted">{s.lastQuotedOn ? date(s.lastQuotedOn) : ''}</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </Card>
      {drawer && (
        <SupplierDrawer
          onClose={() => setDrawer(false)}
          onSaved={(s) => router.push(`/hardware/suppliers/${s.id}`)}
        />
      )}
    </Page>
  );
}
