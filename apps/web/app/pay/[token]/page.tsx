'use client';
import { use, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { date, money, n } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { PortalShell, StateCard } from '@/components/Portal';
import { Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Method = 'CARD' | 'VIRTUAL_ACCOUNT' | 'BANK_TRANSFER';
const pub = <T,>(path: string, body?: unknown) =>
  api<T>(`/public/pay${path}`, { method: body === undefined ? 'GET' : 'POST', body, noRedirect: true });

function Copy({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy-row">
      <div>
        <div className="small muted">{label}</div>
        <div className="mono strong" style={{ fontSize: 16 }}>
          {value}
        </div>
      </div>
      <button
        className="btn sm"
        style={{ height: 44 }}
        onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        <Icon name={done ? 'check' : 'copy'} size={14} />
        {done ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export default function PayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [v, setV] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [method, setMethod] = useState<Method>('CARD');
  const [mode, setMode] = useState<'full' | 'part'>('full');
  const [part, setPart] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [va, setVa] = useState<any>(null);
  const [notice, setNotice] = useState({ payerName: '', reference: '' });
  const [noticeDone, setNoticeDone] = useState<string | null>(null);

  useEffect(() => {
    pub<any>(`/${encodeURIComponent(token)}`)
      .then((d) => {
        setV(d);
        if (d.state === 'payable') {
          const ms: Method[] = d.methods.filter(
            (m: Method) =>
              (m !== 'CARD' || d.cardAvailable) && (m !== 'VIRTUAL_ACCOUNT' || d.virtualAccountAvailable),
          );
          setMethod(ms[0] ?? 'BANK_TRANSFER');
          setEmail(d.prefillEmail ?? '');
        }
      })
      .catch((e) => setErr(e.message));
  }, [token]);

  if (err)
    return (
      <PortalShell>
        <StateCard icon="alert" title="This payment link is not valid" tone="bad">
          Check that you copied the whole link, or ask NexCove for a new one.
        </StateCard>
      </PortalShell>
    );
  if (!v)
    return (
      <PortalShell>
        <div className="card" style={{ maxWidth: 720, margin: '0 auto' }}>
          <Skeleton rows={6} cols={2} />
        </div>
      </PortalShell>
    );
  // A deposit is paid against an order, before there is an invoice.
  const noun = v.orderId ? 'order' : 'invoice';
  const Noun = v.orderId ? 'Order' : 'Invoice';
  const shell = (c: React.ReactNode) => (
    <PortalShell billingEmail={v.billingEmail} invoiceNumber={v.invoiceNumber}>
      {c}
    </PortalShell>
  );
  if (v.state === 'void')
    return shell(
      <StateCard icon="x" title={`This ${noun} has been cancelled`}>
        {v.invoiceNumber} was voided and no payment is due. If you think this is a mistake, contact{' '}
        {v.billingEmail}.
      </StateCard>,
    );
  if (v.state === 'paid')
    return shell(
      <StateCard icon="check" tone="ok" title={`This ${noun} is paid`}>
        Thank you, {v.clientName}. {v.invoiceNumber} is settled in full.
        {v.receipt && (
          <div className="mt16">
            <a
              className="btn"
              href={`/api/public/pay/${token}/receipts/${v.receipt.id}`}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="download" />
              Download receipt {v.receipt.receiptNumber}
            </a>
          </div>
        )}
      </StateCard>,
    );
  if (v.state === 'expired')
    return shell(
      <StateCard icon="alert" tone="warn" title="This payment link has expired">
        Ask NexCove for a new link to pay {v.invoiceNumber}: {v.billingEmail}.
      </StateCard>,
    );
  if (v.state === 'inactive')
    return shell(
      <StateCard icon="lock" title="This payment link is no longer active">
        It may have been replaced by a newer link. Contact {v.billingEmail} for the current one.
      </StateCard>,
    );

  const ccy = v.currency;
  const min = n(v.minPartAmount);
  const amount = mode === 'part' ? n(part) : n(v.amountDue);
  const partErr =
    mode === 'part' && part
      ? amount > n(v.balance)
        ? `The most you can pay is ${money(v.balance, ccy)}.`
        : min && amount < min
          ? `The minimum part payment is ${money(min, ccy)}.`
          : null
      : null;
  const methods: Method[] = v.methods.filter(
    (m: Method) =>
      (m !== 'CARD' || v.cardAvailable) && (m !== 'VIRTUAL_ACCOUNT' || v.virtualAccountAvailable),
  );

  const payCard = async () => {
    setActionErr(null);
    if (mode === 'part' && (!amount || partErr))
      return setActionErr(partErr ?? 'Enter the amount you want to pay.');
    if (!v.prefillEmail && !/^\S+@\S+\.\S+$/.test(email))
      return setActionErr('Enter the email address the receipt should go to.');
    setBusy(true);
    try {
      const r = await pub<any>(`/${token}/card`, {
        amount: mode === 'part' ? amount : undefined,
        email: v.prefillEmail ? undefined : email,
      });
      window.location.assign(r.checkoutUrl ?? r.authorizationUrl);
    } catch (e) {
      setActionErr((e as Error).message);
      setBusy(false);
    }
  };
  const getVa = async () => {
    setActionErr(null);
    setBusy(true);
    try {
      setVa(await pub<any>(`/${token}/virtual-account`, {}));
    } catch (e) {
      setActionErr((e as Error).message);
    }
    setBusy(false);
  };
  const sendNotice = async () => {
    setActionErr(null);
    setBusy(true);
    try {
      const r = await pub<any>(`/${token}/transfer-notice`, {
        payerName: notice.payerName || undefined,
        reference: notice.reference || undefined,
        amount: amount || undefined,
      });
      setNoticeDone(r.message);
    } catch (e) {
      setActionErr((e as Error).message);
    }
    setBusy(false);
  };

  return shell(
    <div className="portal-grid">
      <section className="card" style={{ padding: 24 }}>
        <div className="eyebrow">{Noun} {v.invoiceNumber}</div>
        <h1 style={{ fontSize: 22, margin: '6px 0 2px' }}>{v.clientName}</h1>
        <div className="muted small">
          {v.projectName ? `${v.projectName} · ` : ''}Issued {date(v.issueDate)} · due {date(v.dueDate)}
          {v.daysLeft < 0 ? (
            <span className="neg"> · {Math.abs(v.daysLeft)} days overdue</span>
          ) : v.daysLeft <= 7 ? (
            ` · ${v.daysLeft} days left`
          ) : (
            ''
          )}
        </div>
        <table className="t compact mt16">
          <tbody>
            {v.lines.map((l: any, i: number) => (
              <tr key={i}>
                <td>
                  {l.description}
                  {n(l.quantity) !== 1 && <span className="muted"> × {n(l.quantity)}</span>}
                </td>
                <td className="num">{money(l.amount, ccy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="totals">
          <div className="r">
            <span className="muted">Subtotal</span>
            <span>{money(v.subtotal, ccy)}</span>
          </div>
          {n(v.discountAmount) > 0 && (
            <div className="r">
              <span className="muted">Discount</span>
              <span>{money(-n(v.discountAmount), ccy)}</span>
            </div>
          )}
          <div className="r">
            <span className="muted">VAT {n(v.vatRate)}%</span>
            <span>{money(v.vatAmount, ccy)}</span>
          </div>
          <div className="r strong">
            <span>Total</span>
            <span>{money(v.total, ccy)}</span>
          </div>
          {n(v.amountPaid) > 0 && (
            <div className="r">
              <span className="muted">Already paid</span>
              <span>{money(-n(v.amountPaid), ccy)}</span>
            </div>
          )}
          <div className="r strong" style={{ fontSize: 18 }}>
            <span>Balance due</span>
            <span>{money(v.balance, ccy)}</span>
          </div>
        </div>
        <a
          className="btn mt16"
          style={{ width: '100%' }}
          href={`#`}
          onClick={(e) => {
            e.preventDefault();
            window.print();
          }}
        >
          <Icon name="download" />
          Print this {noun}
        </a>
      </section>
      <section className="card" style={{ padding: 24 }}>
        {v.state === 'review' && (
          <div className="alert info" style={{ marginBottom: 16 }}>
            We have a transfer for this {noun} waiting to be confirmed by our finance team. You do not need
            to pay again unless asked.
          </div>
        )}
        <h2 style={{ fontSize: 17, margin: '0 0 12px' }}>How would you like to pay?</h2>
        {v.allowPartial && (
          <div style={{ marginBottom: 16 }}>
            <label className="radio-card" data-on={mode === 'full'}>
              <input type="radio" name="amt" checked={mode === 'full'} onChange={() => setMode('full')} />
              <div>
                <div className="strong">Pay {money(v.amountDue, ccy)}</div>
                <div className="small muted">The amount due now</div>
              </div>
            </label>
            <label className="radio-card" data-on={mode === 'part'}>
              <input type="radio" name="amt" checked={mode === 'part'} onChange={() => setMode('part')} />
              <div style={{ flex: 1 }}>
                <div className="strong">Pay part of the balance</div>
                <div className="small muted">
                  {min ? `Minimum ${money(min, ccy)}` : 'Any amount up to the balance'}
                </div>
                {mode === 'part' && (
                  <input
                    className="input num mt8"
                    inputMode="decimal"
                    aria-label="Amount to pay"
                    placeholder="0.00"
                    value={part}
                    onChange={(e) => setPart(e.target.value)}
                  />
                )}
                {partErr && <div className="small neg mt8">{partErr}</div>}
              </div>
            </label>
          </div>
        )}
        <div role="radiogroup" aria-label="Payment method">
          {methods.map((m) => (
            <label key={m} className="radio-card" data-on={method === m}>
              <input
                type="radio"
                name="method"
                checked={method === m}
                onChange={() => {
                  setMethod(m);
                  setActionErr(null);
                }}
              />
              <div>
                <div className="strong row">
                  <Icon name={m === 'CARD' ? 'card' : 'bank'} size={16} />
                  {m === 'CARD'
                    ? 'Pay online'
                    : m === 'VIRTUAL_ACCOUNT'
                      ? 'Transfer to our collection account'
                      : 'Bank transfer'}
                </div>
                <div className="small muted">
                  {m === 'CARD'
                    ? 'Card, bank transfer or OPay through Bachs. Confirmed automatically.'
                    : m === 'VIRTUAL_ACCOUNT'
                      ? `Put the ${noun} number in the narration. Confirmed automatically.`
                      : 'Pay into our account and tell us the reference.'}
                </div>
              </div>
            </label>
          ))}
          {v.methods.includes('CARD') && !v.cardAvailable && ccy === 'NGN' && (
            <p className="small muted mt8">
              Online payment is temporarily unavailable. Please use bank transfer.
            </p>
          )}
        </div>
        <div className="mt16">
          {actionErr && (
            <div className="alert bad" style={{ marginBottom: 12 }}>
              {actionErr}
            </div>
          )}
          {method === 'CARD' && (
            <div className="stack">
              {!v.prefillEmail && (
                <div className="field">
                  <label htmlFor="pay-e">Email for your receipt</label>
                  <input
                    id="pay-e"
                    type="email"
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              )}
              <button className="btn primary" style={{ width: '100%' }} disabled={busy} onClick={payCard}>
                <Icon name="lock" />
                {busy ? 'Opening secure checkout…' : `Pay ${money(amount || v.amountDue, ccy)}`}
              </button>
              <p className="small muted">
                You will be taken to Bachs&apos; secure checkout and brought back here afterwards.
              </p>
            </div>
          )}
          {method === 'VIRTUAL_ACCOUNT' &&
            (va || v.virtualAccount ? (
              <div>
                <Copy label="Account number" value={(va ?? v.virtualAccount).accountNumber} />
                <Copy label="Bank" value={(va ?? v.virtualAccount).bankName} />
                <Copy label="Account name" value={(va ?? v.virtualAccount).accountName} />
                <Copy label="Narration" value={(va ?? v.virtualAccount).narration ?? v.invoiceNumber} />
                <Copy label="Amount" value={money(amount || v.amountDue, ccy)} />
                <p className="small muted mt8">
                  Put <strong>{(va ?? v.virtualAccount).narration ?? v.invoiceNumber}</strong> in your
                  transfer narration so we can match it to this {noun} automatically. Without it, our finance
                  team will match it by hand.
                </p>
              </div>
            ) : (
              <button className="btn primary" style={{ width: '100%' }} disabled={busy} onClick={getVa}>
                {busy ? 'Loading account details…' : 'Show account details'}
              </button>
            ))}
          {method === 'BANK_TRANSFER' && (
            <div>
              <Copy label="Bank" value={v.bankTransfer.bankName} />
              <Copy label="Account name" value={v.bankTransfer.accountName} />
              <Copy label="Account number" value={v.bankTransfer.accountNumber} />
              {v.bankTransfer.swift && <Copy label="SWIFT" value={v.bankTransfer.swift} />}
              <Copy label="Narration / reference" value={v.bankTransfer.narration} />
              <Copy label="Amount" value={money(amount || v.amountDue, ccy)} />
              {noticeDone ? (
                <div className="alert ok mt16">{noticeDone}</div>
              ) : (
                <div className="stack mt16">
                  <div className="strong small">Already sent it? Let us know</div>
                  <div className="field">
                    <label htmlFor="n-p">Name on the paying account</label>
                    <input
                      id="n-p"
                      className="input"
                      value={notice.payerName}
                      onChange={(e) => setNotice({ ...notice, payerName: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="n-r">Bank reference (optional)</label>
                    <input
                      id="n-r"
                      className="input mono"
                      value={notice.reference}
                      onChange={(e) => setNotice({ ...notice, reference: e.target.value })}
                    />
                  </div>
                  <button className="btn" disabled={busy} onClick={sendNotice}>
                    I have made the transfer
                  </button>
                  <p className="small muted">
                    This does not mark the {noun} paid. Our finance team confirms once the money arrives.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
        <p className="small muted mt16">Link valid until {date(v.expiresAt)}.</p>
      </section>
    </div>,
  );
}
