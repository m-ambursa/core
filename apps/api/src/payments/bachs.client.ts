import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { bachsBaseUrl, bachsMode, config } from '../config';

/**
 * A Bachs collection in the shape the ledger books it. Built from a `collection.*` webhook
 * or from a checkout session read back from the API, so both paths book identically.
 * Bachs sends money as decimal strings in major units (naira), never kobo.
 */
export interface Collection {
  /** Our reference: the checkout `reference` we sent, or `va:<charge id>` for a virtual-account deposit. */
  // Our reference for the payment.
  reference: string;
  // Bachs checkout session id.
  checkoutId: string | null;
  // Bachs charge id.
  chargeId: string | null;
  // Where the payment ended up.
  outcome: 'succeeded' | 'failed' | 'pending';
  /** Bachs' own state, e.g. SUCCEEDED, OVERPAID, FAILED, EXPIRED, processing. */
  providerStatus: string;
  // Amount in naira, as text.
  amount: string;
  // Currency code.
  currency: string;
  /** Processing fee we bear, in `currency`. Zero when the customer bore it. */
  fee: string;
  /** NGN_CARD, NGN_BANK_TRANSFER, NGN_OPAY, VIRTUAL_ACCOUNT … */
  // How the customer paid.
  paymentMethod: string | null;
  // When they paid.
  paidAt: string | null;
  // Why it failed, if it did.
  reason: string | null;
  // Customer's email.
  customerEmail: string | null;
  // Customer's name.
  customerName: string | null;
  // Card type and last four digits.
  card: { brand: string | null; last4: string | null } | null;
  // Sender details for a bank transfer.
  transfer: {
    senderName: string | null;
    senderBank: string | null;
    senderAccount: string | null;
    narration: string | null;
    virtualAccountId: string | null;
    virtualAccountType: string | null;
  } | null;
  // Extra values we attached when creating the checkout.
  metadata: Record<string, unknown>;
}

// Our permanent collection account at Bachs.
export interface BachsVirtualAccount {
  id: string;
  account_number: string;
  account_name: string;
  bank_name: string;
  status: string;
}

// A loosely typed object, for data from Bachs.
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// Bachs states that mean money arrived.
const SUCCESS = new Set(['succeeded', 'accepted', 'overpaid']);
// Bachs states that mean it will not.
const FAILED = new Set(['failed', 'expired', 'cancelled']);

// str: a value as text, or null when empty.
function str(v: unknown): string | null {
  // Treat missing and empty the same.
  return v === null || v === undefined || v === '' ? null : String(v);
}

/** Fee the merchant bears, from the fields Bachs sends on a charge or a webhook. */
// merchantFee: the fee we pay on a charge.
function merchantFee(d: Obj): string {
  // Who bears the fee.
  const bearer = d.fee_bearer ?? (d.merchant_bears_cost === false ? 'customer' : 'merchant');
  // If the customer paid it, it costs us nothing.
  if (bearer === 'customer') return '0';
  // Read the fee field, in either of its two places.
  const fee = d.processing_fee ?? d.fees?.amount ?? null;
  // Use it when present.
  if (fee !== null && fee !== undefined) return String(fee);
  // Otherwise, if both amounts are in one currency...
  if (d.settlement_amount && d.settlement_currency && d.settlement_currency === d.currency) {
    // ...the fee is what was held back from settlement.
    const diff = Number(d.amount) - Number(d.settlement_amount);
    return diff > 0 ? diff.toFixed(2) : '0';
  }
  // No fee information.
  return '0';
}

// details: pull out the card or transfer information.
function details(d: Obj): Pick<Collection, 'card' | 'transfer'> {
  // The payment method block.
  const pmd = (d.payment_method_details ?? null) as Obj | null;
  // Card brand and last digits.
  const card = pmd?.card ? { brand: str(pmd.card.brand), last4: str(pmd.card.last4) } : null;
  // Bank transfer block.
  const bt = pmd?.bank_transfer as Obj | undefined;
  // Sender details, if it was a transfer.
  const transfer = bt
    ? {
        senderName: str(bt.sender_name),
        senderBank: str(bt.sender_bank),
        senderAccount: str(bt.sender_account_number),
        narration: str(bt.narration),
        virtualAccountId: str(bt.virtual_account?.id),
        virtualAccountType: str(bt.virtual_account?.type),
      }
    : null;
  return { card, transfer };
}

