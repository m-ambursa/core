'use client';
import { FormEvent, useState } from 'react';
import { patch, post } from '@/lib/api';
import { AVAILABILITY, CatNode, CURRENCIES, flatCategories, specsToText, textToSpecs } from '@/lib/hardware';
import { useApi } from '@/lib/hooks';
import { hwCosts, hwPrice, Role } from '@/lib/roles';
import { Drawer } from './Modal';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Create or edit a catalogue product. Selling prices are changed separately (with a reason) on the product page. */
export function ProductDrawer({
  role,
  product,
  onClose,
  onSaved,
}: {
  role: Role;
  product?: any;
  onClose: () => void;
  onSaved: (p: any) => void;
}) {
  const toast = useToast();
  const { data: tree } = useApi<CatNode[]>('/hardware/categories');
  const cats = flatCategories(tree);
  const [f, setF] = useState({
    name: product?.name ?? '',
    brand: product?.brand ?? '',
    model: product?.model ?? '',
    sku: product?.sku ?? '',
    categoryId: product?.categoryId ?? '',
    description: product?.description ?? '',
    specs: specsToText(product?.specs),
    availability: product?.availability ?? 'SUPPLIER_CONFIRMATION_REQUIRED',
    currency: product?.currency ?? 'NGN',
    sellingPrice: '',
    internalNotes: product?.internalNotes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set =
    (k: keyof typeof f) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setF({ ...f, [k]: e.target.value });

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!f.name.trim()) return setError('Enter the product name.');
    if (!f.categoryId) return setError('Choose a category.');
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {
      name: f.name.trim(),
      brand: f.brand.trim(),
      model: f.model.trim(),
      categoryId: f.categoryId,
      description: f.description.trim(),
      specs: textToSpecs(f.specs),
      availability: f.availability,
    };
    if (!product && f.sku.trim()) body.sku = f.sku.trim();
    if (hwCosts(role)) body.internalNotes = f.internalNotes.trim();
    if (!product && hwPrice(role)) {
      body.currency = f.currency;
      if (f.sellingPrice) body.sellingPrice = Number(f.sellingPrice);
    }
    try {
      const saved = product
        ? await patch<any>(`/hardware/products/${product.id}`, body)
        : await post<any>('/hardware/products', body);
      toast(product ? `${saved.name} updated.` : `${saved.name} added as ${saved.sku}.`);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Drawer
      title={product ? `Edit ${product.name}` : 'New product'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => save()}>
            {busy ? 'Saving…' : 'Save product'}
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={save}>
        {error && (
          <div className="alert bad" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="p-name">Product name *</label>
            <input
              id="p-name"
              className="input"
              required
              value={f.name}
              onChange={set('name')}
              placeholder="e.g. Dual-band Wi-Fi router"
            />
          </div>
          <div className="field">
            <label htmlFor="p-brand">Brand</label>
            <input id="p-brand" className="input" value={f.brand} onChange={set('brand')} />
          </div>
          <div className="field">
            <label htmlFor="p-model">Model</label>
            <input id="p-model" className="input" value={f.model} onChange={set('model')} />
          </div>
          <div className="field full">
            <label htmlFor="p-cat">Category *</label>
            <select id="p-cat" className="input" required value={f.categoryId} onChange={set('categoryId')}>
              <option value="">Choose a category</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          {!product && (
            <div className="field">
              <label htmlFor="p-sku">SKU</label>
              <input
                id="p-sku"
                className="input mono"
                value={f.sku}
                onChange={set('sku')}
                placeholder="Leave blank to number it"
              />
            </div>
          )}
          <div className={`field ${product ? 'full' : ''}`}>
            <label htmlFor="p-av">Availability</label>
            <select id="p-av" className="input" value={f.availability} onChange={set('availability')}>
              {AVAILABILITY.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field full">
            <label htmlFor="p-desc">Description</label>
            <textarea
              id="p-desc"
              className="input"
              rows={3}
              value={f.description}
              onChange={set('description')}
            />
          </div>
          <div className="field full">
            <label htmlFor="p-spec">Specifications</label>
            <textarea
              id="p-spec"
              className="input mono"
              rows={5}
              value={f.specs}
              onChange={set('specs')}
              placeholder={'One per line, for example:\nPorts: 4 × gigabit\nWi-Fi: Dual-band'}
            />
            <span className="small muted">One specification per line, written as “Name: value”.</span>
          </div>
        </div>
        {!product && hwPrice(role) && (
          <>
            <div className="eyebrow mt8">Selling price</div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="p-cur">Currency</label>
                <select id="p-cur" className="input" value={f.currency} onChange={set('currency')}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="p-price">Price before VAT</label>
                <input
                  id="p-price"
                  type="number"
                  min={0}
                  step="0.01"
                  className="input num"
                  value={f.sellingPrice}
                  onChange={set('sellingPrice')}
                  placeholder="Optional"
                />
              </div>
              <p className="full small muted">
                You can set it later once supplier prices are in. VAT is added on quotations and invoices.
              </p>
            </div>
          </>
        )}
        {hwCosts(role) && (
          <>
            <div className="eyebrow mt8">Internal</div>
            <div className="field">
              <label htmlFor="p-notes">Internal notes</label>
              <textarea
                id="p-notes"
                className="input"
                rows={3}
                value={f.internalNotes}
                onChange={set('internalNotes')}
              />
              <span className="small muted">Never shown to Sales or on any customer document.</span>
            </div>
          </>
        )}
      </form>
    </Drawer>
  );
}
