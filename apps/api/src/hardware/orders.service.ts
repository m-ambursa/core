import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { OrderStage, PaymentMethod, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { LedgerService, PostLine } from '../core/ledger.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { AuthUser, canSeeCosts } from '../common/decorators';
import { addDays, parseDate, today } from '../common/dates';
import { balanceOf, isOpen } from '../common/invoice-utils';
import { D, Dec, fmt, r2, sum } from '../common/money';
import { InvoicesService, linkUrl } from '../invoices/invoices.service';
import { OrderMoneyService, vatShare } from './order-money.service';
import { marginOf } from './pricing';
import {
  CreditNoteDto,
  DeliveryDto,
  OrderLinkDto,
  OrderUpdateDto,
  PaySupplierDto,
  ProcurementDto,
  RefundDto,
  RefundPaidDto,
} from './sales.dto';

// Everything loaded with an order.
const ORDER_INCLUDE = {
  // The customer.
  client: true,
  // The quotation it came from.
  quote: { select: { id: true, number: true } },
  // Its lines in order.
  lines: { orderBy: { sort: 'asc' } },
  // Purchases made for it.
  procurements: { orderBy: { createdAt: 'asc' } },
  // Deliveries.
  deliveries: { orderBy: { createdAt: 'asc' } },
  // Its invoice and credit notes.
  invoice: { include: { creditNotes: { orderBy: { createdAt: 'asc' } } } },
  // Money received, newest first.
  payments: { orderBy: { createdAt: 'desc' } },
  // Refunds, newest first.
  refunds: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.HardwareOrderInclude;

// An order with all of the above.
type FullOrder = Prisma.HardwareOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** Money in less money back. */
// paidOn: money received and kept.
function paidOn(o: Pick<FullOrder, 'payments' | 'refunds'>): Dec {
  return r2(
    // Successful payments,
    sum(o.payments.filter((p) => p.status === 'SUCCESSFUL').map((p) => p.amount)).minus(
      // less refunds paid out.
      sum(o.refunds.filter((r) => r.status === 'PAID').map((r) => r.amount)),
    ),
  );
}

// paymentState: where the money stands.
export function paymentState(o: FullOrder) {
  // Net received.
  const paid = paidOn(o);
  // Balance: from the invoice if there is one,
  const balance = o.invoice
    ? balanceOf(o.invoice)
    : // nothing for a cancelled order,
      o.stage === 'CANCELLED'
      ? D(0)
      : // otherwise total less received.
        r2(D(o.total).minus(paid));
  // Name the state.
  const state = o.invoice
    ? balance.isZero()
      ? 'PAID'
      : paid.isZero()
        ? 'UNPAID'
        : 'PART_PAID'
    : paid.isZero()
      ? 'UNPAID'
      : balance.isZero()
        ? 'PAID'
        : 'DEPOSIT';
  // Overdue: an open invoice past its due date.
  const overdue = !!o.invoice && isOpen(o.invoice) && o.invoice.dueDate < today();
  // Return all four.
  return { paid, balance, state, overdue };
}

/** Orders from confirmation to completion: buying, delivering, invoicing and the money around them. */
@Injectable()
export class OrdersService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private ledger: LedgerService,
    private audit: AuditService,
    private approvals: ApprovalsService,
    private invoices: InvoicesService,
    private money: OrderMoneyService,
  ) {}

  // At start-up, say what approval decisions do.
  onModuleInit() {
    // For refunds:
    this.approvals.register('REFUND', {
      // approved marks the refund approved,
      onApprove: async (tx, req) => {
        await tx.refund.update({ where: { id: req.refId }, data: { status: 'APPROVED' } });
      },
      // rejected marks it rejected.
      onReject: async (tx, req) => {
        await tx.refund.update({ where: { id: req.refId }, data: { status: 'REJECTED' } });
      },
    });
  }

  // note: one audit line about an order.
  private async note(tx: Tx, user: AuthUser, action: string, orderId: string, summary: string) {
    // Write it, naming the person.
    await this.audit.log(
      {
        userId: user.id,
        action,
        entity: 'HardwareOrder',
        entityId: orderId,
        summary: `${user.name} ${summary}`,
      },
      tx,
    );
  }

  /** The order row, locked until the transaction ends so two payments or deliveries cannot cross. */
  // lock: load an order and hold it.
  private async lock(tx: Tx, id: string) {
    // Lock the row in the database.
    await tx.$queryRaw`SELECT 1 FROM "HardwareOrder" WHERE id = ${id} FOR UPDATE`;
    // Load it with everything.
    const o = await tx.hardwareOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    // It must exist.
    if (!o) throw new NotFoundException('Order not found.');
    // Return it.
    return o;
  }

  // ---------- reading ----------

  async list(q: { stage?: string; search?: string; clientId?: string }, user: AuthUser) {
    const where: Prisma.HardwareOrderWhereInput = {};
    if (q.stage && q.stage in OrderStage) where.stage = q.stage as OrderStage;
    // list: orders for the list screen.
    if (q.clientId) where.clientId = q.clientId;
    // Filters, built up below.
    const s = q.search?.trim();
    // By stage, if valid.
    if (s)
      // By customer.
      where.OR = [
        // Search text.
        { number: { contains: s, mode: 'insensitive' } },
        // Match order number or customer name.
        { client: { name: { contains: s, mode: 'insensitive' } } },
      ];
    // Newest 300.
    const rows = await this.prisma.hardwareOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: ORDER_INCLUDE,
    });
    // Send only what the list shows.
    return rows.map((o) => ({
      id: o.id,
      number: o.number,
      client: { id: o.client.id, name: o.client.name },
      stage: o.stage,
      total: o.total,
      expectedDate: o.expectedDate,
      createdAt: o.createdAt,
      invoiceNumber: o.invoice?.number ?? null,
      payment: paymentState(o),
    }));
  }

  // get: one order in full.
  async get(id: string, user: AuthUser) {
    // Load it.
    const o = await this.prisma.hardwareOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    // It must exist.
    if (!o) throw new NotFoundException('Order not found.');
    // May this person see costs?
    const costs = canSeeCosts(user.role);
    // Suppliers bought from.
    const supplierIds = [...new Set(o.procurements.map((p) => p.supplierId))];
    // Map their ids to names.
    const suppliers = new Map(
      (
        await this.prisma.supplier.findMany({
          where: { id: { in: supplierIds } },
          select: { id: true, name: true },
        })
      ).map((s) => [s.id, s.name]),
    );
    // Ignore reversed purchases.
    const bought = o.procurements.filter((p) => !p.reversedAt);
    // Add the quantity bought to each line.
    const lines = o.lines.map((l) => {
      const procuredQty = bought.filter((p) => p.lineId === l.id).reduce((a, p) => a + p.quantity, 0);
      // Cost fields, removed for those without permission.
      const { supplierId, expectedCost, ...rest } = l;
      return costs ? { ...l, procuredQty } : { ...rest, procuredQty };
    });
    // Payment links for the order or its invoice.
    const links = await this.prisma.paymentLink.findMany({
      where: { OR: [{ hardwareOrderId: id }, ...(o.invoice ? [{ invoiceId: o.invoice.id }] : [])] },
      orderBy: { createdAt: 'desc' },
    });
    // Purchase history names suppliers and what was paid, so it is for cost roles only.
    // History, without purchases for non-cost roles.
    const activity = (await this.audit.list('HardwareOrder', id, 80)).filter(
      (a) => costs || !a.action.startsWith('hw.procurement.'),
    );

    // Three profit figures, each from what was recorded at the time: never from today's prices.
    // Profit, only for cost roles.
    let profit = null;
    if (costs) {
      // Sales value before VAT.
      const revenue = r2(D(o.subtotal).minus(o.discountAmount));
      // Credited since.
      const credited = sum((o.invoice?.creditNotes ?? []).map((c) => c.netAmount));
      // The original quotation lines.
      const quote = o.quoteId
        ? await this.prisma.hardwareQuoteLine.findMany({ where: { quoteId: o.quoteId } })
        : [];
      // Turn a cost into cost, profit and margin.
      const of = (cost: Dec | null, rev: Dec) =>
        cost === null
          ? null
          : { cost: cost.toFixed(2), profit: r2(rev.minus(cost)).toFixed(2), margin: marginOf(rev, cost) };
      // A total only when every line has a figure.
      const known = <T>(rows: T[], f: (r: T) => Dec | null) =>
        rows.length && rows.every((r) => f(r) !== null) ? r2(sum(rows.map((r) => f(r)!))) : null;
      // Real cost, known once invoiced.
      const actualCost = o.invoice
        ? r2(sum(bought.map((p) => p.total)).plus(sum(o.deliveries.map((d) => d.cost))))
        : null;
      // Three views of profit:
      profit = {
        // as quoted,
        estimated: of(
          known(quote, (l) => (l.landedCost ? D(l.landedCost).times(l.quantity) : null)),
          revenue,
        ),
        // as ordered,
        expected: of(
          known(o.lines, (l) => (l.expectedCost ? D(l.expectedCost).times(l.quantity) : null)),
          revenue,
        ),
        // and as it turned out.
        actual: of(actualCost, r2(revenue.minus(credited))),
      };
    }
    // Invoice with its balance.
    const invoice = o.invoice
      ? { ...o.invoice, balance: balanceOf(o.invoice), creditNotes: o.invoice.creditNotes }
      : null;
    // Send the order, hiding costs where needed.
    return {
      ...o,
      lines,
      invoice,
      procurements: costs
        ? o.procurements.map((p) => ({ ...p, supplierName: suppliers.get(p.supplierId) ?? 'Unknown' }))
        : undefined,
      deliveries: costs ? o.deliveries : o.deliveries.map(({ cost, ...d }) => d),
      // Processor fees and raw processor details are ours, not part of the sale.
      payments: costs ? o.payments : o.payments.map(({ fee, metadata, ...p }) => p),
      links: links.map((l) => ({
        ...l,
        url: linkUrl(l.token),
        usable: l.active && l.expiresAt >= new Date(),
      })),
      payment: paymentState(o),
      profit,
      activity,
    };
  }

  async update(id: string, dto: OrderUpdateDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, id);
      // update: change the handler, notes or date.
      const updated = await tx.hardwareOrder.update({
        // All or nothing.
        where: { id },
        // Hold the order.
        data: {
          // Save the changes.
          assigneeId: dto.assigneeId,
          notes: dto.notes,
          expectedDate: dto.expectedDate ? parseDate(dto.expectedDate) : undefined,
        },
      });
      await this.note(tx, user, 'hw.order.update', id, `updated order ${o.number}.`);
      return updated;
    });
    // Record it.
  }
  // Return the order.

  async cancel(id: string, reason: string, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, id);
      // cancel: call off an order.
      if (o.invoice)
        throw new BadRequestException(`${o.number} has been invoiced. Raise a credit note instead.`);
      // Hold it.
      if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is already cancelled.`);
      // Invoiced orders need a credit note.
      await tx.paymentLink.updateMany({ where: { hardwareOrderId: id }, data: { active: false } });
      const updated = await tx.hardwareOrder.update({
        // Not twice.
        where: { id },
        // Switch off its payment links.
        data: { stage: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
        // Mark it cancelled, with the reason.
      });
      await this.note(tx, user, 'hw.order.cancel', id, `cancelled order ${o.number}: ${reason}`);
      return updated;
    });
    // Record it.
  }

  // ---------- procurement ----------

  private assertOpen(o: FullOrder) {
    if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is cancelled.`);
    if (o.invoice) throw new BadRequestException(`${o.number} is complete and invoiced.`);
    // assertOpen: refuse changes to finished orders.
  }
  // Cancelled.

  // Invoiced.
  async addProcurement(orderId: string, dto: ProcurementDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      // addProcurement: record goods bought.
      this.assertOpen(o);
      const line = o.lines.find((l) => l.id === dto.lineId);
      // Hold the order.
      if (!line) throw new BadRequestException('That line is not on this order.');
      // It must still be open.
      const supplier = await tx.supplier.findUnique({ where: { id: dto.supplierId } });
      // The line bought for.
      if (!supplier) throw new BadRequestException('Choose a supplier.');
      // It must be on this order.
      const total = r2(D(dto.unitCost).times(dto.quantity).plus(D(dto.transport)).plus(D(dto.otherCost)));
      // The supplier.
      const date = dto.purchasedOn ? parseDate(dto.purchasedOn) : today();
      // Must exist.
      if (date > today()) throw new BadRequestException('The purchase date cannot be in the future.');
      // Full cost: units plus transport and extras.
      const rec = await tx.procurementRecord.create({
        // Date bought.
        data: {
          // Not in the future.
          orderId,
          // Save the purchase.
          lineId: line.id,
          supplierId: supplier.id,
          quantity: dto.quantity,
          unitCost: r2(dto.unitCost),
          transport: r2(dto.transport),
          otherCost: r2(dto.otherCost),
          total,
          supplierInvoice: dto.supplierInvoice?.trim() || null,
          purchasedOn: date,
          paidFrom: dto.paidFrom ?? null,
          paidOn: dto.paidFrom ? date : null,
          createdById: user.id,
        },
      });
      const entry = await this.ledger.post(
        {
          date,
          // Post the accounts:
          memo: `Goods for ${o.number} from ${supplier.name}`,
          source: 'HW_PROCUREMENT',
          sourceId: rec.id,
          postedById: user.id,
          lines: [
            // goods held in stock,
            { account: '1170', debit: total, clientId: o.clientId, description: line.description },
            {
              // paid from the bank or owed to the supplier.
              account: dto.paidFrom ?? '2100',
              credit: total,
              description: dto.paidFrom ? `Paid ${supplier.name}` : `Owed to ${supplier.name}`,
            },
          ],
        },
        tx,
      );
      await tx.procurementRecord.update({ where: { id: rec.id }, data: { journalEntryId: entry.id } });
      if (line.productId)
        await tx.product.update({
          // Link the journal.
          where: { id: line.productId },
          // Remember the latest price on the product.
          data: { lastProcurementPrice: r2(dto.unitCost), lastProcuredAt: date },
        });
      await tx.hardwareOrder.update({ where: { id: orderId }, data: { stage: 'PROCUREMENT' } });
      await this.note(
        tx,
        // The order is now being bought.
        user,
        // Record it.
        'hw.procurement.add',
        orderId,
        `bought ${dto.quantity} × ${line.description} from ${supplier.name} for ${fmt(total)} (${o.number}).`,
      );
      return rec;
    });
  }
  // Return the purchase.

  async paySupplier(recordId: string, dto: PaySupplierDto, user: AuthUser) {
    const found = await this.prisma.procurementRecord.findUnique({ where: { id: recordId } });
    if (!found) throw new NotFoundException('Purchase not found.');
    // paySupplier: settle a purchase bought on credit.
    return this.prisma.run(async (tx) => {
      // Find it.
      const o = await this.lock(tx, found.orderId);
      // It must exist.
      const rec = await tx.procurementRecord.findUniqueOrThrow({ where: { id: recordId } });
      if (rec.paidFrom || rec.reversedAt)
        // Hold the order.
        throw new BadRequestException('There is nothing to pay on this purchase.');
      // Reload the purchase.
      const date = dto.date ? parseDate(dto.date) : today();
      // Refuse if already paid or reversed.
      const entry = await this.ledger.post(
        {
          // Payment date.
          date,
          // Move money from the bank against what was owed.
          memo: `Supplier paid for ${o.number}`,
          source: 'HW_PROCUREMENT',
          sourceId: rec.id,
          postedById: user.id,
          lines: [
            { account: '2100', debit: rec.total },
            { account: dto.paidFrom, credit: rec.total },
          ],
        },
        tx,
      );
      const updated = await tx.procurementRecord.update({
        where: { id: recordId },
        data: { paidFrom: dto.paidFrom, paidOn: date, paymentJournalId: entry.id },
        // Mark it paid.
      });
      await this.note(
        tx,
        user,
        'hw.procurement.pay',
        o.id,
        `paid ${fmt(rec.total)} to a supplier for ${o.number}.`,
      );
      // Record it.
      return updated;
    });
  }

  /** Undo a purchase entered by mistake: its journals are reversed, the record stays. */
  async reverseProcurement(recordId: string, reason: string, user: AuthUser) {
    const found = await this.prisma.procurementRecord.findUnique({ where: { id: recordId } });
    if (!found) throw new NotFoundException('Purchase not found.');
    // reverseProcurement: cancel a wrong entry.
    return this.prisma.run(async (tx) => {
      // Find it.
      const o = await this.lock(tx, found.orderId);
      this.assertOpen({ ...o, stage: 'PROCUREMENT' });
      // All or nothing.
      const rec = await tx.procurementRecord.findUniqueOrThrow({ where: { id: recordId } });
      // Hold the order.
      if (rec.reversedAt) throw new BadRequestException('This purchase is already reversed.');
      // Not once invoiced or cancelled.
      for (const entryId of [rec.paymentJournalId, rec.journalEntryId])
        // Reload the purchase.
        if (entryId)
          // Not twice.
          await this.ledger.reverse(
            // Reverse the payment and the purchase journals.
            entryId,
            {
              memo: `Purchase for ${o.number} reversed: ${reason}`,
              userId: user.id,
              source: 'HW_PROCUREMENT',
            },
            tx,
          );
      const updated = await tx.procurementRecord.update({
        where: { id: recordId },
        data: { reversedAt: new Date() },
        // Mark it reversed.
      });
      await this.note(
        tx,
        user,
        // Record why.
        'hw.procurement.reverse',
        o.id,
        `reversed a purchase on ${o.number}: ${reason}`,
      );
      return updated;
    });
  }

  // ---------- delivery and invoicing ----------

  async addDelivery(orderId: string, dto: DeliveryDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      // addDelivery: record goods handed over.
      this.assertOpen(o);
      const date = dto.deliveredOn ? parseDate(dto.deliveredOn) : today();
      // Hold the order.
      if (date > today()) throw new BadRequestException('The delivery date cannot be in the future.');
      // It must be open.
      const cost = r2(dto.cost);
      // Delivery date.
      if (!cost.isZero() && !dto.paidFrom)
        // Not in the future.
        throw new BadRequestException('Choose the account the delivery cost was paid from.');
      // What delivery cost us.
      const isFinal = dto.isFinal ?? true;
      // A cost needs a paying account.
      if (isFinal) {
        const short = o.lines.filter(
          // Assume this finishes the order.
          (l) =>
            // If so,
            o.procurements
              // find lines not fully bought,
              .filter((p) => p.lineId === l.id && !p.reversedAt)
              .reduce((a, p) => a + p.quantity, 0) < l.quantity,
        );
        // and refuse until they are.
        if (short.length)
          throw new BadRequestException(
            `Record what was bought before completing the order. Still missing: ${short.map((l) => l.description).join(', ')}.`,
          );
      }
      const delivery = await tx.delivery.create({
        data: {
          orderId,
          // Save the delivery.
          deliveredOn: date,
          method: dto.method,
          cost,
          deliveredTo: dto.deliveredTo,
          proofNote: dto.proofNote?.trim() || null,
          isFinal,
          createdById: user.id,
        },
      });
      if (!cost.isZero()) {
        const entry = await this.ledger.post(
          {
            // Post the delivery cost, if any.
            date,
            memo: `Delivery for ${o.number}`,
            source: 'HW_DELIVERY',
            sourceId: delivery.id,
            postedById: user.id,
            lines: [
              { account: '5060', debit: cost, clientId: o.clientId },
              { account: dto.paidFrom!, credit: cost },
            ],
          },
          tx,
        );
        await tx.delivery.update({ where: { id: delivery.id }, data: { journalEntryId: entry.id } });
      }
      await this.note(
        tx,
        user,
        'hw.delivery.add',
        orderId,
        `recorded a delivery for ${o.number} to ${dto.deliveredTo}.`,
      );
      // Record it.
      if (isFinal) await this.complete(tx, o, date, user);
      return delivery;
    });
    // The final delivery completes the order.
  }
  // Return it.

  /** Raise the sales invoice, apply deposits to it and move the cost of the goods to cost of sales. */
  private async complete(tx: Tx, o: FullOrder, date: Date, user: AuthUser) {
    const held = await this.money.held(o.id, tx);
    const draft = await this.invoices.createDraft(
      // complete: invoice and close an order.
      {
        // Deposits held.
        clientId: o.clientId,
        // Draft the invoice from the order.
        issueDate: date.toISOString().slice(0, 10),
        vatRate: D(o.vatRate).toNumber(),
        discountAmount: D(o.discountAmount).toNumber(),
        notes: `Hardware order ${o.number}`,
        lines: [
          ...o.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            // Each order line.
            unitPrice: D(l.unitPrice).toNumber(),
            incomeAccountCode: '4100',
          })),
          ...(D(o.deliveryCharge).isZero()
            ? []
            : [
                // Plus delivery, if charged.
                {
                  description: 'Delivery',
                  quantity: 1,
                  unitPrice: D(o.deliveryCharge).toNumber(),
                  incomeAccountCode: '4100',
                },
              ]),
        ],
      } as never,
      user,
      tx,
    );
    // Hardware is priced in naira whatever the client's usual currency is.
    await tx.invoice.update({ where: { id: draft.id }, data: { hardwareOrderId: o.id, currency: 'NGN' } });
    const invoice = await this.invoices.issue(draft.id, user, tx);

    // Tie it to the order, in naira.
    // Existing order links and payments now belong to the invoice.
    // Issue it.
    await tx.paymentLink.updateMany({
      where: { hardwareOrderId: o.id },
      data: { invoiceId: invoice.id, hardwareOrderId: null, allowPartial: true },
      // Move payment links to the invoice.
    });
    await tx.payment.updateMany({ where: { hardwareOrderId: o.id }, data: { invoiceId: invoice.id } });
    if (held.greaterThan(0)) {
      const vat = vatShare(o, held);
      // And the payments.
      await this.ledger.post(
        // If a deposit was held,
        {
          // work out its VAT,
          date,
          // move it from "held" to paying the invoice,
          memo: `Deposit applied to ${invoice.number} (${o.number})`,
          source: 'HW_ORDER',
          sourceId: o.id,
          postedById: user.id,
          lines: [
            { account: '2200', debit: r2(held.minus(vat)), clientId: o.clientId },
            { account: '2310', debit: vat, clientId: o.clientId },
            {
              account: '1200',
              credit: held,
              clientId: o.clientId,
              description: `Deposit on ${invoice.number}`,
            },
          ],
        },
        tx,
      );
      await this.invoices.applyToInvoice(tx, invoice.id, held, 'NGN');
    }
    const cost = r2(sum(o.procurements.filter((p) => !p.reversedAt).map((p) => p.total)));
    // and reduce the invoice balance.
    if (cost.greaterThan(0))
      await this.ledger.post(
        // Total cost of the goods.
        {
          // Move it from stock to cost of sales.
          date,
          memo: `Cost of goods sold on ${o.number}`,
          source: 'HW_ORDER',
          sourceId: o.id,
          postedById: user.id,
          lines: [
            { account: '5050', debit: cost, clientId: o.clientId },
            { account: '1170', credit: cost, clientId: o.clientId },
          ],
        },
        tx,
      );
    await tx.hardwareOrder.update({
      where: { id: o.id },
      data: { stage: 'COMPLETED', completedAt: new Date() },
      // Mark the order completed.
    });
    await this.note(
      tx,
      user,
      // Record it.
      'hw.order.complete',
      o.id,
      `completed ${o.number} and issued ${invoice.number}.`,
    );
  }

  // ---------- proforma and links ----------

  /** A proforma is a request for payment. It gets a number and nothing is posted. */
  async issueProforma(orderId: string, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      // issueProforma: give the order a proforma number.
      this.assertOpen(o);
      // All or nothing.
      if (o.proformaNumber) return { number: o.proformaNumber };
      // Hold the order.
      const number = await this.counters.next('PF', tx);
      // It must be open.
      await tx.hardwareOrder.update({
        // Already has one: return it.
        where: { id: orderId },
        // Take the next number.
        data: { proformaNumber: number, proformaIssuedAt: new Date() },
        // Save it.
      });
      await this.note(tx, user, 'hw.proforma.issue', orderId, `issued proforma ${number} for ${o.number}.`);
      return { number };
    });
    // Record it.
  }
  // Return it.

  async createLink(orderId: string, dto: OrderLinkDto, user: AuthUser) {
    const o = await this.prisma.hardwareOrder.findUnique({
      where: { id: orderId },
      // createLink: make a payment link.
      include: { invoice: true },
      // Load the order.
    });
    if (!o) throw new NotFoundException('Order not found.');
    if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is cancelled.`);
    if (o.invoice)
      // It must exist.
      return this.invoices.createLink(
        // Not cancelled.
        o.invoice.id,
        // Invoiced orders use the invoice's link.
        { amount: dto.amount, allowPartial: dto.allowPartial ?? true, expiresAt: dto.expiresAt },
        user,
      );
    return this.prisma.run(async (tx) => {
      await this.lock(tx, orderId);
      const due = await this.money.outstanding(o, tx);
      // All or nothing.
      if (due.lessThanOrEqualTo(0)) throw new BadRequestException(`${o.number} is already paid in full.`);
      // Hold the order.
      if (dto.amount !== undefined && r2(dto.amount).greaterThan(due))
        // What is still owed.
        throw new BadRequestException(`The link amount is more than the ${fmt(due)} still owed.`);
      // Nothing owed, no link.
      const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : addDays(new Date(), 14);
      // Never more than is owed.
      if (expiresAt < new Date()) throw new BadRequestException('The expiry date must be in the future.');
      const methods: PaymentMethod[] = ['CARD', 'VIRTUAL_ACCOUNT'];
      // Lasts 14 days unless said otherwise.
      const link = await tx.paymentLink.create({
        // Must be in the future.
        data: {
          // Card or transfer.
          token: randomBytes(16).toString('base64url'),
          // Save the link with a random token.
          hardwareOrderId: orderId,
          amount: dto.amount !== undefined ? r2(dto.amount) : null,
          allowPartial: dto.allowPartial ?? false,
          methods,
          expiresAt,
          createdById: user.id,
        },
      });
      await this.note(tx, user, 'hw.link.create', orderId, `created a payment link for ${o.number}.`);
      return { ...link, url: linkUrl(link.token) };
    });
    // Record it.
  }
  // Return it with its web address.

  // ---------- credit notes and refunds ----------

  async creditNote(orderId: string, dto: CreditNoteDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      // creditNote: reduce what an invoice charged.
      const inv = o.invoice;
      if (!inv) throw new BadRequestException('There is no invoice to credit. Cancel the order instead.');
      // Hold the order.
      const amount = r2(dto.amount);
      // Its invoice.
      const before = sum(inv.creditNotes.map((c) => c.total));
      // No invoice, nothing to credit.
      if (amount.greaterThan(D(inv.total).minus(before)))
        // Amount to credit.
        throw new BadRequestException(
          // Already credited.
          `Only ${fmt(D(inv.total).minus(before))} of ${inv.number} is left to credit.`,
          // Not more than the invoice.
        );
      const share = (x: Dec) => vatShare(inv, x);
      const vat = share(before.plus(amount)).minus(share(before));
      const net = r2(amount.minus(vat));
      // VAT share of a sum.
      const applied = Prisma.Decimal.min(amount, balanceOf(inv));
      // VAT in this credit.
      const number = await this.counters.next('CN', tx);
      // The rest.
      const note = await tx.creditNote.create({
        // How much reduces the balance.
        data: {
          // Next number.
          number,
          // Save the credit note.
          invoiceId: inv.id,
          reason: dto.reason,
          netAmount: net,
          vatAmount: vat,
          total: amount,
          appliedAmount: applied,
          createdById: user.id,
        },
      });
      const entry = await this.ledger.post(
        {
          date: today(),
          // Reverse the sale in the accounts.
          memo: `Credit note ${number} on ${inv.number}: ${dto.reason}`,
          source: 'HW_REFUND',
          sourceId: note.id,
          postedById: user.id,
          lines: [
            { account: '4100', debit: net, clientId: o.clientId },
            { account: '2310', debit: vat, clientId: o.clientId },
            { account: '1200', credit: amount, clientId: o.clientId },
          ],
        },
        tx,
      );
      await tx.creditNote.update({ where: { id: note.id }, data: { journalEntryId: entry.id } });
      const credited = r2(D(inv.creditedAmount).plus(applied));
      const settled = r2(D(inv.amountPaid).plus(credited)).equals(D(inv.total));
      // Link the journal.
      await tx.invoice.update({
        // New credited total.
        where: { id: inv.id },
        // Is the invoice now settled?
        data: { creditedAmount: credited, ...(settled ? { status: 'PAID' as const } : {}) },
        // Update the invoice.
      });
      if (settled) await tx.paymentLink.updateMany({ where: { invoiceId: inv.id }, data: { active: false } });
      await this.note(
        tx,
        // Switch off links if settled.
        user,
        // Record it.
        'hw.creditnote.create',
        orderId,
        `credited ${fmt(amount)} on ${inv.number} (${number}): ${dto.reason}`,
      );
      return note;
    });
  }
  // Return the note.

  /** How much can still be returned to the customer. */
  private refundable(o: FullOrder, fromDeposit: boolean): Dec {
    const live = o.refunds.filter((r) => r.status !== 'REJECTED' && r.fromDeposit === fromDeposit);
    if (!fromDeposit) {
      // refundable: the most that can be refunded.
      const owed = sum((o.invoice?.creditNotes ?? []).map((c) => D(c.total).minus(c.appliedAmount)));
      // Refunds already asked for of the same kind.
      return r2(owed.minus(sum(live.map((r) => r.amount))));
      // After invoicing:
    }
    // only credit not used against the balance,
    // Paid refunds are already netted out of the deposits held.
    // less refunds already requested.
    return r2(paidOn(o).minus(sum(live.filter((r) => r.status !== 'PAID').map((r) => r.amount))));
  }

  // Before invoicing: money held, less pending refunds.
  async requestRefund(orderId: string, dto: RefundDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      // requestRefund: ask to return money.
      const fromDeposit = !o.invoice;
      const max = this.refundable(o, fromDeposit);
      // Hold the order.
      const amount = r2(dto.amount);
      // Is it deposit money?
      if (amount.greaterThan(max))
        // The limit.
        throw new BadRequestException(
          // Amount asked.
          max.greaterThan(0)
            ? // Refuse more than that.
              `Only ${fmt(max)} can be returned.`
            : 'There is no money to return. Raise a credit note first if goods are being credited.',
        );
      const number = await this.counters.next('RF', tx);
      const founder = user.role === 'FOUNDER';
      const refund = await tx.refund.create({
        // Next number.
        data: {
          // The Founder needs no approval.
          number,
          // Save the request.
          orderId,
          amount,
          reason: dto.reason,
          fromDeposit,
          status: founder ? 'APPROVED' : 'PENDING_APPROVAL',
          createdById: user.id,
        },
      });
      if (!founder)
        await this.approvals.create(
          {
            // Others send it to the Founder.
            type: 'REFUND',
            refId: refund.id,
            title: `Refund ${number} on ${o.number}: ${dto.reason}`,
            amount,
            currency: 'NGN',
            requestedById: user.id,
          },
          tx,
        );
      await this.note(
        tx,
        user,
        // Record it.
        'hw.refund.request',
        orderId,
        `${founder ? 'approved' : 'asked for'} a ${fmt(amount)} refund on ${o.number}: ${dto.reason}`,
      );
      return refund;
    });
  }
  // Return it.

  /** Record that an approved refund has been sent. A person sends the money; this only books it. */
  async payRefund(refundId: string, dto: RefundPaidDto, user: AuthUser) {
    const found = await this.prisma.refund.findUnique({ where: { id: refundId } });
    if (!found) throw new NotFoundException('Refund not found.');
    // payRefund: book a refund that was sent.
    return this.prisma.run(async (tx) => {
      // Find it.
      const o = await this.lock(tx, found.orderId);
      // It must exist.
      const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      // All or nothing.
      if (r.status !== 'APPROVED') throw new BadRequestException('Only an approved refund can be paid.');
      // Hold the order.
      if (r.fromDeposit && o.invoice)
        // Reload the refund.
        throw new BadRequestException(
          // It must be approved.
          'The order was invoiced after this refund was asked for. Raise a credit note instead.',
          // A deposit refund cannot follow invoicing.
        );
      const date = dto.date ? parseDate(dto.date) : today();
      let debits: PostLine[];
      if (r.fromDeposit) {
        // Payment date.
        const held = await this.money.held(o.id, tx);
        // Accounts to reduce.
        if (D(r.amount).greaterThan(held))
          // Deposit refund:
          throw new BadRequestException(`Only ${fmt(held)} is held for this order.`);
        // check the money is still held,
        const vat = vatShare(o, held).minus(vatShare(o, held.minus(r.amount)));
        debits = [
          { account: '2200', debit: r2(D(r.amount).minus(vat)), clientId: o.clientId },
          // and split out its VAT.
          { account: '2310', debit: vat, clientId: o.clientId },
        ];
      } else debits = [{ account: '1200', debit: r.amount, clientId: o.clientId }];
      const bank = await tx.bankAccount.findUnique({ where: { ledgerAccountCode: dto.paidFrom } });
      const txn = await tx.transaction.create({
        // Otherwise reduce what we owe the client.
        data: {
          // The bank account used.
          ref: await this.counters.next('TXN', tx, date),
          // Record the money going out.
          direction: 'OUT',
          source: 'MANUAL',
          status: 'SUCCESSFUL',
          amount: r.amount,
          currency: 'NGN',
          counterparty: o.client.name,
          narration: `Refund ${r.number} on ${o.number}`,
          bankRef: dto.reference ?? null,
          channel: 'refund',
          occurredAt: date,
          matchStatus: 'MATCHED',
          bankAccountId: bank?.id ?? null,
        },
      });
      const entry = await this.ledger.post(
        {
          date,
          // Post it.
          memo: `Refund ${r.number} on ${o.number}`,
          source: 'HW_REFUND',
          sourceId: r.id,
          postedById: user.id,
          lines: [...debits, { account: dto.paidFrom, credit: r.amount, clientId: o.clientId }],
        },
        tx,
      );
      await tx.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
      const updated = await tx.refund.update({
        where: { id: refundId },
        // Link the journal.
        data: {
          // Mark the refund paid.
          status: 'PAID',
          paidFrom: dto.paidFrom,
          reference: dto.reference ?? null,
          paidAt: date,
          journalEntryId: entry.id,
        },
      });
      await this.note(
        tx,
        user,
        // Record it.
        'hw.refund.paid',
        o.id,
        `recorded refund ${r.number} of ${fmt(r.amount)} on ${o.number}.`,
      );
      return updated;
    });
  }
  // Return it.
}