/** A fixed (permanent) virtual-account deposit has no checkout behind it. */
// isFixedDeposit: money sent straight to our permanent account.
function isFixedDeposit(d: Obj, t: Collection['transfer']): boolean {
  // No checkout behind it, and not a one-off account.
  return !d.checkout_id && !!t && t.virtualAccountType !== 'one_time';
}

/** Normalise a `collection.succeeded` / `collection.failed` webhook's `data`. */
// collectionFromEvent: turn a webhook into our shape.
export function collectionFromEvent(type: string, d: Obj, createdAt?: string): Collection {
  // Card or transfer details.
  const { card, transfer } = details(d);
  // Bachs' state in lower case.
  const status = String(d.status ?? '').toLowerCase();
  // Direct deposit?
  const fixed = isFixedDeposit(d, transfer);
  // For overpayments use what was actually received.
  const amount =
    status === 'overpaid' && d.received_amount ? String(d.received_amount) : String(d.amount ?? '0');
  // Build the result.
  return {
    // Our reference, or one made from Bachs' ids.
    reference:
      str(d.reference) ??
      (fixed ? `va:${d.charge_id ?? createdAt ?? ''}` : `chk:${d.checkout_id ?? d.charge_id ?? ''}`),
    checkoutId: str(d.checkout_id),
    chargeId: str(d.charge_id),
    // Decide the outcome from the event type and state.
    outcome:
      type === 'collection.succeeded' && (SUCCESS.has(status) || status === '')
        ? 'succeeded'
        : type === 'collection.failed'
          ? 'failed'
          : 'pending',
    providerStatus: String(d.status ?? ''),
    amount,
    currency: String(d.currency ?? 'NGN'),
    fee: merchantFee(d),
    // Name the payment method.
    paymentMethod: fixed
      ? 'VIRTUAL_ACCOUNT'
      : (str(d.payment_method) ?? (card ? 'CARD' : transfer ? 'NGN_BANK_TRANSFER' : null)),
    paidAt: str(d.completed_at) ?? createdAt ?? null,
    reason: str(d.reason),
    customerEmail: str(d.customer?.email),
    customerName: str(d.customer?.name),
    card,
    transfer,
    metadata: (d.metadata && typeof d.metadata === 'object' ? d.metadata : {}) as Record<string, unknown>,
  };
}

/** Normalise a checkout session read with GET /v1/checkout-sessions/{id}. */
// collectionFromSession: the same shape, from a checkout read from the API.
export function collectionFromSession(s: Obj): Collection {
  // The charge inside the session, if any.
  const ch = (s.charge ?? null) as Obj | null;
  // Charge state.
  const chStatus = String(ch?.status ?? '').toLowerCase();
  // Session state.
  const sStatus = String(s.status ?? '').toLowerCase();
  // Succeeded, failed or still pending.
  const outcome: Collection['outcome'] =
    SUCCESS.has(chStatus) || (sStatus === 'completed' && !ch)
      ? 'succeeded'
      : FAILED.has(sStatus) ||
          (chStatus === 'failed' && sStatus !== 'open') ||
          ['expired', 'cancelled'].includes(chStatus)
        ? 'failed'
        : 'pending';
  // Card or transfer details.
  const { card, transfer } = ch ? details(ch) : { card: null, transfer: null };
  // Prefer the amount actually paid.
  const paid =
    ch?.amount_paid && Number(ch.amount_paid) > 0
      ? String(ch.amount_paid)
      : String(ch?.amount ?? s.amount ?? '0');
  // Build the result.
  return {
    reference: str(s.reference) ?? `chk:${s.checkout_id}`,
    checkoutId: str(s.checkout_id),
    chargeId: str(ch?.payment_id),
    outcome,
    providerStatus: ch?.status ?? s.status ?? '',
    amount: paid,
    currency: String(ch?.currency ?? s.currency ?? 'NGN'),
    fee: ch ? merchantFee(ch) : '0',
    paymentMethod: str(ch?.payment_method) ?? str(s.payment_method),
    paidAt: str(ch?.completed_at) ?? str(s.completed_at),
    reason:
      str(ch?.failure_message) ??
      (sStatus === 'expired'
        ? 'The checkout expired before it was paid.'
        : sStatus === 'cancelled'
          ? 'The checkout was cancelled.'
          : null),
    customerEmail: str(s.customer_details?.email ?? s.customer?.email),
    customerName: str(s.customer_details?.name ?? s.customer?.name),
    card,
    transfer,
    metadata: ((ch?.meta && typeof ch.meta === 'object' ? ch.meta : null) ?? s.metadata ?? {}) as Record<
      string,
      unknown
    >,
  };
}

