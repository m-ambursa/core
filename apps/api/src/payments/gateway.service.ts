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

// The possible results of booking a payment.
export type BookingResult =
  | { status: 'duplicate'; paymentId?: string | null }
  | { status: 'failed'; reason: string }
  | { status: 'booked'; paymentId: string; invoiceId?: string; orderId?: string; receiptNumber: string }
  | { status: 'review'; transactionId: string };

/** How a Bachs collection shows on a payment: card, checkout bank transfer, our fixed virtual account, or another rail. */
// methodFor: map Bachs' method name to ours.
export function methodFor(
  paymentMethod: string | null | undefined,
): 'CARD' | 'BANK_TRANSFER' | 'VIRTUAL_ACCOUNT' | 'OTHER' {
  // Compare in upper case.
  const m = (paymentMethod ?? '').toUpperCase();
  // Our permanent account.
  if (m === 'VIRTUAL_ACCOUNT') return 'VIRTUAL_ACCOUNT';
  // Any card.
  if (m.endsWith('CARD')) return 'CARD';
  // Any bank transfer.
  if (m.includes('BANK_TRANSFER')) return 'BANK_TRANSFER';
  // Named but unknown is "other"; unnamed is assumed card.
  return m ? 'OTHER' : 'CARD';
}

// The words shown for each method.
const METHOD_LABEL = {
  CARD: 'Card payment',
  BANK_TRANSFER: 'Bank transfer',
  VIRTUAL_ACCOUNT: 'Virtual account transfer',
  OTHER: 'Online payment',
} as const;

