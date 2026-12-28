'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, use, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { dateTime, money, n } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { PortalShell, StateCard } from '@/components/Portal';

/* eslint-disable @typescript-eslint/no-explicit-any */
// How many times to check.
const MAX_TRIES = 15; // 15 × 4 s ≈ 1 minute

// The page a customer lands on after paying.
function Complete({ token }: { token: string }) {
  const sp = useSearchParams();
  // Bachs returns here with ?checkout_id=…; older links may carry ?reference=….
  // What Bachs sends back.
  const checkoutId = sp.get('checkout_id');
  const reference = (sp.get('reference') ?? '').split('?')[0] || null;
  const lookup = reference ?? checkoutId;
  // The result.
  const [r, setR] = useState<any>(null);
  // Checks made so far.
  const [tries, setTries] = useState(0);
  // Billing email for help.
  const [email, setEmail] = useState<string | undefined>();
  // The next check.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Get the billing email.
  useEffect(() => {
    api<any>(`/public/pay/${encodeURIComponent(token)}`, { noRedirect: true })
      .then((v) => setEmail(v.billingEmail))
      .catch(() => undefined);
  }, [token]);
  // Ask about the payment until it settles.
  useEffect(() => {
    if (!lookup) return;
    let cancelled = false;
    // check: ask once, then again in 4 seconds while pending.
    const check = async (i: number) => {
      try {
        const res = await api<any>(
          `/public/pay/${encodeURIComponent(token)}/verify?${reference ? `reference=${encodeURIComponent(reference)}` : `checkout_id=${encodeURIComponent(checkoutId!)}`}`,
          { noRedirect: true },
        );
        if (cancelled) return;
        setR(res);
        setTries(i + 1);
        if (res.status === 'pending' && i + 1 < MAX_TRIES)
          timer.current = setTimeout(() => check(i + 1), 4000);
      } catch (e) {
        if (!cancelled) setR({ status: 'error', reason: (e as Error).message });
      }
    };
    check(0);
    // Stop checking when leaving.
    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [token, reference, checkoutId, lookup]);

  // Link back to the invoice.
  const back = (
    <Link className="btn" href={`/pay/${token}`}>
      Back to the invoice
    </Link>
  );
  let body;
  // No reference to check.
  if (!lookup)
    body = (
      <StateCard icon="alert" tone="warn" title="We could not find your payment reference">
        If you completed a payment, it will still be recorded. {back}
      </StateCard>
    );
  // Still checking.
  else if (!r || (r.status === 'pending' && tries < MAX_TRIES))
    body = (
      <StateCard icon="card" title="Confirming your payment…">
        This usually takes a few seconds. Please keep this page open.
        <div className="mt16 small mono">{reference ?? checkoutId}</div>
        <div className="bar mt16" aria-hidden style={{ height: 4 }}>
          <span style={{ width: `${Math.min(100, (tries / MAX_TRIES) * 100)}%` }} />
        </div>
      </StateCard>
    );
  // Paid: show the receipt.
  else if (r.status === 'success') {
    const rc = r.receipt;
    body = (
      <StateCard icon="check" tone="ok" title="Payment received">
        Thank you. {money(rc.amount, rc.currency)} was paid towards {rc.invoiceNumber}.
        <dl className="kv mt16" style={{ textAlign: 'left' }}>
          <dt>Receipt</dt>
          <dd className="mono">{rc.receiptNumber}</dd>
          <dt>Paid</dt>
          <dd>{dateTime(rc.paidAt)}</dd>
          <dt>Method</dt>
          <dd>
            {rc.method === 'CARD'
              ? `Card${rc.last4 ? ` ending ${rc.last4}` : ''}`
              : rc.method === 'OTHER'
                ? 'Online payment'
                : 'Bank transfer'}
          </dd>
          <dt>Reference</dt>
          <dd className="mono small">{rc.reference}</dd>
          {n(rc.remainingBalance) > 0 && (
            <>
              <dt>Remaining</dt>
              <dd>{money(rc.remainingBalance, rc.currency)}</dd>
            </>
          )}
        </dl>
        {/* Download it. */}
        <div className="row mt16" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
          <a
            className="btn primary"
            href={`/api/public/pay/${token}/receipts/${rc.id}`}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="download" />
            Download receipt
          </a>
          {n(rc.remainingBalance) > 0 && back}
        </div>
      </StateCard>
    );
    // Money arrived, being checked.
  } else if (r.status === 'review')
    body = (
      <StateCard icon="alert" tone="info" title="Payment received, being checked">
        Your payment arrived and our finance team is confirming it. You do not need to pay again. We will send
        a receipt once it is confirmed.
      </StateCard>
    );
  // It failed.
  else if (r.status === 'failed' || r.status === 'error')
    body = (
      <StateCard icon="x" tone="bad" title="The payment did not go through">
        {r.reason ?? 'The payment was not completed.'} No money was taken for this attempt.
        <div className="mt16">{back}</div>
      </StateCard>
    );
  // Gave up waiting.
  else
    body = (
      <StateCard icon="alert" tone="warn" title="Still waiting for confirmation">
        We have not heard back from the bank yet. If money left your account, it will be matched to your
        invoice and you will get a receipt. Please do not pay again.
        <div className="mt16 row" style={{ justifyContent: 'center' }}>
          <button className="btn" onClick={() => window.location.reload()}>
            Check again
          </button>
          {back}
        </div>
      </StateCard>
    );
  return <PortalShell billingEmail={email}>{body}</PortalShell>;
}

// The route: reads the token from the address.
export default function CompletePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return (
    <Suspense fallback={null}>
      <Complete token={token} />
    </Suspense>
  );
}
