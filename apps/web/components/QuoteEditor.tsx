'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { patch, post } from '@/lib/api';
import { blankLine, Line, r2, totals } from '@/lib/calc';
import { addDays, isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Icon } from './Icon';
import { LinesEditor, toApiLines } from './LinesEditor';
import { useToast } from './Toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
// A payment stage being typed.
type Stage = { name: string; percent: string };

/** Form for a new or changed quotation, with its milestones and totals. */
// The quotation form.
export function QuoteEditor({
  initial,
  clientId,
  onCancel,
}: {
  initial?: any;
  clientId?: string;
  onCancel?: () => void;
}) {
  // For moving to another page.
  const router = useRouter();
  // Messages.
  const toast = useToast();
  // Clients to pick.
  const { data: clients } = useApi<any[]>('/clients');
  // Company rules.
  const { data: settings } = useApi<any>('/settings');
  // Largest discount without approval.
  const limit = settings?.policy?.discountApprovalPercent ?? 10;
  // Form values.
  const [f, setF] = useState({
    clientId: initial?.clientId ?? clientId ?? '',
    title: initial?.title ?? '',
    currency: initial?.currency ?? '',
    issueDate: initial ? isoDate(new Date(initial.issueDate)) : isoDate(),
    validUntil: initial ? isoDate(new Date(initial.validUntil)) : isoDate(addDays(new Date(), 30)),
    discountPercent: initial ? String(n(initial.discountPercent)) : '0',
    vatRate: initial ? String(n(initial.vatRate)) : '',
    notes: initial?.notes ?? '',
  });
  // Line items.
  const [lines, setLines] = useState<Line[]>(
    initial?.lines?.map((l: any) => ({
      description: l.description,
      details: l.details ?? '',
      quantity: String(n(l.quantity)),
      unit: l.unit ?? '',
      unitPrice: String(n(l.unitPrice)),
    })) ?? [blankLine()],
  );
  // Payment stages.
  const [schedule, setSchedule] = useState<Stage[]>(
    (initial?.paymentSchedule as any[])?.map((s) => ({ name: s.name, percent: String(s.percent) })) ?? [],
  );
  // Error.
  const [error, setError] = useState<string | null>(null);
  // Saving.
  const [busy, setBusy] = useState(false);

  // The chosen client.
  const client = clients?.find((c) => c.id === f.clientId);
  // Their currency unless changed.
  const currency = f.currency || client?.currency || 'NGN';
  // VAT: typed, or from the client and rules.
  const vatRate =
    f.vatRate === ''
      ? client && !client.vatApplicable
        ? 0
        : (settings?.policy?.vatRate ?? 7.5)
      : Number(f.vatRate);
  // Totals.
  const t = useMemo(
    () => totals(lines, Number(f.discountPercent), vatRate),
    [lines, f.discountPercent, vatRate],
  );
  // Stages' total share.
  const scheduleTotal = r2(schedule.reduce((a, s) => a + (Number(s.percent) || 0), 0));
  // Must be none, or 100%.
  const scheduleOk = schedule.length === 0 || scheduleTotal === 100;
  // Each stage's amount; the last takes the rest.
  const stageAmounts = schedule.map((s, i) =>
    i === schedule.length - 1
      ? r2(
          t.net - schedule.slice(0, -1).reduce((a, x) => a + r2((t.net * (Number(x.percent) || 0)) / 100), 0),
        )
      : r2((t.net * (Number(s.percent) || 0)) / 100),
  );

  // save: create or update.
  const save = async () => {
    setBusy(true);
    setError(null);
    // What to send.
    const body = {
      clientId: f.clientId,
      title: f.title.trim(),
      currency,
      issueDate: f.issueDate,
      validUntil: f.validUntil,
      discountPercent: Number(f.discountPercent) || 0,
      vatRate,
      notes: f.notes.trim() || undefined,
      lines: toApiLines(lines),
      paymentSchedule: schedule
        .filter((s) => s.name.trim())
        .map((s) => ({ name: s.name.trim(), percent: Number(s.percent) })),
    };
    // Send it.
    try {
      const q = initial
        ? await patch<any>(`/quotations/${initial.id}`, { ...body, clientId: undefined })
        : await post<any>('/quotations', body);
      toast(initial ? `${q.number} saved and returned to draft.` : `${q.number} created.`);
      // Open it.
      router.push(`/quotations/${q.id}`);
      if (initial) onCancel?.();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    // Form on the left, summary on the right.
    <div className="grid g-2-1" style={{ alignItems: 'start' }}>
      <div className="stack">
        {error && (
          <div className="alert bad" role="alert">
            {error}
          </div>
        )}
        {/* Client, currency, title and dates. */}
        <section className="card card-body">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="q-c">Client</label>
              <select
                id="q-c"
                className="input"
                value={f.clientId}
                disabled={!!initial}
                onChange={(e) => setF({ ...f, clientId: e.target.value, currency: '' })}
              >
                <option value="">Choose a client</option>
                {clients?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="q-cur">Currency</label>
              <select
                id="q-cur"
                className="input"
                value={currency}
                onChange={(e) => setF({ ...f, currency: e.target.value })}
              >
                {['NGN', 'USD', 'GBP', 'EUR'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field full">
              <label htmlFor="q-t">Title</label>
              <input
                id="q-t"
                className="input"
                placeholder="e.g. Customer portal build"
                value={f.title}
                onChange={(e) => setF({ ...f, title: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="q-i">Issue date</label>
              <input
                id="q-i"
                type="date"
                className="input"
                value={f.issueDate}
                onChange={(e) => setF({ ...f, issueDate: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="q-v">Valid until</label>
              <input
                id="q-v"
                type="date"
                className="input"
                value={f.validUntil}
                onChange={(e) => setF({ ...f, validUntil: e.target.value })}
              />
            </div>
          </div>
        </section>
        {/* Line items. */}
        <section className="card">
          <div className="card-head">
            <h2>Line items</h2>
          </div>
          <div className="card-body">
            <LinesEditor lines={lines} onChange={setLines} currency={currency} amounts={t.amounts} />
          </div>
        </section>
        {/* Payment stages. */}
        <section className="card">
          <div className="card-head">
            <div>
              <h2>Milestone schedule</h2>
              <div className="sub">Optional. Converting creates one milestone per stage.</div>
            </div>
            <span className={`chip ${scheduleOk ? 'ok' : 'warn'}`}>
              {schedule.length ? `${scheduleTotal}% of 100%` : 'No schedule'}
            </span>
          </div>
          <div className="card-body">
            {/* Each stage. */}
            {schedule.map((s, i) => (
              <div key={i} className="row" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  aria-label={`Stage ${i + 1} name`}
                  placeholder={`Stage ${i + 1}`}
                  value={s.name}
                  onChange={(e) =>
                    setSchedule(schedule.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                  }
                />
                <input
                  className="input num"
                  style={{ width: 100 }}
                  aria-label={`Stage ${i + 1} percent`}
                  inputMode="decimal"
                  value={s.percent}
                  onChange={(e) =>
                    setSchedule(schedule.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)))
                  }
                />
                <span className="muted">%</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove stage ${i + 1}`}
                  onClick={() => setSchedule(schedule.filter((_, j) => j !== i))}
                >
                  <Icon name="x" />
                </button>
              </div>
            ))}
            <div className="row">
              {/* Add a stage, or use the usual split. */}
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  setSchedule([
                    ...schedule,
                    { name: '', percent: String(Math.max(0, r2(100 - scheduleTotal))) },
                  ])
                }
              >
                <Icon name="plus" size={14} />
                Add stage
              </button>
              {!schedule.length && (
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={() =>
                    setSchedule([
                      { name: 'Deposit', percent: '40' },
                      { name: 'Beta release', percent: '30' },
                      { name: 'Go-live', percent: '30' },
                    ])
                  }
                >
                  Use 40 / 30 / 30
                </button>
              )}
            </div>
          </div>
        </section>
        {/* Notes. */}
        <section className="card card-body">
          <div className="field">
            <label htmlFor="q-n">Notes for the client</label>
            <textarea
              id="q-n"
              className="input"
              value={f.notes}
              onChange={(e) => setF({ ...f, notes: e.target.value })}
            />
          </div>
        </section>
      </div>
      {/* Summary. */}
      <aside className="card" style={{ position: 'sticky', top: 72 }}>
        <div className="card-head">
          <h2>Summary</h2>
          <span className="mono muted">{currency}</span>
        </div>
        <div className="card-body stack" style={{ gap: 10 }}>
          <div className="between">
            {/* Subtotal, */}
            <span className="muted">Subtotal</span>
            <span className="num">{money(t.subtotal, currency)}</span>
          </div>
          {/* discount, */}
          <div className="between">
            <label htmlFor="q-d" className="muted">
              Discount %
            </label>
            <input
              id="q-d"
              className="input num"
              style={{ width: 90 }}
              inputMode="decimal"
              value={f.discountPercent}
              onChange={(e) => setF({ ...f, discountPercent: e.target.value })}
            />
          </div>
          {t.discount > 0 && (
            <div className="between">
              <span className="muted">Discount</span>
              <span className="num">{money(-t.discount, currency)}</span>
            </div>
          )}
          {/* net, */}
          <div className="between">
            <span className="muted">Net</span>
            <span className="num">{money(t.net, currency)}</span>
          </div>
          {/* VAT */}
          <div className="between">
            <label htmlFor="q-vat" className="muted">
              VAT %
            </label>
            <input
              id="q-vat"
              className="input num"
              style={{ width: 90 }}
              inputMode="decimal"
              placeholder={String(vatRate)}
              value={f.vatRate}
              onChange={(e) => setF({ ...f, vatRate: e.target.value })}
            />
          </div>
          <div className="between">
            <span className="muted">VAT</span>
            <span className="num">{money(t.vat, currency)}</span>
          </div>
          {/* and total. */}
          <div className="between" style={{ borderTop: '1px solid var(--obsidian)', paddingTop: 10 }}>
            <strong>Total</strong>
            <strong className="num" style={{ fontSize: 18 }}>
              {money(t.total, currency)}
            </strong>
          </div>
          {/* Approval warning. */}
          {Number(f.discountPercent) > limit && (
            <div className="alert warn small">
              A discount above {limit}% needs the Founder’s approval before this quotation can be sent.
            </div>
          )}
          {/* Amount per stage. */}
          {schedule.length > 0 && (
            <div>
              <div className="label" style={{ margin: '8px 0 4px' }}>
                Per milestone (net + VAT)
              </div>
              {schedule.map((s, i) => (
                <div key={i} className="between small" style={{ padding: '3px 0' }}>
                  <span>
                    {s.name || `Stage ${i + 1}`} · {s.percent || 0}%
                  </span>
                  <span className="num">
                    {money(stageAmounts[i] + r2((stageAmounts[i] * vatRate) / 100), currency)}
                  </span>
                </div>
              ))}
              {!scheduleOk && <p className="small neg mt8">The schedule must add up to 100%.</p>}
            </div>
          )}
          {/* Save. */}
          <button
            className="btn primary block mt8"
            disabled={busy || !f.clientId || !f.title.trim() || !scheduleOk || !toApiLines(lines).length}
            onClick={save}
          >
            {busy ? 'Saving…' : initial ? 'Save changes' : 'Save quotation'}
          </button>
          {onCancel && (
            <button className="btn block" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
