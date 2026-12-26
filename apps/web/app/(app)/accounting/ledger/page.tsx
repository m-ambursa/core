'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { qs } from '@/lib/api';
import { date, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Page } from '@/components/Page';
import { Card, Empty, ErrorBox, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
const TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
const TYPE_LABEL: Record<string, string> = {
  ASSET: 'Assets',
  LIABILITY: 'Liabilities',
  EQUITY: 'Equity',
  INCOME: 'Income',
  EXPENSE: 'Expenses',
};

function Ledger() {
  const params = useSearchParams();
  const [tab, setTab] = useState<'accounts' | 'trial'>('accounts');
  const [code, setCode] = useState<string>(params.get('account') ?? '1100');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { data: accounts, error, reload } = useApi<any[]>('/ledger/accounts');
  const { data: tb } = useApi<any>(tab === 'trial' ? '/ledger/trial-balance' : null);
  const {
    data: led,
    loading,
    error: lErr,
  } = useApi<any>(
    code ? `/ledger/accounts/${code}${qs({ from: from || undefined, to: to || undefined })}` : null,
  );
  const crumbs = [{ label: 'Accounting', href: '/accounting' }, { label: 'Ledger' }];
  const dr = tb ? tb.rows.reduce((a: number, r: any) => a + n(r.debit), 0) : 0;
  const cr = tb ? tb.rows.reduce((a: number, r: any) => a + n(r.credit), 0) : 0;
  return (
    <Page
      title="Ledger"
      crumbs={crumbs}
      sub="Chart of accounts, account activity and the trial balance"
      eyebrow="03 — Control"
    >
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'accounts', label: 'Accounts' },
          { value: 'trial', label: 'Trial balance' },
        ]}
      />
      {error && <ErrorBox message={error} onRetry={reload} />}
      {tab === 'accounts' ? (
        <div className="grid g-1-2" style={{ alignItems: 'start' }}>
          <Card pad={false} title="Chart of accounts">
            {!accounts ? (
              <Skeleton rows={10} cols={2} />
            ) : (
              TYPES.map((t) => (
                <div key={t}>
                  <div className="eyebrow" style={{ padding: '12px 18px 4px' }}>
                    {TYPE_LABEL[t]}
                  </div>
                  {accounts
                    .filter((a) => a.type === t)
                    .map((a) => (
                      <button
                        key={a.code}
                        className="mobile-item"
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '8px 18px',
                          background: code === a.code ? 'var(--head)' : undefined,
                          fontWeight: code === a.code ? 600 : undefined,
                        }}
                        onClick={() => setCode(a.code)}
                        aria-pressed={code === a.code}
                      >
                        <span>
                          <span className="mono muted">{a.code}</span> {a.name}
                        </span>
                        <span className="num small">{money(a.balance, 'NGN', { dp: 0 })}</span>
                      </button>
                    ))}
                </div>
              ))
            )}
          </Card>
          <Card
            pad={false}
            title={
              led ? (
                <>
                  <span className="mono">{led.account.code}</span> {led.account.name}
                </>
              ) : (
                'Account'
              )
            }
            sub={led ? `Opening ${money(led.opening)} · closing ${money(led.closing)}` : undefined}
            actions={
              <div className="row">
                <input
                  type="date"
                  className="input"
                  aria-label="From"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
                <input
                  type="date"
                  className="input"
                  aria-label="To"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </div>
            }
          >
            {lErr ? (
              <div className="card-body">
                <ErrorBox message={lErr} />
              </div>
            ) : loading && !led ? (
              <Skeleton rows={8} cols={5} />
            ) : !led?.rows.length ? (
              <Empty title="No postings to this account in the period." />
            ) : (
              <div className="table-wrap">
                <table className="t compact">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Entry</th>
                      <th>Narration</th>
                      <th className="num">Debit</th>
                      <th className="num">Credit</th>
                      <th className="num">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {from && (
                      <tr>
                        <td colSpan={5} className="muted">
                          Opening balance
                        </td>
                        <td className="num">{money(led.opening)}</td>
                      </tr>
                    )}
                    {led.rows.map((r: any) => (
                      <tr key={r.id}>
                        <td className="nowrap">{date(r.date)}</td>
                        <td className="mono nowrap">{r.number}</td>
                        <td>
                          {r.memo}
                          {r.currency !== 'NGN' && (
                            <div className="sub">
                              {money(r.amountFx, r.currency)} @ {n(r.fxRate).toLocaleString('en-GB')}
                            </div>
                          )}
                        </td>
                        <td className="num">{n(r.debit) ? money(r.debit) : ''}</td>
                        <td className="num">{n(r.credit) ? money(r.credit) : ''}</td>
                        <td className="num">{money(r.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card
          pad={false}
          title={tb ? `Trial balance as of ${date(tb.asOf)}` : 'Trial balance'}
          actions={
            <a className="btn sm" href="/api/reports/balance-sheet?format=csv">
              Balance sheet CSV
            </a>
          }
        >
          {!tb ? (
            <Skeleton rows={12} cols={4} />
          ) : (
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Account</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {tb.rows.map((r: any) => (
                    <tr
                      key={r.code}
                      className="click"
                      onClick={() => {
                        setCode(r.code);
                        setTab('accounts');
                      }}
                    >
                      <td className="mono">{r.code}</td>
                      <td>{r.name}</td>
                      <td className="num">{n(r.debit) ? money(r.debit) : ''}</td>
                      <td className="num">{n(r.credit) ? money(r.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>Total {Math.abs(dr - cr) < 0.005 ? '· balanced' : '· OUT OF BALANCE'}</td>
                    <td className="num">{money(dr)}</td>
                    <td className="num">{money(cr)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Card>
      )}
    </Page>
  );
}

export default function LedgerPage() {
  return (
    <Suspense fallback={null}>
      <Ledger />
    </Suspense>
  );
}