@Injectable()
export class BachsClient {
  // Provider name.
  readonly name = 'bachs';
  // Logger.
  private log = new Logger('Bachs');
  // Cached copy of the collection account.
  private va: { at: number; value: BachsVirtualAccount | null } | null = null;

  // configured: is a Bachs key set up?
  configured() {
    // True when there is one.
    return bachsMode() !== null;
  }

  // call: send one request to Bachs.
  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    // Without a key, say payments are not set up.
    if (!this.configured())
      throw new ServiceUnavailableException('Online payments are not configured yet. Contact billing.');
    let res: Response;
    try {
      // Send the request.
      res = await fetch(`${bachsBaseUrl()}${path}`, {
        method,
        headers: {
          // Our secret key proves who we are.
          Authorization: `Bearer ${config.bachs.secretKey}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          // Stops a repeated request creating a second charge.
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        // The data sent, as JSON.
        body: body ? JSON.stringify(body) : undefined,
        // Give up after 20 seconds.
        signal: AbortSignal.timeout(20_000),
      });
      // Network failure.
    } catch {
      throw new BadGatewayException('We could not reach the payment provider. Try again in a minute.');
    }
    // The reply, if it is JSON.
    let json: Obj | null = null;
    try {
      json = (await res.json()) as Obj;
    } catch {
      /* non-JSON */
    }
    // Bachs refused the request.
    if (!res.ok) {
      // Find its explanation.
      const msg = json?.message ?? json?.error?.message ?? json?.error_code ?? `HTTP ${res.status}`;
      // Log it.
      this.log.warn(`${method} ${path} → ${res.status} ${json?.error_code ?? ''}`);
      // Build an error to show.
      const err = new BadGatewayException(`The payment provider declined the request: ${msg}.`);
      // Keep Bachs' status code for the caller.
      (err as unknown as { status: number }).status = res.status;
      throw err;
    }
    // Return the reply.
    return json as T;
  }

  /** Hosted checkout for a one-off NGN amount. Card, bank transfer and OPay appear as the account allows. */
  // createCheckout: open a Bachs payment page.
  createCheckout(input: {
    amount: string;
    currency: string;
    reference: string;
    email: string;
    name?: string;
    successUrl: string;
    cancelUrl: string;
    metadata: Record<string, string>;
  }) {
    // Call Bachs.
    return this.call<{ checkout_id: string; checkout_url: string; status: string; expires_at: string }>(
      'POST',
      '/v1/checkout-sessions',
      {
        // Amount to charge.
        pricing: { currency: input.currency, amount: input.amount },
        // Who is paying.
        customer: { email: input.email, ...(input.name ? { name: input.name.slice(0, 100) } : {}) },
        // Our reference, returned with the payment.
        reference: input.reference,
        // Where to go after paying.
        success_url: input.successUrl,
        // Where to go if cancelled.
        cancel_url: input.cancelUrl,
        // Our ids, echoed back to us.
        metadata: input.metadata,
        // How long the page stays open, between 5 minutes and a day.
        expires_in_minutes: Math.min(1440, Math.max(5, config.bachs.checkoutMinutes)),
      },
      // Same reference, same checkout.
      `checkout-${input.reference}`,
    );
  }

  // getCheckout: read a checkout's current state.
  getCheckout(checkoutId: string) {
    // Ask Bachs.
    return this.call<Obj>('GET', `/v1/checkout-sessions/${encodeURIComponent(checkoutId)}`);
  }

  /** The account's permanent NGN virtual account, cached for ten minutes. Null when the account has none. */
  // virtualAccount: our account for bank transfers.
  async virtualAccount(): Promise<BachsVirtualAccount | null> {
    // Use the cached copy while fresh.
    if (this.va && Date.now() - this.va.at < 10 * 60_000) return this.va.value;
    try {
      // Ask Bachs.
      const v = await this.call<BachsVirtualAccount>('GET', '/v1/virtual-accounts?currency=NGN');
      // Remember it only if active.
      this.va = { at: Date.now(), value: v?.status === 'active' ? v : null };
    } catch (e) {
      // "Not found" or "forbidden" means we have none.
      if ((e as { status?: number }).status === 404 || (e as { status?: number }).status === 403)
        this.va = { at: Date.now(), value: null };
      // Other errors are passed on.
      else throw e;
    }
    // Return it.
    return this.va.value;
  }
}
