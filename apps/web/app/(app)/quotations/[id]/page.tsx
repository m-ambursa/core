'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { post } from '@/lib/api';
import { date, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFounder } from '@/lib/roles';
import { Activity } from '@/components/Activity';
import { Icon } from '@/components/Icon';
import { Logo } from '@/components/Logo';
import { Confirm, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { QuoteEditor } from '@/components/QuoteEditor';
import { useToast } from '@/components/Toast';
import { Card, ErrorBox, QuoteChip, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The stages of a quotation.
const STEPS = ['DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED'];

// One quotation.
export default function QuotationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const { user, refreshBadges } = useUser();
  // Load it.
  const { data: q, error, loading, reload } = useApi<any>(`/quotations/${id}`);
  // Editing?
  const [editing, setEditing] = useState(false);
  // Working.
  const [busy, setBusy] = useState(false);
  // Converting to a project?
  const [converting, setConverting] = useState(false);
  // Marking rejected?
  const [rejecting, setRejecting] = useState(false);
  // Budget and due date for conversion.
  const [conv, setConv] = useState({ budget: '', dueDate: '' });
  // Path back to the list.
  const crumbs = [{ label: 'Quotations', href: '/quotations' }, { label: q?.number ?? 'Quotation' }];
  // Error.
  if (error)
    return (
      <Page title="Quotation" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  // Loading.
  if (loading || !q)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </Page>
    );
  // Edit mode.
  if (editing)
    return (
      <Page title={`Edit ${q.number}`} crumbs={crumbs} sub="Saving moves the quotation back to draft.">
        <QuoteEditor
          initial={q}
          onCancel={() => {
            setEditing(false);
            reload();
          }}
        />
      </Page>
    );

  // act: send, accept, reject or convert.
  const act = async (path: string, msg: string, body?: unknown) => {
    setBusy(true);
    try {
      const r = await post<any>(`/quotations/${id}/${path}`, body);
      toast(msg);
      refreshBadges();
      if (path === 'convert') router.push(`/invoices/${r.invoice.id}`);
      else reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
    setBusy(false);
  };
  // decide: approve the discount.
  const decide = async (decision: 'APPROVE') => {
    setBusy(true);
    try {
      await post(`/approvals/${q.approval.id}/decide`, { decision, comment: 'Discount approved.' });
      toast('Discount approved.');
      refreshBadges();
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
    setBusy(false);
  };
  // Current stage.
  const stepIdx = STEPS.indexOf(q.status === 'EXPIRED' ? 'SENT' : q.status);
  // Payment schedule.
  const schedule = (q.paymentSchedule ?? []) as { name: string; percent: number }[];
  // Amount before VAT.
  const net = n(q.net);

  return (
    <Page
      crumbs={crumbs}
      title={
        <span className="row">
          {q.number} <QuoteChip status={q.status} />
        </span>
      }
      sub={`${q.title} · ${q.client.name}`}
      // Buttons allowed at each stage.
      actions={
        <>
          <a className="btn" href={`/api/quotations/${id}/pdf`} target="_blank" rel="noreferrer">
            <Icon name="download" />
            PDF
          </a>
          {q.status !== 'CONVERTED' && (
            <button className="btn" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          {q.status === 'DRAFT' && (
            <button
              className="btn primary"
              disabled={busy || !q.approved}
              onClick={() => act('send', `${q.number} marked as sent.`)}
            >
              Mark as sent
            </button>
          )}
          {q.status === 'SENT' && (
            <>
              <button className="btn" disabled={busy} onClick={() => setRejecting(true)}>
                Client rejected
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => act('accept', `${q.number} accepted.`)}
              >
                Client accepted
              </button>
            </>
          )}
          {q.status === 'ACCEPTED' && (
            <button className="btn primary" onClick={() => setConverting(true)}>
              Convert to project
            </button>
          )}
          {q.status === 'CONVERTED' && q.convertedProject && (
            <Link className="btn primary" href={`/projects/${q.convertedProject.id}`}>
              Open project
            </Link>
          )}
        </>
      }
    >
      {/* Progress steps. */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="steps" aria-label="Quotation progress">
          {['Draft', 'Sent', 'Accepted', 'Converted'].map((s, i) => (
            <div key={s} className={`s ${i < stepIdx ? 'done' : i === stepIdx ? 'now' : ''}`}>
              {String(i + 1).padStart(2, '0')} — {s}
            </div>
          ))}
        </div>
      </div>
      {/* Discount waiting for, or refused, approval. */}
      {q.needsApproval && q.approval?.status !== 'APPROVED' && (
        <div
          className={`alert ${q.approval?.status === 'REJECTED' ? 'bad' : 'warn'}`}
          style={{ marginBottom: 16 }}
        >
          <Icon name="alert" />
          <div className="grow">
            {q.approval?.status === 'REJECTED' ? (
              <>
                The {n(q.discountPercent)}% discount was rejected
                {q.approval.comment ? `: ${q.approval.comment}` : '.'} Edit the discount to {q.discountLimit}%
                or less, or request approval again by saving.
              </>
            ) : (
              <>
                The {n(q.discountPercent)}% discount is above the {q.discountLimit}% limit. The Founder must
                approve it before this quotation can be sent.
              </>
            )}
          </div>
          {isFounder(user.role) && q.approval?.status === 'PENDING' && (
            <button className="btn sm primary" disabled={busy} onClick={() => decide('APPROVE')}>
              Approve discount
            </button>
          )}
        </div>
      )}
      <div className="grid g-2-1" style={{ alignItems: 'start' }}>
        {/* The document. */}
        <article className="paper">
          <div className="doc-head">
            <div>
              <Logo variant="dark" size={20} />
              <div className="muted small mt12">NexCove Technologies · Abuja</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="eyebrow">Quotation</div>
              <div className="mono" style={{ fontSize: 14 }}>
                {q.number}
              </div>
              <div className="small muted mt8">
                Issued {date(q.issueDate)}
                <br />
                Valid until {date(q.validUntil)}
              </div>
            </div>
          </div>
          <div className="label">Prepared for</div>
          <p>
            <strong>{q.client.legalName ?? q.client.name}</strong>
          </p>
          <p className="muted small">{q.client.contacts?.[0]?.name}</p>
          <h2 className="mt16">{q.title}</h2>
          {/* Items. */}
          <table className="t mt12">
            <thead>
              <tr>
                <th>Description</th>
                <th className="num">Qty</th>
                <th className="num">Unit price</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {q.lines.map((l: any) => (
                <tr key={l.id}>
                  <td>
                    {l.description}
                    {l.details && <div className="sub">{l.details}</div>}
                  </td>
                  <td className="num">
                    {n(l.quantity)}
                    {l.unit ? ` ${l.unit}` : ''}
                  </td>
                  <td className="num">{money(l.unitPrice, q.currency)}</td>
                  <td className="num">{money(l.amount, q.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Totals. */}
          <div className="totals">
            <div className="r">
              <span className="muted">Subtotal</span>
              <span>{money(q.subtotal, q.currency)}</span>
            </div>
            {n(q.discountAmount) > 0 && (
              <div className="r">
                <span className="muted">Discount {n(q.discountPercent)}%</span>
                <span>{money(-n(q.discountAmount), q.currency)}</span>
              </div>
            )}
            <div className="r">
              <span className="muted">VAT {n(q.vatRate)}%</span>
              <span>{money(q.vatAmount, q.currency)}</span>
            </div>
            <div className="r strong">
              <span>Total</span>
              <span>{money(q.total, q.currency)}</span>
            </div>
          </div>
          {/* Payment schedule. */}
          {schedule.length > 0 && (
            <>
              <div className="label mt24">Payment schedule</div>
              <table className="t compact mt8">
                <tbody>
                  {schedule.map((s, i) => (
                    <tr key={i}>
                      <td>
                        {i + 1}. {s.name}
                      </td>
                      <td className="num">{s.percent}%</td>
                      <td className="num">{money((net * s.percent) / 100, q.currency)} + VAT</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {/* Notes. */}
          {q.notes && (
            <>
              <div className="label mt24">Notes</div>
              <p className="muted">{q.notes}</p>
            </>
          )}
        </article>
        {/* Side column. */}
        <div className="stack">
          <Card title="Details">
            <dl className="kv">
              <dt>Client</dt>
              <dd>
                <Link className="link" href={`/clients/${q.clientId}`}>
                  {q.client.name}
                </Link>
              </dd>
              <dt>Net value</dt>
              <dd>{money(q.net, q.currency)}</dd>
              <dt>Discount</dt>
              <dd>
                {n(q.discountPercent)}% ({money(q.discountAmount, q.currency)})
              </dd>
              <dt>Approval</dt>
              <dd>
                {q.needsApproval
                  ? (q.approval?.status ?? 'Required')
                      .toLowerCase()
                      .replace(/^\w/, (c: string) => c.toUpperCase())
                  : 'Not needed'}
              </dd>
              {q.invoices?.length > 0 && (
                <>
                  <dt>Invoices</dt>
                  <dd>
                    {q.invoices.map((i: any) => (
                      <div key={i.id}>
                        <Link className="link mono" href={`/invoices/${i.id}`}>
                          {i.number}
                        </Link>
                      </div>
                    ))}
                  </dd>
                </>
              )}
            </dl>
          </Card>
          <Card title="Activity">
            <Activity items={q.activity} />
          </Card>
        </div>
      </div>
      {/* Convert to project popup. */}
      {converting && (
        <Modal
          title={`Convert ${q.number} to a project`}
          onClose={() => setConverting(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConverting(false)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  act('convert', 'Project created with a draft invoice.', {
                    budget: conv.budget ? Number(conv.budget) : undefined,
                    dueDate: conv.dueDate || undefined,
                  })
                }
              >
                Create project
              </button>
            </>
          }
        >
          <div className="stack">
            <dl className="kv">
              <dt>Contract value</dt>
              <dd>
                <strong>{money(q.net, q.currency)}</strong> (net of discount, excluding VAT)
              </dd>
            </dl>
            {schedule.length ? (
              <table className="t compact">
                <thead>
                  <tr>
                    <th>Milestone</th>
                    <th className="num">Share</th>
                    <th className="num">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {schedule.map((s, i) => (
                    <tr key={i}>
                      <td>{s.name}</td>
                      <td className="num">{s.percent}%</td>
                      <td className="num">{money((net * s.percent) / 100, q.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted">
                No schedule: a single one-off draft invoice with all lines will be created.
              </p>
            )}
            <p className="small muted">
              A draft invoice is created for{' '}
              {schedule.length ? `milestone 1 (${schedule[0].name})` : 'the full amount'}. You can review it
              before issuing.
            </p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="cv-b">Cost budget (optional)</label>
                <input
                  id="cv-b"
                  className="input num"
                  inputMode="decimal"
                  value={conv.budget}
                  onChange={(e) => setConv({ ...conv, budget: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="cv-d">First invoice due date</label>
                <input
                  id="cv-d"
                  type="date"
                  className="input"
                  value={conv.dueDate}
                  onChange={(e) => setConv({ ...conv, dueDate: e.target.value })}
                />
              </div>
            </div>
          </div>
        </Modal>
      )}
      {/* Confirm rejection. */}
      {rejecting && (
        <Confirm
          title="Mark as rejected"
          body={`Record that ${q.client.name} rejected ${q.number}? You can still edit and resend it later.`}
          confirmLabel="Mark rejected"
          destructive
          busy={busy}
          onClose={() => setRejecting(false)}
          onConfirm={() => {
            setRejecting(false);
            act('reject', `${q.number} marked as rejected.`);
          }}
        />
      )}
    </Page>
  );
}
