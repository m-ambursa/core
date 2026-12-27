'use client';
import Link from 'next/link';
import { ApiKeys } from '@/components/ApiKeys';
import { useEffect, useState } from 'react';
import { patch, post, put } from '@/lib/api';
import { date, money, n } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFinance, isFounder } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Card, Chip, ErrorBox, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'org' | 'policy' | 'payments' | 'fx' | 'hardware' | 'numbering';
const ORG_FIELDS: [string, string][] = [
  ['name', 'Trading name'],
  ['legalName', 'Legal name'],
  ['address', 'Address'],
  ['city', 'City'],
  ['country', 'Country'],
  ['email', 'Billing email'],
  ['phone', 'Phone'],
  ['website', 'Website'],
  ['rcNumber', 'RC number'],
  ['tin', 'TIN'],
];

export default function SettingsPage() {
  const { user } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('org');
  const { data, error, loading, reload } = useApi<any>('/settings');
  const [org, setOrg] = useState<any>(null);
  const [policy, setPolicy] = useState<any>(null);
  const [bank, setBank] = useState<any>(null);
  const [fx, setFx] = useState({ currency: 'USD', rate: '', date: '' });
  const [busy, setBusy] = useState(false);
  const founder = isFounder(user.role);
  useEffect(() => {
    if (data) {
      setOrg(data.org);
      setPolicy(data.policy);
      setBank(data.bank);
    }
  }, [data]);
  const save = async (key: 'org' | 'policy' | 'bank', value: any) => {
    setBusy(true);
    try {
      await put('/settings', { key, value });
      toast('Settings saved.');
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
    setBusy(false);
  };
  if (error)
    return (
      <Page title="Settings">
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  const ro = !founder;
  return (
    <Page
      title="Settings"
      sub={
        founder
          ? 'Organisation details, policies and integrations'
          : 'Read only. Only the Founder can change settings.'
      }
      eyebrow="04 — Admin"
      actions={
        <Link className="btn" href="/settings/account">
          <Icon name="lock" />
          Account & security
        </Link>
      }
    >
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'org', label: 'Organisation' },
          { value: 'policy', label: 'Policies' },
          { value: 'payments', label: 'Payments' },
          { value: 'fx', label: 'Exchange rates' },
          { value: 'hardware', label: 'Hardware' },
          { value: 'numbering', label: 'Numbering' },
        ]}
      />
      {loading || !org ? (
        <div className="card">
          <Skeleton rows={6} cols={2} />
        </div>
      ) : (
        <>
          {tab === 'org' && (
            <div className="grid g2" style={{ alignItems: 'start' }}>
              <Card
                title="Organisation"
                sub="Shown on invoices, quotations, receipts and the payment page. Replace the [PLACEHOLDERS] before going live."
              >
                <div className="form-grid">
                  {ORG_FIELDS.map(([k, l]) => (
                    <div key={k} className={`field ${k === 'address' || k === 'legalName' ? 'full' : ''}`}>
                      <label htmlFor={`o-${k}`}>{l}</label>
                      <input
                        id={`o-${k}`}
                        className="input"
                        readOnly={ro}
                        value={org[k] ?? ''}
                        onChange={(e) => setOrg({ ...org, [k]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
                {founder && (
                  <div className="mt16">
                    <button className="btn primary" disabled={busy} onClick={() => save('org', org)}>
                      Save organisation
                    </button>
                  </div>
                )}
              </Card>
              <Card
                title="Bank details for transfers"
                sub="Printed on invoices and shown on the payment page for bank transfer."
              >
                <div className="stack">
                  {(['NGN', 'USD', 'GBP'] as const).map((c) => (
                    <div key={c}>
                      <div className="label">{c}</div>
                      <div className="form-grid">
                        {['bankName', 'accountName', 'accountNumber', ...(c !== 'NGN' ? ['swift'] : [])].map(
                          (k) => (
                            <div key={k} className="field">
                              <label htmlFor={`b-${c}-${k}`}>
                                {
                                  {
                                    bankName: 'Bank',
                                    accountName: 'Account name',
                                    accountNumber: 'Account number',
                                    swift: 'SWIFT',
                                  }[k]
                                }
                              </label>
                              <input
                                id={`b-${c}-${k}`}
                                className="input mono"
                                readOnly={ro}
                                value={bank?.[c]?.[k] ?? ''}
                                onChange={(e) =>
                                  setBank({ ...bank, [c]: { ...bank[c], [k]: e.target.value } })
                                }
                              />
                            </div>
                          ),
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {founder && (
                  <div className="mt16">
                    <button className="btn primary" disabled={busy} onClick={() => save('bank', bank)}>
                      Save bank details
                    </button>
                  </div>
                )}
              </Card>
            </div>
          )}
          {tab === 'policy' && (
            <Card
              title="Policies"
              sub="Changes apply to new documents and requests. Existing records keep the values they were created with."
            >
              <div className="form-grid" style={{ maxWidth: 640 }}>
                {[
                  [
                    'vatRate',
                    'VAT rate (%)',
                    'Applied to new quotations and invoices for VAT-registered clients',
                  ],
                  [
                    'expenseApprovalThreshold',
                    'Founder approval above (₦)',
                    'Expenses above this need the Founder; below, Finance Admin can approve',
                  ],
                  [
                    'discountApprovalPercent',
                    'Discount approval above (%)',
                    'Quotations with a larger discount cannot be sent until the Founder approves',
                  ],
                  [
                    'defaultPaymentTermsDays',
                    'Default payment terms (days)',
                    'Due date offset for new invoices',
                  ],
                ].map(([k, l, h]) => (
                  <div key={k} className="field">
                    <label htmlFor={`p-${k}`}>{l}</label>
                    <input
                      id={`p-${k}`}
                      className="input num"
                      inputMode="decimal"
                      readOnly={ro}
                      value={policy[k] ?? ''}
                      onChange={(e) => setPolicy({ ...policy, [k]: e.target.value })}
                    />
                    <span className="hint">{h}</span>
                  </div>
                ))}
                <label className="check full">
                  <input
                    type="checkbox"
                    disabled={ro}
                    checked={!!policy.requireTotpForManagement}
                    onChange={(e) => setPolicy({ ...policy, requireTotpForManagement: e.target.checked })}
                  />
                  Require two-factor sign-in for everyone except Staff (management and hardware roles)
                </label>
              </div>
              {founder && (
                <div className="mt16">
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() =>
                      save('policy', {
                        ...policy,
                        vatRate: n(policy.vatRate),
                        expenseApprovalThreshold: n(policy.expenseApprovalThreshold),
                        discountApprovalPercent: n(policy.discountApprovalPercent),
                        defaultPaymentTermsDays: n(policy.defaultPaymentTermsDays),
                      })
                    }
                  >
                    Save policies
                  </button>
                </div>
              )}
            </Card>
          )}
          {tab === 'hardware' && (
            <div className="stack">
              <HardwareSettings founder={founder} />
              {founder && <ApiKeys />}
            </div>
          )}
          {tab === 'payments' && (
            <div className="grid g2" style={{ alignItems: 'start' }}>
              <Card
                title="Bachs"
                actions={
                  data.bachs.configured ? (
                    <Chip tone={data.bachs.mode === 'live' ? 'ok' : 'info'}>
                      {data.bachs.mode === 'live' ? 'Live' : 'Sandbox'}
                    </Chip>
                  ) : (
                    <Chip tone="warn">Not connected</Chip>
                  )
                }
              >
                <dl className="kv">
                  <dt>Status</dt>
                  <dd>
                    {data.bachs.configured
                      ? `Connected with a ${data.bachs.mode} key`
                      : 'Add BACHS_SECRET_KEY to the API environment.'}
                  </dd>
                  <dt>Secret key</dt>
                  <dd className="mono small">{data.bachs.keyPrefix ?? '—'}</dd>
                  <dt>Webhook URL</dt>
                  <dd className="mono small" style={{ wordBreak: 'break-all' }}>
                    {'<your API URL>'}/webhooks/bachs
                  </dd>
                  <dt>Signing secret</dt>
                  <dd>
                    {data.bachs.webhookSecretSet ? (
                      <Chip tone="ok">Set</Chip>
                    ) : (
                      <Chip tone="bad">Missing — webhooks are refused</Chip>
                    )}
                  </dd>
                  <dt>Payment page</dt>
                  <dd className="mono small">{data.payPortalUrl}</dd>
                </dl>
                <p className="small muted mt12">
                  In the Bachs Developer Portal, add the webhook URL under Webhooks and subscribe to
                  collection.succeeded, collection.failed and checkout.expired. Copy its signing secret into
                  BACHS_WEBHOOK_SECRET. Payments are only marked paid after a signed webhook or a server-side
                  check, never from the browser redirect.
                </p>
              </Card>
              <Card title="Flutterwave" actions={<Chip>Coming soon</Chip>}>
                <p className="muted">
                  A second gateway for card and bank transfer collections. Not available yet.
                </p>
              </Card>
            </div>
          )}
          {tab === 'fx' && (
            <div className="grid g2" style={{ alignItems: 'start' }}>
              <Card
                title="Latest rates"
                sub="Naira per unit. Invoices lock the rate on the day they are issued."
              >
                <table className="t compact">
                  <thead>
                    <tr>
                      <th>Currency</th>
                      <th>Date</th>
                      <th className="num">Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.fxRates ?? []).map((r: any) => (
                      <tr key={r.currency}>
                        <td className="mono">{r.currency}</td>
                        <td>{date(r.date)}</td>
                        <td className="num">{money(r.rate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              {isFinance(user.role) && (
                <Card title="Set a rate">
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="fx-c">Currency</label>
                      <select
                        id="fx-c"
                        className="input"
                        value={fx.currency}
                        onChange={(e) => setFx({ ...fx, currency: e.target.value })}
                      >
                        {['USD', 'GBP', 'EUR'].map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="fx-r">₦ per 1 {fx.currency}</label>
                      <input
                        id="fx-r"
                        className="input num"
                        inputMode="decimal"
                        value={fx.rate}
                        onChange={(e) => setFx({ ...fx, rate: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="fx-d">Effective date</label>
                      <input
                        id="fx-d"
                        type="date"
                        className="input"
                        value={fx.date}
                        onChange={(e) => setFx({ ...fx, date: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="mt16">
                    <button
                      className="btn primary"
                      disabled={busy || !(n(fx.rate) > 0)}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await post('/settings/fx-rates', {
                            currency: fx.currency,
                            rate: n(fx.rate),
                            date: fx.date || undefined,
                          });
                          toast(`${fx.currency} rate saved.`);
                          setFx({ ...fx, rate: '' });
                          reload();
                        } catch (e) {
                          toast((e as Error).message, 'bad');
                        }
                        setBusy(false);
                      }}
                    >
                      Save rate
                    </button>
                  </div>
                  <p className="small muted mt12">Automatic daily rates are coming soon.</p>
                </Card>
              )}
            </div>
          )}
          {tab === 'numbering' && (
            <Card
              title="Document numbering"
              sub="Numbers are issued in sequence inside the same database transaction as the document, so there are no gaps or duplicates."
            >
              <table className="t compact" style={{ maxWidth: 520 }}>
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Next number</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(data.nextNumbers ?? {}).map(([k, v]) => (
                    <tr key={k}>
                      <td>
                        {{
                          INV: 'Invoice',
                          QT: 'Quotation',
                          RCT: 'Receipt',
                          JE: 'Journal entry',
                          EXP: 'Expense',
                          TXN: 'Transaction',
                          CL: 'Client',
                          PRJ: 'Project',
                        }[k] ?? k}
                      </td>
                      <td className="mono">{String(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </Page>
  );
}

function HardwareSettings({ founder }: { founder: boolean }) {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>('/hardware/settings');
  const [f, setF] = useState<{ minMarginPercent: string; staleQuoteDays: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const v =
    f ??
    (data
      ? { minMarginPercent: String(data.minMarginPercent), staleQuoteDays: String(data.staleQuoteDays) }
      : null);
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading || !v)
    return (
      <Card>
        <Skeleton rows={2} />
      </Card>
    );
  const save = async () => {
    setBusy(true);
    try {
      await patch('/hardware/settings', {
        minMarginPercent: Number(v.minMarginPercent),
        staleQuoteDays: Number(v.staleQuoteDays),
      });
      toast('Hardware settings saved.');
      setF(null);
      reload();
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Card title="Hardware pricing" sub="Used when selling prices are set and when suppliers are compared.">
      <div className="form-grid" style={{ maxWidth: 640 }}>
        <div className="field">
          <label htmlFor="h-min">Minimum margin (%)</label>
          <input
            id="h-min"
            className="input num"
            inputMode="decimal"
            readOnly={!founder}
            value={v.minMarginPercent}
            onChange={(e) => setF({ ...v, minMarginPercent: e.target.value })}
          />
          <span className="hint">A selling price below this margin needs a written reason</span>
        </div>
        <div className="field">
          <label htmlFor="h-stale">Supplier prices go stale after (days)</label>
          <input
            id="h-stale"
            className="input num"
            inputMode="numeric"
            readOnly={!founder}
            value={v.staleQuoteDays}
            onChange={(e) => setF({ ...v, staleQuoteDays: e.target.value })}
          />
          <span className="hint">Older prices are flagged in the supplier comparison</span>
        </div>
      </div>
      {founder && (
        <div className="mt16">
          <button className="btn primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save hardware settings'}
          </button>
        </div>
      )}
    </Card>
  );
}
