import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { balanceOf, isOpen } from '../common/invoice-utils';
import { D, fmt, fromMinor, r2 } from '../common/money';
import { InvoicesService } from '../invoices/invoices.service';
import { PaystackCharge } from './paystack.client';

export type BookingResult =
  | { status: 'duplicate'; paymentId?: string | null }
  | { status: 'failed'; reason: string }
  | { status: 'booked'; paymentId: string; invoiceId: string; receiptNumber: string }
  | { status: 'review'; transactionId: string };

function meta(c: PaystackCharge): Record<string, unknown> {
  if (!c.metadata) return {};
  if (typeof c.metadata === 'string') { try { return JSON.parse(c.metadata); } catch { return {}; } }
  return c.metadata;
}

@Injectable()
export class GatewayService {
  private log = new Logger('Gateway');

  constructor(private prisma: PrismaService, private ledger: LedgerService, private invoices: InvoicesService, private counters: CounterService, private audit: AuditService) {}

  /** Book a Paystack charge exactly once, in one database transaction. */
  async bookPaystackCharge(charge: PaystackCharge): Promise<BookingResult> {
    const ref = charge.reference;
    if (charge.status !== 'success') {
      const intent = await this.prisma.payment.findUnique({ where: { providerRef: ref } });
      if (intent && intent.status === 'PENDING') {
        await this.prisma.payment.update({ where: { id: intent.id }, data: { status: 'FAILED', metadata: { ...((intent.metadata as object) ?? {}), gatewayResponse: charge.gateway_response ?? charge.status } } });
      }
      return { status: 'failed', reason: charge.gateway_response || 'The payment was not completed.' };
    }
    try {
      return await this.prisma.run(async (tx) => {
        if (await tx.transaction.findUnique({ where: { providerRef: ref } })) return { status: 'duplicate' as const };
        const intent = await tx.payment.findUnique({ where: { providerRef: ref } });
        if (intent?.status === 'SUCCESSFUL') return { status: 'duplicate' as const, paymentId: intent.id };

        const m = meta(charge);
        const amount = fromMinor(charge.amount);
        const fee = fromMinor(charge.fees ?? 0);
        const net = r2(amount.minus(fee));
        const paidAt = new Date(charge.paid_at ?? charge.paidAt ?? Date.now());
        const isDva = charge.channel === 'dedicated_nuban';

        // Find the invoice: intent → metadata → (virtual account) the client's single matching open invoice.
        let invoiceId: string | null = intent?.invoiceId ?? (typeof m.invoiceId === 'string' ? m.invoiceId : null);
        let clientId: string | null = null;
        if (!invoiceId && isDva && charge.customer?.customer_code) {
          const client = await tx.client.findUnique({ where: { paystackCustomerCode: charge.customer.customer_code } });
          if (client) {
            clientId = client.id;
            const open = await tx.invoice.findMany({ where: { clientId: client.id, status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, currency: 'NGN' } });
            const exact = open.filter((i) => balanceOf(i).equals(amount));
            if (exact.length === 1) invoiceId = exact[0].id;
          }
        }
        const invoice = invoiceId ? await tx.invoice.findUnique({ where: { id: invoiceId }, include: { client: true } }) : null;
        if (invoice) clientId = invoice.clientId;
        const client = !invoice && clientId ? await tx.client.findUnique({ where: { id: clientId } }) : invoice?.client ?? null;
        const applicable = !!invoice && isOpen(invoice) && invoice.currency === (charge.currency as string) && amount.lessThanOrEqualTo(balanceOf(invoice));
        const method = isDva ? 'VIRTUAL_ACCOUNT' : 'CARD';

        const txnRef = await this.counters.next('TXN', tx, paidAt);
        const txn = await tx.transaction.create({
          data: {
            ref: txnRef, direction: 'IN', source: 'PAYSTACK', status: 'SUCCESSFUL', amount, currency: 'NGN', fxRate: D(1), fee,
            counterparty: client?.name ?? charge.customer?.email ?? 'Paystack customer',
            narration: invoice ? `${isDva ? 'Virtual account transfer' : 'Card payment'} for ${invoice.number}` : `${isDva ? 'Virtual account transfer' : 'Card payment'} — no matching invoice`,
            providerRef: ref, channel: charge.channel ?? null, occurredAt: paidAt, settlementStatus: 'Pending settlement',
            matchStatus: applicable ? 'MATCHED' : 'UNMATCHED',
            raw: { ...(charge as unknown as Record<string, unknown>), invoiceHint: invoice?.id ?? null, clientHint: clientId } as Prisma.InputJsonValue,
          },
        });
        const gatewayDebits = [
          { account: '1150', debit: net, description: `Paystack ${ref} net of fees`, clientId },
          { account: '5900', debit: fee, description: `Paystack fee ${ref}`, clientId },
        ];

        if (!applicable || !invoice) {
          const entry = await this.ledger.post({
            date: paidAt, memo: `Paystack receipt ${ref} held in suspense — could not be applied automatically`, source: 'PAYMENT', sourceId: txn.id,
            lines: [...gatewayDebits, { account: '1190', credit: amount, description: `Unapplied ${ref}`, clientId }],
          }, tx);
          await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
          if (intent) await tx.payment.update({ where: { id: intent.id }, data: { transactionId: txn.id, metadata: { ...((intent.metadata as object) ?? {}), review: true } } });
          const why = !invoice ? 'no matching invoice was found' : !isOpen(invoice) ? `${invoice.number} is ${invoice.status.toLowerCase()}` : amount.greaterThan(balanceOf(invoice)) ? `it exceeds the balance of ${invoice.number}` : 'the currency does not match';
          await this.audit.log({ action: 'gateway.unmatched', entity: invoice ? 'Invoice' : 'Transaction', entityId: invoice?.id ?? txn.id, summary: `Paystack payment ${ref} of ${fmt(amount)} was posted to suspense because ${why}. It is waiting in reconciliation.` }, tx);
          return { status: 'review' as const, transactionId: txn.id };
        }

        const applied = await this.invoices.applyToInvoice(tx, invoice.id, amount, invoice.currency);
        const entry = await this.ledger.post({
          date: paidAt, memo: `Paystack ${method === 'CARD' ? 'card' : 'virtual account'} payment for ${invoice.number}`, source: 'PAYMENT', sourceId: txn.id,
          lines: [...gatewayDebits, ...this.invoices.receivableCredits(invoice, amount, applied.relief, gatewayDebits)],
        }, tx);
        await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
        const auth = charge.authorization ?? {};
        const metadata = { ...m, last4: auth.last4 ?? null, cardType: auth.card_type ?? null, bank: auth.bank ?? auth.sender_bank ?? null, channel: charge.channel ?? null, gatewayResponse: charge.gateway_response ?? null };
        let payment;
        if (intent) {
          const receiptNumber = await this.counters.next('RCT', tx, paidAt);
          payment = await tx.payment.update({
            where: { id: intent.id },
            data: { receiptNumber, invoiceId: invoice.id, amount, fee, method, status: 'SUCCESSFUL', paidAt, verifiedAt: new Date(), journalEntryId: entry.id, transactionId: txn.id, metadata: { ...((intent.metadata as object) ?? {}), ...metadata } as Prisma.InputJsonValue },
          });
        } else {
          payment = await this.invoices.createPayment(tx, { invoice, amount, rate: D(1), method, provider: 'paystack', providerRef: ref, fee, paidAt, journalEntryId: entry.id, transactionId: txn.id, metadata: metadata as Prisma.InputJsonValue });
        }
        await this.audit.log({ action: 'gateway.payment', entity: 'Invoice', entityId: invoice.id, summary: `Paystack payment ${ref} of ${fmt(amount)} applied to ${invoice.number}; receipt ${payment.receiptNumber}${applied.paid ? '. Invoice paid in full.' : '.'}` }, tx);
        return { status: 'booked' as const, paymentId: payment.id, invoiceId: invoice.id, receiptNumber: payment.receiptNumber! };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        this.log.warn(`Concurrent booking of ${ref} detected; treated as duplicate.`);
        return { status: 'duplicate' };
      }
      throw e;
    }
  }
}
