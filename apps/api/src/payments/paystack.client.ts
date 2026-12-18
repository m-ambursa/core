import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { config, paystackMode } from '../config';

export interface PaystackCharge {
  id?: number;
  reference: string;
  status: 'success' | 'failed' | 'abandoned' | 'reversed' | 'pending' | 'ongoing' | string;
  amount: number; // kobo
  fees?: number | null; // kobo
  currency: string;
  channel?: string;
  paid_at?: string | null;
  paidAt?: string | null;
  gateway_response?: string;
  customer?: { email?: string; customer_code?: string; first_name?: string | null; last_name?: string | null };
  authorization?: { last4?: string; card_type?: string; bank?: string; channel?: string; sender_name?: string; sender_bank?: string; receiver_bank_account_number?: string } | null;
  metadata?: Record<string, unknown> | string | null;
}

interface Envelope<T> { status: boolean; message: string; data: T }

/**
 * Collection provider contract. Paystack implements it today; a Flutterwave adapter
 * (for USD/GBP cards) can implement the same methods later.
 */
export interface CollectionProvider {
  readonly name: string;
  configured(): boolean;
  initializeCard(input: { email: string; amountMinor: number; currency: string; reference: string; callbackUrl: string; metadata: Record<string, unknown> }): Promise<{ authorization_url: string; access_code: string; reference: string }>;
  verify(reference: string): Promise<PaystackCharge>;
}

@Injectable()
export class PaystackClient implements CollectionProvider {
  readonly name = 'paystack';

  configured() {
    return paystackMode() !== null;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (!this.configured()) throw new ServiceUnavailableException('Online payments are not configured yet. Pay by bank transfer, or contact billing.');
    let res: Response;
    try {
      res = await fetch(`${config.paystack.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${config.paystack.secretKey}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new BadGatewayException('We could not reach the payment provider. Try again in a minute.');
    }
    let json: Envelope<T> | null = null;
    try { json = (await res.json()) as Envelope<T>; } catch { /* non-JSON */ }
    if (!res.ok || !json?.status) {
      throw new BadGatewayException(`The payment provider declined the request: ${json?.message ?? `HTTP ${res.status}`}.`);
    }
    return json.data;
  }

  initializeCard(input: { email: string; amountMinor: number; currency: string; reference: string; callbackUrl: string; metadata: Record<string, unknown> }) {
    return this.call<{ authorization_url: string; access_code: string; reference: string }>('POST', '/transaction/initialize', {
      email: input.email, amount: input.amountMinor, currency: input.currency, reference: input.reference,
      callback_url: input.callbackUrl, channels: ['card'], metadata: input.metadata,
    });
  }

  verify(reference: string) {
    return this.call<PaystackCharge>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
  }

  createCustomer(input: { email: string; first_name: string; last_name?: string; phone?: string }) {
    return this.call<{ customer_code: string; id: number }>('POST', '/customer', input);
  }

  createDedicatedAccount(customer: string) {
    return this.call<{ account_number: string; account_name: string; bank: { name: string } }>('POST', '/dedicated_account', { customer, preferred_bank: config.paystack.dvaPreferredBank });
  }
}
