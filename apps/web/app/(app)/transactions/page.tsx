'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { post, qs } from '@/lib/api';
import { date, dateTime, isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFinance } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { ImportCsvModal } from '@/components/ImportCsvModal';
import { MatchModal } from '@/components/MatchModal';
import { Drawer, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Card, Chip, Empty, ErrorBox, Kpi, MatchChip, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Filters.
const TABS = [
  ['all', 'All'],
  ['in', 'Incoming'],
  ['out', 'Outgoing'],
  ['unmatched', 'Unmatched'],
  ['refunds', 'Refunds'],
  ['settlement', 'Awaiting settlement'],
] as const;
// A filter value.
type Tab = (typeof TABS)[number][0];
// Names of the sources.
const SOURCE: Record<string, string> = {
  BACHS: 'Bachs',
  FLUTTERWAVE: 'Flutterwave',
  BANK: 'Bank',
  MANUAL: 'Manual',
};

// filterFor: the search settings for each filter.
function filterFor(tab: Tab) {
  return tab === 'in'
    ? { direction: 'IN' }
    : tab === 'out'
      ? { direction: 'OUT' }
      : tab === 'unmatched'
        ? { match: 'UNMATCHED' }
        : tab === 'refunds'
          ? { view: 'refunds' }
          : tab === 'settlement'
            ? { view: 'settlement' }
            : {};
}

// Transactions: money in and out.
function Transactions() {
  // The page address.
  const params = useSearchParams();
  // Who is signed in.
  const { user, refreshBadges } = useUser();
  const toast = useToast();
  // Chosen filter.
  const [tab, setTab] = useState<Tab>((params.get('view') as Tab) ?? 'all');
  // What is typed.
  const [search, setSearch] = useState(params.get('search') ?? '');
  // What is searched.
  const [term, setTerm] = useState(search);
  // Chosen source.
  const [source, setSource] = useState('');
  // Wait a moment after typing before searching.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  // Totals.
  const { data: summary, reload: reloadSummary } = useApi<any>('/transactions/summary');
  // The list.
  const { data, error, loading, reload } = useApi<any[]>(
    `/transactions${qs({ ...filterFor(tab), search: term, source: source || undefined })}`,
  );
  // Line being viewed.
  const [open, setOpen] = useState<any>(null);
  // Line being matched.
  const [matching, setMatching] = useState<any>(null);
  // Is the import popup open?
  const [importing, setImporting] = useState(false);
  // Payout being recorded.
  const [settle, setSettle] = useState<null | { date: string; reference: string }>(null);
  // Working.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  const rows = data ?? [];
  // May they match and import?
  const finance = isFinance(user.role);
  // refresh: reload after a change.
  const refresh = () => {
    reload();
    reloadSummary();
    refreshBadges();
  };
  // Payout total after fees.
  const settleNet = rows.reduce((a, t) => a + n(t.amount) - n(t.fee), 0);

  // openMatch: fetch suggestions, then open the match popup.
  const openMatch = async (t: any) => {
    const r = await fetch(`/api/transactions/reconciliation/suggestions`, { credentials: 'include' })
      .then((x) => x.json())
      .catch(() => ({}));
    setMatching({ ...t, suggestions: r[t.id] ?? [] });
  };
  // amount: signed and coloured.
  const amount = (t: any) => (
    <span className={t.direction === 'OUT' ? '' : 'pos'}>
      {t.direction === 'OUT' ? '−' : '+'}
      {money(t.amount, t.currency)}
    </span>
  );

  return (
    <Page
      title="Transactions"
      sub="Every naira in and out: gateway payments, bank lines and manual entries"
      eyebrow="02 — Money"
      actions={
        finance && (
          <button className="btn" onClick={() => setImporting(true)}>
            <Icon name="upload" />
            Import bank statement
          </button>
        )
      }
    >
      {/* Headline figures. */}
      <div className="grid g4">
        <Kpi
          loading={!summary}
          label="In this month"
          value={money(summary?.inflowsMonth, 'NGN', { dp: 0 })}
          foot={`Gateway fees ${money(summary?.feesMonth)}`}
        />
        <Kpi
          loading={!summary}
          label="Out this month"
          value={money(summary?.outflowsMonth, 'NGN', { dp: 0 })}
          foot="Bank lines and paid expenses"
        />
        <Kpi
          loading={!summary}
          label="Unmatched"
          value={String(summary?.unmatchedCount ?? 0)}
          foot={`Net ${money(summary?.unmatchedNet)}`}
        />
        <Kpi
          loading={!summary}
          label="Awaiting settlement"
          value={String(summary?.awaitingSettlementCount ?? 0)}
          foot={`Net ${money(summary?.awaitingSettlementNet)} in 1150`}
        />
      </div>
      {/* Filters. */}
      <div className="mt16">
        <Tabs
          value={tab}
          onChange={setTab}
          items={TABS.map(([v, l]) => ({
            value: v,
            label: l,
            count:
              v === 'unmatched'
                ? summary?.unmatchedCount
                : v === 'settlement'
                  ? summary?.awaitingSettlementCount
                  : undefined,
          }))}
        />
      </div>
      {/* Search and list. */}
      <Card
        pad={false}
        title={
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ width: 280, maxWidth: '100%' }}
              aria-label="Search transactions"
              placeholder="Search reference, payer or narration"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="input"
              style={{ width: 160 }}
              aria-label="Source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">All sources</option>
              {Object.entries(SOURCE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        }
        actions={
          tab === 'settlement' &&
          finance &&
          rows.length > 0 && (
            <button
              // Record a gateway payout.
              className="btn primary"
              onClick={() => {
                setErr(null);
                setSettle({ date: isoDate(), reference: '' });
              }}
            >
              Record settlement for these
            </button>
          )
        }
      >
        {error ? (
          <div className="card-body">
            <ErrorBox message={error} onRetry={reload} />
          </div>
        ) : loading && !data ? (
          <Skeleton rows={8} cols={7} />
        ) : !rows.length ? (
          <Empty
            title={
              term
                ? `No transactions match “${term}”.`
                : tab === 'unmatched'
                  ? 'Everything is matched. Nice and tidy.'
                  : tab === 'settlement'
                    ? 'No Bachs payments are waiting to settle.'
                    : 'No transactions in this view.'
            }
            action={
              finance &&
              tab !== 'settlement' && (
                <button className="btn" onClick={() => setImporting(true)}>
                  Import a bank statement
                </button>
              )
            }
          />
        ) : (
          <>
            {/* Table on wide screens. */}
            <div className="table-wrap wide-table">
              <table className="t">
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Date</th>
                    <th>Counterparty</th>
                    <th>Source</th>
                    <th>Linked to</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} className="click" onClick={() => setOpen(t)}>
                      <td className="mono">
                        {t.ref}
                        <div className="sub">{t.providerRef ?? t.bankRef ?? ''}</div>
                      </td>
                      <td className="nowrap">{date(t.occurredAt)}</td>
                      <td>
                        {t.counterparty ?? t.narration ?? '—'}
                        {t.counterparty && <div className="sub">{t.narration}</div>}
                      </td>
                      <td>
                        {SOURCE[t.source]}
                        {t.bankAccount && <div className="sub">{t.bankAccount.name}</div>}
                        {t.settlementStatus && <div className="sub">{t.settlementStatus}</div>}
                      </td>
                      <td className="mono small">
                        {t.invoices?.map((i: any) => i.number).join(', ') || (t.expenseId ? 'Expense' : '—')}
                      </td>
                      <td className="num">
                        {amount(t)}
                        {n(t.fee) > 0 && <div className="sub">fee {money(t.fee)}</div>}
                      </td>
                      <td>
                        <MatchChip status={t.matchStatus} inSuspense={t.inSuspense} />
                      </td>
                      <td>
                        {finance && t.matchStatus === 'UNMATCHED' && (
                          <button
                            className="btn sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              openMatch(t);
                            }}
                          >
                            Match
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
              {rows.map((t) => (
                <button key={t.id} className="mobile-item" onClick={() => setOpen(t)}>
                  <span className="mono">{t.ref}</span>
                  <MatchChip status={t.matchStatus} inSuspense={t.inSuspense} />
                  <span className="muted small">
                    {t.counterparty ?? SOURCE[t.source]} · {date(t.occurredAt)}
                  </span>
                  <span className="num">{amount(t)}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </Card>

      {/* One transaction in detail. */}
      {open && (
        <Drawer
          title={open.ref}
          onClose={() => setOpen(null)}
          footer={
            finance && open.matchStatus === 'UNMATCHED' ? (
              <button
                className="btn primary"
                onClick={() => {
                  const t = open;
                  setOpen(null);
                  openMatch(t);
                }}
              >
                Match this line
              </button>
            ) : undefined
          }
        >
          <div className="stack">
            <div className="amount-xl">{amount(open)}</div>
            <div className="row">
              <MatchChip status={open.matchStatus} inSuspense={open.inSuspense} />
              {open.settlementStatus && (
                <Chip tone={open.settlementStatus === 'Settled' ? 'ok' : 'warn'}>
                  {open.settlementStatus}
                </Chip>
              )}
            </div>
            <dl className="kv">
              <dt>Date</dt>
              <dd>{dateTime(open.occurredAt)}</dd>
              <dt>Source</dt>
              <dd>
                {SOURCE[open.source]}
                {open.channel ? ` · ${open.channel}` : ''}
              </dd>
              <dt>Counterparty</dt>
              <dd>{open.counterparty ?? '—'}</dd>
              <dt>Narration</dt>
              <dd>{open.narration ?? '—'}</dd>
              {open.providerRef && (
                <>
                  <dt>Gateway ref</dt>
                  <dd className="mono">{open.providerRef}</dd>
                </>
              )}
              {open.bankRef && (
                <>
                  <dt>Bank ref</dt>
                  <dd className="mono">{open.bankRef}</dd>
                </>
              )}
              {open.bankAccount && (
                <>
                  <dt>Account</dt>
                  <dd>
                    {open.bankAccount.name} ({open.bankAccount.ledgerAccountCode})
                  </dd>
                </>
              )}
              {n(open.fee) > 0 && (
                <>
                  <dt>Fee</dt>
                  <dd>
                    {money(open.fee)} · net {money(n(open.amount) - n(open.fee))}
                  </dd>
                </>
              )}
              {open.currency !== 'NGN' && (
                <>
                  <dt>NGN value</dt>
                  <dd>
                    {money(open.amountNgn)} at {n(open.fxRate).toLocaleString('en-GB')}
                  </dd>
                </>
              )}
              {open.invoices?.length > 0 && (
                <>
                  <dt>Invoices</dt>
                  <dd className="mono">
                    {open.invoices.map((i: any) => (
                      <a key={i.id} className="link" href={`/invoices/${i.id}`} style={{ marginRight: 8 }}>
                        {i.number}
                      </a>
                    ))}
                  </dd>
                </>
              )}
            </dl>
            {open.inSuspense && (
              <div className="alert info">
                This gateway payment is held in 1190 suspense until it is matched to an invoice.
              </div>
            )}
          </div>
        </Drawer>
      )}
      {/* Match popup. */}
      {matching && (
        <MatchModal
          txn={matching}
          onClose={() => setMatching(null)}
          onDone={() => {
            setMatching(null);
            refresh();
          }}
        />
      )}
      {/* Import popup. */}
      {importing && <ImportCsvModal onClose={() => setImporting(false)} onDone={refresh} />}
      {/* Payout popup. */}
      {settle && (
        <Modal
          title="Record Bachs payout"
          onClose={() => setSettle(null)}
          footer={
            <>
              <button className="btn" onClick={() => setSettle(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setErr(null);
                  try {
                    await post('/settlements', {
                      transactionIds: rows.map((t) => t.id),
                      date: settle.date,
                      reference: settle.reference || undefined,
                    });
                    toast('Settlement recorded.');
                    setSettle(null);
                    refresh();
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                  setBusy(false);
                }}
              >
                Record settlement
              </button>
            </>
          }
        >
          <div className="stack">
            {err && <div className="alert bad">{err}</div>}
            <p>
              {rows.length} payment{rows.length === 1 ? '' : 's'} · net of fees{' '}
              <strong>{money(settleNet)}</strong>. Posts Dr 1100 operating account / Cr 1150 Bachs clearing
              and adds the landing line to the bank.
            </p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="s-d">Date received in bank</label>
                <input
                  id="s-d"
                  type="date"
                  className="input"
                  value={settle.date}
                  onChange={(e) => setSettle({ ...settle, date: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="s-r">Bank reference</label>
                <input
                  id="s-r"
                  className="input mono"
                  value={settle.reference}
                  onChange={(e) => setSettle({ ...settle, reference: e.target.value })}
                />
              </div>
            </div>
          </div>
        </Modal>
      )}
    </Page>
  );
}

// The page, waiting for the address bar.
export default function TransactionsPage() {
  return (
    <Suspense fallback={null}>
      <Transactions />
    </Suspense>
  );
}
