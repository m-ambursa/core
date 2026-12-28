'use client';
import { useState } from 'react';
import { post, qs } from '@/lib/api';
import { date, isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFinance, isManagement } from '@/lib/roles';
import { catLabel, ExpenseDrawer } from '@/components/ExpenseDrawer';
import { Icon } from '@/components/Icon';
import { Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Bar, Card, Empty, ErrorBox, ExpenseChip, Kpi, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Status filters.
const TABS = [
  ['ALL', 'All'],
  ['DRAFT', 'Drafts'],
  ['PENDING_APPROVAL', 'Pending'],
  ['APPROVED', 'Approved, unpaid'],
  ['PAID', 'Paid'],
  ['REJECTED', 'Rejected'],
] as const;
// A filter value.
type Tab = (typeof TABS)[number][0];
// Default bank account for each currency.
const BANKS: Record<string, [string, string]> = {
  NGN: ['1100', 'Operating account'],
  USD: ['1120', 'USD domiciliary'],
  GBP: ['1130', 'GBP domiciliary'],
  EUR: ['1100', 'Operating account'],
};

// The expenses page.
export default function ExpensesPage() {
  // Who is signed in.
  const { user, refreshBadges } = useUser();
  const toast = useToast();
  // Chosen status.
  const [tab, setTab] = useState<Tab>('ALL');
  // Chosen category.
  const [category, setCategory] = useState('');
  // Totals.
  const { data: summary, reload: reloadSummary } = useApi<any>('/expenses/summary');
  // The list.
  const { data, error, loading, reload } = useApi<any[]>(
    `/expenses${qs({ status: tab === 'ALL' ? undefined : tab, category: category || undefined })}`,
  );
  // New or edit panel.
  const [drawer, setDrawer] = useState<null | { expense?: any }>(null);
  // Being paid.
  const [paying, setPaying] = useState<any>(null);
  // Payment details.
  const [pay, setPay] = useState({ date: isoDate(), bankAccountCode: '1100', reference: '' });
  // Working.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  const rows = data ?? [];
  // Founder or finance?
  const mgmt = isManagement(user.role);
  // refresh: reload everything after a change.
  const refresh = () => {
    reload();
    reloadSummary();
    refreshBadges();
  };
  // Biggest category, to scale the bars.
  const maxCat = Math.max(1, ...(summary?.byCategory ?? []).map((c: any) => n(c.amount)));
  // submit: send for approval.
  const submit = async (e: any) => {
    try {
      await post(`/expenses/${e.id}/submit`);
      toast(`${e.number} sent for approval.`);
      refresh();
    } catch (x) {
      toast((x as Error).message, 'bad');
    }
  };

  return (
    <Page
      title="Expenses"
      sub={mgmt ? 'Spend by category, approvals and payments' : 'Your expense claims'}
      eyebrow="02 — Money"
      actions={
        <button className="btn primary" onClick={() => setDrawer({})}>
          <Icon name="plus" />
          New expense
        </button>
      }
    >
      {/* Headline figures. */}
      <div className="grid g4">
        <Kpi
          loading={!summary}
          label="Spent this year"
          value={money(summary?.spent, 'NGN', { dp: 0 })}
          foot={
            mgmt
              ? `Active project budgets ${money(summary?.activeProjectBudget, 'NGN', { dp: 0 })}`
              : 'Approved and paid'
          }
        />
        <Kpi
          loading={!summary}
          label="Pending approval"
          value={String(summary?.pendingApproval.count ?? 0)}
          foot={money(summary?.pendingApproval.amount)}
        />
        <Kpi
          loading={!summary}
          label="Approved, unpaid"
          value={String(summary?.approvedUnpaid.count ?? 0)}
          foot={`${money(summary?.approvedUnpaid.amount)} in 2100 payables`}
        />
        <Kpi
          loading={!summary}
          label="Missing receipts"
          value={String(summary?.missingReceipts ?? 0)}
          foot={summary?.missingReceipts ? 'Upload before approval' : 'All on file'}
        />
      </div>
      {/* Spend by category. */}
      <div className="mt16">
        <Card title="By category" sub="Approved and paid, this year. Select a category to filter the list.">
          {!summary ? (
            <Skeleton rows={5} cols={1} />
          ) : !summary.byCategory.length ? (
            <p className="muted small">No approved spend yet.</p>
          ) : (
            <div className="grid g2" style={{ gap: '10px 32px' }}>
              {summary.byCategory.map((c: any) => (
                <button
                  key={c.category}
                  style={{
                    display: 'block',
                    width: '100%',
                    minHeight: 44,
                    background: 'none',
                    border: 0,
                    padding: 0,
                    textAlign: 'left',
                    cursor: 'pointer',
                    font: 'inherit',
                    color: 'inherit',
                  }}
                  onClick={() => setCategory(category === c.category ? '' : c.category)}
                  aria-pressed={category === c.category}
                >
                  <div className="between small">
                    <span>
                      {catLabel(c.category)} <span className="mono muted">{c.account}</span>
                    </span>
                    <span className="num">{money(c.amount, 'NGN', { dp: 0 })}</span>
                  </div>
                  <Bar
                    value={c.amount}
                    max={maxCat}
                    thin
                    color={category && category !== c.category ? 'var(--light-grey)' : undefined}
                  />
                </button>
              ))}
            </div>
          )}
        </Card>
        {/* Status filters and the list. */}
        <div className="mt16">
          <Tabs value={tab} onChange={setTab} items={TABS.map(([v, l]) => ({ value: v, label: l }))} />
          <Card
            pad={false}
            title={
              category ? (
                <span className="row">
                  {catLabel(category)}{' '}
                  <button className="btn sm ghost" onClick={() => setCategory('')}>
                    Clear
                  </button>
                </span>
              ) : undefined
            }
          >
            {error ? (
              <div className="card-body">
                <ErrorBox message={error} onRetry={reload} />
              </div>
            ) : loading && !data ? (
              <Skeleton rows={6} cols={6} />
            ) : !rows.length ? (
              <Empty
                title={tab === 'ALL' && !category ? 'No expenses yet.' : 'No expenses in this view.'}
                action={
                  <button className="btn primary" onClick={() => setDrawer({})}>
                    Record an expense
                  </button>
                }
              />
            ) : (
              <>
                {/* Table on wide screens. */}
                <div className="table-wrap wide-table">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Expense</th>
                        <th>Date</th>
                        <th>Category</th>
                        <th>Project</th>
                        <th className="num">Amount</th>
                        <th>Status</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((e) => (
                        <tr key={e.id}>
                          <td>
                            <span className="mono small">{e.number}</span> {e.payee}
                            <div className="sub">
                              {e.description}
                              {e.submittedBy ? ` · ${e.submittedBy}` : ''}
                            </div>
                          </td>
                          <td className="nowrap">{date(e.expenseDate)}</td>
                          <td>
                            {catLabel(e.category)}
                            <div className="sub mono">{e.accountCode}</div>
                          </td>
                          <td className="small">{e.project ? e.project.name : '—'}</td>
                          <td className="num">
                            {money(e.amount, e.currency)}
                            {e.currency !== 'NGN' && <div className="sub">{money(e.amountNgn)}</div>}
                          </td>
                          <td>
                            <ExpenseChip status={e.status} />
                            {e.status === 'REJECTED' && e.rejectedReason && (
                              <div className="sub">{e.rejectedReason}</div>
                            )}
                          </td>
                          <td className="nowrap">
                            {e.hasReceipt ? (
                              <a
                                className="btn sm ghost"
                                href={`/api/expenses/${e.id}/receipt`}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={`Receipt for ${e.number}`}
                              >
                                <Icon name="file" size={14} />
                              </a>
                            ) : (
                              e.status !== 'PAID' && (
                                <span className="small muted" title="No receipt">
                                  No receipt
                                </span>
                              )
                            )}
                            {(e.status === 'DRAFT' || e.status === 'REJECTED') && (
                              <>
                                <button className="btn sm" onClick={() => setDrawer({ expense: e })}>
                                  Edit
                                </button>
                                {e.status === 'DRAFT' && (
                                  <button className="btn sm" onClick={() => submit(e)}>
                                    Submit
                                  </button>
                                )}
                              </>
                            )}
                            {e.status === 'APPROVED' && isFinance(user.role) && (
                              <button
                                className="btn sm primary"
                                onClick={() => {
                                  setErr(null);
                                  setPay({
                                    date: isoDate(),
                                    bankAccountCode: BANKS[e.currency][0],
                                    reference: '',
                                  });
                                  setPaying(e);
                                }}
                              >
                                Pay
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Cards on phones. */}
                <div className="mobile-list">
                  {rows.map((e) => (
                    <button
                      key={e.id}
                      className="mobile-item"
                      onClick={() =>
                        (e.status === 'DRAFT' || e.status === 'REJECTED') && setDrawer({ expense: e })
                      }
                    >
                      <span>{e.payee}</span>
                      <ExpenseChip status={e.status} />
                      <span className="muted small">
                        {e.number} · {catLabel(e.category)} · {date(e.expenseDate)}
                      </span>
                      <span className="num">{money(e.amount, e.currency)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
      {/* New or edit panel. */}
      {drawer && (
        <ExpenseDrawer
          expense={drawer.expense}
          onClose={() => setDrawer(null)}
          onSaved={() => {
            setDrawer(null);
            refresh();
          }}
        />
      )}
      {/* Record payment popup. */}
      {paying && (
        <Modal
          title={`Pay ${paying.number}`}
          onClose={() => setPaying(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPaying(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setErr(null);
                  try {
                    await post(`/expenses/${paying.id}/pay`, {
                      date: pay.date,
                      bankAccountCode: pay.bankAccountCode,
                      reference: pay.reference || undefined,
                    });
                    toast(`${paying.number} marked paid.`);
                    setPaying(null);
                    refresh();
                  } catch (x) {
                    setErr((x as Error).message);
                  }
                  setBusy(false);
                }}
              >
                Record payment
              </button>
            </>
          }
        >
          <div className="stack">
            {err && <div className="alert bad">{err}</div>}
            <p>
              <strong>{money(paying.amount, paying.currency)}</strong> to {paying.payee}. Posts Dr 2100
              payables / Cr the bank account below.
            </p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="pe-d">Date paid</label>
                <input
                  id="pe-d"
                  type="date"
                  className="input"
                  value={pay.date}
                  onChange={(x) => setPay({ ...pay, date: x.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="pe-b">Paid from</label>
                <select
                  id="pe-b"
                  className="input"
                  value={pay.bankAccountCode}
                  onChange={(x) => setPay({ ...pay, bankAccountCode: x.target.value })}
                >
                  {[
                    ['1100', 'Operating account'],
                    ['1110', 'Payroll account'],
                    ['1120', 'USD domiciliary'],
                    ['1130', 'GBP domiciliary'],
                  ].map(([c, l]) => (
                    <option key={c} value={c}>
                      {c} · {l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field full">
                <label htmlFor="pe-r">Bank reference</label>
                <input
                  id="pe-r"
                  className="input mono"
                  value={pay.reference}
                  onChange={(x) => setPay({ ...pay, reference: x.target.value })}
                />
              </div>
            </div>
          </div>
        </Modal>
      )}
    </Page>
  );
}
