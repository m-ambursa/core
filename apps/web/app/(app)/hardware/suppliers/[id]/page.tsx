'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { get, patch } from '@/lib/api';
import { date, money } from '@/lib/format';
import { supplierAvailabilityOf } from '@/lib/hardware';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwEdit } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Confirm, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { SupplierDrawer } from '@/components/SupplierDrawer';
import { SupplierQuoteModal } from '@/components/SupplierQuoteModal';
import { useToast } from '@/components/Toast';
import { Card, Chip, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// One supplier's page.
export default function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useUser();
  const toast = useToast();
  // May they edit?
  const editable = hwEdit(user.role);
  // The supplier.
  const { data: s, error, loading, reload } = useApi<any>(`/hardware/suppliers/${id}`);
  // Editing?
  const [edit, setEdit] = useState(false);
  // Price popup.
  const [quote, setQuote] = useState<{ linkId?: string; name?: string } | null>(null);
  // Price history popup.
  const [history, setHistory] = useState<{ name: string; data: any | null; error?: string } | null>(null);
  // Confirm switching active or inactive.
  const [toggle, setToggle] = useState(false);
  // Working.
  const [busy, setBusy] = useState(false);
  // Breadcrumbs.
  const crumbs = [{ label: 'Suppliers', href: '/hardware/suppliers' }, { label: s?.code ?? 'Supplier' }];
  // Load failed.
  if (error)
    return (
      <Page title="Supplier" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  // Still loading.
  if (loading && !s)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </Page>
    );
  if (!s) return null;

  // openHistory: load every price for a product.
  const openHistory = async (link: any) => {
    setHistory({ name: link.product.name, data: null });
    try {
      setHistory({
        name: link.product.name,
        data: await get<any>(`/hardware/supplier-products/${link.id}/quotes`),
      });
    } catch (e) {
      setHistory({ name: link.product.name, data: null, error: (e as Error).message });
    }
  };
  // doToggle: mark active or inactive.
  const doToggle = async () => {
    setBusy(true);
    try {
      await patch(`/hardware/suppliers/${id}`, { active: !s.active });
      toast(s.active ? `${s.name} marked inactive.` : `${s.name} reactivated.`);
      setToggle(false);
      reload();
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <Page
      crumbs={crumbs}
      title={
        <span>
          {s.name}
          {/* Code, location and status. */}
          <div className="sub muted" style={{ fontSize: 13, fontWeight: 400 }}>
            <span className="mono">{s.code}</span>
            {s.location && <> · {s.location}</>}
            {!s.active && <> · Inactive</>}
          </div>
        </span>
      }
      // Buttons for editors.
      actions={
        editable && (
          <>
            <button className="btn ghost" onClick={() => setToggle(true)}>
              {s.active ? 'Mark inactive' : 'Reactivate'}
            </button>
            <button className="btn" onClick={() => setEdit(true)}>
              <Icon name="edit" />
              Edit
            </button>
            {s.active && (
              <button className="btn primary" onClick={() => setQuote({})}>
                <Icon name="plus" />
                Add product price
              </button>
            )}
          </>
        )
      }
    >
      <div className="grid g-1-2">
        <div className="stack">
          {/* Contact details and terms. */}
          <Card title="Contact and terms">
            <dl className="kv">
              <dt>Contact</dt>
              <dd>{s.contactPerson ?? '—'}</dd>
              <dt>Phone</dt>
              <dd>
                {s.phone ? (
                  <a className="link" href={`tel:${s.phone}`}>
                    {s.phone}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt>Email</dt>
              <dd>
                {s.email ? (
                  <a className="link" href={`mailto:${s.email}`}>
                    {s.email}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt>Website</dt>
              <dd>{s.website ?? '—'}</dd>
              <dt>Payment terms</dt>
              <dd>{s.paymentTerms ?? '—'}</dd>
              <dt>Delivery</dt>
              <dd>{s.deliveryArrangements ?? '—'}</dd>
              <dt>Supplies</dt>
              <dd>{s.categories.map((c: any) => c.name).join(', ') || '—'}</dd>
            </dl>
          </Card>
          {/* Notes. */}
          {(s.reliabilityNotes || s.remarks) && (
            <Card title="Notes">
              {s.reliabilityNotes && (
                <>
                  <div className="eyebrow">Reliability</div>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{s.reliabilityNotes}</p>
                </>
              )}
              {s.remarks && (
                <>
                  <div className="eyebrow">Remarks</div>
                  <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{s.remarks}</p>
                </>
              )}
            </Card>
          )}
        </div>
        {/* Products and their latest prices. */}
        <Card
          pad={false}
          title="Products and latest prices"
          sub="Open a row’s history to see every price this supplier has quoted."
        >
          {!s.products.length ? (
            <Empty
              title="No products linked yet."
              action={
                editable &&
                s.active && (
                  <button className="btn primary" onClick={() => setQuote({})}>
                    Add a product price
                  </button>
                )
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="t compact">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Availability</th>
                    <th className="num">Latest price</th>
                    <th>Quoted</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {s.products.map((l: any) => (
                    <tr key={l.id}>
                      {/* Product. */}
                      <td>
                        <Link className="link" href={`/hardware/products/${l.product.id}`}>
                          {l.product.name}
                        </Link>
                        <div className="sub mono">
                          {l.product.sku}
                          {l.supplierModel && ` · ${l.supplierModel}`}
                        </div>
                      </td>
                      {/* Availability. */}
                      <td>
                        <Chip tone={supplierAvailabilityOf(l.availability).tone}>
                          {supplierAvailabilityOf(l.availability).label}
                        </Chip>
                        {l.leadTimeDays !== null && <div className="sub">{l.leadTimeDays} day lead time</div>}
                      </td>
                      {/* Latest price. */}
                      <td className="num nowrap">
                        {l.latestQuote ? money(l.latestQuote.price, l.latestQuote.currency) : '—'}
                      </td>
                      <td className="small nowrap">{l.latestQuote ? date(l.latestQuote.quotedOn) : '—'}</td>
                      <td className="nowrap">
                        {/* History and new price. */}
                        <button className="btn sm ghost" onClick={() => openHistory(l)}>
                          History ({l.quoteCount})
                        </button>
                        {editable && s.active && (
                          <button
                            className="btn sm"
                            onClick={() => setQuote({ linkId: l.id, name: l.product.name })}
                          >
                            New price
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      {/* Edit panel. */}
      {edit && <SupplierDrawer supplier={s} onClose={() => setEdit(false)} onSaved={reload} />}
      {/* Price popup. */}
      {quote && (
        <SupplierQuoteModal
          supplierId={id}
          linkId={quote.linkId}
          productName={quote.name}
          onClose={() => setQuote(null)}
          onDone={reload}
        />
      )}
      {/* Confirm popup. */}
      {toggle && (
        <Confirm
          title={s.active ? `Mark ${s.name} inactive?` : `Reactivate ${s.name}?`}
          confirmLabel={s.active ? 'Mark inactive' : 'Reactivate'}
          busy={busy}
          onConfirm={doToggle}
          onClose={() => setToggle(false)}
          body={
            s.active
              ? 'Their prices stay in the history but are no longer suggested in supplier comparisons.'
              : 'Their latest prices count in supplier comparisons again.'
          }
        />
      )}
      {/* Price history. */}
      {history && (
        <Modal
          wide
          title={`Price history: ${history.name}`}
          onClose={() => setHistory(null)}
          footer={
            <button className="btn primary" onClick={() => setHistory(null)}>
              Close
            </button>
          }
        >
          {history.error ? (
            <ErrorBox message={history.error} />
          ) : !history.data ? (
            <Skeleton rows={4} cols={4} />
          ) : !history.data.quotes.length ? (
            <Empty title="No prices recorded yet." />
          ) : (
            <div className="table-wrap">
              <table className="t compact">
                <thead>
                  <tr>
                    <th>Quoted</th>
                    <th className="num">Price</th>
                    <th>Valid until</th>
                    <th>Reference</th>
                    <th>In stock</th>
                    <th>Entered by</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.quotes.map((q: any) => (
                    <tr key={q.id}>
                      <td className="nowrap">{date(q.quotedOn)}</td>
                      <td className="num">{money(q.price, q.currency)}</td>
                      <td className="small">{q.validUntil ? date(q.validUntil) : '—'}</td>
                      <td className="mono small">{q.reference ?? '—'}</td>
                      <td>{q.availabilityConfirmed ? 'Confirmed' : '—'}</td>
                      <td className="small">{q.enteredBy ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
    </Page>
  );
}
