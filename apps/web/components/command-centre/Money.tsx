'use client';
import Link from 'next/link';
import { ReactNode } from 'react';
import { veil } from '@/lib/amounts';
import { money } from '@/lib/format';
import { when } from './shared';
import type { MoneyData } from './types';

/** Money figures. They come from Ledger only. */
export function Money({ d }: { d: MoneyData }) {
  // The figures to show.
  const rows: [string, ReactNode][] = [
    ['Cash in bank', money(d.cash.total)],
    ['Awaiting settlement', money(d.cash.awaitingSettlement)],
    [`Overdue (${d.overdue.count})`, money(d.overdue.total)],
    [`Unpaid, not yet due (${d.notYetDue.count})`, money(d.notYetDue.total)],
    ['Revenue this month', money(d.thisMonth.revenue)],
    ['Expenses this month', money(d.thisMonth.expenses)],
    [`Lowest cash in 13 weeks (week ${d.lowest.week}, estimate)`, money(d.lowest.closing)],
  ];
  // Days since the last bookkeeping entry.
  const age = d.latestLedgerEntry
    ? Math.floor((Date.now() - Date.parse(d.latestLedgerEntry)) / 86_400_000)
    : null;
  return (
    <div className="card-body">
      {/* Figure grid. */}
      <dl className="cc-money">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {/* Freshness and warnings. */}
      <ul className="cc-notes">
        <li>
          {age === null ? (
            'Ledger has no entries yet.'
          ) : age > 7 ? (
            <strong>The last Ledger entry was {age} days ago, so these figures may be out of date.</strong>
          ) : (
            `Last Ledger entry: ${when(d.latestLedgerEntry)}`
          )}
        </li>
        {d.warnings
          .filter((w) => !w.includes('sample data'))
          .map((w) => (
            <li key={w}>{veil(w)}</li>
          ))}
      </ul>
      {/* Overdue invoices, */}
      {d.overdue.invoices.length > 0 && (
        <>
          <div className="label mt16">Overdue</div>
          <ul className="cc-list flush">
            {/* the first five. */}
            {d.overdue.invoices.slice(0, 5).map((i) => (
              <li key={i.number}>
                <Link className="cc-row" href={`/invoices?search=${encodeURIComponent(i.number)}`}>
                  <span className="grow">
                    <strong>{i.client}</strong>
                    <span className="cc-meta">
                      {i.number} · {i.daysOverdue} days late
                    </span>
                  </span>
                  <span className="num">{money(i.balance, i.currency)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
