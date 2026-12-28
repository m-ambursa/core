'use client';
import { useState } from 'react';
import { qs } from '@/lib/api';
import { date, money, pct } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Page } from '@/components/Page';
import { Card, Empty, ErrorBox, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// cell: show a value by its kind.
function cell(v: any, kind: string) {
  if (v === null || v === undefined || v === '') return '—';
  if (kind === 'money') return money(v);
  if (kind === 'percent') return pct(Number(v));
  if (kind === 'date') return date(v);
  return String(v);
}
// isNumber: should the column line up on the right?
const isNumber = (kind: string) => ['money', 'percent', 'number'].includes(kind);

// The hardware reports page.
export default function HardwareReportsPage() {
  // Reports available.
  const { data: list } = useApi<{ key: string; title: string }[]>('/hardware/reports');
  // The chosen one.
  const [chosen, setChosen] = useState('');
  // Date range.
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Default to the first report.
  const key = chosen || list?.[0]?.key;
  const query = qs({ from, to });
  // Its data.
  const { data: r, error, loading, reload } = useApi<any>(key ? `/hardware/reports/${key}${query}` : null);
  // file: the download link.
  const file = (format: string) => `/api/hardware/reports/${key}${qs({ from, to, format })}`;
  return (
    <Page
      title="Hardware reports"
      eyebrow="Hardware"
      // CSV and PDF downloads.
      actions={
        key && (
          <>
            <a className="btn" href={file('csv')}>
              CSV
            </a>
            <a className="btn" href={file('pdf')} target="_blank" rel="noreferrer">
              PDF
            </a>
          </>
        )
      }
    >
      {/* Pick a report and dates. */}
      <div className="row wrap">
        <div className="field">
          <label htmlFor="r-key">Report</label>
          <select id="r-key" className="input" value={key ?? ''} onChange={(e) => setChosen(e.target.value)}>
            {list?.map((x) => (
              <option key={x.key} value={x.key}>
                {x.title}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="r-from">From</label>
          <input
            id="r-from"
            type="date"
            className="input"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="r-to">To</label>
          <input id="r-to" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {error && <ErrorBox message={error} onRetry={reload} />}
      {/* The results. */}
      <Card
        pad={false}
        className="mt16"
        title={r?.title}
        sub={r ? (r.note ?? `${date(r.from)} to ${date(r.to)}`) : undefined}
      >
        {loading ? (
          <Skeleton rows={6} />
        ) : !r?.rows.length ? (
          <Empty title="Nothing to show for these dates." />
        ) : (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  {r.columns.map((c: any) => (
                    <th key={c.label} className={isNumber(c.kind) ? 'num' : undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/* Rows, with totals last. */}
                {[...r.rows, ...(r.totals ? [r.totals] : [])].map((row: any[], i: number) => (
                  <tr key={i} className={r.totals && i === r.rows.length ? 'strong' : undefined}>
                    {row.map((v, k) => (
                      <td key={k} className={isNumber(r.columns[k].kind) ? 'num' : undefined}>
                        {cell(v, r.columns[k].kind)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
