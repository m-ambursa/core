'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { post, qs } from '@/lib/api';
import { date, dateTime, money, n } from '@/lib/format';
import { useAmountsHidden, veil } from '@/lib/amounts';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { CATEGORIES, catLabel } from '@/components/ExpenseDrawer';
import { ShowFirst } from '@/components/Amounts';
import { Icon } from '@/components/Icon';
import { Confirm } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { ApprovalChip, Card, Empty, ErrorBox, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'PENDING' | 'APPROVED' | 'REJECTED';

export default function ApprovalsPage() {
  const { refreshBadges } = useUser();
  const toast = useToast();
  const hidden = useAmountsHidden();
  const [tab, setTab] = useState<Tab>('PENDING');
  const { data, error, loading, reload } = useApi<any[]>(`/approvals${qs({ status: tab })}`);
  const [selId, setSelId] = useState<string | null>(null);
  const [decide, setDecide] = useState<null | 'APPROVE' | 'REJECT'>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const rows = data ?? [];
  const sel = rows.find((r) => r.id === selId) ?? rows[0];
  useEffect(() => {
    setSelId(null);
  }, [tab]);

  const submit = async () => {
    if (!sel || !decide) return;
    if (decide === 'REJECT' && !comment.trim())
      return setErr('Add a comment explaining why you are rejecting this request.');
    setBusy(true);
    setErr(null);
    try {
      await post(`/approvals/${sel.id}/decide`, { decision: decide, comment: comment.trim() || undefined });
      toast(decide === 'APPROVE' ? 'Approved and posted.' : 'Rejected. The requester can see your comment.');
      setDecide(null);
      setComment('');
      setSelId(null);
      reload();
      refreshBadges();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const title = (r: any) =>
    r.expense
      ? `${r.expense.number} · ${r.expense.payee}`
      : r.quotation
        ? `${r.quotation.number} discount`
        : veil(r.title);

  return (
    <Page
      title="Approvals"
      sub="Expenses, discounts, prices and refunds waiting for a decision. Every decision is logged."
      eyebrow="03 — Control"
    >
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'PENDING', label: 'Waiting', count: tab === 'PENDING' ? rows.length : undefined },
          { value: 'APPROVED', label: 'Approved' },
          { value: 'REJECTED', label: 'Rejected' },
        ]}
      />
      {error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : loading && !data ? (
        <div className="card">
          <Skeleton rows={5} />
        </div>
      ) : !rows.length ? (
        <div className="card">
          <Empty
            title={
              tab === 'PENDING' ? 'Nothing is waiting for approval.' : `No ${tab.toLowerCase()} requests yet.`
            }
          />
        </div>
      ) : (
        <div className="grid g-1-2" style={{ alignItems: 'start' }}>
          <Card pad={false}>
            {rows.map((r) => (
              <button
                key={r.id}
                className="mobile-item"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr auto',
                  gap: 4,
                  padding: '14px 18px',
                  background: sel?.id === r.id ? 'var(--head)' : undefined,
                  borderLeft: sel?.id === r.id ? '3px solid var(--obsidian)' : '3px solid transparent',
                }}
                onClick={() => setSelId(r.id)}
                aria-pressed={sel?.id === r.id}
              >
                <span className="strong">{title(r)}</span>
                <span className="num">{money(r.amountNgn)}</span>
                <span className="small muted">
                  {r.requestedBy?.name ?? 'System'} · {date(r.createdAt)}
                </span>
                <ApprovalChip status={r.status} />
              </button>
            ))}
          </Card>
          {sel && (
            <Card
              title={title(sel)}
              sub={
                sel.type === 'EXPENSE'
                  ? 'Expense approval'
                  : sel.type === 'PRICE_OVERRIDE'
                    ? 'Hardware price below the minimum margin'
                    : sel.type === 'REFUND'
                      ? 'Hardware refund'
                      : 'Quotation discount approval'
              }
              actions={<ApprovalChip status={sel.status} />}
            >
              <div className="stack">
                <div className="amount-xl">
                  {sel.expense
                    ? money(sel.expense.amount, sel.expense.currency)
                    : sel.quotation
                      ? money(sel.quotation.discountAmount, sel.quotation.currency)
                      : money(sel.amountNgn)}
                </div>
                {(sel.type === 'PRICE_OVERRIDE' || sel.type === 'REFUND') && (
                  <Link
                    className="link"
                    href={
                      sel.type === 'PRICE_OVERRIDE' ? `/hardware/quotes/${sel.refId}` : '/hardware/orders'
                    }
                  >
                    {sel.type === 'PRICE_OVERRIDE' ? 'Open the quotation' : 'Open hardware orders'}
                  </Link>
                )}
                {sel.expense && (
                  <dl className="kv">
                    <dt>Description</dt>
                    <dd>{veil(sel.expense.description)}</dd>
                    <dt>Category</dt>
                    <dd>{catLabel(sel.expense.category)}</dd>
                    <dt>Date</dt>
                    <dd>{date(sel.expense.expenseDate)}</dd>
                    {sel.expense.currency !== 'NGN' && (
                      <>
                        <dt>NGN value</dt>
                        <dd>{money(sel.amountNgn)}</dd>
                      </>
                    )}
                    <dt>Project</dt>
                    <dd>
                      {sel.expense.project ? (
                        <Link className="link" href={`/projects/${sel.expense.project.id}`}>
                          {sel.expense.project.name}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </dd>
                    <dt>Receipt</dt>
                    <dd>
                      {sel.expense.receiptName ? (
                        <a
                          className="link"
                          href={`/api/expenses/${sel.expense.id}/receipt`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {sel.expense.receiptName}
                        </a>
                      ) : (
                        'None'
                      )}
                    </dd>
                  </dl>
                )}
                {sel.quotation && (
                  <dl className="kv">
                    <dt>Client</dt>
                    <dd>{sel.quotation.client}</dd>
                    <dt>Quotation</dt>
                    <dd>
                      <Link className="link mono" href={`/quotations/${sel.quotation.id}`}>
                        {sel.quotation.number}
                      </Link>{' '}
                      · {sel.quotation.title}
                    </dd>
                    <dt>Discount</dt>
                    <dd>
                      {n(sel.quotation.discountPercent)}% ·{' '}
                      {money(sel.quotation.discountAmount, sel.quotation.currency)}
                    </dd>
                    <dt>Total after discount</dt>
                    <dd>{money(sel.quotation.total, sel.quotation.currency)}</dd>
                  </dl>
                )}
                {sel.checks?.length > 0 && (
                  <div>
                    <div className="label">Policy checks</div>
                    <ul className="check-list">
                      {sel.checks.map((c: any) => (
                        <li key={c.label}>
                          <span style={{ color: c.ok ? 'var(--ok-fg)' : 'var(--warn-fg)' }}>
                            <Icon name={c.ok ? 'check' : 'alert'} />
                          </span>
                          <div>
                            <div className="strong">{veil(c.label)}</div>
                            <div className="small muted">{veil(c.detail)}</div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="small">
                  <span className="label">Approval chain</span>
                  {veil(sel.chain?.join(' '))}
                </div>
                {sel.status !== 'PENDING' ? (
                  <div className={`alert ${sel.status === 'APPROVED' ? 'ok' : 'bad'}`}>
                    <div>
                      {sel.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {sel.decidedBy?.name ?? '—'} on{' '}
                      {dateTime(sel.decidedAt)}
                      {sel.comment && <div className="mt8">“{sel.comment}”</div>}
                    </div>
                  </div>
                ) : sel.canDecide ? (
                  <div className="stack">
                    {hidden && <ShowFirst />}
                    <div className="row">
                      <button
                        className="btn primary"
                        disabled={hidden}
                        onClick={() => {
                          setErr(null);
                          setComment('');
                          setDecide('APPROVE');
                        }}
                      >
                        <Icon name="check" />
                        Approve
                      </button>
                      <button
                        className="btn"
                        onClick={() => {
                          setErr(null);
                          setComment('');
                          setDecide('REJECT');
                        }}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="alert info">{veil(sel.blockReason)}</div>
                )}
              </div>
            </Card>
          )}
        </div>
      )}
      {decide && sel && (
        <Confirm
          needsAmounts={decide === 'APPROVE'}
          title={decide === 'APPROVE' ? `Approve ${title(sel)}` : `Reject ${title(sel)}`}
          destructive={decide === 'REJECT'}
          busy={busy}
          confirmLabel={decide === 'APPROVE' ? 'Approve' : 'Reject'}
          onClose={() => setDecide(null)}
          onConfirm={submit}
          body={
            decide === 'APPROVE'
              ? sel.expense
                ? `Posts Dr ${CATEGORIES.find((c) => c[0] === sel.expense.category)?.[2] ?? 'expense'} / Cr 2100 payables for ${money(sel.amountNgn)}. Finance can then pay it.`
                : sel.type === 'REFUND'
                  ? 'Finance can then send the money and record it. Nothing is paid automatically.'
                  : 'The quotation can then be sent to the client.'
              : 'The requester will see your comment and can correct and resubmit.'
          }
        >
          {err && <div className="alert bad">{err}</div>}
          <div className="field">
            <label htmlFor="a-c">Comment{decide === 'REJECT' ? '' : ' (optional)'}</label>
            <textarea
              id="a-c"
              className="input"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
        </Confirm>
      )}
    </Page>
  );
}
