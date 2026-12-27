import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { CounterService } from '../core/counter.service';
import { LedgerService, PostLine } from '../core/ledger.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { D, Dec, fmt, r2, sum } from '../common/money';

export interface OrderTotals {
  total: Dec;
  vatAmount: Dec;
}

/** VAT inside a VAT-inclusive amount, at the order's own VAT-to-total ratio. */
export function vatShare(order: OrderTotals, gross: Dec): Dec {
  if (D(order.total).isZero()) return D(0);
  return r2(gross.times(order.vatAmount).dividedBy(order.total));
}

/**
 * Money received against a hardware order before it has a sales invoice. It is held as a
 * liability (2200) with its VAT split out (2310), and applied to the invoice on delivery.
 */
@Injectable()
export class OrderMoneyService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private counters: CounterService,
  ) {}

  /** Deposits currently held for an order: money received less deposits already returned. */
  async held(orderId: string, tx?: Tx): Promise<Dec> {
    const db = tx ?? this.prisma;
    const [paid, refunded] = await Promise.all([
      db.payment.findMany({
        where: { hardwareOrderId: orderId, status: 'SUCCESSFUL' },
        select: { amount: true },
      }),
      db.refund.findMany({
        where: { orderId, status: 'PAID', fromDeposit: true },
        select: { amount: true },
      }),
    ]);
    return r2(sum(paid.map((p) => p.amount)).minus(sum(refunded.map((p) => p.amount))));
  }

  /** What the customer still has to pay before there is an invoice. */
  async outstanding(order: { id: string; total: Dec }, tx?: Tx): Promise<Dec> {
    return r2(D(order.total).minus(await this.held(order.id, tx)));
  }

  /** The credit lines for a deposit: VAT and the rest, worked out cumulatively so kobo never drift. */
  async depositCredits(
    tx: Tx,
    order: { id: string; number: string; clientId: string; total: Dec; vatAmount: Dec },
    amount: Dec,
  ): Promise<PostLine[]> {
    const before = await this.held(order.id, tx);
    const vat = vatShare(order, before.plus(amount)).minus(vatShare(order, before));
    const tag = { clientId: order.clientId };
    return [
      { account: '2310', credit: vat, description: `VAT on deposit ${order.number}`, ...tag },
      { account: '2200', credit: r2(amount.minus(vat)), description: `Deposit ${order.number}`, ...tag },
    ];
  }

  /** Refuse money an order cannot take. */
  async assertCanTake(tx: Tx, orderId: string, amount: Dec) {
    const order = await tx.hardwareOrder.findUnique({
      where: { id: orderId },
      include: { client: true, invoice: true },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.stage === 'CANCELLED') throw new BadRequestException(`${order.number} is cancelled.`);
    if (order.invoice)
      throw new BadRequestException(`${order.number} has an invoice. Record the payment against it.`);
    if (amount.lessThanOrEqualTo(0)) throw new BadRequestException('The payment amount must be above zero.');
    const due = await this.outstanding(order, tx);
    if (amount.greaterThan(due))
      throw new BadRequestException(`The amount is more than the ${fmt(due)} still owed on ${order.number}.`);
    return order;
  }

  /**
   * Book a deposit: the given debit lines (bank, or Bachs clearing and fee) against 2200 and 2310,
   * and a receipted payment. `paymentId` completes a pending payment instead of creating one.
   */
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
    const order = await this.assertCanTake(tx, p.orderId, p.amount);
    const entry = await this.ledger.post(
      {
        date: p.paidAt,
        memo: `Deposit for hardware order ${order.number}`,
        source: 'HW_ORDER',
        sourceId: order.id,
        postedById: p.userId ?? null,
        lines: [...p.debits, ...(await this.depositCredits(tx, order, p.amount))],
      },
      tx,
    );
    await tx.transaction.update({ where: { id: p.transactionId }, data: { journalEntryId: entry.id } });
    const data = {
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
    const payment = p.paymentId
      ? await tx.payment.update({ where: { id: p.paymentId }, data })
      : await tx.payment.create({ data });
    // A fully paid order needs no open link.
    if ((await this.outstanding(order, tx)).isZero())
      await tx.paymentLink.updateMany({ where: { hardwareOrderId: order.id }, data: { active: false } });
    return { order, payment, entry };
  }
}
