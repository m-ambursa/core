'use client';
import { useState } from 'react';
import { qs } from '@/lib/api';
import { date, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFinance } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { ImportCsvModal } from '@/components/ImportCsvModal';
import { MatchModal } from '@/components/MatchModal';
import { Page } from '@/components/Page';
import { Card, Chip, Empty, ErrorBox, Kpi, MatchChip, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The reconciliation page.
export default function ReconciliationPage() {
  const { user, refreshBadges } = useUser();
  // Bank accounts.
  const { data: banks } = useApi<any[]>('/transactions/bank-accounts');
  // The chosen one.
  const [bankId, setBankId] = useState('');
  // Its unmatched lines and totals.
  const { data, error, loading, reload } = useApi<any>(
    `/transactions/reconciliation${qs({ bankAccountId: bankId || undefined })}`,
  );
  // Line being matched.
  const [matching, setMatching] = useState<any>(null);
  // Is the import popup open?
  const [importing, setImporting] = useState(false);
  // Only finance can match and import.
  const finance = isFinance(user.role);
  const lines: any[] = data?.lines ?? [];
  // Total lines.
  const total = (data?.matchedCount ?? 0) + (data?.unmatchedCount ?? 0);
  // done: close the popup and refresh.
  const done = () => {
    setMatching(null);
    reload();
    refreshBadges();
  };
  return (
    <Page
      title="Reconciliation"
      sub="Match bank and gateway lines to invoices, expenses or accounts"
      eyebrow="02 — Money"
      actions={
        <>
          {/* Choose the bank account. */}
          <select
            className="input"
            style={{ width: 240 }}
            aria-label="Bank account"
            value={bankId || data?.bankAccount?.id || ''}
            onChange={(e) => setBankId(e.target.value)}
          >
            {(banks ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.ledgerAccountCode})
              </option>
            ))}
          </select>
          {/* Import a statement. */}
          {finance && (
            <button className="btn" onClick={() => setImporting(true)}>
              <Icon name="upload" />
              Import statement
            </button>
          )}
        </>
      }
    >
      {error && <ErrorBox message={error} onRetry={reload} />}
      <div className="grid g4">
        <Kpi
          loading={loading}
          // Balances and progress.
          label="Ledger balance"
          value={money(data?.ledgerBalance, 'NGN', { dp: 0 })}
          foot={`Account ${data?.bankAccount?.ledgerAccountCode ?? ''}`}
        />
        <Kpi
          loading={loading}
          label="Unmatched bank lines (net)"
          value={money(data?.unmatchedNet, 'NGN', { dp: 0 })}
          foot={`${data?.unmatchedCount ?? 0} lines to clear`}
        />
        <Kpi
          loading={loading}
          label="Expected statement balance"
          value={money(data?.expectedStatementBalance, 'NGN', { dp: 0 })}
          foot="Ledger plus unmatched lines"
        />
        <Kpi
          loading={loading}
          label="Progress"
          value={total ? `${Math.round(((data?.matchedCount ?? 0) / total) * 100)}%` : '—'}
          foot={`${data?.matchedCount ?? 0} of ${total} matched`}
        />
      </div>
      <Card
        className="mt16"
        title="To match"
        // Lines still to match.
        sub="Suggestions score invoice number, client name and amount. You confirm every match."
        pad={false}
      >
        {loading && !data ? (
          <Skeleton rows={4} cols={5} />
        ) : !lines.length ? (
          <Empty
            title="All lines are matched for this account."
            action={
              finance && (
                <button className="btn" onClick={() => setImporting(true)}>
                  Import a new statement
                </button>
              )
            }
          />
        ) : (
          <div className="stack" style={{ gap: 0 }}>
            {lines.map((t) => {
              const s = t.suggestions?.[0];
              return (
                // One row per line, with the best suggestion.
                <div
                  key={t.id}
                  className="between"
                  style={{
                    padding: '14px 18px',
                    borderBottom: '1px solid var(--line)',
                    flexWrap: 'wrap',
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 220, flex: '1 1 260px' }}>
                    <div className="row">
                      <span className="mono small">{t.ref}</span>
                      {/* The bank line. */}
                      <MatchChip status={t.matchStatus} inSuspense={t.inSuspense} />
                    </div>
                    <div className="strong mt8">{t.counterparty ?? t.narration ?? '—'}</div>
                    <div className="small muted">
                      {t.counterparty ? `${t.narration} · ` : ''}
                      {date(t.occurredAt)}
                      {t.bankRef ? ` · ${t.bankRef}` : ''}
                    </div>
                  </div>
                  <div className="num strong" style={{ minWidth: 140 }}>
                    {t.direction === 'OUT' ? '−' : '+'}
                    {money(t.amount, t.currency)}
                    {/* Amount. */}
                  </div>
                  <div style={{ flex: '1 1 260px' }} className="small">
                    {s ? (
                      <>
                        {/* Suggestion. */}
                        <Chip
                          tone={
                            s.confidence === 'high' ? 'ok' : s.confidence === 'medium' ? 'warn' : 'neutral'
                          }
                        >
                          {s.confidence} match
                        </Chip>{' '}
                        {s.kind === 'INVOICE' ? (
                          <>
                            <span className="mono">{s.invoiceNumber}</span> · {s.clientName} · balance{' '}
                            {money(s.balance, t.currency)}
                          </>
                        ) : s.kind === 'EXPENSE' ? (
                          <span className="mono">{s.expenseNumber}</span>
                        ) : (
                          <>
                            Post to <span className="mono">{s.accountCode}</span>
                          </>
                        )}
                        <div className="muted">
                          {s.reason}
                          {n(s.amount) !== n(t.amount) && s.kind === 'INVOICE'
                            ? ' — the rest stays open'
                            : ''}
                        </div>
                      </>
                    ) : (
                      <span className="muted">
                        No suggestion. Match by hand, post to an account or exclude.
                      </span>
                    )}
                  </div>
                  {finance && (
                    <button className="btn primary sm" onClick={() => setMatching(t)}>
                      {s ? 'Review match' : 'Match'}
                      {/* Open the match popup. */}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      {matching && <MatchModal txn={matching} onClose={() => setMatching(null)} onDone={done} />}
      {importing && (
        <ImportCsvModal
          // Match and import popups.
          onClose={() => setImporting(false)}
          onDone={() => {
            reload();
            refreshBadges();
          }}
        />
      )}
    </Page>
  );
}
