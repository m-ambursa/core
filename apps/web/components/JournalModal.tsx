'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { r2 } from '@/lib/calc';
import { isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
// One line being typed.
type L = { accountCode: string; debit: string; credit: string; description: string };
// blank: an empty line.
const blank = (): L => ({ accountCode: '', debit: '', credit: '', description: '' });

/** Form for a manual journal. Debits must equal credits. */
// The journal popup.
export function JournalModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  // Accounts.
  const { data: accounts } = useApi<any[]>('/ledger/accounts');
  // Date.
  const [d, setD] = useState(isoDate());
  // What it is for.
  const [memo, setMemo] = useState('');
  // Lines.
  const [lines, setLines] = useState<L[]>([blank(), blank()]);
  // Saving.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  // Total debits.
  const dr = r2(lines.reduce((a, l) => a + n(l.debit), 0));
  // Total credits.
  const cr = r2(lines.reduce((a, l) => a + n(l.credit), 0));
  // Do they match?
  const balanced = dr > 0 && dr === cr;
  // upd: change one line.
  const upd = (i: number, k: keyof L, v: string) =>
    setLines(
      lines.map((l, j) =>
        j === i
          ? {
              ...l,
              [k]: v,
              // A debit clears the credit, and the reverse.
              ...(k === 'debit' && v ? { credit: '' } : k === 'credit' && v ? { debit: '' } : {}),
            }
          : l,
      ),
    );
  // submit: check and post.
  const submit = async () => {
    setErr(null);
    if (memo.trim().length < 3) return setErr('A narration is required.');
    // Lines with an account and amount.
    const used = lines.filter((l) => l.accountCode && (n(l.debit) > 0 || n(l.credit) > 0));
    if (used.length < 2)
      return setErr('A journal entry needs at least two lines with an account and an amount.');
    // Must balance.
    if (!balanced) return setErr(`Debits (${money(dr)}) must equal credits (${money(cr)}).`);
    setBusy(true);
    try {
      // Send it.
      const e = await post<any>('/ledger/journals', {
        date: d,
        memo: memo.trim(),
        lines: used.map((l) => ({
          accountCode: l.accountCode,
          debit: n(l.debit) || undefined,
          credit: n(l.credit) || undefined,
          description: l.description || undefined,
        })),
      });
      toast(`${e.number} posted.`);
      onDone();
    } catch (x) {
      // The popup.
      setErr((x as Error).message);
    }
    setBusy(false);
  };
  return (
    <Modal
      wide
      title="Manual journal"
      onClose={onClose}
      // Totals and buttons.
      footer={
        <>
          <span className={`small ${balanced ? 'muted' : 'neg'}`} style={{ marginRight: 'auto' }}>
            Debits {money(dr)} · Credits {money(cr)}
            {!balanced && dr + cr > 0 ? ` · out by ${money(Math.abs(dr - cr))}` : ''}
          </span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !balanced} onClick={submit}>
            Post journal
          </button>
        </>
      }
    >
      <div className="stack">
        {err && <div className="alert bad">{err}</div>}
        {/* Date and narration. */}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="j-d">Date</label>
            <input id="j-d" type="date" className="input" value={d} onChange={(e) => setD(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="j-m">Narration</label>
            <input
              id="j-m"
              className="input"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="For example: December depreciation"
            />
          </div>
        </div>
        {/* The lines table. */}
        <div className="table-wrap">
          <table className="t compact">
            <thead>
              <tr>
                <th style={{ width: '34%' }}>Account</th>
                <th>Description</th>
                <th className="num" style={{ width: 140 }}>
                  Debit
                </th>
                <th className="num" style={{ width: 140 }}>
                  Credit
                </th>
                <th style={{ width: 44 }} />
              </tr>
            </thead>
            <tbody>
              {/* Each line: account, */}
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <select
                      className="input"
                      aria-label={`Account, line ${i + 1}`}
                      value={l.accountCode}
                      onChange={(e) => upd(i, 'accountCode', e.target.value)}
                    >
                      <option value="">Choose…</option>
                      {(accounts ?? [])
                        .filter((a) => a.active)
                        .map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.code} · {a.name}
                          </option>
                        ))}
                    </select>
                  </td>
                  {/* description, */}
                  <td>
                    <input
                      className="input"
                      aria-label={`Description, line ${i + 1}`}
                      value={l.description}
                      onChange={(e) => upd(i, 'description', e.target.value)}
                    />
                  </td>
                  {/* debit, */}
                  <td>
                    <input
                      className="input num"
                      inputMode="decimal"
                      aria-label={`Debit, line ${i + 1}`}
                      value={l.debit}
                      onChange={(e) => upd(i, 'debit', e.target.value)}
                    />
                  </td>
                  {/* credit, */}
                  <td>
                    <input
                      className="input num"
                      inputMode="decimal"
                      aria-label={`Credit, line ${i + 1}`}
                      value={l.credit}
                      onChange={(e) => upd(i, 'credit', e.target.value)}
                    />
                  </td>
                  {/* and remove. */}
                  <td>
                    {lines.length > 2 && (
                      <button
                        className="icon-btn"
                        aria-label={`Remove line ${i + 1}`}
                        onClick={() => setLines(lines.filter((_, j) => j !== i))}
                      >
                        <Icon name="x" size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Add a line. */}
        <button
          className="btn sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => setLines([...lines, blank()])}
        >
          <Icon name="plus" size={14} />
          Add line
        </button>
        {/* About corrections. */}
        <p className="small muted">
          Manual journals can be reversed later. Entries from invoices, payments and expenses are corrected
          from their source document.
        </p>
      </div>
    </Modal>
  );
}
