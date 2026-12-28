'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { qs } from '@/lib/api';
import { money } from '@/lib/format';
import { AVAILABILITY, availabilityOf, CatNode, flatCategories } from '@/lib/hardware';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwCosts, hwEdit } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { ProductDrawer } from '@/components/ProductDrawer';
import { ProductImportModal } from '@/components/ProductImportModal';
import { Card, Chip, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Price: with and without VAT, or on request.
function Price({ p }: { p: any }) {
  if (p.sellingPrice === null || p.sellingPrice === undefined)
    return <span className="muted">Price on request</span>;
  return (
    <>
      {money(p.sellingPrice, p.currency)}
      <div className="sub">{money(p.priceIncVat, p.currency)} with VAT</div>
    </>
  );
}

// The catalogue list.
function Products() {
  const params = useSearchParams();
  const router = useRouter();
  const { user } = useUser();
  // May they see costs?
  const costs = hwCosts(user.role);
  // Search text.
  const [search, setSearch] = useState(params.get('search') ?? '');
  // The search after a pause.
  const [term, setTerm] = useState(search);
  // Category filter.
  const [categoryId, setCategoryId] = useState(params.get('categoryId') ?? '');
  // Availability filter.
  const [availability, setAvailability] = useState('');
  // Active, archived or all.
  const [status, setStatus] = useState('ACTIVE');
  // Page number.
  const [page, setPage] = useState(1);
  // Is the new product panel open?
  const [drawer, setDrawer] = useState(false);
  // Is the import popup open?
  const [importing, setImporting] = useState(false);
  // Wait until typing stops, then go to page 1.
  useEffect(() => {
    const t = setTimeout(() => {
      setTerm(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);
  // Current filters.
  const filters = { search: term, categoryId, availability, status };
  // The products.
  const { data, error, loading, reload } = useApi<any>(
    `/hardware/products${qs({ ...filters, page, pageSize: 50 })}`,
  );
  // Categories for the filter.
  const { data: tree } = useApi<CatNode[]>('/hardware/categories');
  const cats = flatCategories(tree);
  // Number of pages.
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  // Is any filter on?
  const filtered = !!(term || categoryId || availability || status !== 'ACTIVE');

  return (
    <Page
      title="Products"
      eyebrow="Hardware"
      sub={
        costs
          ? 'The NexCove Hardware catalogue. Prices are before VAT; VAT is shown with each price.'
          : 'Selling prices are before VAT; the price with VAT is shown underneath.'
      }
      actions={
        <>
          <a className="btn" href={`/api/hardware/products/export.csv${qs(filters)}`}>
            <Icon name="download" />
            Export CSV
            {/* Export, import and add. */}
          </a>
          {hwEdit(user.role) && (
            <button className="btn" onClick={() => setImporting(true)}>
              <Icon name="upload" />
              Import
            </button>
          )}
          {hwEdit(user.role) && (
            <button className="btn primary" onClick={() => setDrawer(true)}>
              <Icon name="plus" />
              New product
            </button>
          )}
        </>
      }
    >
      <Card
        pad={false}
        title={
          <div className="row wrap" style={{ gap: 8 }}>
            <div className="field" style={{ width: 280, maxWidth: '100%' }}>
              <label className="sr-only" htmlFor="ps">
                Search products
              </label>
              {/* Search box. */}
              <input
                id="ps"
                className="input"
                placeholder="Search name, SKU, brand or model"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {/* Category filter. */}
            <div className="field" style={{ width: 220, maxWidth: '100%' }}>
              <label className="sr-only" htmlFor="pc">
                Category
              </label>
              <select
                id="pc"
                className="input"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            {/* Availability filter. */}
            <div className="field" style={{ width: 220, maxWidth: '100%' }}>
              <label className="sr-only" htmlFor="pa">
                Availability
              </label>
              <select
                id="pa"
                className="input"
                value={availability}
                onChange={(e) => {
                  setAvailability(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Any availability</option>
                {AVAILABILITY.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ width: 140 }}>
              <label className="sr-only" htmlFor="pst">
                Status
              </label>
              <select
                // Status filter.
                id="pst"
                className="input"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ACTIVE">Active</option>
                <option value="ARCHIVED">Archived</option>
                <option value="ALL">All</option>
              </select>
            </div>
          </div>
        }
      >
        {error ? (
          <div className="card-body">
            <ErrorBox message={error} onRetry={reload} />
          </div>
        ) : loading && !data ? (
          // Error, loading, empty, or the list.
          <Skeleton rows={8} cols={5} />
        ) : !data?.rows.length ? (
          <Empty
            title={filtered ? 'No products match these filters.' : 'The catalogue is empty.'}
            action={
              filtered ? (
                <button
                  className="btn"
                  onClick={() => {
                    setSearch('');
                    setCategoryId('');
                    setAvailability('');
                    setStatus('ACTIVE');
                  }}
                >
                  Clear filters
                </button>
              ) : (
                hwEdit(user.role) && (
                  <div className="row">
                    <button className="btn" onClick={() => setImporting(true)}>
                      Import a CSV
                    </button>
                    <button className="btn primary" onClick={() => setDrawer(true)}>
                      Add the first product
                    </button>
                  </div>
                )
              )
            }
          />
        ) : (
          <>
            <div className="table-wrap wide-table">
              <table className="t">
                <thead>
                  <tr>
                    <th>Product</th>
                    {/* Table for wide screens. */}
                    <th>Category</th>
                    <th>Availability</th>
                    {costs && <th className="num">Suppliers</th>}
                    <th className="num">Selling price</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((p: any) => (
                    <tr
                      key={p.id}
                      className="click"
                      onClick={() => router.push(`/hardware/products/${p.id}`)}
                    >
                      <td>
                        <Link href={`/hardware/products/${p.id}`} onClick={(e) => e.stopPropagation()}>
                          <strong>{p.name}</strong>
                        </Link>
                        <div className="sub">
                          <span className="mono">{p.sku}</span>
                          {(p.brand || p.model) && <> · {[p.brand, p.model].filter(Boolean).join(' ')}</>}
                          {p.status === 'ARCHIVED' && <> · Archived</>}
                        </div>
                      </td>
                      <td className="small">{p.categoryPath}</td>
                      <td>
                        <Chip tone={availabilityOf(p.availability).tone}>
                          {availabilityOf(p.availability).label}
                        </Chip>
                      </td>
                      {costs && (
                        <td className="num">{p.supplierCount || <span className="muted">—</span>}</td>
                      )}
                      <td className="num nowrap">
                        <Price p={p} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {data.rows.map((p: any) => (
                <Link key={p.id} href={`/hardware/products/${p.id}`} className="mobile-item">
                  <strong className="clip">{p.name}</strong>
                  <span className="num small">
                    {/* List for phones. */}
                    {p.sellingPrice ? (
                      money(p.priceIncVat, p.currency)
                    ) : (
                      <span className="muted">On request</span>
                    )}
                  </span>
                  <span className="muted small clip">
                    <span className="mono">{p.sku}</span> · {p.categoryPath}
                  </span>
                  <span className="small">{p.sellingPrice ? 'with VAT' : ''}</span>
                  <span style={{ gridColumn: '1 / -1' }}>
                    <Chip tone={availabilityOf(p.availability).tone}>
                      {availabilityOf(p.availability).label}
                    </Chip>
                  </span>
                </Link>
              ))}
            </div>
            <div className="card-body between small muted">
              <span>
                {data.total} product{data.total === 1 ? '' : 's'}
                {pages > 1 && ` · page ${page} of ${pages}`}
              </span>
              {/* Page controls. */}
              {pages > 1 && (
                <span className="row">
                  <button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    Previous
                  </button>
                  <button className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                    Next
                  </button>
                </span>
              )}
            </div>
          </>
        )}
      </Card>
      {drawer && (
        <ProductDrawer
          role={user.role}
          onClose={() => setDrawer(false)}
          onSaved={(p) => router.push(`/hardware/products/${p.id}`)}
          // New product and import popups.
        />
      )}
      {importing && <ProductImportModal onClose={() => setImporting(false)} onDone={reload} />}
    </Page>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={null}>
      <Products />
    </Suspense>
    // The Products page.
  );
}
