'use client';
import { useState } from 'react';
import { api, post } from '@/lib/api';
import { isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Drawer } from './Modal';
import { Icon } from './Icon';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Categories, with the account each posts to.
export const CATEGORIES: [string, string, string][] = [
  ['OFFICE', 'Office', '5400'],
  ['SOFTWARE', 'Software subscriptions', '5310'],
  ['CLOUD', 'Cloud infrastructure', '5300'],
  ['SALARIES', 'Salaries and wages', '5200'],
  ['CONTRACTOR', 'Contractors', '5100'],
  ['MARKETING', 'Marketing', '5500'],
  ['TRAVEL', 'Travel', '5600'],
  ['EQUIPMENT', 'Equipment', '5700'],
  ['UTILITIES', 'Utilities', '5410'],
  ['PROFESSIONAL', 'Professional services', '5800'],
  ['MISC', 'Miscellaneous', '5990'],
];
// catLabel: a category's name.
export const catLabel = (c: string) => CATEGORIES.find((x) => x[0] === c)?.[1] ?? c;
// Receipt types accepted.
const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

/** Side panel to add or edit an expense and attach its receipt. */
// The expense panel.
export function ExpenseDrawer({
  expense,
  onClose,
  onSaved,
}: {
  expense?: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  // Projects to tag.
  const { data: projects } = useApi<any[]>('/projects');
  // Form values.
  const [f, setF] = useState({
    payee: expense?.payee ?? '',
    description: expense?.description ?? '',
    category: expense?.category ?? 'SOFTWARE',
    amount: expense ? String(n(expense.amount)) : '',
    currency: expense?.currency ?? 'NGN',
    expenseDate: expense ? expense.expenseDate.slice(0, 10) : isoDate(),
    projectId: expense?.projectId ?? '',
  });
  // Chosen receipt.
  const [file, setFile] = useState<File | null>(null);
  // Saving.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  // set: change one field.
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  // pick: check the receipt file.
  const pick = (x?: File | null) => {
    setErr(null);
    if (!x) return;
    if (!ALLOWED.includes(x.type)) return setErr('Receipts must be PDF, JPG, PNG or WebP.');
    if (x.size > 4 * 1024 * 1024) return setErr('Receipts must be 4 MB or smaller.');
    setFile(x);
  };
  // save: save, and maybe submit.
  const save = async (submit: boolean) => {
    // Check the fields.
    if (f.payee.trim().length < 2) return setErr('Enter who was paid.');
    if (f.description.trim().length < 2) return setErr('Describe what the expense was for.');
    if (!(n(f.amount) > 0)) return setErr('Enter an amount greater than zero.');
    setBusy(true);
    setErr(null);
    try {
      // What to send.
      const body = {
        payee: f.payee.trim(),
        description: f.description.trim(),
        category: f.category,
        amount: n(f.amount),
        currency: f.currency,
        expenseDate: f.expenseDate,
        projectId: f.projectId || undefined,
      };
      // Update or create.
      const saved = expense
        ? await api<any>(`/expenses/${expense.id}`, { method: 'PATCH', body })
        : await post<any>('/expenses', body);
      // Upload the receipt.
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        await api(`/expenses/${saved.id}/receipt`, { method: 'POST', body: fd });
      }
      // Send for approval.
      if (submit) await post(`/expenses/${saved.id}/submit`);
      toast(submit ? `${saved.number} sent for approval.` : `${saved.number} saved as a draft.`);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  // The chosen category.
  const cat = CATEGORIES.find((c) => c[0] === f.category);
  // The panel.
  return (
    <Drawer
      title={expense ? `Edit ${expense.number}` : 'New expense'}
      onClose={onClose}
      // Buttons.
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy} onClick={() => save(false)}>
            Save draft
          </button>
          <button className="btn primary" disabled={busy} onClick={() => save(true)}>
            Submit for approval
          </button>
        </>
      }
    >
      <div className="form-grid">
        {err && <div className="alert bad full">{err}</div>}
        {/* Payee. */}
        <div className="field full">
          <label htmlFor="x-p">Payee</label>
          <input id="x-p" className="input" value={f.payee} onChange={set('payee')} />
        </div>
        {/* Purpose. */}
        <div className="field full">
          <label htmlFor="x-d">What was it for?</label>
          <input id="x-d" className="input" value={f.description} onChange={set('description')} />
        </div>
        {/* Category. */}
        <div className="field">
          <label htmlFor="x-c">Category</label>
          <select id="x-c" className="input" value={f.category} onChange={set('category')}>
            {CATEGORIES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <span className="hint">
            Posts to {cat?.[2]} {cat?.[1]}
          </span>
        </div>
        {/* Date. */}
        <div className="field">
          <label htmlFor="x-dt">Date</label>
          <input
            id="x-dt"
            type="date"
            className="input"
            value={f.expenseDate}
            onChange={set('expenseDate')}
          />
        </div>
        {/* Amount. */}
        <div className="field">
          <label htmlFor="x-a">Amount</label>
          <input
            id="x-a"
            className="input num"
            inputMode="decimal"
            value={f.amount}
            onChange={set('amount')}
          />
        </div>
        {/* Currency. */}
        <div className="field">
          <label htmlFor="x-cur">Currency</label>
          <select id="x-cur" className="input" value={f.currency} onChange={set('currency')}>
            {['NGN', 'USD', 'GBP', 'EUR'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        {/* Project. */}
        <div className="field full">
          <label htmlFor="x-pr">Project (optional)</label>
          <select id="x-pr" className="input" value={f.projectId} onChange={set('projectId')}>
            <option value="">Not tagged to a project</option>
            {(projects ?? [])
              .filter((p) => p.status === 'ACTIVE' || p.id === f.projectId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
          </select>
        </div>
        {/* Receipt upload. */}
        <label
          className="dropzone full"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pick(e.dataTransfer.files[0]);
          }}
        >
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            className="sr-only"
            onChange={(e) => pick(e.target.files?.[0])}
          />
          <Icon name="upload" size={22} />
          <span>
            {file ? (
              <strong>{file.name}</strong>
            ) : expense?.hasReceipt ? (
              <>
                Receipt on file · <span className="link">replace</span>
              </>
            ) : (
              <>
                Drop a receipt or <span className="link">choose a file</span>
              </>
            )}
          </span>
          <span className="small muted">PDF, JPG, PNG or WebP, up to 4 MB. Required before approval.</span>
        </label>
        {/* Note about exchange rates. */}
        {f.amount && f.currency !== 'NGN' && (
          <p className="full small muted">
            Converted at the latest {f.currency} rate when submitted. {money(f.amount, f.currency)}
          </p>
        )}
      </div>
    </Drawer>
  );
}
