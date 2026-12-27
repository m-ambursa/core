'use client';
import { FormEvent, useState } from 'react';
import { patch, post } from '@/lib/api';
import { CatNode } from '@/lib/hardware';
import { useApi } from '@/lib/hooks';
import { Drawer } from './Modal';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
export function SupplierDrawer({
  supplier,
  onClose,
  onSaved,
}: {
  supplier?: any;
  onClose: () => void;
  onSaved: (s: any) => void;
}) {
  const toast = useToast();
  const { data: tree } = useApi<CatNode[]>('/hardware/categories');
  const [f, setF] = useState({
    name: supplier?.name ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    location: supplier?.location ?? '',
    website: supplier?.website ?? '',
    paymentTerms: supplier?.paymentTerms ?? '',
    deliveryArrangements: supplier?.deliveryArrangements ?? '',
    reliabilityNotes: supplier?.reliabilityNotes ?? '',
    remarks: supplier?.remarks ?? '',
  });
  const [cats, setCats] = useState<string[]>(supplier?.categories?.map((c: any) => c.id) ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (f.name.trim().length < 2) return setError('Enter the supplier’s business name.');
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = Object.fromEntries(
      Object.entries(f).map(([k, v]) => [k, v.trim() || (supplier ? '' : undefined)]),
    );
    if (!f.email.trim()) delete body.email;
    if (!f.website.trim()) delete body.website;
    body.categoryIds = cats;
    try {
      const saved = supplier
        ? await patch<any>(`/hardware/suppliers/${supplier.id}`, body)
        : await post<any>('/hardware/suppliers', body);
      toast(supplier ? `${saved.name} updated.` : `${saved.name} added as ${saved.code}.`);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const field = (
    k: keyof typeof f,
    label: string,
    opts: { full?: boolean; type?: string; area?: boolean } = {},
  ) => (
    <div className={`field ${opts.full ? 'full' : ''}`}>
      <label htmlFor={`s-${k}`}>{label}</label>
      {opts.area ? (
        <textarea id={`s-${k}`} className="input" rows={2} value={f[k]} onChange={set(k)} />
      ) : (
        <input id={`s-${k}`} type={opts.type ?? 'text'} className="input" value={f[k]} onChange={set(k)} />
      )}
    </div>
  );
  return (
    <Drawer
      title={supplier ? `Edit ${supplier.name}` : 'New supplier'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => save()}>
            {busy ? 'Saving…' : 'Save supplier'}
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
          {field('name', 'Business name *', { full: true })}
          {field('contactPerson', 'Contact person')}
          {field('phone', 'Phone', { type: 'tel' })}
          {field('email', 'Email', { type: 'email' })}
          {field('website', 'Website')}
          {field('location', 'Location', { full: true })}
        </div>
        <div className="eyebrow mt8">Terms</div>
        <div className="form-grid">
          {field('paymentTerms', 'Payment terms', { full: true })}
          {field('deliveryArrangements', 'Delivery arrangements', { full: true, area: true })}
          {field('reliabilityNotes', 'Reliability notes', { full: true, area: true })}
          {field('remarks', 'Remarks', { full: true, area: true })}
        </div>
        <div className="eyebrow mt8">Supplies</div>
        <div className="check-grid">
          {tree?.map((c) => (
            <label key={c.id} className="check">
              <input
                type="checkbox"
                checked={cats.includes(c.id)}
                onChange={(e) => setCats(e.target.checked ? [...cats, c.id] : cats.filter((x) => x !== c.id))}
              />{' '}
              {c.name}
            </label>
          ))}
        </div>
      </form>
    </Drawer>
  );
}
