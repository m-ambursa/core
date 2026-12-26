'use client';
import { useEffect, useMemo, useState } from 'react';
import { get, post, qs } from '@/lib/api';
import { money, n } from '@/lib/format';
import { r2 } from '@/lib/calc';
import { Modal } from './Modal';
import { useToast } from './Toast';
import { Chip } from './ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Mode = 'invoice' | 'expense' | 'account' | 'exclude';
const ACCOUNT_CHOICES = [
  ['5900', 'Gateway and bank charges'],
  ['4900', 'FX gain/loss'],
  ['5300', 'Cloud infrastructure'],
  ['5310', 'Software subscriptions'],
  ['5400', 'Office'],
  ['5410', 'Utilities'],
  ['5800', 'Professional services'],
  ['5990', 'Miscellaneous operational'],
  ['3000', 'Owner’s equity'],
  ['2400', 'Accrued payroll and PAYE'],
];

/** Matches one bank line to invoices, an expense or an account. */
export function MatchModal({ txn, onClose, onDone }: { txn: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const sugg: any[] = txn.suggestions ?? [];
  const top = sugg[0];
  const [mode, setMode] = useState<Mode>(
    txn.direction === 'IN' ? 'invoice' : top?.kind === 'EXPENSE' ? 'expense' : 'account',
  );
  const [invoices, setInvoices] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [alloc, setAlloc] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      sugg
        .filter((s) => s.kind === 'INVOICE')
        .slice(0, 1)
        .map((s) => [s.invoiceId, String(n(s.amount))]),
    ),
  );
  const [adj, setAdj] = useState<{ type: 'WHT' | 'BANK_CHARGE'; amount: string }>({
    type: 'WHT',
    amount: '',
  });
  const [expenseId, setExpenseId] = useState<string>(sugg.find((s) => s.kind === 'EXPENSE')?.expenseId ?? '');
  const [account, setAccount] = useState<string>(
    sugg.find((s) => s.kind === 'ACCOUNT')?.accountCode ?? '5900',
  );
  const [memo, setMemo] = useState(txn.narration ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (txn.direction === 'IN')
      get<any>(`/invoices${qs({ status: 'OPEN' })}`)
        .then((d) => setInvoices((d.rows ?? []).filter((i: any) => i.currency === txn.currency)))
        .catch(() => undefined);
    else
      get<any>(`/expenses${qs({ status: 'APPROVED' })}`)
        .then((d) => setExpenses((d.rows ?? d).filter((e: any) => e.currency === txn.currency)))
        .catch(() => undefined);
  }, [txn]);

  const allocated = r2(Object.values(alloc).reduce((a, v) => a + n(v), 0));
  const leftover = r2(allocated - n(txn.amount));
  const ccy = txn.currency;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'invoice') {
        const allocations = Object.entries(alloc)
          .filter(([, v]) => n(v) > 0)
          .map(([invoiceId, v]) => ({ invoiceId, amount: n(v) }));
        if (!allocations.length) throw new Error('Choose at least one invoice and amount.');
        await post(`/transactions/${txn.id}/match`, {
          allocations,
          adjustment: n(adj.amount) > 0 ? { type: adj.type, amount: n(adj.amount) } : undefined,
        });
      } else if (mode === 'expense') {
        if (!expenseId) throw new Error('Choose the approved expense this payment settles.');
        await post(`/transactions/${txn.id}/match`, { expenseId });
      } else if (mode === 'account')
        await post(`/transactions/${txn.id}/post`, { accountCode: account, memo });
      else await post(`/transactions/${txn.id}/exclude`, { reason });
      toast(mode === 'exclude' ? `${txn.ref} excluded.` : `${txn.ref} matched and posted.`);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const modes: [Mode, string][] =
    txn.direction === 'IN'
      ? [
          ['invoice', 'Invoices'],
          ['account', 'Post to account'],
          ['exclude', 'Exclude'],
        ]
      : [
          ['expense', 'Expense'],
          ['account', 'Post to account'],
          ['exclude', 'Exclude'],
        ];
  const choosable = useMemo(() => {
    const ids = new Set(invoices.map((i) => i.id));
    return [
      ...invoices,
      ...sugg
        .filter((s) => s.kind === 'INVOICE' && !ids.has(s.invoiceId))
        .map((s) => ({
          id: s.invoiceId,
          number: s.invoiceNumber,
          client: { name: s.clientName },
          balance: s.balance,
          currency: ccy,
        })),
    ];
  }, [invoices, sugg, ccy]);

  return (
    <Modal
      wide
      title={`Match ${txn.ref}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`btn ${mode === 'exclude' ? 'danger' : 'primary'}`}
            disabled={busy}
            onClick={submit}
          >
            {mode === 'exclude' ? 'Exclude line' : 'Match and post'}
          </button>
        </>
      }
    >
      <div className="stack">
        <div
          className="between"
          style={{ padding: 12, background: 'var(--head)', border: '1px solid var(--line)', borderRadius: 4 }}
        >
          <div>
            <div className="strong">{txn.counterparty ?? txn.narration ?? '—'}</div>
            {txn.counterparty && <div className="small muted">{txn.narration}</div>}
          </div>
          <div className="num strong" style={{ fontSize: 18 }}>
            {txn.direction === 'OUT' ? '−' : ''}
            {money(txn.amount, ccy)}
          </div>
        </div>
        {err && <div className="alert bad">{err}</div>}
        <div className="seg" role="group" aria-label="Match type">
          {modes.map(([m, l]) => (
            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {l}
            </button>
          ))}
        </div>
        {sugg.length > 0 && mode !== 'exclude' && (
          <div className="small">
            <span className="label">Suggestions</span>
            {sugg.map((s, i) => (
              <div
                key={i}
                className="between"
                style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}
              >
                <span>
                  {s.kind === 'INVOICE' ? (
                    <>
                      <span className="mono">{s.invoiceNumber}</span> · {s.clientName}
                    </>
                  ) : s.kind === 'EXPENSE' ? (
                    <span className="mono">{s.expenseNumber}</span>
                  ) : (
                    <>
                      Account <span className="mono">{s.accountCode}</span>
                    </>
                  )}
                  <span className="muted"> — {s.reason}</span>
                </span>
                <span className="row">
                  <Chip
                    tone={s.confidence === 'high' ? 'ok' : s.confidence === 'medium' ? 'warn' : 'neutral'}
                  >
                    {s.confidence} · {s.score}
                  </Chip>
                  <button
                    className="btn sm"
                    onClick={() => {
                      if (s.kind === 'INVOICE') {
                        setMode('invoice');
                        setAlloc({ ...alloc, [s.invoiceId]: String(n(s.amount)) });
                      } else if (s.kind === 'EXPENSE') {
                        setMode('expense');
                        setExpenseId(s.expenseId);
                      } else {
                        setMode('account');
                        setAccount(s.accountCode);
                      }
                    }}
                  >
                    Use
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
        {mode === 'invoice' && (
          <>
            <div className="table-wrap">
              <table className="t compact">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Client</th>
                    <th className="num">Balance</th>
                    <th className="num" style={{ width: 160 }}>
                      Apply
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {choosable.length ? (
                    choosable.map((i) => (
                      <tr key={i.id}>
                        <td className="mono">{i.number}</td>
                        <td>{i.client?.name}</td>
                        <td className="num">{money(i.balance, ccy)}</td>
                        <td>
                          <input
                            className="input num"
                            inputMode="decimal"
                            aria-label={`Amount for ${i.number}`}
                            value={alloc[i.id] ?? ''}
                            onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })}
                          />
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="muted">
                        No open {ccy} invoices.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="adj-t">Difference</label>
                <select
                  id="adj-t"
                  className="input"
                  value={adj.type}
                  onChange={(e) => setAdj({ ...adj, type: e.target.value as 'WHT' })}
                >
                  <option value="WHT">Withholding tax deducted (1250)</option>
                  <option value="BANK_CHARGE">Bank charge deducted (5900)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="adj-a">Amount</label>
                <input
                  id="adj-a"
                  className="input num"
                  inputMode="decimal"
                  value={adj.amount}
                  onChange={(e) => setAdj({ ...adj, amount: e.target.value })}
                />
              </div>
            </div>
            <div className="between small">
              <span className="muted">
                Applied {money(allocated, ccy)} · line {money(txn.amount, ccy)}
                {n(adj.amount) ? ` · ${adj.type === 'WHT' ? 'WHT' : 'charge'} ${money(adj.amount, ccy)}` : ''}
              </span>
              <span className={r2(leftover - n(adj.amount)) !== 0 ? 'neg' : ''}>
                {r2(leftover - n(adj.amount)) === 0
                  ? 'Balanced'
                  : `Difference ${money(r2(leftover - n(adj.amount)), ccy)}`}
              </span>
            </div>
          </>
        )}
        {mode === 'expense' && (
          <div className="field">
            <label htmlFor="m-e">Approved expense</label>
            <select
              id="m-e"
              className="input"
              value={expenseId}
              onChange={(e) => setExpenseId(e.target.value)}
            >
              <option value="">Choose…</option>
              {expenses.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.number} · {e.payee} · {money(e.amount, e.currency)}
                </option>
              ))}
              {sugg
                .filter((s) => s.kind === 'EXPENSE' && !expenses.some((e) => e.id === s.expenseId))
                .map((s) => (
                  <option key={s.expenseId} value={s.expenseId}>
                    {s.expenseNumber} · {money(s.amount, ccy)}
                  </option>
                ))}
            </select>
            <span className="hint">Posts Dr 2100 payables / Cr bank and marks the expense paid.</span>
          </div>
        )}
        {mode === 'account' && (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="m-a">Account</label>
              <select id="m-a" className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
                {ACCOUNT_CHOICES.map(([c, l]) => (
                  <option key={c} value={c}>
                    {c} · {l}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="m-m">Memo</label>
              <input id="m-m" className="input" value={memo} onChange={(e) => setMemo(e.target.value)} />
            </div>
          </div>
        )}
        {mode === 'exclude' && (
          <div className="field">
            <label htmlFor="m-x">Reason</label>
            <textarea
              id="m-x"
              className="input"
              placeholder="For example: transfer between our own accounts, already recorded."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <span className="hint">Excluded lines stay on record but post nothing to the ledger.</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
