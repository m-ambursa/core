'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { Modal } from './Modal';
import { useToast } from './Toast';
import { Chip } from './ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Catalogue CSV import: check first (nothing is saved), then import. Any row with an error stops the whole import. */
export function ProductImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [csv, setCsv] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const pick = async (f?: File | null) => {
    setErr(null);
    setCheck(null);
    if (!f) return;
    if (!/\.csv$/i.test(f.name))
      return setErr('Choose a .csv file. In Excel or Sheets use File → Save as / Download → CSV.');
    if (f.size > 2_900_000) return setErr('The file is larger than 3 MB. Split it into smaller files.');
    const text = await f.text();
    setCsv(text);
    setName(f.name);
    run(text, false);
  };
  const run = async (text: string, commit: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<any>('/hardware/products/import', { csv: text, commit });
      setCheck(r);
      if (commit) {
        toast(`Catalogue imported: ${r.summary.create} added, ${r.summary.update} updated.`);
        onDone();
      }
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const s = check?.summary;
  const errors = (check?.results ?? []).filter((r: any) => r.action === 'error');
  const committed = check?.committed;

  return (
    <Modal
      wide
      title="Import catalogue"
      onClose={onClose}
      footer={
        committed ? (
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={busy || !csv || !s || s.errors > 0 || s.create + s.update === 0}
              onClick={() => csv && run(csv, true)}
            >
              {busy && check
                ? 'Importing…'
                : s
                  ? `Import ${s.create + s.update} product${s.create + s.update === 1 ? '' : 's'}`
                  : 'Import'}
            </button>
          </>
        )
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <p className="small muted">
          One product per row. Rows are matched on SKU: a SKU already in the catalogue updates that product; a
          new or blank SKU adds one. Missing categories and subcategories are created. We check the whole file
          first and nothing is saved until you press Import.{' '}
          <a className="link" href="/api/hardware/products/import-template.csv">
            Download the template
          </a>
          .
        </p>
        {!committed && (
          <label
            className={`dropzone ${over ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              pick(e.dataTransfer.files[0]);
            }}
          >
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => pick(e.target.files?.[0])}
            />
            {name ? (
              <>
                <strong>{name}</strong>
                <div className="small">Choose another file</div>
              </>
            ) : (
              <>
                <strong>Choose a CSV file</strong>
                <div className="small">or drop it here</div>
              </>
            )}
          </label>
        )}
        {busy && !check && (
          <p className="small muted" role="status">
            Checking the file…
          </p>
        )}
        {err && (
          <div className="alert bad" role="alert">
            {err}
          </div>
        )}
        {s && (
          <div className={`alert ${s.errors ? 'bad' : committed ? 'ok' : 'info'}`} role="status">
            <div>
              {committed
                ? 'Imported. '
                : s.errors
                  ? 'Fix these rows and choose the file again. Nothing has been saved. '
                  : 'Check complete. Nothing has been saved yet. '}
              <strong>{s.create}</strong> to add, <strong>{s.update}</strong> to update,{' '}
              <strong>{s.unchanged}</strong> unchanged
              {s.errors ? (
                <>
                  , <strong>{s.errors}</strong> with errors
                </>
              ) : null}
              .
              {s.newCategories?.length > 0 && (
                <div className="small">New categories: {s.newCategories.join(', ')}.</div>
              )}
            </div>
          </div>
        )}
        {check?.warnings?.length > 0 && (
          <ul className="small muted" style={{ margin: 0 }}>
            {check.warnings.map((w: string) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {errors.length > 0 && (
          <div className="table-wrap" style={{ maxHeight: 260 }}>
            <table className="t compact">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>SKU</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {errors.slice(0, 200).map((r: any) => (
                  <tr key={r.line}>
                    <td className="num">{r.line}</td>
                    <td className="mono">{r.sku || '—'}</td>
                    <td>{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {s && !errors.length && check.results?.length > 0 && (
          <div className="table-wrap" style={{ maxHeight: 260 }}>
            <table className="t compact">
              <thead>
                <tr>
                  <th className="num">Row</th>
                  <th>SKU</th>
                  <th>Product</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {check.results.slice(0, 200).map((r: any) => (
                  <tr key={r.line}>
                    <td className="num">{r.line}</td>
                    <td className="mono">{r.sku || 'New'}</td>
                    <td>{r.name}</td>
                    <td>
                      <Chip tone={r.action === 'create' ? 'ok' : r.action === 'update' ? 'info' : 'neutral'}>
                        {r.action === 'create' ? 'Add' : r.action === 'update' ? 'Update' : 'Unchanged'}
                      </Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
