'use client';
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { get, post } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useToast } from './Toast';
import { Chip, Field, Tone } from './ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Status: a chip from a [tone, label] pair.
export function Status({ of }: { of: [Tone, string] }) {
  return <Chip tone={of[0]}>{of[1]}</Chip>;
}

// One box in an action popup.
export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'email' | 'area' | 'select' | 'check';
  options?: [string, string][];
  value?: string | boolean;
  required?: boolean;
  hint?: ReactNode;
}

/** A popup form for one action. Empty fields are left out; numbers are sent as numbers. */
// The popup form.
export function ActionModal({
  title,
  note,
  fields,
  submitLabel,
  destructive,
  onClose,
  onSubmit,
}: {
  title: string;
  note?: ReactNode;
  fields: FieldDef[];
  submitLabel: string;
  destructive?: boolean;
  onClose: () => void;
  onSubmit: (body: Record<string, any>) => Promise<unknown>;
}) {
  // Form values.
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.value ?? (f.type === 'check' ? false : '')])),
  );
  // Error.
  const [error, setError] = useState<string | null>(null);
  // Working.
  const [busy, setBusy] = useState(false);
  // submit: check and send.
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    // Required boxes must be filled.
    const missing = fields.find((f) => f.required && !String(values[f.name] ?? '').trim());
    if (missing) return setError(`Fill in “${missing.label}”.`);
    // Build what to send.
    const body: Record<string, any> = {};
    for (const f of fields) {
      const v = values[f.name];
      if (f.type === 'check') body[f.name] = v;
      else if (String(v).trim()) body[f.name] = f.type === 'number' ? Number(v) : String(v).trim();
    }
    setBusy(true);
    setError(null);
    try {
      // Send and close.
      await onSubmit(body);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  // The popup.
  return (
    <Modal
      title={title}
      onClose={onClose}
      // Buttons.
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`btn ${destructive ? 'danger' : 'primary'}`}
            disabled={busy}
            onClick={() => submit()}
          >
            {busy ? 'Working…' : submitLabel}
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={submit}>
        {error && (
          <div className="alert bad" role="alert">
            {error}
          </div>
        )}
        {note && <p className="small muted">{note}</p>}
        {/* Draw each box by its type. */}
        {fields.map((f) =>
          // A tick box,
          f.type === 'check' ? (
            <label key={f.name} className="check">
              <input
                type="checkbox"
                checked={!!values[f.name]}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.checked })}
              />{' '}
              {f.label}
            </label>
          ) : (
            // or a labelled box.
            <Field key={f.name} label={f.required ? `${f.label} *` : f.label} hint={f.hint}>
              {(id) => {
                const common = {
                  id,
                  className: 'input',
                  value: String(values[f.name] ?? ''),
                  onChange: (
                    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
                  ) => setValues({ ...values, [f.name]: e.target.value }),
                };
                if (f.type === 'area') return <textarea rows={3} {...common} />;
                if (f.type === 'select')
                  return (
                    <select {...common}>
                      <option value="">Choose…</option>
                      {f.options?.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  );
                return (
                  <input
                    {...common}
                    type={f.type ?? 'text'}
                    step={f.type === 'number' ? 'any' : undefined}
                    min={f.type === 'number' ? 0 : undefined}
                  />
                );
              }}
            </Field>
          ),
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Open the PDF, or email it when email is set up on the server. */
// PDF and email buttons for a document.
export function DocButtons({
  kind,
  id,
  label,
  email,
}: {
  kind: string;
  id: string;
  label: string;
  email?: string | null;
}) {
  // Messages.
  const toast = useToast();
  // Is email set up?
  const { data } = useApi<{ ready: boolean }>('/hardware/email-status');
  // Is the email popup open?
  const [open, setOpen] = useState(false);
  return (
    <span className="row">
      {/* Open the PDF. */}
      <a className="btn sm" href={`/api/hardware/documents/${kind}/${id}`} target="_blank" rel="noreferrer">
        <Icon name="download" size={14} />
        {label}
      </a>
      {/* Email it. */}
      {data?.ready && (
        <button className="btn sm ghost" onClick={() => setOpen(true)} aria-label={`Email ${label}`}>
          Email
        </button>
      )}
      {/* Ask who to send to. */}
      {open && (
        <ActionModal
          title={`Email ${label}`}
          submitLabel="Send"
          onClose={() => setOpen(false)}
          fields={[{ name: 'to', label: 'Send to', type: 'email', value: email ?? '', required: true }]}
          onSubmit={async (body) => {
            await post(`/hardware/documents/${kind}/${id}/email`, body);
            toast(`Sent to ${body.to}.`);
          }}
        />
      )}
    </span>
  );
}

/** Choose an existing customer, or add one without leaving the page. */
// The customer picker.
export function ClientSelect({
  value,
  onChange,
  canAdd,
}: {
  value: string;
  onChange: (id: string) => void;
  canAdd?: boolean;
}) {
  // Customers.
  const [rows, setRows] = useState<any[]>([]);
  // Is the new customer popup open?
  const [adding, setAdding] = useState(false);
  // Messages.
  const toast = useToast();
  // load: fetch the customers.
  const load = () =>
    get<any[]>('/hardware/clients')
      .then(setRows)
      .catch(() => undefined);
  // Load once.
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      {/* The list, with a New button. */}
      <div className="field">
        <label htmlFor="client">Customer *</label>
        <div className="row">
          <select id="client" className="input grow" value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Choose…</option>
            {rows.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {canAdd && (
            <button type="button" className="btn" onClick={() => setAdding(true)}>
              New
            </button>
          )}
        </div>
      </div>
      {/* New customer popup. */}
      {adding && (
        <ActionModal
          title="New customer"
          note="A business needs its full company details. A personal customer needs a name and an email or phone number."
          submitLabel="Add customer"
          onClose={() => setAdding(false)}
          fields={[
            {
              name: 'kind',
              label: 'Type',
              type: 'select',
              value: 'INDIVIDUAL',
              options: [
                ['INDIVIDUAL', 'Individual'],
                ['COMPANY', 'Business'],
              ],
              required: true,
            },
            { name: 'name', label: 'Name', required: true },
            { name: 'email', label: 'Email', type: 'email' },
            { name: 'phone', label: 'Phone' },
            { name: 'address', label: 'Address' },
            { name: 'city', label: 'City' },
            { name: 'legalName', label: 'Registered name (business)' },
            { name: 'rcNumber', label: 'RC number (business)' },
            { name: 'tin', label: 'TIN (business)' },
          ]}
          // Add, reload and choose them.
          onSubmit={async (body) => {
            const c = await post<any>('/hardware/clients', body);
            toast(`${c.name} added.`);
            await load();
            onChange(c.id);
          }}
        />
      )}
    </>
  );
}
