'use client';
import Link from 'next/link';
import { useState } from 'react';
import { post } from '@/lib/api';
import { date, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFinance, isFounder } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { JournalModal } from '@/components/JournalModal';
import { JournalTable } from '@/components/JournalTable';
import { Confirm, Drawer } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Bar, Card, Chip, Empty, ErrorBox, Kpi, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Month names.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Ageing groups.
const BUCKETS = [
  ['current', 'Current'],
  ['1-30', '1–30 days'],
  ['31-60', '31–60 days'],
  ['61-90', '61–90 days'],
  ['90+', 'Over 90 days'],
] as const;

// The accounting page.
export default function AccountingPage() {
  // Who is signed in, and menu counts.
  const { user, badges } = useUser();
  const toast = useToast();
  // This year.
  const year = new Date().getUTCFullYear();
  // Trial balance.
  const { data: tb, error, reload: reloadTb } = useApi<any>('/ledger/trial-balance');
  // Balance sheet.
  const { data: bs } = useApi<any>('/reports/balance-sheet');
  // Money owed to us, by age.
  const { data: ar } = useApi<any>('/reports/ar-aging');
  // Latest journals.
  const { data: journals, loading: jLoading, reload: reloadJ } = useApi<any[]>('/ledger/journals?take=12');
  // The months and their locks.
  const { data: periods, reload: reloadP } = useApi<any[]>(`/ledger/periods?year=${year}`);
  // Bank matching progress.
  const { data: recon } = useApi<any>('/transactions/reconciliation');
  // Is the manual journal popup open?
  const [manual, setManual] = useState(false);
  // Journal being viewed.
  const [view, setView] = useState<any>(null);
  // Month being locked.
  const [lock, setLock] = useState<any>(null);
  // Journal being reversed.
  const [reverse, setReverse] = useState<any>(null);
  // Working.
  const [busy, setBusy] = useState(false);
  // Total debits and credits.
  const totalDr = tb ? tb.rows.reduce((a: number, r: any) => a + n(r.debit), 0) : 0;
  const totalCr = tb ? tb.rows.reduce((a: number, r: any) => a + n(r.credit), 0) : 0;
  const thisMonth = new Date().getUTCMonth();
  // Last month.
  const prev = periods?.[thisMonth === 0 ? 0 : thisMonth - 1];
  // Month-end checklist.
  const checklist = [
    {
      label: 'Bank lines reconciled',
      ok: (recon?.unmatchedCount ?? 1) === 0,
      detail: recon ? `${recon.unmatchedCount} unmatched in ${recon.bankAccount?.name}` : 'Checking…',
      href: '/reconciliation',
    },
    {
      label: 'Approvals cleared',
      ok: badges.pendingApprovals === 0,
      detail: `${badges.pendingApprovals} waiting`,
      href: '/approvals',
    },
    {
      label: 'Trial balance balances',
      ok: tb ? Math.abs(totalDr - totalCr) < 0.005 : false,
      detail: tb ? `Dr ${money(totalDr)} · Cr ${money(totalCr)}` : 'Checking…',
      href: '/accounting/ledger',
    },
    {
      label: 'Balance sheet balances',
      ok: !!bs?.balanced,
      detail: bs ? `Assets ${money(bs.totalAssets)}` : 'Checking…',
      href: '/reports?r=balance-sheet',
    },
    {
      label: 'Overdue invoices chased',
      ok: badges.overdueInvoices === 0,
      detail: `${badges.overdueInvoices} overdue`,
      href: '/invoices?status=OVERDUE',
    },
    {
      label: `${prev ? MONTHS[prev.month - 1] : 'Last month'} locked`,
      ok: prev?.status === 'LOCKED',
      detail: prev?.status === 'LOCKED' ? `Locked ${date(prev.lockedAt)}` : 'Lock once reviewed',
    },
  ];
  // How many are done.
  const doneCount = checklist.filter((c) => c.ok).length;

  return (
    <Page
      title="Accounting"
      sub="Double-entry ledger, month-end close and period locks"
      eyebrow="03 — Control"
      // Ledger link and manual journal.
      actions={
        <>
          <Link className="btn" href="/accounting/ledger">
            <Icon name="accounting" />
            Ledger & trial balance
          </Link>
          {isFinance(user.role) && (
            <button className="btn primary" onClick={() => setManual(true)}>
              <Icon name="plus" />
              Manual journal
            </button>
          )}
        </>
      }
    >
      {error && <ErrorBox message={error} onRetry={reloadTb} />}
      {/* Headline figures. */}
      <div className="grid g4">
        <Kpi
          loading={!bs}
          label="Total assets"
          value={money(bs?.totalAssets, 'NGN', { dp: 0 })}
          foot={`Liabilities ${money(bs?.totalLiabilities, 'NGN', { dp: 0 })}`}
        />
        <Kpi
          loading={!bs}
          label="Equity"
          value={money(bs?.totalEquity, 'NGN', { dp: 0 })}
          foot={`Year to date result ${money(bs?.currentYearResult, 'NGN', { dp: 0 })}`}
        />
        <Kpi
          loading={!ar}
          label="Receivables"
          value={money(ar?.total, 'NGN', { dp: 0 })}
          foot={`${ar?.rows.length ?? 0} open invoices`}
        />
        <Kpi
          loading={!tb}
          label="Trial balance"
          value={tb ? (Math.abs(totalDr - totalCr) < 0.005 ? 'Balanced' : 'Out of balance') : '—'}
          foot={tb ? `Dr = Cr ${money(totalDr, 'NGN', { dp: 0 })}` : ''}
        />
      </div>
      <div className="grid g2 mt16" style={{ alignItems: 'start' }}>
        {/* Ageing. */}
        <Card
          title="Receivables ageing"
          sub={ar ? `As of ${date(ar.asOf)}` : undefined}
          actions={
            <Link className="btn sm" href="/reports?r=ar-aging">
              Full report
            </Link>
          }
        >
          {!ar ? (
            <Skeleton rows={5} cols={1} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {BUCKETS.map(([k, l]) => (
                <div key={k}>
                  <div className="between small">
                    <span>{l}</span>
                    <span className="num">{money(ar.buckets[k], 'NGN', { dp: 0 })}</span>
                  </div>
                  <Bar
                    value={ar.buckets[k]}
                    max={Math.max(1, n(ar.total))}
                    thin
                    color={k === 'current' ? undefined : k === '1-30' ? 'var(--shade-4)' : 'var(--bad-fg)'}
                  />
                </div>
              ))}
            </div>
          )}
        </Card>
        {/* Checklist. */}
        <Card title="Month-end close" sub={`${doneCount} of ${checklist.length} done`}>
          <ul className="check-list">
            {checklist.map((c) => (
              <li key={c.label}>
                <span style={{ color: c.ok ? 'var(--ok-fg)' : 'var(--titanium)' }}>
                  <Icon name={c.ok ? 'check' : 'alert'} />
                </span>
                <div className="grow">
                  <div className="strong">{c.label}</div>
                  <div className="small muted">{c.detail}</div>
                </div>
                {!c.ok && c.href && (
                  <Link className="btn sm" href={c.href}>
                    Open
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {/* Months, lockable by the Founder. */}
      <Card
        className="mt16"
        title={`Periods ${year}`}
        sub="Locked months refuse new postings, edits and reversals dated inside them. Only the Founder can lock or unlock."
      >
        {!periods ? (
          <Skeleton rows={1} cols={6} />
        ) : (
          <div
            className="grid"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 }}
          >
            {periods.map((p) => (
              <div key={p.month} style={{ border: '1px solid var(--line)', borderRadius: 4, padding: 10 }}>
                <div className="between">
                  <span className="strong">{MONTHS[p.month - 1]}</span>
                  {p.status === 'LOCKED' ? (
                    <Chip tone="neutral">
                      <Icon name="lock" size={12} /> Locked
                    </Chip>
                  ) : (
                    <Chip tone="ok" plain>
                      Open
                    </Chip>
                  )}
                </div>
                <div className="small muted mt8">
                  {p.entries} {p.entries === 1 ? 'entry' : 'entries'}
                </div>
                {isFounder(user.role) && (
                  <button className="btn sm mt8" style={{ width: '100%' }} onClick={() => setLock(p)}>
                    {p.status === 'LOCKED' ? 'Unlock' : 'Lock'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      {/* Recent journals. */}
      <Card
        className="mt16"
        title="Recent journals"
        pad={false}
        actions={
          <Link className="btn sm" href="/accounting/ledger">
            All accounts
          </Link>
        }
      >
        {jLoading && !journals ? (
          <Skeleton rows={6} cols={5} />
        ) : !journals?.length ? (
          <Empty title="No journal entries yet." />
        ) : (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Entry</th>
                  <th>Date</th>
                  <th>Narration</th>
                  <th>Source</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {journals.map((j) => (
                  <tr key={j.id} className="click" onClick={() => setView(j)}>
                    <td className="mono nowrap">{j.number}</td>
                    <td className="nowrap">{date(j.date)}</td>
                    <td>
                      {j.memo}
                      {j.reversedBy && <div className="sub">Reversed by {j.reversedBy.number}</div>}
                    </td>
                    <td>
                      <Chip>{j.source.toLowerCase().replace('_', ' ')}</Chip>
                    </td>
                    <td className="num">{money(j.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {/* One journal, with a reverse button. */}
      {view && (
        <Drawer
          title={view.number}
          onClose={() => setView(null)}
          footer={
            isFinance(user.role) && view.source === 'MANUAL' && !view.reversedBy && !view.reversalOfId ? (
              <button className="btn" onClick={() => setReverse(view)}>
                Reverse entry
              </button>
            ) : undefined
          }
        >
          <div className="stack">
            <p>{view.memo}</p>
            <p className="small muted">
              {date(view.date)} · {view.source.toLowerCase()}
            </p>
            <JournalTable entry={view} />
          </div>
        </Drawer>
      )}
      {/* Manual journal popup. */}
      {manual && (
        <JournalModal
          onClose={() => setManual(false)}
          onDone={() => {
            setManual(false);
            reloadJ();
            reloadTb();
            reloadP();
          }}
        />
      )}
      {/* Confirm lock or unlock. */}
      {lock && (
        <Confirm
          title={`${lock.status === 'LOCKED' ? 'Unlock' : 'Lock'} ${MONTHS[lock.month - 1]} ${lock.year}`}
          destructive={lock.status === 'LOCKED'}
          busy={busy}
          confirmLabel={lock.status === 'LOCKED' ? 'Unlock period' : 'Lock period'}
          onClose={() => setLock(null)}
          body={
            lock.status === 'LOCKED'
              ? 'Unlocking lets anyone with access post into this month again. The change is logged.'
              : 'Nothing can be posted, edited or reversed with a date in this month until it is unlocked.'
          }
          onConfirm={async () => {
            setBusy(true);
            try {
              await post(
                `/ledger/periods/${lock.year}/${lock.month}/${lock.status === 'LOCKED' ? 'unlock' : 'lock'}`,
              );
              toast(`${MONTHS[lock.month - 1]} ${lock.status === 'LOCKED' ? 'unlocked' : 'locked'}.`);
              setLock(null);
              reloadP();
            } catch (e) {
              toast((e as Error).message, 'bad');
            }
            setBusy(false);
          }}
        />
      )}
      {/* Confirm reversal. */}
      {reverse && (
        <Confirm
          title={`Reverse ${reverse.number}`}
          busy={busy}
          confirmLabel="Post reversal"
          onClose={() => setReverse(null)}
          body="Posts an equal and opposite entry dated today and links the two."
          onConfirm={async () => {
            setBusy(true);
            try {
              const r = await post<any>(`/ledger/journals/${reverse.id}/reverse`);
              toast(`${r.number} posted.`);
              setReverse(null);
              setView(null);
              reloadJ();
              reloadTb();
            } catch (e) {
              toast((e as Error).message, 'bad');
            }
            setBusy(false);
          }}
        />
      )}
    </Page>
  );
}