/** Squash an invoice number or narration for comparison: "INV-2026-0012" ≈ "inv 2026 0012". */
// squash: upper case, letters and digits only.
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
  // bookCollection: record a payment from Bachs.
  async bookCollection(c: Collection, opts: { final?: boolean } = {}): Promise<BookingResult> {
    // Our reference identifies it.
    const ref = c.reference;
    // Not a success...
    if (c.outcome !== 'succeeded') {
      // ...note why...
      const reason = c.reason || 'The payment was not completed.';
      // ...find the payment we were expecting...
      const intent = await this.prisma.payment.findUnique({ where: { providerRef: ref } });
      // ...and if still pending...
      if (intent && intent.status === 'PENDING') {
        // ...save the reason, marking it failed only when final.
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
      // Report the failure.
      return { status: 'failed', reason };
    }
    // Success: book it.
    try {
      // Everything below succeeds or fails together.
      return await this.prisma.run(async (tx) => {
        // Already recorded? Then do nothing.
        if (await tx.transaction.findUnique({ where: { providerRef: ref } }))
          return { status: 'duplicate' as const };
        // The payment we were expecting, if any.
        const intent = await tx.payment.findUnique({ where: { providerRef: ref } });
        // Already completed.
        if (intent?.status === 'SUCCESSFUL') return { status: 'duplicate' as const, paymentId: intent.id };

        // Values we attached to the checkout.
        const m = c.metadata;
        // Amount received.
        const amount = r2(c.amount);
        // Bachs' fee.
        const fee = r2(c.fee);
        // What Bachs owes us after the fee.
        const net = r2(amount.minus(fee));
        // When it was paid.
        const paidAt = new Date(c.paidAt ?? Date.now());
        // How it was paid.
        const method = methodFor(c.paymentMethod);
        // Words for that method.
        const label = METHOD_LABEL[method];

        // Find the invoice: intent → metadata → (fixed virtual account) the invoice number in the transfer narration.
        // Which invoice: from the expected payment, else the attached values.
        let invoiceId: string | null =
          intent?.invoiceId ?? (typeof m.invoiceId === 'string' ? m.invoiceId : null);
        // Filled in once we know the client.
        let clientId: string | null = null;
        // The transfer's note, simplified.
        const narration = c.transfer?.narration ? squash(c.transfer.narration) : '';
        // A direct transfer with a note:
        if (!invoiceId && method === 'VIRTUAL_ACCOUNT' && narration.length >= 4) {
          // list open naira invoices...
          const open = await tx.invoice.findMany({
            where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, currency: 'NGN' },
            select: { id: true, number: true },
          });
          // ...and see whose number is in the note.
          const named = open.filter((i) => narration.includes(squash(i.number)));
          // Use it only if exactly one matches.
          if (named.length === 1) invoiceId = named[0].id;
        }
        // Money for a hardware order: a deposit until the order is invoiced, then a normal invoice payment.
        // Which hardware order, if any.
        let orderId: string | null =
          intent?.hardwareOrderId ?? (typeof m.hardwareOrderId === 'string' ? m.hardwareOrderId : null);
        // Otherwise try order numbers in the note.
        if (!invoiceId && !orderId && method === 'VIRTUAL_ACCOUNT' && narration.length >= 4) {
          const orders = await tx.hardwareOrder.findMany({
            where: { stage: { not: 'CANCELLED' } },
            select: { id: true, number: true },
          });
          const named = orders.filter((o) => narration.includes(squash(o.number)));
          if (named.length === 1) orderId = named[0].id;
        }
        // Load the order when there is no invoice.
        const order =
          !invoiceId && orderId
            ? await tx.hardwareOrder.findUnique({
                where: { id: orderId },
                include: { client: true, invoice: true },
              })
            : null;
        // An order already invoiced is paid against its invoice.
        if (order?.invoice) invoiceId = order.invoice.id;
        // Is this a deposit on an order not yet invoiced?
        const deposit =
          !!order &&
          !order.invoice &&
          order.stage !== 'CANCELLED' &&
          c.currency === 'NGN' &&
          amount.lessThanOrEqualTo(await this.orderMoney.outstanding(order, tx));
        // Load the invoice.
        const invoice = invoiceId
          ? await tx.invoice.findUnique({ where: { id: invoiceId }, include: { client: true } })
          : null;
        // The invoice tells us the client.
        if (invoice) clientId = invoice.clientId;
        // Otherwise the order does.
        if (!clientId && order) clientId = order.clientId;
        // The client record.
        const client = invoice?.client ?? order?.client ?? null;
        // Can the whole amount go onto this invoice?
        const applicable =
          !!invoice &&
          isOpen(invoice) &&
          invoice.currency === c.currency &&
          amount.lessThanOrEqualTo(balanceOf(invoice));

        // Next transaction reference.
        const txnRef = await this.counters.next('TXN', tx, paidAt);
        // Record the money arriving.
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
            // Keep what Bachs told us, with our best guesses.
            raw: {
              ...(c as unknown as Record<string, unknown>),
              invoiceHint: invoice?.id ?? null,
              clientHint: clientId,
            } as Prisma.InputJsonValue,
          },
        });
        // Accounting: money held at Bachs, and the fee as a cost.
        const gatewayDebits = [
          { account: '1150', debit: net, description: `Bachs ${ref} net of fees`, clientId },
          { account: '5900', debit: fee, description: `Bachs fee ${ref}`, clientId },
        ];

        // Details stored with the payment.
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
        // Deposit on an order:
        if (deposit) {
          // book it against the order...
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
          // ...write it to the audit log...
          await this.audit.log(
            {
              action: 'gateway.payment',
              entity: 'HardwareOrder',
              entityId: order!.id,
              summary: `Bachs payment ${ref} of ${fmt(amount)} taken as a deposit on ${order!.number}; receipt ${booked.payment.receiptNumber}.`,
            },
            tx,
          );
          // ...and finish.
          return {
            status: 'booked' as const,
            paymentId: booked.payment.id,
            orderId: order!.id,
            receiptNumber: booked.payment.receiptNumber!,
          };
        }

        // The money cannot be applied:
        if (!applicable || !invoice) {
          // post it to a holding ("suspense") account.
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
          // Link the journal entry.
          await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
          // If we were expecting it...
          if (intent)
            // ...flag it for review.
            await tx.payment.update({
              where: { id: intent.id },
              data: {
                transactionId: txn.id,
                metadata: { ...((intent.metadata as object) ?? {}), review: true },
              },
            });
          // Explain why it could not be applied.
          const why =
            order && !invoice
              ? `${order.number} could not take it`
              : !invoice
                ? 'no matching invoice was found'
                : !isOpen(invoice)
                  ? `${invoice.number} is ${invoice.status.toLowerCase()}`
                  : amount.greaterThan(balanceOf(invoice))
                    ? `it exceeds the balance of ${invoice.number}`
                    : 'the currency does not match';
          // Record that in the audit log.
          await this.audit.log(
            {
              action: 'gateway.unmatched',
              entity: invoice ? 'Invoice' : 'Transaction',
              entityId: invoice?.id ?? txn.id,
              summary: `Bachs payment ${ref} of ${fmt(amount)} was posted to suspense because ${why}. It is waiting in reconciliation.`,
            },
            tx,
          );
          // Ask for a person to review it.
          return { status: 'review' as const, transactionId: txn.id };
        }

        // Normal case: reduce the invoice's balance.
        const applied = await this.invoices.applyToInvoice(tx, invoice.id, amount, invoice.currency);
        // Post the journal entry.
        const entry = await this.ledger.post(
          {
            date: paidAt,
            memo: `Bachs ${label.toLowerCase()} for ${invoice.number}`,
            source: 'PAYMENT',
            sourceId: txn.id,
            lines: [
              ...gatewayDebits,
              // Credit what the client owed.
              ...this.invoices.receivableCredits(invoice, amount, applied.relief, gatewayDebits),
            ],
          },
          tx,
        );
        // Link the entry to the transaction.
        await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
        // Details to store.
        const metadata = details;
        // The payment record.
        let payment;
        // If we were expecting it...
        if (intent) {
          // ...give it a receipt number...
          const receiptNumber = await this.counters.next('RCT', tx, paidAt);
          // ...and mark it successful.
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
          // Otherwise...
        } else {
          // ...create the payment now.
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
        // Write it to the audit log.
        await this.audit.log(
          {
            action: 'gateway.payment',
            entity: 'Invoice',
            entityId: invoice.id,
            summary: `Bachs payment ${ref} of ${fmt(amount)} applied to ${invoice.number}; receipt ${payment.receiptNumber}${applied.paid ? '. Invoice paid in full.' : '.'}`,
          },
          tx,
        );
        // Report success.
        return {
          status: 'booked' as const,
          paymentId: payment.id,
          invoiceId: invoice.id,
          receiptNumber: payment.receiptNumber!,
        };
      });
      // Booking failed.
    } catch (e) {
      // The same payment was booked at the same moment:
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        // log it...
        this.log.warn(`Concurrent booking of ${ref} detected; treated as duplicate.`);
        // ...and treat as a repeat.
        return { status: 'duplicate' };
      }
      // Any other error is passed on.
      throw e;
    }
  }
}
