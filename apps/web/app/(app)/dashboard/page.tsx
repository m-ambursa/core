'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { qs } from '@/lib/api';
import { compact, date, isoDate, money, n, pct } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { Page } from '@/components/Page';
import { RevenueExpenseChart } from '@/components/RevenueExpenseChart';
import { Bar, Card, Delta, Empty, ErrorBox, Kpi, Skeleton } from '@/components/ui';
import { Icon } from '@/components/Icon';

// Time ranges.
type Period = 'MTD' | 'QTD' | 'YTD' | '12M';

// range: the first and last day of a range.
function range(p: Period) {
  const t = new Date();
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const from =
    p === 'MTD'
      ? new Date(Date.UTC(y, m, 1))
      : p === 'QTD'
        ? new Date(Date.UTC(y, m - (m % 3), 1))
        : p === 'YTD'
          ? new Date(Date.UTC(y, 0, 1))
          : new Date(Date.UTC(y - 1, m, t.getUTCDate() + 1));
  return { from: isoDate(from), to: isoDate(t) };
}

// Shades for the cash split bar.
const SPLIT = ['#171717', '#3A3A3A', '#6B6B66', '#A6A6A6', '#D4D4D4', '#E4E4DF'];

/* eslint-disable @typescript-eslint/no-explicit-any */
// The dashboard.
export default function Dashboard() {
  // Two-factor reminder and menu counts.
  const { mustEnrolTotp, badges } = useUser();
  // Chosen range.
  const [period, setPeriod] = useState<Period>('YTD');
  // Its dates.
  const r = useMemo(() => range(period), [period]);
  // Company figures.
  const { data, error, loading, reload } = useApi<any>(`/dashboard${qs(r)}`);
  const k = data?.kpis;
  // Hardware figures.
  const { data: hw } = useApi<any>('/hardware/overview');

  return (
    <Page
      title="Dashboard"
      sub={`${date(r.from)} – ${date(r.to)} · compared with the same period last year`}
      eyebrow="00 — Overview"
      // Range switch.
      actions={
        <div className="seg" role="group" aria-label="Period">
          {(['MTD', 'QTD', 'YTD', '12M'] as Period[]).map((p) => (
            <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p}
            </button>
          ))}
        </div>
      }
    >
      {/* Remind them to turn on two-factor. */}
      {mustEnrolTotp && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          <div className="grow">
            Two-factor sign-in is required for your role.{' '}
            <Link className="link" href="/settings/account?enrol=1">
              Set up your authenticator
            </Link>
            .
          </div>
        </div>
      )}
      {error && <ErrorBox message={error} onRetry={reload} />}
      <div className="dash">
        {/* Headline figures. */}
        <div className="grid g5 dash-kpis">
          <Kpi
            loading={loading}
            label="Revenue"
            value={compact(k?.revenue.value)}
            foot={
              <>
                <Delta value={k?.revenue.change} /> vs prior year
              </>
            }
          />
          <Kpi
            loading={loading}
            label="Collected"
            value={compact(k?.collected.value)}
            foot={<>Collection rate {pct(k?.collected.collectionRate, 0)}</>}
          />
          <Kpi
            loading={loading}
            label="Outstanding"
            value={compact(k?.outstanding.value)}
            foot={
              <span className={n(k?.outstanding.overdue) > 0 ? 'neg' : ''}>
                {compact(k?.outstanding.overdue)} overdue · {k?.outstanding.overdueCount ?? 0} invoices
              </span>
            }
          />
          <Kpi
            loading={loading}
            label="Operating expenses"
            value={compact(k?.opex.value)}
            foot={
              <>
                <Delta value={k?.opex.change} invert /> vs prior year
              </>
            }
          />
          <Kpi
            loading={loading}
            dark
            label="Net operating result"
            value={compact(k?.net.value)}
            foot={<>Margin {pct(k?.net.margin, 1)}</>}
          />
        </div>

        {data &&
          (() => {
            // Phones: what needs a decision, before the long scroll.
            // Phones: the things that need a decision, one tap away, before the long scroll.
            const items = [
              {
                href: '#overdue',
                count: k?.outstanding.overdueCount ?? 0,
                label: 'Overdue invoices',
                amt: compact(k?.outstanding.overdue),
              },
              { href: '#approvals', count: data.pendingApprovals.length, label: 'Waiting for approval' },
              { href: '/transactions', count: badges.unmatchedTransactions, label: 'Unmatched transactions' },
            ].filter((i) => i.count > 0);
            return items.length ? (
              <nav className="attention" aria-label="Needs attention">
                {items.map((i) => (
                  <a key={i.label} href={i.href}>
                    <span className="count">{i.count}</span>
                    <span className="grow">{i.label}</span>
                    {i.amt && <span className="amt num">{i.amt}</span>}
                    <Icon name="chevron" size={14} />
                  </a>
                ))}
              </nav>
            ) : null;
          })()}

        <div className="grid g-2-1 mt16">
          {/* Revenue against expenses. */}
          <Card title="Revenue vs expenses" sub="Last 12 months, NGN">
            {loading ? (
              <div className="skeleton" style={{ height: 220 }} />
            ) : (
              <RevenueExpenseChart series={data?.series ?? []} />
            )}
          </Card>
          {/* Cash this month, split by account. */}
          <Card title="Cash this month" sub={data ? `Since ${date(data.cash.monthStart)}` : undefined}>
            {loading || !data ? (
              <div className="skeleton" style={{ height: 200 }} />
            ) : (
              <>
                <dl className="kv">
                  <dt>Opening</dt>
                  <dd className="num">{money(data.cash.opening)}</dd>
                  <dt>Inflows</dt>
                  <dd className="num">{money(data.cash.inflow)}</dd>
                  <dt>Outflows</dt>
                  <dd className="num">{money(-n(data.cash.outflow))}</dd>
                  <dt>
                    <strong>Closing</strong>
                  </dt>
                  <dd className="num">
                    <strong>{money(data.cash.closing)}</strong>
                  </dd>
                </dl>
                <div className="split mt16" aria-label="Closing cash by account">
                  {data.cash.accounts
                    .filter((a: any) => n(a.closing) > 0)
                    .map((a: any, i: number) => (
                      <span
                        key={a.code}
                        title={`${a.name}: ${money(a.closing)}`}
                        style={{
                          width: `${(n(a.closing) / Math.max(1, n(data.cash.closing))) * 100}%`,
                          background: SPLIT[i % SPLIT.length],
                        }}
                      />
                    ))}
                </div>
                <div className="legend mt8">
                  {data.cash.accounts
                    .filter((a: any) => n(a.closing) > 0)
                    .map((a: any, i: number) => (
                      <span key={a.code}>
                        <i style={{ background: SPLIT[i % SPLIT.length] }} />
                        {a.name} {compact(a.closing)}
                      </span>
                    ))}
                </div>
              </>
            )}
          </Card>
        </div>

        <div className="grid g2 mt16">
          {/* Revenue by client. */}
          <Card title="Revenue by client" sub="Income tagged to each client">
            {loading ? (
              <Skeleton rows={4} cols={2} />
            ) : !data?.revenueByClient.length ? (
              <Empty title="No revenue in this period yet." />
            ) : (
              data.revenueByClient.map((c: any) => (
                <div className="hbar" key={c.clientId ?? 'none'}>
                  <span className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {c.client}
                  </span>
                  <Bar value={c.revenue} max={data.revenueByClient[0].revenue} label={c.client} />
                  <span className="num">{compact(c.revenue)}</span>
                </div>
              ))
            )}
          </Card>
          {/* Revenue by project. */}
          <Card title="Revenue by project" pad={false}>
            {loading ? (
              <Skeleton rows={4} cols={4} />
            ) : !data?.revenueByProject.length ? (
              <Empty title="No project revenue in this period." />
            ) : (
              <>
                <div className="mobile-list">
                  {data.revenueByProject.map((p: any) => (
                    <Link key={p.projectId} href={`/projects/${p.projectId}`} className="mobile-item">
                      <span className="clip">{p.name}</span>
                      <span className="num">{compact(p.revenue)}</span>
                      <span className="muted small clip">{p.client}</span>
                      <span className="muted small num">
                        Costs {compact(p.costs)} · {pct(p.marginPercent, 0)}
                      </span>
                    </Link>
                  ))}
                </div>
                <div className="table-wrap wide-table">
                  <table className="t compact">
                    <thead>
                      <tr>
                        <th>Project</th>
                        <th className="num">Revenue</th>
                        <th className="num">Costs</th>
                        <th className="num">Margin</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.revenueByProject.map((p: any) => (
                        <tr key={p.projectId}>
                          <td>
                            <Link className="link" href={`/projects/${p.projectId}`}>
                              {p.name}
                            </Link>
                            <div className="sub">{p.client}</div>
                          </td>
                          <td className="num">{compact(p.revenue)}</td>
                          <td className="num">{compact(p.costs)}</td>
                          <td className="num">{pct(p.marginPercent, 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
        </div>

        <div className="grid g2 mt16">
          {/* Latest money in and out. */}
          <Card
            title="Recent transactions"
            pad={false}
            actions={
              <Link className="btn sm" href="/transactions">
                View all
              </Link>
            }
          >
            {loading ? (
              <Skeleton rows={5} cols={3} />
            ) : !data?.recentTransactions.length ? (
              <Empty title="No transactions yet." />
            ) : (
              <>
                <div className="mobile-list cap5">
                  {data.recentTransactions.map((t: any) => (
                    <div key={t.id} className="mobile-item">
                      <span className="mono">{t.ref}</span>
                      <span className={`num${t.direction === 'IN' ? '' : ' muted'}`}>
                        {t.direction === 'IN' ? money(t.amountNgn) : money(-n(t.amountNgn))}
                      </span>
                      <span className="muted small clip">{t.counterparty ?? t.narration}</span>
                      <span className="muted small nowrap">{date(t.occurredAt)}</span>
                    </div>
                  ))}
                </div>
                <div className="table-wrap wide-table">
                  <table className="t compact">
                    <tbody>
                      {data.recentTransactions.map((t: any) => (
                        <tr key={t.id}>
                          <td>
                            <span className="mono">{t.ref}</span>
                            <div className="sub">{t.counterparty ?? t.narration}</div>
                          </td>
                          <td className="muted small nowrap">{date(t.occurredAt)}</td>
                          <td className="num">
                            {t.direction === 'IN' ? money(t.amountNgn) : money(-n(t.amountNgn))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
          {/* Waiting for approval. */}
          <Card
            id="approvals"
            title="Pending approvals"
            pad={false}
            actions={
              <Link className="btn sm" href="/approvals">
                Open queue
              </Link>
            }
          >
            {loading ? (
              <Skeleton rows={4} cols={2} />
            ) : !data?.pendingApprovals.length ? (
              <Empty title="Nothing is waiting for approval." />
            ) : (
              <div className="table-wrap">
                <table className="t compact">
                  <tbody>
                    {data.pendingApprovals.map((a: any) => (
                      <tr key={a.id}>
                        <td>
                          {a.title}
                          <div className="sub">
                            {a.type === 'EXPENSE'
                              ? 'Expense'
                              : a.type === 'QUOTATION_DISCOUNT'
                                ? 'Discount'
                                : 'Refund'}{' '}
                            · {date(a.createdAt)}
                          </div>
                        </td>
                        <td className="num">{money(a.amount, a.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="grid g3 mt16">
          {/* Overdue invoices. */}
          <Card id="overdue" title="Overdue invoices" pad={false}>
            {loading ? (
              <Skeleton rows={3} cols={2} />
            ) : !data?.overdueInvoices.length ? (
              <Empty title="No overdue invoices." />
            ) : (
              <table className="t compact">
                <tbody>
                  {data.overdueInvoices.map((i: any) => (
                    <tr key={i.id}>
                      <td>
                        <Link className="link mono" href={`/invoices/${i.id}`}>
                          {i.number}
                        </Link>
                        <div className="sub">{i.client}</div>
                      </td>
                      <td className="num">
                        {money(i.balance, i.currency)}
                        <div className="sub neg">{i.daysOverdue} days</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {/* Due soon. */}
          <Card title="Upcoming payments" sub="Due in the next 30 days" pad={false}>
            {loading ? (
              <Skeleton rows={3} cols={2} />
            ) : !data?.upcomingPayments.length ? (
              <Empty title="Nothing due in the next 30 days." />
            ) : (
              <table className="t compact">
                <tbody>
                  {data.upcomingPayments.map((i: any) => (
                    <tr key={i.id}>
                      <td>
                        <Link className="link mono" href={`/invoices/${i.id}`}>
                          {i.number}
                        </Link>
                        <div className="sub">{i.client}</div>
                      </td>
                      <td className="num">
                        {money(i.balance, i.currency)}
                        <div className="sub">{date(i.dueDate)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {/* Expenses still to pay. */}
          <Card title="Approved, unpaid expenses" pad={false}>
            {loading ? (
              <Skeleton rows={3} cols={2} />
            ) : !data?.approvedUnpaidExpenses.length ? (
              <Empty title="No approved expenses waiting to be paid." />
            ) : (
              <table className="t compact">
                <tbody>
                  {data.approvedUnpaidExpenses.map((e: any) => (
                    <tr key={e.id}>
                      <td>
                        <span className="mono">{e.number}</span>
                        <div className="sub">{e.payee}</div>
                      </td>
                      <td className="num">{money(e.amount, e.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      </div>
      {/* Hardware summary. */}
      {hw && (
        <Card
          className="mt16"
          title="Hardware this month"
          actions={
            <Link className="link" href="/hardware">
              Open hardware
            </Link>
          }
        >
          <dl className="kv">
            <dt>Sales</dt>
            <dd>{money(hw.sales)}</dd>
            <dt>Gross profit</dt>
            <dd>{money(hw.grossProfit)}</dd>
            <dt>Deposits held</dt>
            <dd>{money(hw.depositsHeld)}</dd>
          </dl>
        </Card>
      )}
    </Page>
  );
}
