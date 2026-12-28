'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { post } from '@/lib/api';
import { blankLine, Line, totals } from '@/lib/calc';
import { addDays, isoDate, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { LinesEditor, toApiLines } from '@/components/LinesEditor';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Chip } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Kinds of invoice.
type Kind = 'ONE_OFF' | 'MILESTONE' | 'RECURRING';

// NewInvoice: the invoice form.
function NewInvoice() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  // Clients to choose from.
  const { data: clients } = useApi<any[]>('/clients');
  // Policy settings, such as VAT.
  const { data: settings } = useApi<any>('/settings');
  // Chosen kind.
  const [kind, setKind] = useState<Kind>(params.get('milestoneId') ? 'MILESTONE' : 'ONE_OFF');
  // The form, prefilled from the address bar.
  const [f, setF] = useState({
    clientId: params.get('clientId') ?? '',
    projectId: params.get('projectId') ?? '',
    milestoneId: params.get('milestoneId') ?? '',
    currency: '',
    issueDate: isoDate(),
    dueDate: '',
    discountPercent: '0',
    vatRate: '',
    allowPartial: false,
    minPartAmount: '',
    remindersEnabled: true,
    notes: '',
  });
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [error, setError] = useState<string | null>(null);
  // The items.
  const [busy, setBusy] = useState(false);
  // Error.
  const { data: project } = useApi<any>(f.projectId ? `/projects/${f.projectId}` : null);
  // Working.
  const client = clients?.find((c) => c.id === f.clientId);
  // The chosen project.
  const projects = (useApi<any[]>('/projects').data ?? []).filter((p) => p.clientId === f.clientId);
  // The chosen client.
  const currency = f.currency || project?.currency || client?.currency || 'NGN';
  // That client's projects.
  const vatRate =
    // Currency.
    f.vatRate === ''
      ? // VAT rate: zero for exempt clients.
        client && !client.vatApplicable
        ? 0
        : (settings?.policy?.vatRate ?? 7.5)
      : Number(f.vatRate);
  const t = useMemo(
    () => totals(lines, Number(f.discountPercent), vatRate),
    // Work out the totals.
    [lines, f.discountPercent, vatRate],
  );
  const due =
    f.dueDate || isoDate(addDays(new Date(f.issueDate || isoDate()), client?.paymentTermsDays ?? 14));
  // Due date from the client's terms.

  // Prefill a milestone line.
  useEffect(() => {
    if (!project || !f.milestoneId) return;
    const m = project.milestones?.find((x: any) => x.id === f.milestoneId);
    // Prefill a milestone line.
    if (m)
      setLines([
        {
          description: `${m.name} — ${project.name}`,
          details: `Milestone ${m.sequence} of ${project.milestones.length} (${n(m.percent)}%)`,
          quantity: '1',
          unitPrice: String(n(m.amount)),
          incomeAccountCode: '4010',
        },
      ]);
  }, [project, f.milestoneId]);

  const save = async (issue: boolean) => {
    setBusy(true);
    // save: create the invoice, as a draft or issued.
    setError(null);
    try {
      const inv = await post<any>('/invoices', {
        kind,
        clientId: f.clientId,
        projectId: f.projectId || undefined,
        milestoneId: kind === 'MILESTONE' && f.milestoneId ? f.milestoneId : undefined,
        currency,
        issueDate: f.issueDate,
        dueDate: due,
        discountPercent: Number(f.discountPercent) || 0,
        vatRate,
        lines: toApiLines(lines, true),
        allowPartial: f.allowPartial,
        minPartAmount: f.allowPartial && f.minPartAmount ? Number(f.minPartAmount) : undefined,
        remindersEnabled: f.remindersEnabled,
        notes: f.notes.trim() || undefined,
        issue,
      });
      toast(issue ? `${inv.number} issued and posted to the ledger.` : `Draft ${inv.number} saved.`);
      router.push(`/invoices/${inv.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Page title="New invoice" crumbs={[{ label: 'Invoices', href: '/invoices' }, { label: 'New' }]}>
      <div className="grid g-2-1" style={{ alignItems: 'start' }}>
        <div className="stack">
          {/* Left: the form. */}
          {error && (
            <div className="alert bad" role="alert">
              {error}
            </div>
          )}
          <section className="card card-body">
            <div className="seg" role="group" aria-label="Invoice type" style={{ marginBottom: 16 }}>
              {/* Type, client, dates. */}
              {(
                [
                  ['ONE_OFF', 'One-off'],
                  ['MILESTONE', 'Milestone'],
                  ['RECURRING', 'Recurring'],
                ] as [Kind, string][]
              ).map(([k, l]) => (
                <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {l}
                </button>
              ))}
            </div>
            {kind === 'RECURRING' && (
              <div className="alert info small" style={{ marginBottom: 12 }}>
                <Chip tone="info" plain>
                  Coming soon
                </Chip>
                <span className="grow">
                  Automatic monthly issuing is not available yet. This creates a single invoice marked as
                  recurring; issue the next one by hand.
                </span>
              </div>
            )}
            <div className="form-grid">
              <div className="field">
                <label htmlFor="i-c">Client</label>
                <select
                  id="i-c"
                  className="input"
                  value={f.clientId}
                  onChange={(e) =>
                    setF({ ...f, clientId: e.target.value, projectId: '', milestoneId: '', currency: '' })
                  }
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
                <label htmlFor="i-p">Project</label>
                <select
                  id="i-p"
                  className="input"
                  value={f.projectId}
                  onChange={(e) => setF({ ...f, projectId: e.target.value, milestoneId: '' })}
                  disabled={!f.clientId}
                >
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {kind === 'MILESTONE' && (
                <div className="field full">
                  <label htmlFor="i-m">Milestone</label>
                  <select
                    id="i-m"
                    className="input"
                    value={f.milestoneId}
                    onChange={(e) => setF({ ...f, milestoneId: e.target.value })}
                    disabled={!project}
                  >
                    <option value="">Choose a milestone</option>
                    {project?.milestones
                      ?.filter((m: any) => m.status === 'SCHEDULED' && !m.invoices.length)
                      .map((m: any) => (
                        <option key={m.id} value={m.id}>
                          {m.sequence}. {m.name} — {money(m.amount, project.currency)}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <div className="field">
                <label htmlFor="i-cur">Currency</label>
                <select
                  id="i-cur"
                  className="input"
                  value={currency}
                  onChange={(e) => setF({ ...f, currency: e.target.value })}
                >
                  {['NGN', 'USD', 'GBP', 'EUR'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div />
              <div className="field">
                <label htmlFor="i-i">Issue date</label>
                <input
                  id="i-i"
                  type="date"
                  className="input"
                  value={f.issueDate}
                  onChange={(e) => setF({ ...f, issueDate: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="i-d">Due date</label>
                <input
                  id="i-d"
                  type="date"
                  className="input"
                  value={due}
                  onChange={(e) => setF({ ...f, dueDate: e.target.value })}
                />
                <span className="hint">
                  Defaults to the client’s terms ({client?.paymentTermsDays ?? 14} days).
                </span>
              </div>
            </div>
          </section>
          <section className="card">
            <div className="card-head">
              {/* Items. */}
              <h2>Line items</h2>
              <span className="sub">Revenue is posted to the account on each line</span>
            </div>
            <div className="card-body">
              <LinesEditor
                lines={lines}
                onChange={setLines}
                currency={currency}
                amounts={t.amounts}
                withAccount
              />
            </div>
          </section>
          <section className="card card-body">
            <div className="form-grid">
              {/* Part payments, reminders and notes. */}
              <label className="check">
                <input
                  type="checkbox"
                  checked={f.allowPartial}
                  onChange={(e) => setF({ ...f, allowPartial: e.target.checked })}
                />{' '}
                Allow part payments
              </label>
              {f.allowPartial ? (
                <div className="field">
                  <label htmlFor="i-min">Minimum part payment</label>
                  <input
                    id="i-min"
                    className="input num"
                    inputMode="decimal"
                    value={f.minPartAmount}
                    onChange={(e) => setF({ ...f, minPartAmount: e.target.value })}
                  />
                </div>
              ) : (
                <div />
              )}
              <label className="check full">
                <input
                  type="checkbox"
                  checked={f.remindersEnabled}
                  onChange={(e) => setF({ ...f, remindersEnabled: e.target.checked })}
                />{' '}
                Send payment reminders{' '}
                <Chip tone="neutral" plain>
                  Coming soon
                </Chip>
              </label>
              <div className="field full">
                <label htmlFor="i-n">Notes on the invoice</label>
                <textarea
                  id="i-n"
                  className="input"
                  value={f.notes}
                  onChange={(e) => setF({ ...f, notes: e.target.value })}
                />
              </div>
            </div>
          </section>
        </div>
        <aside className="card" style={{ position: 'sticky', top: 72 }}>
          <div className="card-head">
            {/* Right: the totals and save buttons. */}
            <h2>Summary</h2>
            <span className="mono muted">{currency}</span>
          </div>
          <div className="card-body stack" style={{ gap: 10 }}>
            <div className="between">
              <span className="muted">Subtotal</span>
              <span className="num">{money(t.subtotal, currency)}</span>
            </div>
            <div className="between">
              <label htmlFor="i-disc" className="muted">
                Discount %
              </label>
              <input
                id="i-disc"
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
            <div className="between">
              <label htmlFor="i-vat" className="muted">
                VAT %
              </label>
              <input
                id="i-vat"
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
            <div className="between" style={{ borderTop: '1px solid var(--obsidian)', paddingTop: 10 }}>
              <strong>Total</strong>
              <strong className="num" style={{ fontSize: 18 }}>
                {money(t.total, currency)}
              </strong>
            </div>
            {currency !== 'NGN' && (
              <p className="small muted">
                The exchange rate is fixed on the issue date and shown on the invoice.
              </p>
            )}
            <button
              className="btn primary block mt8"
              disabled={busy || !f.clientId || !toApiLines(lines).length}
              onClick={() => save(true)}
            >
              Save &amp; issue
            </button>
            <button
              className="btn block"
              disabled={busy || !f.clientId || !toApiLines(lines).length}
              onClick={() => save(false)}
            >
              Save draft
            </button>
          </div>
        </aside>
      </div>
    </Page>
  );
}

export default function NewInvoicePage() {
  return (
    // The page, waiting for the address bar.
    <Suspense fallback={null}>
      <NewInvoice />
    </Suspense>
  );
}
