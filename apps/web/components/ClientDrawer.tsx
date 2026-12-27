'use client';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { patch, post } from '@/lib/api';
import { Drawer } from './Modal';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Side panel to add or edit a client. */
export function ClientDrawer({
  onClose,
  onSaved,
  client,
}: {
  onClose: () => void;
  onSaved?: (c: any) => void;
  client?: any;
}) {
  const router = useRouter();
  const toast = useToast();
  const billing = client?.contacts?.find((c: any) => c.isBilling) ?? client?.contacts?.[0];
  const [f, setF] = useState({
    kind: (client?.kind ?? 'COMPANY') as 'COMPANY' | 'INDIVIDUAL',
    name: client?.name ?? '',
    legalName: client?.legalName ?? '',
    rcNumber: client?.rcNumber ?? '',
    tin: client?.tin ?? '',
    industry: client?.industry ?? '',
    address: client?.address ?? '',
    city: client?.city ?? 'Abuja',
    country: client?.country ?? 'Nigeria',
    email: client?.email ?? '',
    phone: client?.phone ?? '',
    currency: client?.currency ?? 'NGN',
    paymentTermsDays: String(client?.paymentTermsDays ?? 14),
    vatApplicable: client?.vatApplicable ?? true,
    contactName: billing?.name ?? '',
    contactTitle: billing?.title ?? '',
    contactEmail: billing?.email ?? '',
    contactPhone: billing?.phone ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({
      ...f,
      [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value,
    });

  const company = f.kind === 'COMPANY';
  const save = async (then: 'close' | 'quote', e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    const clean = (v: string) => (v.trim() ? v.trim() : undefined);
    const body = {
      kind: f.kind,
      name: f.name.trim(),
      legalName: clean(f.legalName),
      rcNumber: clean(f.rcNumber),
      tin: clean(f.tin),
      industry: clean(f.industry),
      address: clean(f.address),
      city: clean(f.city),
      country: clean(f.country),
      email: clean(f.email),
      phone: clean(f.phone),
      currency: f.currency,
      paymentTermsDays: Number(f.paymentTermsDays) || 0,
      vatApplicable: f.vatApplicable,
      ...(company ? {} : { legalName: undefined, rcNumber: undefined, tin: undefined, industry: undefined }),
      contact:
        company && f.contactName.trim()
          ? {
              name: f.contactName.trim(),
              title: clean(f.contactTitle),
              email: clean(f.contactEmail),
              phone: clean(f.contactPhone),
            }
          : undefined,
    };
    try {
      const saved = client
        ? await patch<any>(`/clients/${client.id}`, body)
        : await post<any>('/clients', body);
      toast(client ? `${saved.name} updated.` : `${saved.name} added as ${saved.code}.`);
      onSaved?.(saved);
      if (then === 'quote') router.push(`/quotations/new?clientId=${saved.id}`);
      else onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Drawer
      title={client ? `Edit ${client.name}` : 'New client'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          {!client && (
            <button className="btn" disabled={busy || !f.name.trim()} onClick={() => save('quote')}>
              Save &amp; create quotation
            </button>
          )}
          <button className="btn primary" disabled={busy || !f.name.trim()} onClick={() => save('close')}>
            {busy ? 'Saving…' : 'Save client'}
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={(e) => save('close', e)}>
        {error && (
          <div className="alert bad" role="alert">
            {error}
          </div>
        )}
        <div className="seg kind-seg" role="group" aria-label="Customer type">
          <button type="button" aria-pressed={company} onClick={() => setF({ ...f, kind: 'COMPANY' })}>
            Business (B2B)
          </button>
          <button type="button" aria-pressed={!company} onClick={() => setF({ ...f, kind: 'INDIVIDUAL' })}>
            Individual (B2C)
          </button>
        </div>
        <p className="small muted">
          {company
            ? 'Businesses need their registered details for invoices and receipts. Fields marked * are required.'
            : 'For a personal customer, a name and an email or phone number are enough.'}
        </p>
        <div className="eyebrow">{company ? 'Company' : 'Customer'}</div>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="c-name">{company ? 'Company name' : 'Full name'} *</label>
            <input id="c-name" className="input" required value={f.name} onChange={set('name')} />
          </div>
          {company && (
            <>
              <div className="field full">
                <label htmlFor="c-legal">Registered name *</label>
                <input
                  id="c-legal"
                  className="input"
                  required
                  value={f.legalName}
                  onChange={set('legalName')}
                />
              </div>
              <div className="field">
                <label htmlFor="c-rc">RC number *</label>
                <input
                  id="c-rc"
                  className="input mono"
                  required
                  value={f.rcNumber}
                  onChange={set('rcNumber')}
                />
              </div>
              <div className="field">
                <label htmlFor="c-tin">TIN *</label>
                <input id="c-tin" className="input mono" required value={f.tin} onChange={set('tin')} />
              </div>
              <div className="field">
                <label htmlFor="c-ind">Industry</label>
                <input id="c-ind" className="input" value={f.industry} onChange={set('industry')} />
              </div>
            </>
          )}
          <div className="field">
            <label htmlFor="c-phone">Phone{company ? ' *' : ''}</label>
            <input
              id="c-phone"
              className="input"
              type="tel"
              required={company}
              value={f.phone}
              onChange={set('phone')}
            />
          </div>
          {!company && (
            <div className="field">
              <label htmlFor="c-email-i">Email</label>
              <input id="c-email-i" type="email" className="input" value={f.email} onChange={set('email')} />
            </div>
          )}
          <div className="field full">
            <label htmlFor="c-addr">Address{company ? ' *' : ''}</label>
            <input
              id="c-addr"
              className="input"
              required={company}
              value={f.address}
              onChange={set('address')}
            />
          </div>
          <div className="field">
            <label htmlFor="c-city">City{company ? ' *' : ''}</label>
            <input id="c-city" className="input" required={company} value={f.city} onChange={set('city')} />
          </div>
          <div className="field">
            <label htmlFor="c-country">Country</label>
            <input id="c-country" className="input" value={f.country} onChange={set('country')} />
          </div>
        </div>
        {company && (
          <>
            <div className="eyebrow mt8">Billing contact</div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="c-cn">Name</label>
                <input id="c-cn" className="input" value={f.contactName} onChange={set('contactName')} />
              </div>
              <div className="field">
                <label htmlFor="c-ct">Title</label>
                <input id="c-ct" className="input" value={f.contactTitle} onChange={set('contactTitle')} />
              </div>
              <div className="field">
                <label htmlFor="c-ce">Email</label>
                <input
                  id="c-ce"
                  type="email"
                  className="input"
                  value={f.contactEmail}
                  onChange={set('contactEmail')}
                />
              </div>
              <div className="field">
                <label htmlFor="c-cp">Phone</label>
                <input id="c-cp" className="input" value={f.contactPhone} onChange={set('contactPhone')} />
              </div>
              <div className="field full">
                <label htmlFor="c-email">Accounts email (receipts and invoices) *</label>
                <input
                  id="c-email"
                  type="email"
                  className="input"
                  required
                  value={f.email}
                  onChange={set('email')}
                />
              </div>
            </div>
          </>
        )}
        <div className="eyebrow mt8">Terms</div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="c-cur">Billing currency</label>
            <select id="c-cur" className="input" value={f.currency} onChange={set('currency')}>
              {['NGN', 'USD', 'GBP', 'EUR'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="c-terms">Payment terms (days)</label>
            <input
              id="c-terms"
              type="number"
              min={0}
              max={180}
              className="input num"
              value={f.paymentTermsDays}
              onChange={set('paymentTermsDays')}
            />
          </div>
          <label className="check full">
            <input type="checkbox" checked={f.vatApplicable} onChange={set('vatApplicable')} /> Charge VAT
            (7.5%) on this client’s invoices
          </label>
        </div>
      </form>
    </Drawer>
  );
}
