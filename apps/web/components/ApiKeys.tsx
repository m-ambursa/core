'use client';
import { useState } from 'react';
import { api, post } from '@/lib/api';
import { date } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Confirm } from './Modal';
import { ActionModal } from './SalesBits';
import { useToast } from './Toast';
import { Card, Chip } from './ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Keys that let the company website read public products and send enquiries. Founder only. */
// The keys card.
export function ApiKeys() {
  // Pop-up messages.
  const toast = useToast();
  // The keys.
  const { data, reload } = useApi<any[]>('/hardware/api-clients');
  // Whether the new-key form is open.
  const [add, setAdd] = useState(false);
  // The new key, shown once.
  const [key, setKey] = useState<string | null>(null);
  // The key being switched off.
  const [revoke, setRevoke] = useState<any>(null);
  return (
    <Card
      title="Website keys"
      sub="For the company website: public products and the enquiry form only."
      actions={
        // Open the form.
        <button className="btn sm" onClick={() => setAdd(true)}>
          New key
        </button>
      }
    >
      {/* The new key, */}
      {key && (
        <div className="alert ok" role="status">
          <div className="grow">
            <strong>Copy this key now. It is not shown again.</strong>
            <div className="mono" style={{ wordBreak: 'break-all' }}>
              {key}
            </div>
          </div>
          <button
            className="btn sm"
            // with a copy button.
            onClick={async () => {
              await navigator.clipboard.writeText(key).catch(() => undefined);
              toast('Key copied.');
            }}
          >
            Copy
          </button>
        </div>
      )}
      {/* None yet. */}
      {!data?.length && <p className="muted">No keys yet.</p>}
      {/* Each key: name, start of key, */}
      {data?.map((c) => (
        <div key={c.id} className="row wrap mt8">
          <strong>{c.name}</strong>
          <span className="mono small">{c.keyPrefix}…</span>
          <span className="small muted grow">
            {/* allowed sites and last use, */}
            {c.allowedOrigins.join(', ') || 'Server use only'} ·{' '}
            {c.lastUsedAt ? `last used ${date(c.lastUsedAt)}` : 'never used'}
          </span>
          {/* and switch off if still on. */}
          {c.active ? (
            <button className="btn sm ghost" onClick={() => setRevoke(c)}>
              Switch off
            </button>
          ) : (
            <Chip>Off</Chip>
          )}
        </div>
      ))}
      {/* New key form. */}
      {add && (
        <ActionModal
          title="New website key"
          submitLabel="Create key"
          onClose={() => setAdd(false)}
          fields={[
            { name: 'name', label: 'Name', required: true, value: 'Company website' },
            {
              name: 'origins',
              label: 'Website addresses',
              hint: 'For example https://nexcove.example, separated by spaces',
            },
          ]}
          // Create it.
          onSubmit={async (body) => {
            const r = await post<{ key: string }>('/hardware/api-clients', {
              name: body.name,
              // Split the addresses.
              allowedOrigins: String(body.origins ?? '')
                .split(/[\s,]+/)
                .filter(Boolean),
            });
            // Show the key.
            setKey(r.key);
            reload();
          }}
        />
      )}
      {/* Confirm switching off. */}
      {revoke && (
        <Confirm
          title={`Switch off ${revoke.name}?`}
          body="Anything using this key stops working at once."
          destructive
          confirmLabel="Switch off"
          onClose={() => setRevoke(null)}
          // Switch it off.
          onConfirm={async () => {
            await api(`/hardware/api-clients/${revoke.id}`, { method: 'DELETE' }).catch((e) =>
              toast(e.message, 'bad'),
            );
            setRevoke(null);
            reload();
          }}
        />
      )}
    </Card>
  );
}
