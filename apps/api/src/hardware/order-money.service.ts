import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { CounterService } from '../core/counter.service';
import { LedgerService, PostLine } from '../core/ledger.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { D, Dec, fmt, r2, sum } from '../common/money';

// The order figures needed to split out VAT.
export interface OrderTotals {
  // What the customer pays, VAT included.
  total: Dec;
  // The VAT part of it.
  vatAmount: Dec;
}

/** VAT inside a VAT-inclusive amount, at the order's own VAT-to-total ratio. */
// vatShare: how much of a payment is VAT.
export function vatShare(order: OrderTotals, gross: Dec): Dec {
  // An order worth nothing has no VAT.
  if (D(order.total).isZero()) return D(0);
  // Same proportion as VAT is of the order total.
  return r2(gross.times(order.vatAmount).dividedBy(order.total));
}

/**
 * Money received against a hardware order before it has a sales invoice. It is held as a
 * liability (2200) with its VAT split out (2310), and applied to the invoice on delivery.
 */
@Injectable()
export class OrderMoneyService {
  // Services used here.
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private counters: CounterService,
  ) {}

  /** Deposits currently held for an order: money received less deposits already returned. */
  // held: money we are holding for an order.
  async held(orderId: string, tx?: Tx): Promise<Dec> {
    // Use the caller's transaction if there is one.
    const db = tx ?? this.prisma;
    // Read both sides at once.
    const [paid, refunded] = await Promise.all([
      // Successful payments on the order.
      db.payment.findMany({
        where: { hardwareOrderId: orderId, status: 'SUCCESSFUL' },
        select: { amount: true },
      }),
      // Deposits already paid back.
      db.refund.findMany({
        where: { orderId, status: 'PAID', fromDeposit: true },
        select: { amount: true },
      }),
    ]);
    // Received minus returned.
    return r2(sum(paid.map((p) => p.amount)).minus(sum(refunded.map((p) => p.amount))));
  }

  /** What the customer still has to pay before there is an invoice. */
  // outstanding: what is still owed.
  async outstanding(order: { id: string; total: Dec }, tx?: Tx): Promise<Dec> {
    // Order total less money held.
    return r2(D(order.total).minus(await this.held(order.id, tx)));
  }

  /** The credit lines for a deposit: VAT and the rest, worked out cumulatively so kobo never drift. */
  // depositCredits: the credit side of a deposit's journal entry.
  async depositCredits(
    tx: Tx,
    order: { id: string; number: string; clientId: string; total: Dec; vatAmount: Dec },
    amount: Dec,
  ): Promise<PostLine[]> {
    // What was held before this payment.
    const before = await this.held(order.id, tx);
    // VAT for this payment, as the difference of running totals.
    const vat = vatShare(order, before.plus(amount)).minus(vatShare(order, before));
    // Tag both lines with the client.
    const tag = { clientId: order.clientId };
    // Two lines:
    return [
      // VAT owed to the tax office,
      { account: '2310', credit: vat, description: `VAT on deposit ${order.number}`, ...tag },
      // and the rest held for the customer.
      { account: '2200', credit: r2(amount.minus(vat)), description: `Deposit ${order.number}`, ...tag },
    ];
  }

  /** Refuse money an order cannot take. */
  // assertCanTake: check an order can accept this money.
  async assertCanTake(tx: Tx, orderId: string, amount: Dec) {
    // Load the order.
    const order = await tx.hardwareOrder.findUnique({
      where: { id: orderId },
      include: { client: true, invoice: true },
    });
    // It must exist.
    if (!order) throw new NotFoundException('Order not found.');
    // Not cancelled.
    if (order.stage === 'CANCELLED') throw new BadRequestException(`${order.number} is cancelled.`);
    // Once invoiced, pay the invoice instead.
    if (order.invoice)
      throw new BadRequestException(`${order.number} has an invoice. Record the payment against it.`);
    // Must be a positive amount.
    if (amount.lessThanOrEqualTo(0)) throw new BadRequestException('The payment amount must be above zero.');
    // What is still owed.
    const due = await this.outstanding(order, tx);
    // No overpaying.
    if (amount.greaterThan(due))
      throw new BadRequestException(`The amount is more than the ${fmt(due)} still owed on ${order.number}.`);
    return order;
    // Return the order.
  }

  /**
   * Book a deposit: the given debit lines (bank, or Bachs clearing and fee) against 2200 and 2310,
   * and a receipted payment. `paymentId` completes a pending payment instead of creating one.
   */
  // bookDeposit: record a deposit in the books.
  async bookDeposit(
    tx: Tx,
    p: {
      orderId: string;
      amount: Dec;
      debits: PostLine[];
      paidAt: Date;
      method: PaymentMethod;
      provider: string;
      providerRef: string | null;
      fee?: Dec;
      transactionId: string;
      paymentId?: string;
      userId?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
  ) {
    // Check it first.
    const order = await this.assertCanTake(tx, p.orderId, p.amount);
    // Post the journal entry.
    const entry = await this.ledger.post(
      {
        date: p.paidAt,
        memo: `Deposit for hardware order ${order.number}`,
        source: 'HW_ORDER',
        sourceId: order.id,
        postedById: p.userId ?? null,
        // Money in on one side, deposit and VAT on the other.
        lines: [...p.debits, ...(await this.depositCredits(tx, order, p.amount))],
      },
      tx,
    );
    // Link the entry to the transaction.
    await tx.transaction.update({ where: { id: p.transactionId }, data: { journalEntryId: entry.id } });
    // The payment's details.
    const data = {
      // Next receipt number.
      receiptNumber: await this.counters.next('RCT', tx, p.paidAt),
      hardwareOrderId: order.id,
      clientId: order.clientId,
      amount: p.amount,
      currency: 'NGN' as const,
      method: p.method,
      provider: p.provider,
      providerRef: p.providerRef,
      fee: p.fee ?? D(0),
      status: 'SUCCESSFUL' as const,
      paidAt: p.paidAt,
      verifiedAt: new Date(),
      journalEntryId: entry.id,
      transactionId: p.transactionId,
      metadata: p.metadata,
    };
    // Complete the waiting payment, or create a new one.
    const payment = p.paymentId
      ? await tx.payment.update({ where: { id: p.paymentId }, data })
      : await tx.payment.create({ data });
    // A fully paid order needs no open link.
    // If nothing more is owed...
    if ((await this.outstanding(order, tx)).isZero())
      // ...switch off the order's payment links.
      await tx.paymentLink.updateMany({ where: { hardwareOrderId: order.id }, data: { active: false } });
    // Return what was made.
    return { order, payment, entry };
  }
}
