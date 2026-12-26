'use client';
import Link from 'next/link';
import { use, useMemo, useState } from 'react';
import { patch, post } from '@/lib/api';
import { date, money, n, pct } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { canEdit, isFinance } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Bar, Card, Chip, Empty, ErrorBox, ExpenseChip, InvoiceChip, Kpi, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
function AllocateExpense({
  project,
  onClose,
  onDone,
}: {
  project: any;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const { data } = useApi<any[]>('/expenses');
  const candidates = (data ?? []).filter(
    (e) => !e.projectId && e.status !== 'REJECTED' && e.status !== 'DRAFT',
  );
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const f = project.financials;
  const chosen = candidates.find((e) => e.id === id);
  const affectsCost = chosen && (chosen.status === 'APPROVED' || chosen.status === 'PAID');
  const costsAfter = n(f.costs) + (affectsCost ? n(chosen.amountNgn) : 0);
  const marginAfter = n(f.revenue) ? ((n(f.revenue) - costsAfter) / n(f.revenue)) * 100 : null;
  const save = async () => {
    setBusy(true);
    try {
      await patch(`/expenses/${id}`, { projectId: project.id });
      toast(`${chosen.number} allocated to ${project.name}.`);
      onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Allocate expense"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!id || busy} onClick={save}>
            Allocate
          </button>
        </>
      }
    >
      <div className="stack">
        {error && <div className="alert bad">{error}</div>}
        <div className="field">
          <label htmlFor="ae">Unallocated expense</label>
          <select id="ae" className="input" value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">Choose an expense</option>
            {candidates.map((e) => (
              <option key={e.id} value={e.id}>
                {e.number} · {e.payee} · {money(e.amount, e.currency)}
              </option>
            ))}
          </select>
          {!candidates.length && (
            <span className="hint">Every submitted expense is already tagged to a project.</span>
          )}
        </div>
        <div className="grid g2">
          <div className="kpi">
            <span className="label">Margin before</span>
            <span className="value">{pct(f.marginPercent, 1)}</span>
            <span className="foot">Costs {money(f.costs)}</span>
          </div>
          <div className="kpi dark">
            <span className="label">Margin after</span>
            <span className="value">{pct(marginAfter, 1)}</span>
            <span className="foot">
              Costs {money(costsAfter)}
              {chosen && !affectsCost ? ' · counts once approved' : ''}
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function BudgetEdit({ project, onClose, onDone }: { project: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(project.budget ? String(n(project.budget)) : '');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await patch(`/projects/${project.id}`, { budget: v === '' ? null : Number(v) });
      toast('Budget updated.');
      onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title="Edit cost budget"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save budget
          </button>
        </>
      }
    >
      {error && <div className="alert bad">{error}</div>}
      <div className="field">
        <label htmlFor="bud">Budget (NGN)</label>
        <input
          id="bud"
          className="input num"
          inputMode="decimal"
          value={v}
          onChange={(e) => setV(e.target.value)}
        />
        <span className="hint">Leave empty to remove the budget.</span>
      </div>
    </Modal>
  );
}

export default function ProjectDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useUser();
  const toast = useToast();
  const { data: p, error, loading, reload } = useApi<any>(`/projects/${id}`);
  const [allocating, setAllocating] = useState(false);
  const [budget, setBudget] = useState(false);
  const [msOpen, setMsOpen] = useState(false);
  const [ms, setMs] = useState({ name: '', percent: '', dueDate: '' });
  const crumbs = [{ label: 'Projects', href: '/projects' }, { label: p?.name ?? 'Project' }];
  const maxCost = useMemo(
    () => Math.max(1, ...(p?.financials?.costByAccount ?? []).map((c: any) => n(c.amount))),
    [p],
  );
  if (error)
    return (
      <Page title="Project" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  if (loading || !p)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </Page>
    );
  const f = p.financials;
  const addMilestone = async () => {
    try {
      await post(`/projects/${p.id}/milestones`, {
        name: ms.name,
        percent: Number(ms.percent),
        dueDate: ms.dueDate || undefined,
      });
      toast('Milestone added.');
      setMsOpen(false);
      setMs({ name: '', percent: '', dueDate: '' });
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  };
  return (
    <Page
      crumbs={crumbs}
      title={p.name}
      sub={
        <>
          <Link className="link" href={`/clients/${p.client.id}`}>
            {p.client.name}
          </Link>{' '}
          · <span className="mono">{p.code}</span>
          {p.quotation && (
            <>
              {' '}
              · from{' '}
              <Link className="link mono" href={`/quotations/${p.quotation.id}`}>
                {p.quotation.number}
              </Link>
            </>
          )}
        </>
      }
      actions={
        canEdit(user.role) &&
        f && (
          <>
            <button className="btn" onClick={() => setBudget(true)}>
              Edit budget
            </button>
            {isFinance(user.role) && (
              <button className="btn" onClick={() => setAllocating(true)}>
                Allocate expense
              </button>
            )}
            <Link className="btn primary" href={`/invoices/new?clientId=${p.clientId}&projectId=${p.id}`}>
              <Icon name="plus" />
              New invoice
            </Link>
          </>
        )
      }
    >
      {f ? (
        <>
          <div className="grid g5">
            <Kpi
              label="Contract value"
              value={money(f.contractValue, p.currency)}
              foot={`${pct(f.percentInvoiced, 0)} invoiced`}
            />
            <Kpi
              label="Invoiced (net)"
              value={money(f.invoicedNet, p.currency)}
              foot={`${money(f.remainingToInvoice, p.currency)} left to invoice`}
            />
            <Kpi
              label="Received"
              value={money(f.received, p.currency)}
              foot={`${money(f.outstanding, p.currency)} outstanding`}
            />
            <Kpi
              label="Costs"
              value={money(f.costs)}
              foot={f.budget ? `${money(f.remainingBudget)} of budget left` : 'No budget set'}
            />
            <Kpi
              dark
              label="Gross margin"
              value={pct(f.marginPercent, 1)}
              foot={`Profit ${money(f.grossProfit)}`}
            />
          </div>
          <div className="grid g2 mt16">
            <Card
              title="Budget vs actual"
              sub={f.budget ? `${pct(f.budgetUsedPercent, 0)} of budget used` : 'Set a budget to track spend'}
            >
              <Bar
                value={f.costs}
                max={f.budget ?? f.costs}
                color={f.budget && n(f.costs) > n(f.budget) ? 'var(--bad-fg)' : undefined}
                label="Budget used"
              />
              <div className="between mt8 small">
                <span>Spent {money(f.costs)}</span>
                <span className="muted">Budget {f.budget ? money(f.budget) : '—'}</span>
              </div>
              <div className="hr" />
              <div className="label" style={{ marginBottom: 6 }}>
                Cost by account
              </div>
              {!f.costByAccount.length ? (
                <p className="muted small">No costs posted to this project yet.</p>
              ) : (
                f.costByAccount.map((c: any) => (
                  <div className="hbar" key={c.code}>
                    <span>
                      <span className="mono">{c.code}</span> {c.name}
                    </span>
                    <Bar value={c.amount} max={maxCost} color="#6B6B66" />
                    <span className="num">{money(c.amount)}</span>
                  </div>
                ))
              )}
            </Card>
            <Card title="Profitability" sub="From journal lines tagged to this project (NGN)">
              <dl className="kv">
                <dt>Revenue</dt>
                <dd className="num">{money(f.revenue)}</dd>
                <dt>Direct costs</dt>
                <dd className="num">{money(-n(f.costs))}</dd>
                <dt>
                  <strong>Gross profit</strong>
                </dt>
                <dd className="num">
                  <strong>{money(f.grossProfit)}</strong>
                </dd>
                <dt>Margin</dt>
                <dd className="num">{pct(f.marginPercent, 1)}</dd>
                <dt>Invoiced (gross)</dt>
                <dd className="num">{money(f.invoicedGross, p.currency)}</dd>
              </dl>
            </Card>
          </div>
        </>
      ) : (
        <div className="alert info">Financial figures are visible to management roles only.</div>
      )}

      <Card
        className="mt16"
        title="Milestones"
        pad={false}
        actions={
          canEdit(user.role) && (
            <button className="btn sm" onClick={() => setMsOpen(true)}>
              <Icon name="plus" size={14} />
              Add milestone
            </button>
          )
        }
      >
        {!p.milestones.length ? (
          <Empty title="No milestones. This project is billed with one-off invoices." />
        ) : (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Milestone</th>
                  <th className="num">Share</th>
                  <th className="num">Amount (net)</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.milestones.map((m: any) => (
                  <tr key={m.id}>
                    <td className="mono">{m.sequence}</td>
                    <td>
                      {m.name}
                      {m.invoices[0] && (
                        <div className="sub">
                          <Link className="link mono" href={`/invoices/${m.invoices[0].id}`}>
                            {m.invoices[0].number}
                          </Link>
                        </div>
                      )}
                    </td>
                    <td className="num">{n(m.percent)}%</td>
                    <td className="num">{money(m.amount, p.currency)}</td>
                    <td className="nowrap">{date(m.dueDate)}</td>
                    <td>
                      <Chip tone={m.status === 'PAID' ? 'ok' : m.status === 'INVOICED' ? 'info' : 'neutral'}>
                        {m.status.toLowerCase().replace(/^\w/, (c: string) => c.toUpperCase())}
                      </Chip>
                    </td>
                    <td className="num">
                      {p.nextMilestoneId === m.id && canEdit(user.role) && (
                        <Link
                          className="btn sm primary"
                          href={`/invoices/new?clientId=${p.clientId}&projectId=${p.id}&milestoneId=${m.id}`}
                        >
                          Create invoice
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {f && (
        <div className="grid g2 mt16">
          <Card title="Invoices" pad={false}>
            {!p.invoices.length ? (
              <Empty title="No invoices for this project yet." />
            ) : (
              <table className="t">
                <tbody>
                  {p.invoices.map((i: any) => (
                    <tr key={i.id}>
                      <td>
                        <Link className="link mono" href={`/invoices/${i.id}`}>
                          {i.number}
                        </Link>
                        <div className="sub">{date(i.issueDate)}</div>
                      </td>
                      <td className="num">
                        {money(i.total, i.currency)}
                        <div className="sub">Balance {money(i.balance, i.currency)}</div>
                      </td>
                      <td>
                        <InvoiceChip status={i.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Allocated expenses" pad={false}>
            {!p.expenses.length ? (
              <Empty
                title="No expenses allocated."
                action={
                  isFinance(user.role) && (
                    <button className="btn" onClick={() => setAllocating(true)}>
                      Allocate expense
                    </button>
                  )
                }
              />
            ) : (
              <table className="t">
                <tbody>
                  {p.expenses.map((e: any) => (
                    <tr key={e.id}>
                      <td>
                        <span className="mono">{e.number}</span>
                        <div className="sub">
                          {e.payee} — {e.description}
                        </div>
                      </td>
                      <td className="num">{money(e.amount, e.currency)}</td>
                      <td>
                        <ExpenseChip status={e.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}
      {allocating && <AllocateExpense project={p} onClose={() => setAllocating(false)} onDone={reload} />}
      {budget && <BudgetEdit project={p} onClose={() => setBudget(false)} onDone={reload} />}
      {msOpen && (
        <Modal
          title="Add milestone"
          onClose={() => setMsOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setMsOpen(false)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!ms.name || !ms.percent} onClick={addMilestone}>
                Add milestone
              </button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="m-n">Name</label>
              <input
                id="m-n"
                className="input"
                value={ms.name}
                onChange={(e) => setMs({ ...ms, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="m-p">Share of contract (%)</label>
              <input
                id="m-p"
                className="input num"
                inputMode="decimal"
                value={ms.percent}
                onChange={(e) => setMs({ ...ms, percent: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="m-d">Due date</label>
              <input
                id="m-d"
                type="date"
                className="input"
                value={ms.dueDate}
                onChange={(e) => setMs({ ...ms, dueDate: e.target.value })}
              />
            </div>
          </div>
        </Modal>
      )}
    </Page>
  );
}
