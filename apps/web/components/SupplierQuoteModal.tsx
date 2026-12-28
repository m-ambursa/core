'use client';
import { useEffect, useState } from 'react';
import { post, qs } from '@/lib/api';
import { CURRENCIES, SUPPLIER_AVAILABILITY } from '@/lib/hardware';
import { isoDate } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Modal } from './Modal';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Record a supplier's price. Prices are never edited: each one is added to the history, so we keep
 * what every supplier quoted and when. With no linkId, the supplier is linked to the product first.
 */
// The supplier price popup.
export function SupplierQuoteModal({
  productId,
  productName,
  supplierId,
  linkId,
  onClose,
  onDone,
}: {
  productId?: string;
  productName?: string;
  supplierId?: string;
  linkId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  // Messages.
  const toast = useToast();
  // Suppliers, when one must be chosen.
  const { data: suppliers } = useApi<any[]>(!linkId && !supplierId ? '/hardware/suppliers' : null);
  // Product search box.
  const [search, setSearch] = useState('');
  // The search after a pause.
  const [term, setTerm] = useState('');
  // Chosen product.
  const [pid, setPid] = useState(productId ?? '');
  // Wait until typing stops.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  // Matching products.
  const { data: found } = useApi<any>(
    !linkId && !productId ? `/hardware/products${qs({ search: term, pageSize: 20 })}` : null,
  );
  // Form values.
  const [f, setF] = useState({
    supplierId: supplierId ?? '',
    price: '',
    currency: 'NGN',
    quotedOn: isoDate(),
    validUntil: '',
    reference: '',
    availabilityConfirmed: true,
    leadTimeDays: '',
    minOrderQty: '',
    supplierModel: '',
    availability: 'CONFIRMED',
    notes: '',
  });
  // Saving.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  // set: change one field.
  const set =
    (k: keyof typeof f) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setF({
        ...f,
        [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value,
      });
  // int: a number, or nothing.
  const int = (v: string) => (v.trim() ? Number(v) : undefined);

  // save: record the price.
  const save = async () => {
    if (!linkId && !f.supplierId) return setErr('Choose the supplier.');
    if (!linkId && !pid) return setErr('Choose the product.');
    if (!(Number(f.price) > 0)) return setErr('Enter the price the supplier quoted.');
    setBusy(true);
    setErr(null);
    try {
      // The supplier and product link.
      let id = linkId;
      // Create it if new.
      if (!id) {
        const link = await post<any>('/hardware/supplier-products', {
          supplierId: f.supplierId,
          productId: pid,
          supplierModel: f.supplierModel.trim() || undefined,
          leadTimeDays: int(f.leadTimeDays),
          minOrderQty: int(f.minOrderQty),
          availability: f.availability,
        });
        id = link.id;
      }
      // Add the price.
      await post(`/hardware/supplier-products/${id}/quotes`, {
        price: Number(f.price),
        currency: f.currency,
        quotedOn: f.quotedOn,
        validUntil: f.validUntil || undefined,
        reference: f.reference.trim() || undefined,
        availabilityConfirmed: f.availabilityConfirmed,
        leadTimeDays: int(f.leadTimeDays),
        minOrderQty: int(f.minOrderQty),
        notes: f.notes.trim() || undefined,
      });
      toast('Supplier price recorded.');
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
      title={linkId ? 'Record a new price' : 'Add a supplier price'}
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
        {/* Which product. */}
        {productName && (
          <p className="small muted">
            For <strong>{productName}</strong>. Earlier prices are kept in the history; nothing is
            overwritten.
          </p>
        )}
        {err && (
          <div className="alert bad" role="alert">
            {err}
          </div>
        )}
        <div className="form-grid">
          {/* Supplier. */}
          {!linkId && !supplierId && (
            <div className="field full">
              <label htmlFor="q-sup">Supplier *</label>
              <select id="q-sup" className="input" value={f.supplierId} onChange={set('supplierId')}>
                <option value="">{suppliers ? 'Choose a supplier' : 'Loading suppliers…'}</option>
                {suppliers?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
              {suppliers && !suppliers.length && (
                <span className="small muted">No suppliers yet. Add one under Hardware → Suppliers.</span>
              )}
            </div>
          )}
          {/* Product search. */}
          {!linkId && !productId && (
            <div className="field full">
              <label htmlFor="q-ps">Product *</label>
              <input
                id="q-ps"
                className="input"
                placeholder="Search name or SKU"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="input mt8"
                aria-label="Matching products"
                size={5}
                value={pid}
                onChange={(e) => setPid(e.target.value)}
              >
                {found?.rows.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} · {p.name}
                  </option>
                ))}
              </select>
              {found && !found.rows.length && <span className="small muted">No products match.</span>}
            </div>
          )}
          {/* Price and currency. */}
          <div className="field">
            <label htmlFor="q-price">Price *</label>
            <input
              id="q-price"
              type="number"
              min={0}
              step="0.01"
              className="input num"
              value={f.price}
              onChange={set('price')}
            />
          </div>
          <div className="field">
            <label htmlFor="q-cur">Currency</label>
            <select id="q-cur" className="input" value={f.currency} onChange={set('currency')}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          {/* Dates. */}
          <div className="field">
            <label htmlFor="q-on">Quoted on *</label>
            <input
              id="q-on"
              type="date"
              max={isoDate()}
              className="input"
              value={f.quotedOn}
              onChange={set('quotedOn')}
            />
          </div>
          <div className="field">
            <label htmlFor="q-until">Valid until</label>
            <input
              id="q-until"
              type="date"
              min={f.quotedOn}
              className="input"
              value={f.validUntil}
              onChange={set('validUntil')}
            />
          </div>
          {/* Lead time and minimum order. */}
          <div className="field">
            <label htmlFor="q-lead">Lead time (days)</label>
            <input
              id="q-lead"
              type="number"
              min={0}
              max={365}
              className="input num"
              value={f.leadTimeDays}
              onChange={set('leadTimeDays')}
            />
          </div>
          <div className="field">
            <label htmlFor="q-moq">Minimum order</label>
            <input
              id="q-moq"
              type="number"
              min={1}
              className="input num"
              value={f.minOrderQty}
              onChange={set('minOrderQty')}
            />
          </div>
          {/* Supplier's reference. */}
          <div className="field full">
            <label htmlFor="q-ref">Supplier’s reference</label>
            <input
              id="q-ref"
              className="input"
              value={f.reference}
              onChange={set('reference')}
              placeholder="Quote or invoice number, WhatsApp message date…"
            />
          </div>
          {/* Details for a new link. */}
          {!linkId && (
            <>
              <div className="field">
                <label htmlFor="q-model">Supplier’s model name</label>
                <input
                  id="q-model"
                  className="input"
                  value={f.supplierModel}
                  onChange={set('supplierModel')}
                />
              </div>
              <div className="field">
                <label htmlFor="q-av">Availability</label>
                <select id="q-av" className="input" value={f.availability} onChange={set('availability')}>
                  {SUPPLIER_AVAILABILITY.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          {/* Notes. */}
          <div className="field full">
            <label htmlFor="q-notes">Notes</label>
            <textarea id="q-notes" className="input" rows={2} value={f.notes} onChange={set('notes')} />
          </div>
          {/* Stock confirmed. */}
          <label className="check full">
            <input
              type="checkbox"
              checked={f.availabilityConfirmed}
              onChange={set('availabilityConfirmed')}
            />{' '}
            The supplier confirmed it is in stock at this price
          </label>
        </div>
      </div>
    </Modal>
  );
}
