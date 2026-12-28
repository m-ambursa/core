'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { post } from '@/lib/api';
import { addDays, date, isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { canEdit, isFinance } from '@/lib/roles';
import { Activity } from '@/components/Activity';
import { Icon } from '@/components/Icon';
import { JournalTable } from '@/components/JournalTable';
import { Logo } from '@/components/Logo';
import { Confirm, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Bar, Card, Empty, ErrorBox, InvoiceChip, PaymentChip, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Names of payment methods.
const METHOD_LABEL: Record<string, string> = {
  CARD: 'Card',
  VIRTUAL_ACCOUNT: 'Virtual account',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
  OTHER: 'Other',
};

// One invoice.
export default function InvoiceDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // Who is signed in.
  const { user, refreshBadges } = useUser();
  // Success messages.
  const toast = useToast();
  // Load it.
  const { data: inv, error, loading, reload } = useApi<any>(`/invoices/${id}`);
  // The open popup.
  const [modal, setModal] = useState<null | 'link' | 'pay' | 'void' | 'issue' | 'disable'>(null);
  // Working.
  const [busy, setBusy] = useState(false);
  // Popup error.
  const [formErr, setFormErr] = useState<string | null>(null);
  // Payment link form.
  const [link, setLink] = useState({
    amount: '',
    allowPartial: false,
    expiresAt: '',
    methods: [] as string[],
  });
  // Manual payment form.
  const [pay, setPay] = useState({ amount: '', date: isoDate(), method: 'BANK_TRANSFER', reference: '' });
  // Why it is being voided.
  const [reason, setReason] = useState('');
  // Link being disabled.
  const [disableId, setDisableId] = useState<string | null>(null);
  // Path back to the list.
  const crumbs = [{ label: 'Invoices', href: '/invoices' }, { label: inv?.number ?? 'Invoice' }];
  // Error.
  if (error)
    return (
      <Page title="Invoice" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  // Loading.
  if (loading || !inv)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={8} />
        </div>
      </Page>
    );

  // Still awaiting money?
  const open = inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID';
  // The link that still works.
  const activeLink = inv.links.find((l: any) => l.usable);
  // Online methods work for naira only.
  const defaultMethods = inv.currency === 'NGN' ? ['CARD', 'VIRTUAL_ACCOUNT'] : [];
  // run: do an action, close the popup, reload.
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setFormErr(null);
    try {
      await fn();
      toast(msg);
      setModal(null);
      refreshBadges();
      reload();
    } catch (e) {
      setFormErr((e as Error).message);
    }
    setBusy(false);
  };
  // copy: put the link on the clipboard.
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    toast('Payment link copied.');
  };
  // openModal: reset the form, then open it.
  const openModal = (m: typeof modal) => {
    setFormErr(null);
    if (m === 'link')
      setLink({
        amount: '',
        allowPartial: inv.allowPartial,
        expiresAt: isoDate(addDays(new Date(inv.dueDate), 1)),
        methods: defaultMethods,
      });
    if (m === 'pay')
      setPay({ amount: String(n(inv.balance)), date: isoDate(), method: 'BANK_TRANSFER', reference: '' });
    setModal(m);
  };

  return (
    <Page
      crumbs={crumbs}
      // Number, client and project.
      title={
        <span className="row">
          {inv.number} <InvoiceChip status={inv.status} overdueDays={inv.overdueDays} />
        </span>
      }
      sub={
        <>
          <Link className="link" href={`/clients/${inv.clientId}`}>
            {inv.client.name}
          </Link>
          {inv.project && (
            <>
              {' '}
              ·{' '}
              <Link className="link" href={`/projects/${inv.project.id}`}>
                {inv.project.name}
              </Link>
            </>
          )}
          {inv.milestone && <> · milestone {inv.milestone.sequence}</>}
        </>
      }
      // Buttons allowed by role and status.
      actions={
        <>
          <a className="btn" href={`/api/invoices/${id}/pdf`} target="_blank" rel="noreferrer">
            <Icon name="download" />
            PDF
          </a>
          {canEdit(user.role) && inv.status === 'DRAFT' && (
            <button className="btn primary" onClick={() => openModal('issue')}>
              Issue invoice
            </button>
          )}
          {canEdit(user.role) && open && (
            <button className="btn" onClick={() => openModal('link')}>
              Generate payment link
            </button>
          )}
          {isFinance(user.role) && open && (
            <button className="btn primary" onClick={() => openModal('pay')}>
              Record payment
            </button>
          )}
          {canEdit(user.role) && inv.status !== 'VOID' && n(inv.amountPaid) === 0 && (
            <button className="btn ghost" onClick={() => openModal('void')}>
              Void
            </button>
          )}
        </>
      }
    >
      {/* Voided notice. */}
      {inv.status === 'VOID' && (
        <div className="alert info" style={{ marginBottom: 16 }}>
          Voided on {date(inv.voidedAt)}: {inv.voidReason}. The issue entry was reversed.
        </div>
      )}
      <div className="grid g-2-1" style={{ alignItems: 'start' }}>
        <div className="stack">
          {/* The document. */}
          <article className="paper">
            <div className="doc-head">
              <div>
                <Logo variant="dark" size={20} />
                <div className="muted small mt12">NexCove Technologies · Abuja</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="eyebrow">{inv.status === 'DRAFT' ? 'Draft invoice' : 'Invoice'}</div>
                <div className="mono" style={{ fontSize: 14 }}>
                  {inv.number}
                </div>
                <div className="small muted mt8">
                  Issued {date(inv.issueDate)}
                  <br />
                  Due {date(inv.dueDate)}
                </div>
              </div>
            </div>
            <div className="grid g2">
              <div>
                <div className="label">Bill to</div>
                <p>
                  <strong>{inv.client.legalName ?? inv.client.name}</strong>
                </p>
                <p className="muted small">
                  {[inv.client.address, inv.client.city].filter(Boolean).join(', ')}
                </p>
                {inv.client.tin && <p className="muted small mono">TIN {inv.client.tin}</p>}
              </div>
              <div>
                <dl className="kv">
                  <dt>Currency</dt>
                  <dd className="mono">
                    {inv.currency}
                    {inv.currency !== 'NGN' && inv.status !== 'DRAFT' && (
                      <span className="muted"> · ₦{n(inv.fxRate).toLocaleString('en-GB')}</span>
                    )}
                  </dd>
                  <dt>Type</dt>
                  <dd>
                    {inv.kind === 'ONE_OFF'
                      ? 'One-off'
                      : inv.kind === 'MILESTONE'
                        ? 'Milestone'
                        : 'Recurring'}
                  </dd>
                  {inv.quotation && (
                    <>
                      <dt>Quotation</dt>
                      <dd>
                        <Link className="link mono" href={`/quotations/${inv.quotation.id}`}>
                          {inv.quotation.number}
                        </Link>
                      </dd>
                    </>
                  )}
                </dl>
              </div>
            </div>
            {/* Items. */}
            <table className="t mt16">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Account</th>
                  <th className="num">Qty</th>
                  <th className="num">Unit price</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((l: any) => (
                  <tr key={l.id}>
                    <td>
                      {l.description}
                      {l.details && <div className="sub">{l.details}</div>}
                    </td>
                    <td className="mono small">{l.incomeAccountCode}</td>
                    <td className="num">{n(l.quantity)}</td>
                    <td className="num">{money(l.unitPrice, inv.currency)}</td>
                    <td className="num">{money(l.amount, inv.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* Totals. */}
            <div className="totals">
              <div className="r">
                <span className="muted">Subtotal</span>
                <span>{money(inv.subtotal, inv.currency)}</span>
              </div>
              {n(inv.discountAmount) > 0 && (
                <div className="r">
                  <span className="muted">Discount</span>
                  <span>{money(-n(inv.discountAmount), inv.currency)}</span>
                </div>
              )}
              <div className="r">
                <span className="muted">VAT {n(inv.vatRate)}%</span>
                <span>{money(inv.vatAmount, inv.currency)}</span>
              </div>
              <div className="r strong">
                <span>Total</span>
                <span>{money(inv.total, inv.currency)}</span>
              </div>
              {n(inv.amountPaid) > 0 && (
                <>
                  <div className="r">
                    <span className="muted">Paid</span>
                    <span>{money(-n(inv.amountPaid), inv.currency)}</span>
                  </div>
                  <div className="r strong">
                    <span>Balance due</span>
                    <span>{money(inv.balance, inv.currency)}</span>
                  </div>
                </>
              )}
            </div>
            {inv.notes && (
              <>
                <div className="label mt16">Notes</div>
                <p className="muted">{inv.notes}</p>
              </>
            )}
          </article>
          {/* Payments and receipts. */}
          <Card title="Payments" pad={false}>
            {!inv.payments.length ? (
              <Empty title="No payments recorded yet." />
            ) : (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th>Method</th>
                      <th>Reference</th>
                      <th className="num">Fee</th>
                      <th className="num">Amount</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {inv.payments.map((p: any) => (
                      <tr key={p.id}>
                        <td className="mono">{p.receiptNumber ?? '—'}</td>
                        <td className="nowrap">{date(p.paidAt ?? p.createdAt)}</td>
                        <td>
                          {METHOD_LABEL[p.method]}
                          {p.metadata?.last4 && <span className="muted"> ·· {p.metadata.last4}</span>}
                        </td>
                        <td className="mono small">{p.providerRef ?? p.metadata?.reference ?? '—'}</td>
                        <td className="num">{n(p.fee) ? money(p.fee) : '—'}</td>
                        <td className="num">{money(p.amount, p.currency)}</td>
                        <td>
                          <PaymentChip status={p.status} />
                        </td>
                        <td>
                          {p.status === 'SUCCESSFUL' && (
                            <a
                              className="btn sm"
                              href={`/api/invoices/receipts/${p.id}/pdf`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Receipt
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          {/* The accounting entry. */}
          {inv.journal && (
            <Card
              title={
                <>
                  Issue journal <span className="mono muted">{inv.journal.number}</span>
                </>
              }
              sub={
                inv.journal.reversedBy
                  ? `Reversed by ${inv.journal.reversedBy.number}`
                  : `Posted ${date(inv.journal.date)}`
              }
              pad={false}
            >
              <JournalTable entry={inv.journal} />
            </Card>
          )}
        </div>
        <div className="stack">
          {/* Balance. */}
          <Card title="Balance">
            <div className="amount-xl" style={{ fontSize: 28 }}>
              {money(inv.balance, inv.currency)}
            </div>
            <div className="muted small">
              of {money(inv.total, inv.currency)}
              {inv.overdueDays > 0 && <span className="neg"> · {inv.overdueDays} days overdue</span>}
            </div>
            <div className="mt12">
              <Bar value={inv.amountPaid} max={inv.total} label="Paid" />
            </div>
            <div className="between small mt8">
              <span>Paid {money(inv.amountPaid, inv.currency)}</span>
              <span className="muted">Due {date(inv.dueDate)}</span>
            </div>
          </Card>
          {/* Payment link. */}
          <Card
            title="Payment link"
            actions={
              open &&
              canEdit(user.role) &&
              !activeLink && (
                <button className="btn sm" onClick={() => openModal('link')}>
                  Generate
                </button>
              )
            }
          >
            {activeLink ? (
              <div className="stack" style={{ gap: 10 }}>
                <div
                  className="mono small"
                  style={{
                    wordBreak: 'break-all',
                    padding: 10,
                    background: 'var(--head)',
                    border: '1px solid var(--line)',
                    borderRadius: 4,
                  }}
                >
                  {activeLink.url}
                </div>
                <div className="small muted">
                  {activeLink.methods.map((m: string) => METHOD_LABEL[m]).join(' · ')} · expires{' '}
                  {date(activeLink.expiresAt)}
                  {activeLink.amount ? ` · fixed ${money(activeLink.amount, inv.currency)}` : ''}
                  {activeLink.allowPartial ? ' · part payments allowed' : ''}
                </div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <button className="btn sm" onClick={() => copy(activeLink.url)}>
                    <Icon name="copy" size={14} />
                    Copy
                  </button>
                  <a className="btn sm" href={`/pay/${activeLink.token}`} target="_blank" rel="noreferrer">
                    <Icon name="external" size={14} />
                    Open as client
                  </a>
                  {canEdit(user.role) && (
                    <button
                      className="btn sm ghost"
                      onClick={() => {
                        setDisableId(activeLink.id);
                        setModal('disable');
                      }}
                    >
                      Disable
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="muted small">
                {open
                  ? 'No active link. Generate one to let the client pay online.'
                  : inv.status === 'DRAFT'
                    ? 'Issue the invoice to create a payment link.'
                    : 'This invoice is closed.'}
              </p>
            )}
            {inv.links.filter((l: any) => !l.usable).length > 0 && (
              <p className="small muted mt12">
                {inv.links.filter((l: any) => !l.usable).length} earlier link(s) disabled or expired.
              </p>
            )}
          </Card>
          {/* History. */}
          <Card title="Activity">
            <Activity items={inv.activity} />
          </Card>
        </div>
      </div>

      {/* Confirm issue. */}
      {modal === 'issue' && (
        <Confirm
          needsAmounts
          title={`Issue ${inv.number}`}
          confirmLabel="Issue and post"
          busy={busy}
          onClose={() => setModal(null)}
          body={
            <>
              Issuing posts Dr 1200 receivables {money(inv.total, inv.currency)} against revenue and VAT
              {inv.currency !== 'NGN' ? ' at the exchange rate on the issue date' : ''}. The invoice can no
              longer be edited, only voided.
            </>
          }
          onConfirm={() => run(() => post(`/invoices/${id}/issue`), `${inv.number} issued.`)}
        >
          {formErr && <div className="alert bad">{formErr}</div>}
        </Confirm>
      )}

      {/* New payment link popup. */}
      {modal === 'link' && (
        <Modal
          title="Generate payment link"
          onClose={() => setModal(null)}
          footer={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy || !link.methods.length}
                onClick={() =>
                  run(
                    () =>
                      post(`/invoices/${id}/payment-links`, {
                        amount: link.amount ? Number(link.amount) : undefined,
                        allowPartial: link.allowPartial,
                        methods: link.methods,
                        expiresAt: link.expiresAt
                          ? new Date(link.expiresAt + 'T23:59:59Z').toISOString()
                          : undefined,
                      }),
                    'Payment link created.',
                  )
                }
              >
                Create link
              </button>
            </>
          }
        >
          <div className="stack">
            {formErr && <div className="alert bad">{formErr}</div>}
            <div className="field">
              <span className="label-text">Payment methods</span>
              {(['CARD', 'VIRTUAL_ACCOUNT'] as const).map((m) => (
                <label className="check" key={m}>
                  <input
                    type="checkbox"
                    disabled={inv.currency !== 'NGN'}
                    checked={link.methods.includes(m)}
                    onChange={(e) =>
                      setLink({
                        ...link,
                        methods: e.target.checked
                          ? [...link.methods, m]
                          : link.methods.filter((x) => x !== m),
                      })
                    }
                  />
                  {METHOD_LABEL[m]}
                  {inv.currency !== 'NGN' && <span className="muted small">NGN only</span>}
                </label>
              ))}
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="l-a">Fixed amount (optional)</label>
                <input
                  id="l-a"
                  className="input num"
                  inputMode="decimal"
                  placeholder={`Balance ${money(inv.balance, inv.currency)}`}
                  value={link.amount}
                  onChange={(e) => setLink({ ...link, amount: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="l-e">Expires</label>
                <input
                  id="l-e"
                  type="date"
                  className="input"
                  value={link.expiresAt}
                  onChange={(e) => setLink({ ...link, expiresAt: e.target.value })}
                />
              </div>
              <label className="check full">
                <input
                  type="checkbox"
                  checked={link.allowPartial}
                  onChange={(e) => setLink({ ...link, allowPartial: e.target.checked })}
                />
                Let the client choose a smaller amount
                {inv.minPartAmount ? ` (minimum ${money(inv.minPartAmount, inv.currency)})` : ''}
              </label>
            </div>
          </div>
        </Modal>
      )}

      {/* Record a manual payment. */}
      {modal === 'pay' && (
        <Modal
          title="Record payment"
          onClose={() => setModal(null)}
          footer={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy || !Number(pay.amount)}
                onClick={() =>
                  run(
                    () =>
                      post(`/invoices/${id}/payments`, {
                        amount: Number(pay.amount),
                        date: pay.date,
                        method: pay.method,
                        reference: pay.reference || undefined,
                      }),
                    'Payment recorded and receipt issued.',
                  )
                }
              >
                Record payment
              </button>
            </>
          }
        >
          <div className="form-grid">
            {formErr && <div className="alert bad full">{formErr}</div>}
            <div className="field">
              <label htmlFor="p-a">Amount ({inv.currency})</label>
              <input
                id="p-a"
                className="input num"
                inputMode="decimal"
                value={pay.amount}
                onChange={(e) => setPay({ ...pay, amount: e.target.value })}
              />
              <span className="hint">Balance {money(inv.balance, inv.currency)}</span>
            </div>
            <div className="field">
              <label htmlFor="p-d">Date received</label>
              <input
                id="p-d"
                type="date"
                className="input"
                value={pay.date}
                onChange={(e) => setPay({ ...pay, date: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="p-m">Method</label>
              <select
                id="p-m"
                className="input"
                value={pay.method}
                onChange={(e) => setPay({ ...pay, method: e.target.value })}
              >
                {['BANK_TRANSFER', 'CASH', 'CARD', 'OTHER'].map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABEL[m]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="p-r">Bank reference</label>
              <input
                id="p-r"
                className="input mono"
                value={pay.reference}
                onChange={(e) => setPay({ ...pay, reference: e.target.value })}
              />
            </div>
            <p className="full small muted">
              Posts Dr bank / Cr 1200
              {inv.currency !== 'NGN' ? ' at the invoice rate, with any difference to 4900 FX gain/loss' : ''}
              , creates a matched transaction and issues a receipt.
            </p>
          </div>
        </Modal>
      )}

      {/* Void, with a reason. */}
      {modal === 'void' && (
        <Confirm
          title={`Void ${inv.number}`}
          destructive
          confirmLabel="Void invoice"
          busy={busy}
          onClose={() => setModal(null)}
          body={
            inv.status === 'DRAFT'
              ? 'The draft will be marked void.'
              : 'The issue journal will be reversed, payment links disabled and any milestone returned to scheduled. This cannot be undone.'
          }
          onConfirm={() =>
            reason.trim().length >= 3
              ? run(() => post(`/invoices/${id}/void`, { reason }), `${inv.number} voided.`)
              : setFormErr('Give a reason for voiding this invoice.')
          }
        >
          {formErr && <div className="alert bad">{formErr}</div>}
          <div className="field">
            <label htmlFor="v-r">Reason</label>
            <textarea id="v-r" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </Confirm>
      )}

      {/* Confirm disabling the link. */}
      {modal === 'disable' && disableId && (
        <Confirm
          title="Disable payment link"
          destructive
          confirmLabel="Disable link"
          busy={busy}
          onClose={() => setModal(null)}
          body="The client will no longer be able to pay with this link. You can generate a new one at any time."
          onConfirm={() =>
            run(() => post(`/invoices/payment-links/${disableId}/deactivate`), 'Payment link disabled.')
          }
        />
      )}
    </Page>
  );
}
