'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { qs } from '@/lib/api';
import { date, isoDate, money, n } from '@/lib/format';
import { setAmountsHidden, useAmountsHidden } from '@/lib/amounts';
import { useApi } from '@/lib/hooks';
import { Icon } from '@/components/Icon';
import { Logo } from '@/components/Logo';
import { Page } from '@/components/Page';
import { RevenueExpenseChart } from '@/components/RevenueExpenseChart';
import { Card, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// What inputs a report needs.
type Kind = 'range' | 'asOf' | 'none' | 'months';
// The list of reports.
const REPORTS: { id: string; path: string; title: string; desc: string; kind: Kind }[] = [
  {
    id: 'profit-and-loss',
    path: 'profit-and-loss',
    title: 'Profit and loss',
    desc: 'Income less expenses for a period, with optional comparison',
    kind: 'range',
  },
  {
    id: 'balance-sheet',
    path: 'balance-sheet',
    title: 'Balance sheet',
    desc: 'Assets, liabilities and equity at a date',
    kind: 'asOf',
  },
  {
    id: 'cash-flow',
    path: 'cash-flow',
    title: 'Cash flow',
    desc: 'Direct method: money in and out of bank and gateway accounts by source',
    kind: 'range',
  },
  {
    id: 'ar-aging',
    path: 'ar-aging',
    title: 'Receivables ageing',
    desc: 'Open invoices by days overdue, per client',
    kind: 'asOf',
  },
  {
    id: 'vat',
    path: 'vat',
    title: 'VAT and WHT',
    desc: 'Output VAT and withholding tax by month, for filing',
    kind: 'range',
  },
  {
    id: 'client-revenue',
    path: 'client-revenue',
    title: 'Revenue by client',
    desc: 'Invoiced and collected per client',
    kind: 'range',
  },
  {
    id: 'project-profitability',
    path: 'project-profitability',
    title: 'Project profitability',
    desc: 'Revenue, cost and margin per project',
    kind: 'none',
  },
  {
    id: 'monthly',
    path: 'monthly',
    title: 'Monthly comparison',
    desc: 'Revenue, expenses and net by month',
    kind: 'months',
  },
];
// Reports in the monthly pack.
const PACK = ['profit-and-loss', 'balance-sheet', 'cash-flow', 'ar-aging'];

/** A report with hidden amounts is no use on paper, so it asks for them first. */
function PrintButton({ icon }: { icon?: boolean }) {
  const hidden = useAmountsHidden();
  return (
    <button className="btn primary" onClick={() => (hidden ? setAmountsHidden(false) : window.print())}>
      {icon && <Icon name={hidden ? 'eye' : 'download'} />}
      {hidden ? 'Show amounts to print' : 'Print or save as PDF'}
    </button>
  );
}

// isAmt: is this a money value?
const isAmt = (v: unknown) => typeof v === 'string' && /^-?\d+\.\d{2}$/.test(v);
// Cell: one table cell, formatted by type.
function Cell({ v }: { v: unknown }) {
  if (isAmt(v)) return <td className="num">{money(v as string)}</td>;
  if (typeof v === 'number') return <td className="num">{v.toLocaleString('en-GB')}</td>;
  return <td>{String(v ?? '')}</td>;
}

// GenericTable: show any report that is columns and rows.
function GenericTable({ table }: { table: { columns: string[]; rows: unknown[][] } }) {
  if (!table.rows.length) return <Empty title="Nothing to report for this period." />;
  // Column holding the currency, if any.
  const ccyCol = table.columns.findIndex((c) => c === 'Currency');
  return (
    <div className="table-wrap">
      <table className="t compact">
        <thead>
          <tr>
            {table.columns.map((c) => (
              <th
                key={c}
                className={
                  table.rows.some(
                    (r) =>
                      isAmt(r[table.columns.indexOf(c)]) || typeof r[table.columns.indexOf(c)] === 'number',
                  )
                    ? 'num'
                    : ''
                }
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) =>
                isAmt(v) && ccyCol >= 0 && !/NGN/.test(table.columns[j]) ? (
                  <td key={j} className="num">
                    {money(v as string, String(r[ccyCol]))}
                  </td>
                ) : (
                  <Cell key={j} v={v} />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Section: one group of a statement with its total.
function Section({
  title,
  rows,
  total,
  compare,
}: {
  title: string;
  rows: any[];
  total: any;
  compare?: any[];
}) {
  return (
    <>
      <tr className="sec">
        <td colSpan={compare ? 4 : 3} className="strong" style={{ paddingTop: 18 }}>
          {title}
        </td>
      </tr>
      {rows.map((r) => (
        <tr key={r.code}>
          <td className="mono muted">{r.code}</td>
          <td>{r.name}</td>
          <td className="num">{money(r.amount)}</td>
          {compare && (
            <td className="num muted">{money(compare.find((c) => c.code === r.code)?.amount ?? 0)}</td>
          )}
        </tr>
      ))}
      <tr>
        <td />
        <td className="strong">Total {title.toLowerCase()}</td>
        <td className="num strong" style={{ borderTop: '1px solid var(--obsidian)' }}>
          {money(total)}
        </td>
        {compare && <td />}
      </tr>
    </>
  );
}

// Statement: lay out each kind of report.
function Statement({ id, d }: { id: string; d: any }) {
  // Profit and loss.
  if (id === 'profit-and-loss') {
    const c = d.comparison;
    return (
      <table className="t compact statement">
        {c && (
          <thead>
            <tr>
              <th />
              <th />
              <th className="num">
                {date(d.from)} – {date(d.to)}
              </th>
              <th className="num">
                {date(c.from)} – {date(c.to)}
              </th>
            </tr>
          </thead>
        )}
        <tbody>
          <Section title="Income" rows={d.income} total={d.totalIncome} compare={c?.income} />
          <Section title="Expenses" rows={d.expenses} total={d.totalExpenses} compare={c?.expenses} />
          <tr>
            <td />
            <td className="strong" style={{ fontSize: 15 }}>
              Net {n(d.netProfit) >= 0 ? 'profit' : 'loss'}
            </td>
            <td className="num strong" style={{ fontSize: 15, borderTop: '2px solid var(--obsidian)' }}>
              {money(d.netProfit)}
            </td>
            {c && <td className="num muted">{money(c.netProfit)}</td>}
          </tr>
        </tbody>
      </table>
    );
  }
  // Balance sheet.
  if (id === 'balance-sheet') {
    return (
      <table className="t compact statement">
        <tbody>
          <Section title="Assets" rows={d.assets} total={d.totalAssets} />
          <Section title="Liabilities" rows={d.liabilities} total={d.totalLiabilities} />
          <Section
            title="Equity"
            rows={[
              ...d.equity,
              { code: '3100', name: 'Retained earnings (prior years)', amount: d.retainedEarningsPrior },
              { code: '—', name: 'Current year result', amount: d.currentYearResult },
            ]}
            total={d.totalEquity}
          />
          <tr>
            <td />
            <td className="strong">Liabilities and equity</td>
            <td className="num strong" style={{ borderTop: '2px solid var(--obsidian)' }}>
              {money(d.totalLiabilitiesAndEquity)}
            </td>
          </tr>
          <tr>
            <td />
            <td colSpan={2} className={d.balanced ? 'muted small' : 'neg small'}>
              {d.balanced
                ? 'Assets equal liabilities plus equity.'
                : 'The balance sheet does not balance. Check the trial balance.'}
            </td>
          </tr>
        </tbody>
      </table>
    );
  }
  // Monthly comparison, with a chart.
  if (id === 'monthly')
    return (
      <>
        <RevenueExpenseChart series={d.series} />
        <div className="mt16">
          <GenericTable table={d.table} />
        </div>
      </>
    );
  // Cash flow.
  if (id === 'cash-flow') {
    return (
      <table className="t compact statement">
        <thead>
          <tr>
            <th>Source</th>
            <th className="num">In</th>
            <th className="num">Out</th>
            <th className="num">Net</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="muted">Opening cash</td>
            <td />
            <td />
            <td className="num">{money(d.opening)}</td>
          </tr>
          {d.lines.map((l: any) => (
            <tr key={l.source}>
              <td>{l.label}</td>
              <td className="num">{money(l.inflow)}</td>
              <td className="num">{money(l.outflow)}</td>
              <td className="num">{money(l.net)}</td>
            </tr>
          ))}
          {d.closing !== undefined && (
            <tr>
              <td className="strong">Closing cash</td>
              <td />
              <td />
              <td className="num strong" style={{ borderTop: '2px solid var(--obsidian)' }}>
                {money(d.closing)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    );
  }
  // Everything else.
  return <GenericTable table={d.table} />;
}

// ReportView: load one report and print it on a page.
function ReportView({ id, params }: { id: string; params: Record<string, string | undefined> }) {
  const r = REPORTS.find((x) => x.id === id)!;
  // Load it.
  const { data, error, loading, reload } = useApi<any>(`/reports/${r.path}${qs(params)}`);
  return (
    <section className="paper report" style={{ marginBottom: 16 }}>
      <div className="doc-head">
        <div>
          <Logo variant="dark" size={18} />
          <div className="small muted mt8">NexCove Technologies</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="eyebrow">Report</div>
          <h2 style={{ margin: '4px 0' }}>{r.title}</h2>
          <div className="small muted">
            {data
              ? data.asOf
                ? `As of ${date(data.asOf)}`
                : data.from
                  ? `${date(data.from)} – ${date(data.to)}`
                  : ''
              : ''}
          </div>
        </div>
      </div>
      {error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton rows={8} cols={3} />
      ) : (
        data && <Statement id={id} d={data} />
      )}
      <div className="small muted mt16">
        Generated {date(new Date())} · amounts in NGN unless stated · Decimal(18,2), rounded half-up
      </div>
    </section>
  );
}

// Reports: choose and run reports.
function Reports() {
  // For moving between reports.
  const router = useRouter();
  // The page address.
  const sp = useSearchParams();
  // Chosen report.
  const id = sp.get('r');
  // Monthly pack?
  const pack = sp.get('pack') === '1';
  // This year.
  const y = new Date().getUTCFullYear();
  // Start date.
  const [from, setFrom] = useState(sp.get('from') ?? `${y}-01-01`);
  // End date.
  const [to, setTo] = useState(sp.get('to') ?? isoDate());
  // Compare with last year?
  const [compare, setCompare] = useState(false);
  // How many months.
  const [months, setMonths] = useState('12');
  // The chosen report's details.
  const r = REPORTS.find((x) => x.id === id);
  // Build its settings.
  const params = useMemo(() => {
    if (!r) return {};
    if (r.kind === 'range') {
      const p: Record<string, string> = { from, to };
      if (compare && r.id === 'profit-and-loss') {
        const f = new Date(from);
        const t = new Date(to);
        f.setUTCFullYear(f.getUTCFullYear() - 1);
        t.setUTCFullYear(t.getUTCFullYear() - 1);
        p.compareFrom = isoDate(f);
        p.compareTo = isoDate(t);
      }
      return p;
    }
    if (r.kind === 'asOf') return { asOf: to };
    if (r.kind === 'months') return { to, months };
    return {};
  }, [r, from, to, compare, months]);
  // open: go to a report or the pack.
  const open = (rid: string | null, p = false) =>
    router.push(`/reports${qs({ r: rid ?? undefined, pack: p ? '1' : undefined })}`);

  // Monthly pack view.
  if (pack) {
    const mStart = to.slice(0, 8) + '01';
    return (
      <Page
        title="Monthly pack"
        crumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Monthly pack' }]}
        sub={`Month to ${date(to)}: profit and loss, balance sheet, cash flow and receivables`}
        actions={
          <>
            <input
              type="date"
              className="input"
              aria-label="Month ending"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
            <PrintButton icon />
          </>
        }
      >
        {PACK.map((pid) => (
          <ReportView
            key={pid + to}
            id={pid}
            params={REPORTS.find((x) => x.id === pid)!.kind === 'range' ? { from: mStart, to } : { asOf: to }}
          />
        ))}
      </Page>
    );
  }
  // No report chosen: list them.
  if (!r) {
    return (
      <Page
        title="Reports"
        sub="Statements and analysis straight from the ledger"
        eyebrow="03 — Control"
        actions={
          <button className="btn primary" onClick={() => open(null, true)}>
            Monthly pack
          </button>
        }
      >
        <div className="grid g3">
          {REPORTS.map((x) => (
            <button
              key={x.id}
              className="card"
              style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', padding: 20 }}
              onClick={() => open(x.id)}
            >
              <Icon name="reports" size={20} />
              <h3 style={{ margin: '12px 0 4px' }}>{x.title}</h3>
              <p className="small muted" style={{ margin: 0 }}>
                {x.desc}
              </p>
            </button>
          ))}
        </div>
      </Page>
    );
  }
  // One report.
  return (
    <Page
      title={r.title}
      crumbs={[{ label: 'Reports', href: '/reports' }, { label: r.title }]}
      sub={r.desc}
      actions={
        <>
          <a className="btn" href={`/api/reports/${r.path}${qs({ ...params, format: 'csv' })}`}>
            <Icon name="download" />
            CSV
          </a>
          <PrintButton />
        </>
      }
    >
      {/* Date and comparison inputs. */}
      <Card className="no-print">
        <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {r.kind === 'range' && (
            <div className="field">
              <label htmlFor="r-f">From</label>
              <input
                id="r-f"
                type="date"
                className="input"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
          )}
          {r.kind !== 'none' && (
            <div className="field">
              <label htmlFor="r-t">{r.kind === 'asOf' ? 'As of' : 'To'}</label>
              <input
                id="r-t"
                type="date"
                className="input"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          )}
          {r.kind === 'months' && (
            <div className="field">
              <label htmlFor="r-m">Months</label>
              <select id="r-m" className="input" value={months} onChange={(e) => setMonths(e.target.value)}>
                {['6', '12', '24', '36'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
          )}
          {r.id === 'profit-and-loss' && (
            <label className="check">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
              Compare with the same period last year
            </label>
          )}
          {r.kind === 'range' && (
            <div className="seg" role="group" aria-label="Quick range">
              {[
                ['This month', `${to.slice(0, 8)}01`],
                [
                  'Quarter',
                  `${y}-${String(Math.floor(new Date().getUTCMonth() / 3) * 3 + 1).padStart(2, '0')}-01`,
                ],
                ['Year', `${y}-01-01`],
              ].map(([l, f]) => (
                <button
                  key={l}
                  aria-pressed={from === f}
                  onClick={() => {
                    setFrom(f);
                    setTo(isoDate());
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
        </div>
      </Card>
      <div className="mt16">
        {/* The report. */}
        <ReportView id={r.id} params={params} />
      </div>
    </Page>
  );
}

// The page, waiting for the address bar.
export default function ReportsPage() {
  return (
    <Suspense fallback={null}>
      <Reports />
    </Suspense>
  );
}
