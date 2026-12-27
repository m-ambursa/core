import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { balanceOf, isOpen } from '../common/invoice-utils';
import { D, fmt, r2 } from '../common/money';
import { InvoicesService } from '../invoices/invoices.service';
import { OrderMoneyService } from '../hardware/order-money.service';
import { Collection } from './bachs.client';

export type BookingResult =
  | { status: 'duplicate'; paymentId?: string | null }
  | { status: 'failed'; reason: string }
  | { status: 'booked'; paymentId: string; invoiceId?: string; orderId?: string; receiptNumber: string }
  | { status: 'review'; transactionId: string };

/** How a Bachs collection shows on a payment: card, checkout bank transfer, our fixed virtual account, or another rail. */
export function methodFor(
  paymentMethod: string | null | undefined,
): 'CARD' | 'BANK_TRANSFER' | 'VIRTUAL_ACCOUNT' | 'OTHER' {
  const m = (paymentMethod ?? '').toUpperCase();
  if (m === 'VIRTUAL_ACCOUNT') return 'VIRTUAL_ACCOUNT';
  if (m.endsWith('CARD')) return 'CARD';
  if (m.includes('BANK_TRANSFER')) return 'BANK_TRANSFER';
  return m ? 'OTHER' : 'CARD';
}

const METHOD_LABEL = {
  CARD: 'Card payment',
  BANK_TRANSFER: 'Bank transfer',
  VIRTUAL_ACCOUNT: 'Virtual account transfer',
  OTHER: 'Online payment',
} as const;

/** Squash an invoice number or narration for comparison: "INV-2026-0012" ≈ "inv 2026 0012". */
const squash = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

