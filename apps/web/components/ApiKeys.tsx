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
export function ApiKeys() {
  const toast = useToast();
  const { data, reload } = useApi<any[]>('/hardware/api-clients');
  const [add, setAdd] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<any>(null);
  return (
    <Card
      title="Website keys"
      sub="For the company website: public products and the enquiry form only."
      actions={
        <button className="btn sm" onClick={() => setAdd(true)}>
          New key
        </button>
      }
    >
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
            onClick={async () => {
              await navigator.clipboard.writeText(key).catch(() => undefined);
              toast('Key copied.');
            }}
          >
            Copy
          </button>
        </div>
      )}
      {!data?.length && <p className="muted">No keys yet.</p>}
      {data?.map((c) => (
        <div key={c.id} className="row wrap mt8">
          <strong>{c.name}</strong>
          <span className="mono small">{c.keyPrefix}…</span>
          <span className="small muted grow">
            {c.allowedOrigins.join(', ') || 'Server use only'} · {c.lastUsedAt ? `last used ${date(c.lastUsedAt)}` : 'never used'}
          </span>
          {c.active ? (
            <button className="btn sm ghost" onClick={() => setRevoke(c)}>
              Switch off
            </button>
          ) : (
            <Chip>Off</Chip>
          )}
        </div>
      ))}
      {add && (
        <ActionModal
          title="New website key"
          submitLabel="Create key"
          onClose={() => setAdd(false)}
          fields={[
            { name: 'name', label: 'Name', required: true, value: 'Company website' },
            { name: 'origins', label: 'Website addresses', hint: 'For example https://nexcove.example, separated by spaces' },
          ]}
          onSubmit={async (body) => {
            const r = await post<{ key: string }>('/hardware/api-clients', {
              name: body.name,
              allowedOrigins: String(body.origins ?? '').split(/[\s,]+/).filter(Boolean),
            });
            setKey(r.key);
            reload();
          }}
        />
      )}
      {revoke && (
        <Confirm
          title={`Switch off ${revoke.name}?`}
          body="Anything using this key stops working at once."
          destructive
          confirmLabel="Switch off"
          onClose={() => setRevoke(null)}
          onConfirm={async () => {
            await api(`/hardware/api-clients/${revoke.id}`, { method: 'DELETE' }).catch((e) => toast(e.message, 'bad'));
            setRevoke(null);
            reload();
          }}
        />
      )}
    </Card>
  );
}
