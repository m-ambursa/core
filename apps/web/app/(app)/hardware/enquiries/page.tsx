'use client';
import Link from 'next/link';
import { useState } from 'react';
import { patch, post, qs } from '@/lib/api';
import { date } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwSell } from '@/lib/roles';
import { enquiryLabel, whatsapp } from '@/lib/sales';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { ActionModal, Status } from '@/components/SalesBits';
import { useToast } from '@/components/Toast';
import { Card, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The enquiries page.
export default function EnquiriesPage() {
  const { user } = useUser();
  const toast = useToast();
  // Can they sell?
  const sell = hwSell(user.role);
  // Status filter.
  const [status, setStatus] = useState('');
  // Is the new enquiry popup open?
  const [add, setAdd] = useState(false);
  // The enquiries.
  const { data, error, loading, reload } = useApi<any[]>(`/hardware/enquiries${qs({ status })}`);
  // setTo: change an enquiry's status.
  const setTo = async (id: string, value: string) => {
    try {
      await patch(`/hardware/enquiries/${id}`, { status: value });
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  };
  return (
    <Page
      title="Enquiries"
      eyebrow="Hardware"
      sub="Requests from the website and from people who call, write or walk in."
      // Only sales roles can add one.
      actions={
        sell && (
          <button className="btn primary" onClick={() => setAdd(true)}>
            <Icon name="plus" />
            New enquiry
          </button>
        )
      }
    >
      {/* Status buttons. */}
      <div className="seg" role="group" aria-label="Status">
        {[
          ['', 'All'],
          ['NEW', 'New'],
          ['CONTACTED', 'Contacted'],
          ['QUOTED', 'Quoted'],
          ['CLOSED', 'Closed'],
        ].map(([v, l]) => (
          <button key={v} aria-pressed={status === v} onClick={() => setStatus(v)}>
            {l}
          </button>
        ))}
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {/* Loading, empty, or one card each. */}
      {loading && !data ? (
        <div className="card mt16">
          <Skeleton rows={5} />
        </div>
      ) : !data?.length ? (
        <div className="card mt16">
          <Empty title="No enquiries here." />
        </div>
      ) : (
        <div className="stack mt16">
          {data.map((e) => (
            <Card
              key={e.id}
              title={`${e.name}${e.company ? ` · ${e.company}` : ''}`}
              sub={`${e.number} · ${date(e.createdAt)} · ${e.source === 'website' ? 'Website' : 'Added by staff'}`}
              actions={<Status of={enquiryLabel(e.status)} />}
            >
              {/* What they asked. */}
              <p style={{ whiteSpace: 'pre-wrap' }}>{e.message}</p>
              {Array.isArray(e.items) && e.items.length > 0 && (
                <p className="small muted">
                  Asked about: {e.items.map((i: any) => `${i.quantity} × ${i.product}`).join(', ')}
                </p>
              )}
              {/* Ways to reach them. */}
              <div className="row wrap mt8">
                {e.phone && (
                  <>
                    <a className="btn sm" href={`tel:${e.phone}`}>
                      {e.phone}
                    </a>
                    <a
                      className="btn sm"
                      target="_blank"
                      rel="noreferrer"
                      href={whatsapp(
                        e.phone,
                        `Hello ${e.name}, this is NexCove about your enquiry ${e.number}.`,
                      )}
                    >
                      WhatsApp
                    </a>
                  </>
                )}
                {e.email && (
                  <a className="btn sm" href={`mailto:${e.email}?subject=Your enquiry ${e.number}`}>
                    {e.email}
                  </a>
                )}
                {/* Quotations already made. */}
                {e.quotes.map((q: any) => (
                  <Link key={q.id} className="link mono" href={`/hardware/quotes/${q.id}`}>
                    {q.number}
                  </Link>
                ))}
                {/* Next steps. */}
                {sell && e.status !== 'CLOSED' && (
                  <>
                    <Link
                      className="btn sm primary"
                      href={`/hardware/quotes/new${qs({ enquiryId: e.id, clientId: e.client?.id })}`}
                    >
                      Create quotation
                    </Link>
                    {e.status === 'NEW' && (
                      <button className="btn sm" onClick={() => setTo(e.id, 'CONTACTED')}>
                        Mark contacted
                      </button>
                    )}
                    <button className="btn sm ghost" onClick={() => setTo(e.id, 'CLOSED')}>
                      Close
                    </button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      {/* New enquiry popup. */}
      {add && (
        <ActionModal
          title="New enquiry"
          submitLabel="Save enquiry"
          onClose={() => setAdd(false)}
          fields={[
            { name: 'name', label: 'Name', required: true },
            { name: 'company', label: 'Company' },
            { name: 'phone', label: 'Phone' },
            { name: 'email', label: 'Email', type: 'email' },
            { name: 'message', label: 'What they need', type: 'area', required: true },
          ]}
          onSubmit={async (body) => {
            await post('/hardware/enquiries', body);
            reload();
          }}
        />
      )}
    </Page>
  );
}