@Injectable()
export class GatewayService {
  private log = new Logger('Gateway');

  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private invoices: InvoicesService,
    private counters: CounterService,
    private audit: AuditService,
    private orderMoney: OrderMoneyService,
  ) {}

  /**
   * Book a Bachs collection exactly once, in one database transaction.
   * `final` marks a failure that ends the attempt (an expired or cancelled checkout). A declined card
   * is not final on Bachs: the checkout stays open and the customer can try again.
   */
  async bookCollection(c: Collection, opts: { final?: boolean } = {}): Promise<BookingResult> {
    const ref = c.reference;
    if (c.outcome !== 'succeeded') {
      const reason = c.reason || 'The payment was not completed.';
      const intent = await this.prisma.payment.findUnique({ where: { providerRef: ref } });
      if (intent && intent.status === 'PENDING') {
        await this.prisma.payment.update({
          where: { id: intent.id },
          data: {
            ...(opts.final ? { status: 'FAILED' as const } : {}),
            metadata: {
              ...((intent.metadata as object) ?? {}),
              gatewayResponse: reason,
              providerStatus: c.providerStatus,
            },
          },
        });
      }
      return { status: 'failed', reason };
    }
    try {
      return await this.prisma.run(async (tx) => {
        if (await tx.transaction.findUnique({ where: { providerRef: ref } }))
          return { status: 'duplicate' as const };
        const intent = await tx.payment.findUnique({ where: { providerRef: ref } });
        if (intent?.status === 'SUCCESSFUL') return { status: 'duplicate' as const, paymentId: intent.id };

        const m = c.metadata;
        const amount = r2(c.amount);
        const fee = r2(c.fee);
        const net = r2(amount.minus(fee));
        const paidAt = new Date(c.paidAt ?? Date.now());
        const method = methodFor(c.paymentMethod);
        const label = METHOD_LABEL[method];

        // Find the invoice: intent → metadata → (fixed virtual account) the invoice number in the transfer narration.
        let invoiceId: string | null =
          intent?.invoiceId ?? (typeof m.invoiceId === 'string' ? m.invoiceId : null);
        let clientId: string | null = null;
        const narration = c.transfer?.narration ? squash(c.transfer.narration) : '';
        if (!invoiceId && method === 'VIRTUAL_ACCOUNT' && narration.length >= 4) {
          const open = await tx.invoice.findMany({
            where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, currency: 'NGN' },
            select: { id: true, number: true },
          });
          const named = open.filter((i) => narration.includes(squash(i.number)));
          if (named.length === 1) invoiceId = named[0].id;
        }
        // Money for a hardware order: a deposit until the order is invoiced, then a normal invoice payment.
        let orderId: string | null =
          intent?.hardwareOrderId ?? (typeof m.hardwareOrderId === 'string' ? m.hardwareOrderId : null);
        if (!invoiceId && !orderId && method === 'VIRTUAL_ACCOUNT' && narration.length >= 4) {
          const orders = await tx.hardwareOrder.findMany({
            where: { stage: { not: 'CANCELLED' } },
            select: { id: true, number: true },
          });
          const named = orders.filter((o) => narration.includes(squash(o.number)));
          if (named.length === 1) orderId = named[0].id;
        }
        const order =
          !invoiceId && orderId
            ? await tx.hardwareOrder.findUnique({ where: { id: orderId }, include: { client: true, invoice: true } })
            : null;
        if (order?.invoice) invoiceId = order.invoice.id;
        const deposit =
          !!order &&
          !order.invoice &&
          order.stage !== 'CANCELLED' &&
          c.currency === 'NGN' &&
          amount.lessThanOrEqualTo(await this.orderMoney.outstanding(order, tx));
        const invoice = invoiceId
          ? await tx.invoice.findUnique({ where: { id: invoiceId }, include: { client: true } })
          : null;
        if (invoice) clientId = invoice.clientId;
        if (!clientId && order) clientId = order.clientId;
        const client = invoice?.client ?? order?.client ?? null;
        const applicable =
          !!invoice &&
          isOpen(invoice) &&
          invoice.currency === c.currency &&
          amount.lessThanOrEqualTo(balanceOf(invoice));

        const txnRef = await this.counters.next('TXN', tx, paidAt);
        const txn = await tx.transaction.create({
          data: {
            ref: txnRef,
            direction: 'IN',
            source: 'BACHS',
            status: 'SUCCESSFUL',
            amount,
            currency: 'NGN',
            fxRate: D(1),
            fee,
            counterparty:
              client?.name ?? c.transfer?.senderName ?? c.customerName ?? c.customerEmail ?? 'Bachs customer',
            narration: invoice
              ? `${label} for ${invoice.number}`
              : deposit
                ? `${label} deposit for ${order!.number}`
              : `${label}${c.transfer?.narration ? ` “${c.transfer.narration.slice(0, 60)}”` : ''} — no matching invoice`,
            providerRef: ref,
            channel: c.paymentMethod ?? null,
            occurredAt: paidAt,
            settlementStatus: 'Pending settlement',
            matchStatus: applicable || deposit ? 'MATCHED' : 'UNMATCHED',
            raw: {
              ...(c as unknown as Record<string, unknown>),
              invoiceHint: invoice?.id ?? null,
              clientHint: clientId,
            } as Prisma.InputJsonValue,
          },
        });
        const gatewayDebits = [
          { account: '1150', debit: net, description: `Bachs ${ref} net of fees`, clientId },
          { account: '5900', debit: fee, description: `Bachs fee ${ref}`, clientId },
        ];

        const details = {
          ...m,
          last4: c.card?.last4 ?? null,
          cardType: c.card?.brand ?? null,
          bank: c.transfer?.senderBank ?? null,
          senderName: c.transfer?.senderName ?? null,
          channel: c.paymentMethod ?? null,
          checkoutId: c.checkoutId,
          chargeId: c.chargeId,
          providerStatus: c.providerStatus,
        };
        if (deposit) {
          const booked = await this.orderMoney.bookDeposit(tx, {
            orderId: order!.id,
            amount,
            debits: gatewayDebits,
            paidAt,
            method,
            provider: 'bachs',
            providerRef: ref,
            fee,
            transactionId: txn.id,
            paymentId: intent?.id,
            metadata: { ...((intent?.metadata as object) ?? {}), ...details } as Prisma.InputJsonValue,
          });
          await this.audit.log(
            {
              action: 'gateway.payment',
              entity: 'HardwareOrder',
              entityId: order!.id,
              summary: `Bachs payment ${ref} of ${fmt(amount)} taken as a deposit on ${order!.number}; receipt ${booked.payment.receiptNumber}.`,
            },
            tx,
          );
          return {
            status: 'booked' as const,
            paymentId: booked.payment.id,
            orderId: order!.id,
            receiptNumber: booked.payment.receiptNumber!,
          };
        }

        if (!applicable || !invoice) {
          const entry = await this.ledger.post(
            {
              date: paidAt,
              memo: `Bachs receipt ${ref} held in suspense — could not be applied automatically`,
              source: 'PAYMENT',
              sourceId: txn.id,
              lines: [
                ...gatewayDebits,
                { account: '1190', credit: amount, description: `Unapplied ${ref}`, clientId },
              ],
            },
            tx,
          );
          await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
          if (intent)
            await tx.payment.update({
              where: { id: intent.id },
              data: {
                transactionId: txn.id,
                metadata: { ...((intent.metadata as object) ?? {}), review: true },
              },
            });
          const why = order && !invoice
            ? `${order.number} could not take it`
            : !invoice
            ? 'no matching invoice was found'
            : !isOpen(invoice)
              ? `${invoice.number} is ${invoice.status.toLowerCase()}`
              : amount.greaterThan(balanceOf(invoice))
                ? `it exceeds the balance of ${invoice.number}`
                : 'the currency does not match';
          await this.audit.log(
            {
              action: 'gateway.unmatched',
              entity: invoice ? 'Invoice' : 'Transaction',
              entityId: invoice?.id ?? txn.id,
              summary: `Bachs payment ${ref} of ${fmt(amount)} was posted to suspense because ${why}. It is waiting in reconciliation.`,
            },
            tx,
          );
          return { status: 'review' as const, transactionId: txn.id };
        }

        const applied = await this.invoices.applyToInvoice(tx, invoice.id, amount, invoice.currency);
        const entry = await this.ledger.post(
          {
            date: paidAt,
            memo: `Bachs ${label.toLowerCase()} for ${invoice.number}`,
            source: 'PAYMENT',
            sourceId: txn.id,
            lines: [
              ...gatewayDebits,
              ...this.invoices.receivableCredits(invoice, amount, applied.relief, gatewayDebits),
            ],
          },
          tx,
        );
        await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
        const metadata = details;
        let payment;
        if (intent) {
          const receiptNumber = await this.counters.next('RCT', tx, paidAt);
          payment = await tx.payment.update({
            where: { id: intent.id },
            data: {
              receiptNumber,
              invoiceId: invoice.id,
              hardwareOrderId: invoice.hardwareOrderId,
              amount,
              fee,
              method,
              status: 'SUCCESSFUL',
              paidAt,
              verifiedAt: new Date(),
              journalEntryId: entry.id,
              transactionId: txn.id,
              metadata: { ...((intent.metadata as object) ?? {}), ...metadata } as Prisma.InputJsonValue,
            },
          });
        } else {
          payment = await this.invoices.createPayment(tx, {
            invoice,
            amount,
            rate: D(1),
            method,
            provider: 'bachs',
            providerRef: ref,
            fee,
            paidAt,
            journalEntryId: entry.id,
            transactionId: txn.id,
            metadata: metadata as Prisma.InputJsonValue,
          });
        }
        await this.audit.log(
          {
            action: 'gateway.payment',
            entity: 'Invoice',
            entityId: invoice.id,
            summary: `Bachs payment ${ref} of ${fmt(amount)} applied to ${invoice.number}; receipt ${payment.receiptNumber}${applied.paid ? '. Invoice paid in full.' : '.'}`,
          },
          tx,
        );
        return {
          status: 'booked' as const,
          paymentId: payment.id,
          invoiceId: invoice.id,
          receiptNumber: payment.receiptNumber!,
        };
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
