import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { bachsBaseUrl, bachsMode, config } from '../config';

/**
 * A Bachs collection in the shape the ledger books it. Built from a `collection.*` webhook
 * or from a checkout session read back from the API, so both paths book identically.
 * Bachs sends money as decimal strings in major units (naira), never kobo.
 */
export interface Collection {
  /** Our reference: the checkout `reference` we sent, or `va:<charge id>` for a virtual-account deposit. */
  reference: string;
  checkoutId: string | null;
  chargeId: string | null;
  outcome: 'succeeded' | 'failed' | 'pending';
  /** Bachs' own state, e.g. SUCCEEDED, OVERPAID, FAILED, EXPIRED, processing. */
  providerStatus: string;
  amount: string;
  currency: string;
  /** Processing fee we bear, in `currency`. Zero when the customer bore it. */
  fee: string;
  /** NGN_CARD, NGN_BANK_TRANSFER, NGN_OPAY, VIRTUAL_ACCOUNT … */
  paymentMethod: string | null;
  paidAt: string | null;
  reason: string | null;
  customerEmail: string | null;
  customerName: string | null;
  card: { brand: string | null; last4: string | null } | null;
  transfer: {
    senderName: string | null;
    senderBank: string | null;
    senderAccount: string | null;
    narration: string | null;
    virtualAccountId: string | null;
    virtualAccountType: string | null;
  } | null;
  metadata: Record<string, unknown>;
}

export interface BachsVirtualAccount {
  id: string;
  account_number: string;
  account_name: string;
  bank_name: string;
  status: string;
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SUCCESS = new Set(['succeeded', 'accepted', 'overpaid']);
const FAILED = new Set(['failed', 'expired', 'cancelled']);

function str(v: unknown): string | null {
  return v === null || v === undefined || v === '' ? null : String(v);
}

/** Fee the merchant bears, from the fields Bachs sends on a charge or a webhook. */
function merchantFee(d: Obj): string {
  const bearer = d.fee_bearer ?? (d.merchant_bears_cost === false ? 'customer' : 'merchant');
  if (bearer === 'customer') return '0';
  const fee = d.processing_fee ?? d.fees?.amount ?? null;
  if (fee !== null && fee !== undefined) return String(fee);
  if (d.settlement_amount && d.settlement_currency && d.settlement_currency === d.currency) {
    const diff = Number(d.amount) - Number(d.settlement_amount);
    return diff > 0 ? diff.toFixed(2) : '0';
  }
  return '0';
}

function details(d: Obj): Pick<Collection, 'card' | 'transfer'> {
  const pmd = (d.payment_method_details ?? null) as Obj | null;
  const card = pmd?.card ? { brand: str(pmd.card.brand), last4: str(pmd.card.last4) } : null;
  const bt = pmd?.bank_transfer as Obj | undefined;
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
function isFixedDeposit(d: Obj, t: Collection['transfer']): boolean {
  return !d.checkout_id && !!t && t.virtualAccountType !== 'one_time';
}

/** Normalise a `collection.succeeded` / `collection.failed` webhook's `data`. */
export function collectionFromEvent(type: string, d: Obj, createdAt?: string): Collection {
  const { card, transfer } = details(d);
  const status = String(d.status ?? '').toLowerCase();
  const fixed = isFixedDeposit(d, transfer);
  const amount =
    status === 'overpaid' && d.received_amount ? String(d.received_amount) : String(d.amount ?? '0');
  return {
    reference:
      str(d.reference) ??
      (fixed ? `va:${d.charge_id ?? createdAt ?? ''}` : `chk:${d.checkout_id ?? d.charge_id ?? ''}`),
    checkoutId: str(d.checkout_id),
    chargeId: str(d.charge_id),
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
export function collectionFromSession(s: Obj): Collection {
  const ch = (s.charge ?? null) as Obj | null;
  const chStatus = String(ch?.status ?? '').toLowerCase();
  const sStatus = String(s.status ?? '').toLowerCase();
  const outcome: Collection['outcome'] =
    SUCCESS.has(chStatus) || (sStatus === 'completed' && !ch)
      ? 'succeeded'
      : FAILED.has(sStatus) ||
          (chStatus === 'failed' && sStatus !== 'open') ||
          ['expired', 'cancelled'].includes(chStatus)
        ? 'failed'
        : 'pending';
  const { card, transfer } = ch ? details(ch) : { card: null, transfer: null };
  const paid =
    ch?.amount_paid && Number(ch.amount_paid) > 0
      ? String(ch.amount_paid)
      : String(ch?.amount ?? s.amount ?? '0');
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
  readonly name = 'bachs';
  private log = new Logger('Bachs');
  private va: { at: number; value: BachsVirtualAccount | null } | null = null;

  configured() {
    return bachsMode() !== null;
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    if (!this.configured())
      throw new ServiceUnavailableException(
        'Online payments are not configured yet. Pay by bank transfer, or contact billing.',
      );
    let res: Response;
    try {
      res = await fetch(`${bachsBaseUrl()}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${config.bachs.secretKey}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new BadGatewayException('We could not reach the payment provider. Try again in a minute.');
    }
    let json: Obj | null = null;
    try {
      json = (await res.json()) as Obj;
    } catch {
      /* non-JSON */
    }
    if (!res.ok) {
      const msg = json?.message ?? json?.error?.message ?? json?.error_code ?? `HTTP ${res.status}`;
      this.log.warn(`${method} ${path} → ${res.status} ${json?.error_code ?? ''}`);
      const err = new BadGatewayException(`The payment provider declined the request: ${msg}.`);
      (err as unknown as { status: number }).status = res.status;
      throw err;
    }
    return json as T;
  }

  /** Hosted checkout for a one-off NGN amount. Card, bank transfer and OPay appear as the account allows. */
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
    return this.call<{ checkout_id: string; checkout_url: string; status: string; expires_at: string }>(
      'POST',
      '/v1/checkout-sessions',
      {
        pricing: { currency: input.currency, amount: input.amount },
        customer: { email: input.email, ...(input.name ? { name: input.name.slice(0, 100) } : {}) },
        reference: input.reference,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        metadata: input.metadata,
        expires_in_minutes: Math.min(1440, Math.max(5, config.bachs.checkoutMinutes)),
      },
      `checkout-${input.reference}`,
    );
  }

  getCheckout(checkoutId: string) {
    return this.call<Obj>('GET', `/v1/checkout-sessions/${encodeURIComponent(checkoutId)}`);
  }

  /** The account's permanent NGN virtual account, cached for ten minutes. Null when the account has none. */
  async virtualAccount(): Promise<BachsVirtualAccount | null> {
    if (this.va && Date.now() - this.va.at < 10 * 60_000) return this.va.value;
    try {
      const v = await this.call<BachsVirtualAccount>('GET', '/v1/virtual-accounts?currency=NGN');
      this.va = { at: Date.now(), value: v?.status === 'active' ? v : null };
    } catch (e) {
      if ((e as { status?: number }).status === 404 || (e as { status?: number }).status === 403)
        this.va = { at: Date.now(), value: null };
      else throw e;
    }
    return this.va.value;
  }
}
