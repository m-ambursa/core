'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Imports a bank statement from a CSV file. */
export function ImportCsvModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: banks } = useApi<any[]>('/transactions/bank-accounts');
  const [bankId, setBankId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null);
  const bank = bankId || banks?.[0]?.id || '';
  const pick = (f?: File | null) => {
    setErr(null);
    if (!f) return;
    if (!/\.csv$/i.test(f.name) && f.type !== 'text/csv')
      return setErr('Choose a .csv file exported from your bank.');
    if (f.size > 2_000_000)
      return setErr('The file is larger than 2 MB. Split the statement into shorter periods.');
    setFile(f);
  };
  const submit = async () => {
    if (!file) return setErr('Choose a statement file first.');
    setBusy(true);
    setErr(null);
    try {
      const r = await post<any>('/transactions/import', { bankAccountId: bank, csv: await file.text() });
      setResult(r);
      toast(`${r.imported} line${r.imported === 1 ? '' : 's'} imported.`);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Modal
      title="Import bank statement"
      onClose={onClose}
      footer={
        result ? (
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy || !file} onClick={submit}>
              {busy ? 'Importing…' : 'Import'}
            </button>
          </>
        )
      }
    >
      {result ? (
        <div className="stack">
          <div className="alert ok">
            {result.imported} imported · {result.skipped} skipped as duplicates
          </div>
          {result.errors.length > 0 && (
            <div className="alert warn">
              <div>
                <strong>{result.errors.length} rows could not be read</strong>
                <ul className="small">
                  {result.errors.slice(0, 8).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          <p className="small muted">New lines are unmatched. Open Reconciliation to match them.</p>
        </div>
      ) : (
        <div className="stack">
          {err && <div className="alert bad">{err}</div>}
          <div className="field">
            <label htmlFor="imp-b">Bank account</label>
            <select id="imp-b" className="input" value={bank} onChange={(e) => setBankId(e.target.value)}>
              {(banks ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.currency} ·· {b.accountNumberLast4}
                </option>
              ))}
            </select>
          </div>
          <label
            className="dropzone"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pick(e.dataTransfer.files[0]);
            }}
          >
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => pick(e.target.files?.[0])}
            />
            <Icon name="upload" size={22} />
            <span>
              {file ? (
                <strong>{file.name}</strong>
              ) : (
                <>
                  Drop a CSV here or <span className="link">choose a file</span>
                </>
              )}
            </span>
            <span className="small muted">
              Columns: Date, Narration, and Amount or Credit/Debit. Reference and Counterparty are optional.
            </span>
          </label>
          <p className="small muted">Lines already imported (same date, amount and reference) are skipped.</p>
        </div>
      )}
    </Modal>
  );
}
