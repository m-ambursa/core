'use client';
import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { api, patch, post, qs } from '@/lib/api';
import { date, dateTime, money, pct } from '@/lib/format';
import { availabilityOf, marginTone, supplierAvailabilityOf } from '@/lib/hardware';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwCosts, hwEdit, hwPrice } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Confirm, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { ProductDrawer } from '@/components/ProductDrawer';
import { SupplierQuoteModal } from '@/components/SupplierQuoteModal';
import { useToast } from '@/components/Toast';
import { Card, Chip, Empty, ErrorBox, Kpi, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// One product.
export default function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // Who is signed in.
  const { user } = useUser();
  // Success messages.
  const toast = useToast();
  // May they see supplier costs?
  const costs = hwCosts(user.role);
  // Load the product.
  const { data: p, error, loading, reload } = useApi<any>(`/hardware/products/${id}`);
  // Extra costs added when comparing suppliers.
  const [extra, setExtra] = useState({ transport: '', handling: '', other: '', quantity: '1' });
  // Supplier comparison, only for those who see costs.
  const {
    data: cmp,
    error: cmpError,
    loading: cmpLoading,
    reload: reloadCmp,
  } = useApi<any>(costs ? `/hardware/products/${id}/comparison${qs(extra)}` : null);
  // Is the edit panel open?
  const [edit, setEdit] = useState(false);
  // Price popup.
  const [pricing, setPricing] = useState<{ price: string } | null>(null);
  // Supplier price popup.
  const [quote, setQuote] = useState<{ linkId?: string } | null>(null);
  // Confirm archive?
  const [archive, setArchive] = useState(false);
  // Working.
  const [busy, setBusy] = useState(false);
  // Image to remove.
  const [removeImg, setRemoveImg] = useState<string | null>(null);
  // Upload error.
  const [imgErr, setImgErr] = useState<string | null>(null);
  // The hidden file input.
  const fileRef = useRef<HTMLInputElement>(null);
  // Path back to the list.
  const crumbs = [{ label: 'Products', href: '/hardware/products' }, { label: p?.sku ?? 'Product' }];
  // refresh: reload product and comparison.
  const refresh = () => {
    reload();
    if (costs) reloadCmp();
  };

  // Error.
  if (error)
    return (
      <Page title="Product" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  // Loading.
  if (loading && !p)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </Page>
    );
  if (!p) return null;
  // Availability label.
  const av = availabilityOf(p.availability);
  // Archived?
  const archived = p.status === 'ARCHIVED';

  // upload: check the image, then send it.
  const upload = async (file?: File | null) => {
    setImgErr(null);
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setImgErr('Upload a JPG, PNG or WebP image.');
    if (file.size > 4 * 1024 * 1024) return setImgErr('The image is larger than 4 MB.');
    const fd = new FormData();
    fd.append('file', file);
    setBusy(true);
    try {
      await api(`/hardware/products/${id}/images`, { method: 'POST', body: fd });
      toast('Image added.');
      reload();
    } catch (e) {
      setImgErr((e as Error).message);
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  };
  // doRemoveImg: delete an image.
  const doRemoveImg = async () => {
    if (!removeImg) return;
    setBusy(true);
    try {
      await api(`/hardware/products/${id}/images/${removeImg}`, { method: 'DELETE' });
      toast('Image removed.');
      reload();
      setRemoveImg(null);
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };
  // doArchive: archive or restore.
  const doArchive = async () => {
    setBusy(true);
    try {
      await post(`/hardware/products/${id}/status`, { status: archived ? 'ACTIVE' : 'ARCHIVED' });
      toast(archived ? `${p.name} restored.` : `${p.name} archived.`);
      reload();
      setArchive(false);
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <Page
      // Category, name, codes and buttons.
      crumbs={crumbs}
      eyebrow={p.categoryPath}
      title={
        <span>
          {p.name}
          <div className="sub muted" style={{ fontSize: 13, fontWeight: 400 }}>
            <span className="mono">{p.sku}</span>
            {(p.brand || p.model) && <> · {[p.brand, p.model].filter(Boolean).join(' ')}</>}
          </div>
        </span>
      }
      actions={
        <>
          {hwPrice(user.role) && !archived && (
            <button className="btn" onClick={() => setPricing({ price: p.sellingPrice ?? '' })}>
              {p.sellingPrice ? 'Change price' : 'Set price'}
            </button>
          )}
          {hwEdit(user.role) && (
            <button className="btn ghost" onClick={() => setArchive(true)}>
              {archived ? 'Restore' : 'Archive'}
            </button>
          )}
          {hwEdit(user.role) && (
            <button className="btn primary" onClick={() => setEdit(true)}>
              <Icon name="edit" />
              Edit details
            </button>
          )}
        </>
      }
    >
      {/* Archived warning. */}
      {archived && (
        <div className="alert warn" role="status" style={{ marginBottom: 16 }}>
          This product is archived. It is hidden from the catalogue and cannot be added to new quotations.
        </div>
      )}
      {/* Price, VAT and margin. */}
      <div className={`grid ${costs ? 'g4' : 'g3'}`}>
        <Kpi
          label="Selling price (before VAT)"
          value={p.sellingPrice ? money(p.sellingPrice, p.currency) : '—'}
          foot={p.sellingPrice ? `${p.currency} · set by Finance` : 'Price on request'}
        />
        <Kpi
          label={`VAT (${p.vatRate}%)`}
          value={p.vatAmount ? money(p.vatAmount, p.currency) : '—'}
          foot="Added on quotations and invoices"
        />
        <Kpi
          label="Price with VAT"
          value={p.priceIncVat ? money(p.priceIncVat, p.currency) : '—'}
          foot="What the customer pays"
          dark
        />
        {costs && (
          <Kpi
            label="Margin at best supplier price"
            value={
              p.marginAtBestPrice === null || p.marginAtBestPrice === undefined
                ? '—'
                : pct(p.marginAtBestPrice)
            }
            foot={
              p.bestSupplierPriceNgn ? (
                <>
                  Best supplier price {money(p.bestSupplierPriceNgn)} · minimum {p.minMarginPercent}%
                </>
              ) : (
                'No current supplier price'
              )
            }
          />
        )}
      </div>

      <div className="grid g-1-2 mt16">
        <div className="stack">
          {/* Details. */}
          <Card title="Details" actions={<Chip tone={av.tone}>{av.label}</Chip>}>
            <dl className="kv">
              <dt>Category</dt>
              <dd>{p.categoryPath}</dd>
              <dt>Brand</dt>
              <dd>{p.brand ?? '—'}</dd>
              <dt>Model</dt>
              <dd>{p.model ?? '—'}</dd>
              <dt>SKU</dt>
              <dd className="mono">{p.sku}</dd>
              <dt>Status</dt>
              <dd>{archived ? 'Archived' : 'Active'}</dd>
            </dl>
            {p.description && (
              <p className="mt8" style={{ whiteSpace: 'pre-wrap' }}>
                {p.description}
              </p>
            )}
          </Card>
          {/* Specifications. */}
          <Card title="Specifications" pad={!p.specs?.length}>
            {!p.specs?.length ? (
              <p className="muted small">No specifications recorded yet.</p>
            ) : (
              <table className="t compact">
                <tbody>
                  {p.specs.map((s: any, i: number) => (
                    <tr key={i}>
                      <td className="muted" style={{ width: '40%' }}>
                        {s.key}
                      </td>
                      <td>{s.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {/* Images. */}
          <Card
            title="Images"
            actions={
              hwEdit(user.role) &&
              p.images.length < 8 && (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    id="img-up"
                    onChange={(e) => upload(e.target.files?.[0])}
                  />
                  <label htmlFor="img-up" className="btn sm" aria-disabled={busy}>
                    <Icon name="upload" />
                    {busy ? 'Uploading…' : 'Add image'}
                  </label>
                </>
              )
            }
          >
            {imgErr && (
              <div className="alert bad" role="alert" style={{ marginBottom: 8 }}>
                {imgErr}
              </div>
            )}
            {!p.images.length ? (
              <p className="muted small">
                No images yet.{hwEdit(user.role) && ' JPG, PNG or WebP, up to 4 MB each, eight at most.'}
              </p>
            ) : (
              <div className="img-grid">
                {p.images.map((img: any) => (
                  <figure key={img.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/hardware/products/${id}/images/${img.id}`}
                      alt={img.alt ?? p.name}
                      loading="lazy"
                    />
                    {hwEdit(user.role) && (
                      <button
                        className="icon-btn"
                        aria-label="Remove image"
                        onClick={() => setRemoveImg(img.id)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </figure>
                ))}
              </div>
            )}
          </Card>
          {/* Internal notes. */}
          {costs && p.internalNotes && (
            <Card title="Internal notes" sub="Not shown to Sales or customers">
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{p.internalNotes}</p>
            </Card>
          )}
        </div>

        <div className="stack">
          {costs && (
            // Supplier comparison.
            <Card
              pad={false}
              title="Supplier comparison"
              sub="Each supplier’s latest price in naira, plus the extra costs you enter. Prices are never overwritten."
              actions={
                hwEdit(user.role) &&
                !archived && (
                  <button className="btn sm primary" onClick={() => setQuote({})}>
                    <Icon name="plus" />
                    Add supplier price
                  </button>
                )
              }
            >
              {/* Extra costs to include. */}
              <div className="card-body form-grid four" style={{ paddingBottom: 0 }}>
                {(['transport', 'handling', 'other'] as const).map((k) => (
                  <div className="field" key={k}>
                    <label htmlFor={`x-${k}`}>
                      {k === 'other' ? 'Other costs' : k[0].toUpperCase() + k.slice(1)} (₦ per unit)
                    </label>
                    <input
                      id={`x-${k}`}
                      type="number"
                      min={0}
                      className="input num"
                      value={extra[k]}
                      onChange={(e) => setExtra({ ...extra, [k]: e.target.value })}
                      placeholder="0"
                    />
                  </div>
                ))}
                <div className="field">
                  <label htmlFor="x-q">Quantity</label>
                  <input
                    id="x-q"
                    type="number"
                    min={1}
                    className="input num"
                    value={extra.quantity}
                    onChange={(e) => setExtra({ ...extra, quantity: e.target.value })}
                  />
                </div>
              </div>
              {cmpError ? (
                <div className="card-body">
                  <ErrorBox message={cmpError} onRetry={reloadCmp} />
                </div>
              ) : cmpLoading && !cmp ? (
                <Skeleton rows={3} cols={5} />
              ) : !cmp?.options.length ? (
                <Empty
                  title="No supplier prices yet."
                  action={
                    hwEdit(user.role) && (
                      <button className="btn primary" onClick={() => setQuote({})}>
                        Add the first supplier price
                      </button>
                    )
                  }
                />
              ) : (
                <>
                  {cmp.suggestion ? (
                    // The suggested supplier.
                    <div className="card-body">
                      <div className="alert info" role="status">
                        <div>
                          <strong>Suggested: {cmp.suggestion.supplier}</strong> at{' '}
                          {money(cmp.suggestion.landedCostNgn)} landed. {cmp.suggestion.reason}
                          <div className="small">
                            To keep the {cmp.minMarginPercent}% minimum margin, sell at{' '}
                            {money(cmp.suggestion.priceAtMinMargin)} or more before VAT.
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="card-body">
                      <div className="alert warn" role="status">
                        No supplier has a current, available price for this quantity. Ask a supplier for a new
                        quote.
                      </div>
                    </div>
                  )}
                  {/* One row per supplier. */}
                  <div className="table-wrap">
                    <table className="t compact">
                      <thead>
                        <tr>
                          <th>Supplier</th>
                          <th className="num">Price</th>
                          <th className="num">Landed (₦)</th>
                          <th className="num">Margin</th>
                          <th>Lead time</th>
                          <th>Quoted</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {cmp.options.map((o: any) => (
                          <tr key={o.linkId}>
                            <td>
                              <Link className="link" href={`/hardware/suppliers/${o.supplier.id}`}>
                                {o.supplier.name}
                              </Link>
                              {o.suggested && (
                                <>
                                  {' '}
                                  <Chip tone="ok">Suggested</Chip>
                                </>
                              )}
                              <div className="sub">
                                <Chip tone={supplierAvailabilityOf(o.availability).tone} plain>
                                  {supplierAvailabilityOf(o.availability).label}
                                </Chip>
                                {o.issues.length > 0 && (
                                  <span className="neg"> · {o.issues.join(' · ')}</span>
                                )}
                              </div>
                            </td>
                            <td className="num nowrap">
                              {o.quote ? money(o.quote.price, o.quote.currency) : '—'}
                              {o.quote && o.quote.currency !== 'NGN' && (
                                <div className="sub">{money(o.priceNgn)}</div>
                              )}
                            </td>
                            <td className="num nowrap">
                              {o.landedCostNgn ? money(o.landedCostNgn) : '—'}
                              {Number(extra.quantity) > 1 && o.totalForQuantity && (
                                <div className="sub">
                                  {money(o.totalForQuantity)} for {extra.quantity}
                                </div>
                              )}
                            </td>
                            <td className="num">
                              {o.marginAtCurrentPrice === null ? (
                                <span className="muted">—</span>
                              ) : (
                                <Chip tone={marginTone(o.marginAtCurrentPrice, cmp.minMarginPercent)}>
                                  {pct(o.marginAtCurrentPrice)}
                                </Chip>
                              )}
                            </td>
                            <td className="nowrap small">
                              {o.leadTimeDays === null
                                ? '—'
                                : `${o.leadTimeDays} day${o.leadTimeDays === 1 ? '' : 's'}`}
                              {o.minOrderQty && <div className="sub">Min. {o.minOrderQty}</div>}
                            </td>
                            <td className="nowrap small">
                              {o.quote ? date(o.quote.quotedOn) : '—'}
                              {o.quote?.reference && <div className="sub mono">{o.quote.reference}</div>}
                            </td>
                            <td>
                              {hwEdit(user.role) && (
                                <button className="btn sm" onClick={() => setQuote({ linkId: o.linkId })}>
                                  New price
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!p.sellingPrice && (
                    <p className="card-body small muted">Margins appear once Finance sets a selling price.</p>
                  )}
                </>
              )}
            </Card>
          )}
          {/* Price history. */}
          <Card
            pad={false}
            title="Price history"
            sub="Every change to the selling price, with who made it and why"
          >
            {!p.priceHistory.length ? (
              <Empty title="No selling price has been set yet." />
            ) : (
              <div className="table-wrap">
                <table className="t compact">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th className="num">From</th>
                      <th className="num">To</th>
                      <th>By</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.priceHistory.map((h: any) => (
                      <tr key={h.id}>
                        <td className="nowrap small">{dateTime(h.createdAt)}</td>
                        <td className="num">{h.oldPrice ? money(h.oldPrice, h.currency) : '—'}</td>
                        <td className="num">{money(h.newPrice, h.currency)}</td>
                        <td className="small">{h.changedBy ?? '—'}</td>
                        <td className="small">{h.reason ?? <span className="muted">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Edit panel. */}
      {edit && (
        <ProductDrawer role={user.role} product={p} onClose={() => setEdit(false)} onSaved={refresh} />
      )}
      {/* Price popup. */}
      {pricing && (
        <PriceModal
          product={p}
          best={p.bestSupplierPriceNgn ?? cmp?.suggestion?.landedCostNgn}
          min={p.minMarginPercent ?? 10}
          onClose={() => setPricing(null)}
          onDone={refresh}
        />
      )}
      {/* Supplier price popup. */}
      {quote && (
        <SupplierQuoteModal
          productId={id}
          productName={p.name}
          linkId={quote.linkId}
          onClose={() => setQuote(null)}
          onDone={refresh}
        />
      )}
      {/* Confirm archive. */}
      {archive && (
        <Confirm
          title={archived ? `Restore ${p.name}?` : `Archive ${p.name}?`}
          confirmLabel={archived ? 'Restore' : 'Archive'}
          busy={busy}
          onConfirm={doArchive}
          onClose={() => setArchive(false)}
          body={
            archived
              ? 'It returns to the catalogue and can be quoted again.'
              : 'It is hidden from the catalogue and cannot be added to new quotations. Its history and supplier prices are kept, and you can restore it at any time.'
          }
        />
      )}
      {/* Confirm image removal. */}
      {removeImg && (
        <Confirm
          destructive
          title="Remove this image?"
          confirmLabel="Remove image"
          busy={busy}
          onConfirm={doRemoveImg}
          onClose={() => setRemoveImg(null)}
          body="The image is deleted from the product. This cannot be undone."
        />
      )}
    </Page>
  );
}

// PriceModal: change the selling price.
function PriceModal({
  product,
  best,
  min,
  onClose,
  onDone,
}: {
  product: any;
  best?: string | null;
  min: number;
  onClose: () => void;
  onDone: () => void;
}) {
  // Success messages.
  const toast = useToast();
  // New price.
  const [price, setPrice] = useState<string>(product.sellingPrice ?? '');
  // Why.
  const [reason, setReason] = useState('');
  // Working.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  // The price as a number.
  const n = Number(price);
  // Best supplier cost.
  const cost = best ? Number(best) : null;
  // Margin at this price.
  const margin = cost && n > 0 && product.currency === 'NGN' ? ((n - cost) / n) * 100 : null;
  // Under the minimum?
  const below = margin !== null && margin < min;
  // save: a reason is required below the minimum margin.
  const save = async () => {
    if (!(n >= 0) || price === '') return setErr('Enter the new selling price.');
    if (below && !reason.trim())
      return setErr(`This is below the ${min}% minimum margin. Give a reason for the record.`);
    setBusy(true);
    setErr(null);
    try {
      await patch(`/hardware/products/${product.id}`, {
        sellingPrice: n,
        priceReason: reason.trim() || undefined,
      });
      toast(`Price of ${product.name} set to ${money(n, product.currency)}.`);
      onDone();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  // The popup.
  return (
    <Modal
      title={product.sellingPrice ? 'Change selling price' : 'Set selling price'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save price'}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {err && (
          <div className="alert bad" role="alert">
            {err}
          </div>
        )}
        {/* Price before and with VAT. */}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="sp">Price before VAT ({product.currency})</label>
            <input
              id="sp"
              type="number"
              min={0}
              step="0.01"
              className="input num"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              autoFocus
            />
          </div>
          <div className="field">
            <label>With VAT ({product.vatRate}%)</label>
            <div className="input num" aria-live="polite" style={{ display: 'flex', alignItems: 'center' }}>
              {n > 0 ? money(n * (1 + product.vatRate / 100), product.currency) : '—'}
            </div>
          </div>
        </div>
        {/* Profit and margin preview. */}
        {cost !== null && product.currency === 'NGN' && n > 0 && (
          <div className={`alert ${margin! < 0 ? 'bad' : below ? 'warn' : 'ok'}`} role="status">
            <div>
              Best current supplier price {money(cost)}: profit {money(n - cost)}, margin {pct(margin)}.
              {below && ` That is below the ${min}% minimum, so a reason is required.`}
            </div>
          </div>
        )}
        {/* Reason. */}
        <div className="field">
          <label htmlFor="sr">Reason{below ? ' *' : ''}</label>
          <input
            id="sr"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Supplier price rise, competitor match, bulk order"
          />
        </div>
        <p className="small muted">
          The old price is kept in the price history with your name and this reason.
        </p>
      </div>
    </Modal>
  );
}
