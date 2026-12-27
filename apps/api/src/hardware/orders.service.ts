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
  TransferDto,
  VerifyDto,
} from './sales.dto';

const ORDER_INCLUDE = {
  client: true,
  quote: { select: { id: true, number: true } },
  lines: { orderBy: { sort: 'asc' } },
  procurements: { orderBy: { createdAt: 'asc' } },
  deliveries: { orderBy: { createdAt: 'asc' } },
  invoice: { include: { creditNotes: { orderBy: { createdAt: 'asc' } } } },
  payments: { orderBy: { createdAt: 'desc' } },
  refunds: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.HardwareOrderInclude;

type FullOrder = Prisma.HardwareOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** Money in less money back. */
function paidOn(o: Pick<FullOrder, 'payments' | 'refunds'>): Dec {
  return r2(
    sum(o.payments.filter((p) => p.status === 'SUCCESSFUL').map((p) => p.amount)).minus(
      sum(o.refunds.filter((r) => r.status === 'PAID').map((r) => r.amount)),
    ),
  );
}

export function paymentState(o: FullOrder) {
  const paid = paidOn(o);
  const balance = o.invoice
    ? balanceOf(o.invoice)
    : o.stage === 'CANCELLED'
      ? D(0)
      : r2(D(o.total).minus(paid));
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
  const overdue = !!o.invoice && isOpen(o.invoice) && o.invoice.dueDate < today();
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

  onModuleInit() {
    this.approvals.register('REFUND', {
      onApprove: async (tx, req) => {
        await tx.refund.update({ where: { id: req.refId }, data: { status: 'APPROVED' } });
      },
      onReject: async (tx, req) => {
        await tx.refund.update({ where: { id: req.refId }, data: { status: 'REJECTED' } });
      },
    });
  }

  private async note(tx: Tx, user: AuthUser, action: string, orderId: string, summary: string) {
    await this.audit.log(
      { userId: user.id, action, entity: 'HardwareOrder', entityId: orderId, summary: `${user.name} ${summary}` },
      tx,
    );
  }

  /** The order row, locked until the transaction ends so two payments or deliveries cannot cross. */
  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT 1 FROM "HardwareOrder" WHERE id = ${id} FOR UPDATE`;
    const o = await tx.hardwareOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!o) throw new NotFoundException('Order not found.');
    return o;
  }

  // ---------- reading ----------

  async list(q: { stage?: string; search?: string; clientId?: string }, user: AuthUser) {
    const where: Prisma.HardwareOrderWhereInput = {};
    if (q.stage && q.stage in OrderStage) where.stage = q.stage as OrderStage;
    if (q.clientId) where.clientId = q.clientId;
    const s = q.search?.trim();
    if (s)
      where.OR = [
        { number: { contains: s, mode: 'insensitive' } },
        { client: { name: { contains: s, mode: 'insensitive' } } },
      ];
    const rows = await this.prisma.hardwareOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: ORDER_INCLUDE,
    });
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
      pendingTransfers: canSeeCosts(user.role)
        ? o.payments.filter((p) => p.status === 'PENDING_VERIFICATION').length
        : 0,
    }));
  }

  async get(id: string, user: AuthUser) {
    const o = await this.prisma.hardwareOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!o) throw new NotFoundException('Order not found.');
    const costs = canSeeCosts(user.role);
    const supplierIds = [...new Set(o.procurements.map((p) => p.supplierId))];
    const suppliers = new Map(
      (await this.prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })).map(
        (s) => [s.id, s.name],
      ),
    );
    const bought = o.procurements.filter((p) => !p.reversedAt);
    const lines = o.lines.map((l) => {
      const procuredQty = bought.filter((p) => p.lineId === l.id).reduce((a, p) => a + p.quantity, 0);
      const { supplierId, expectedCost, ...rest } = l;
      return costs ? { ...l, procuredQty } : { ...rest, procuredQty };
    });
    const links = await this.prisma.paymentLink.findMany({
      where: { OR: [{ hardwareOrderId: id }, ...(o.invoice ? [{ invoiceId: o.invoice.id }] : [])] },
      orderBy: { createdAt: 'desc' },
    });
    // Purchase history names suppliers and what was paid, so it is for cost roles only.
    const activity = (await this.audit.list('HardwareOrder', id, 80)).filter(
      (a) => costs || !a.action.startsWith('hw.procurement.'),
    );

    // Three profit figures, each from what was recorded at the time: never from today's prices.
    let profit = null;
    if (costs) {
      const revenue = r2(D(o.subtotal).minus(o.discountAmount));
      const credited = sum((o.invoice?.creditNotes ?? []).map((c) => c.netAmount));
      const quote = o.quoteId
        ? await this.prisma.hardwareQuoteLine.findMany({ where: { quoteId: o.quoteId } })
        : [];
      const of = (cost: Dec | null, rev: Dec) =>
        cost === null
          ? null
          : { cost: cost.toFixed(2), profit: r2(rev.minus(cost)).toFixed(2), margin: marginOf(rev, cost) };
      const known = <T,>(rows: T[], f: (r: T) => Dec | null) =>
        rows.length && rows.every((r) => f(r) !== null) ? r2(sum(rows.map((r) => f(r)!))) : null;
      const actualCost = o.invoice
        ? r2(sum(bought.map((p) => p.total)).plus(sum(o.deliveries.map((d) => d.cost))))
        : null;
      profit = {
        estimated: of(
          known(quote, (l) => (l.landedCost ? D(l.landedCost).times(l.quantity) : null)),
          revenue,
        ),
        expected: of(
          known(o.lines, (l) => (l.expectedCost ? D(l.expectedCost).times(l.quantity) : null)),
          revenue,
        ),
        actual: of(actualCost, r2(revenue.minus(credited))),
      };
    }
    const invoice = o.invoice
      ? { ...o.invoice, balance: balanceOf(o.invoice), creditNotes: o.invoice.creditNotes }
      : null;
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
      links: links.map((l) => ({ ...l, url: linkUrl(l.token), usable: l.active && l.expiresAt >= new Date() })),
      payment: paymentState(o),
      profit,
      activity,
    };
  }

  async update(id: string, dto: OrderUpdateDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, id);
      const updated = await tx.hardwareOrder.update({
        where: { id },
        data: {
          assigneeId: dto.assigneeId,
          notes: dto.notes,
          expectedDate: dto.expectedDate ? parseDate(dto.expectedDate) : undefined,
        },
      });
      await this.note(tx, user, 'hw.order.update', id, `updated order ${o.number}.`);
      return updated;
    });
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.invoice)
        throw new BadRequestException(`${o.number} has been invoiced. Raise a credit note instead.`);
      if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is already cancelled.`);
      await tx.paymentLink.updateMany({ where: { hardwareOrderId: id }, data: { active: false } });
      const updated = await tx.hardwareOrder.update({
        where: { id },
        data: { stage: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
      });
      await this.note(tx, user, 'hw.order.cancel', id, `cancelled order ${o.number}: ${reason}`);
      return updated;
    });
  }

  // ---------- procurement ----------

  private assertOpen(o: FullOrder) {
    if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is cancelled.`);
    if (o.invoice) throw new BadRequestException(`${o.number} is complete and invoiced.`);
  }

  async addProcurement(orderId: string, dto: ProcurementDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      this.assertOpen(o);
      const line = o.lines.find((l) => l.id === dto.lineId);
      if (!line) throw new BadRequestException('That line is not on this order.');
      const supplier = await tx.supplier.findUnique({ where: { id: dto.supplierId } });
      if (!supplier) throw new BadRequestException('Choose a supplier.');
      const total = r2(
        D(dto.unitCost).times(dto.quantity).plus(D(dto.transport)).plus(D(dto.otherCost)),
      );
      const date = dto.purchasedOn ? parseDate(dto.purchasedOn) : today();
      if (date > today()) throw new BadRequestException('The purchase date cannot be in the future.');
      const rec = await tx.procurementRecord.create({
        data: {
          orderId,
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
          memo: `Goods for ${o.number} from ${supplier.name}`,
          source: 'HW_PROCUREMENT',
          sourceId: rec.id,
          postedById: user.id,
          lines: [
            { account: '1170', debit: total, clientId: o.clientId, description: line.description },
            {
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
          where: { id: line.productId },
          data: { lastProcurementPrice: r2(dto.unitCost), lastProcuredAt: date },
        });
      await tx.hardwareOrder.update({ where: { id: orderId }, data: { stage: 'PROCUREMENT' } });
      await this.note(
        tx,
        user,
        'hw.procurement.add',
        orderId,
        `bought ${dto.quantity} × ${line.description} from ${supplier.name} for ${fmt(total)} (${o.number}).`,
      );
      return rec;
    });
  }

  async paySupplier(recordId: string, dto: PaySupplierDto, user: AuthUser) {
    const found = await this.prisma.procurementRecord.findUnique({ where: { id: recordId } });
    if (!found) throw new NotFoundException('Purchase not found.');
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, found.orderId);
      const rec = await tx.procurementRecord.findUniqueOrThrow({ where: { id: recordId } });
      if (rec.paidFrom || rec.reversedAt) throw new BadRequestException('There is nothing to pay on this purchase.');
      const date = dto.date ? parseDate(dto.date) : today();
      const entry = await this.ledger.post(
        {
          date,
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
      });
      await this.note(tx, user, 'hw.procurement.pay', o.id, `paid ${fmt(rec.total)} to a supplier for ${o.number}.`);
      return updated;
    });
  }

  /** Undo a purchase entered by mistake: its journals are reversed, the record stays. */
  async reverseProcurement(recordId: string, reason: string, user: AuthUser) {
    const found = await this.prisma.procurementRecord.findUnique({ where: { id: recordId } });
    if (!found) throw new NotFoundException('Purchase not found.');
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, found.orderId);
      this.assertOpen({ ...o, stage: 'PROCUREMENT' });
      const rec = await tx.procurementRecord.findUniqueOrThrow({ where: { id: recordId } });
      if (rec.reversedAt) throw new BadRequestException('This purchase is already reversed.');
      for (const entryId of [rec.paymentJournalId, rec.journalEntryId])
        if (entryId)
          await this.ledger.reverse(
            entryId,
            { memo: `Purchase for ${o.number} reversed: ${reason}`, userId: user.id, source: 'HW_PROCUREMENT' },
            tx,
          );
      const updated = await tx.procurementRecord.update({ where: { id: recordId }, data: { reversedAt: new Date() } });
      await this.note(tx, user, 'hw.procurement.reverse', o.id, `reversed a purchase on ${o.number}: ${reason}`);
      return updated;
    });
  }

  // ---------- delivery and invoicing ----------

  async addDelivery(orderId: string, dto: DeliveryDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      this.assertOpen(o);
      const date = dto.deliveredOn ? parseDate(dto.deliveredOn) : today();
      if (date > today()) throw new BadRequestException('The delivery date cannot be in the future.');
      const cost = r2(dto.cost);
      if (!cost.isZero() && !dto.paidFrom)
        throw new BadRequestException('Choose the account the delivery cost was paid from.');
      const isFinal = dto.isFinal ?? true;
      if (isFinal) {
        const short = o.lines.filter(
          (l) =>
            o.procurements.filter((p) => p.lineId === l.id && !p.reversedAt).reduce((a, p) => a + p.quantity, 0) <
            l.quantity,
        );
        if (short.length)
          throw new BadRequestException(
            `Record what was bought before completing the order. Still missing: ${short.map((l) => l.description).join(', ')}.`,
          );
      }
      const delivery = await tx.delivery.create({
        data: {
          orderId,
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
      await this.note(tx, user, 'hw.delivery.add', orderId, `recorded a delivery for ${o.number} to ${dto.deliveredTo}.`);
      if (isFinal) await this.complete(tx, o, date, user);
      return delivery;
    });
  }

  /** Raise the sales invoice, apply deposits to it and move the cost of the goods to cost of sales. */
  private async complete(tx: Tx, o: FullOrder, date: Date, user: AuthUser) {
    const held = await this.money.held(o.id, tx);
    const draft = await this.invoices.createDraft(
      {
        clientId: o.clientId,
        issueDate: date.toISOString().slice(0, 10),
        vatRate: D(o.vatRate).toNumber(),
        discountAmount: D(o.discountAmount).toNumber(),
        notes: `Hardware order ${o.number}`,
        lines: [
          ...o.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPrice: D(l.unitPrice).toNumber(),
            incomeAccountCode: '4100',
          })),
          ...(D(o.deliveryCharge).isZero()
            ? []
            : [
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

    // Existing order links and payments now belong to the invoice.
    await tx.paymentLink.updateMany({
      where: { hardwareOrderId: o.id },
      data: { invoiceId: invoice.id, hardwareOrderId: null, allowPartial: true },
    });
    await tx.payment.updateMany({ where: { hardwareOrderId: o.id }, data: { invoiceId: invoice.id } });
    if (held.greaterThan(0)) {
      const vat = vatShare(o, held);
      await this.ledger.post(
        {
          date,
          memo: `Deposit applied to ${invoice.number} (${o.number})`,
          source: 'HW_ORDER',
          sourceId: o.id,
          postedById: user.id,
          lines: [
            { account: '2200', debit: r2(held.minus(vat)), clientId: o.clientId },
            { account: '2310', debit: vat, clientId: o.clientId },
            { account: '1200', credit: held, clientId: o.clientId, description: `Deposit on ${invoice.number}` },
          ],
        },
        tx,
      );
      await this.invoices.applyToInvoice(tx, invoice.id, held, 'NGN');
    }
    const cost = r2(sum(o.procurements.filter((p) => !p.reversedAt).map((p) => p.total)));
    if (cost.greaterThan(0))
      await this.ledger.post(
        {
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
    await tx.hardwareOrder.update({ where: { id: o.id }, data: { stage: 'COMPLETED', completedAt: new Date() } });
    await this.note(tx, user, 'hw.order.complete', o.id, `completed ${o.number} and issued ${invoice.number}.`);
  }

  // ---------- proforma, links and transfers ----------

  /** A proforma is a request for payment. It gets a number and nothing is posted. */
  async issueProforma(orderId: string, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      this.assertOpen(o);
      if (o.proformaNumber) return { number: o.proformaNumber };
      const number = await this.counters.next('PF', tx);
      await tx.hardwareOrder.update({
        where: { id: orderId },
        data: { proformaNumber: number, proformaIssuedAt: new Date() },
      });
      await this.note(tx, user, 'hw.proforma.issue', orderId, `issued proforma ${number} for ${o.number}.`);
      return { number };
    });
  }

  async createLink(orderId: string, dto: OrderLinkDto, user: AuthUser) {
    const o = await this.prisma.hardwareOrder.findUnique({ where: { id: orderId }, include: { invoice: true } });
    if (!o) throw new NotFoundException('Order not found.');
    if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is cancelled.`);
    if (o.invoice)
      return this.invoices.createLink(
        o.invoice.id,
        { amount: dto.amount, allowPartial: dto.allowPartial ?? true, expiresAt: dto.expiresAt },
        user,
      );
    return this.prisma.run(async (tx) => {
      await this.lock(tx, orderId);
      const due = await this.money.outstanding(o, tx);
      if (due.lessThanOrEqualTo(0)) throw new BadRequestException(`${o.number} is already paid in full.`);
      if (dto.amount !== undefined && r2(dto.amount).greaterThan(due))
        throw new BadRequestException(`The link amount is more than the ${fmt(due)} still owed.`);
      const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : addDays(new Date(), 14);
      if (expiresAt < new Date()) throw new BadRequestException('The expiry date must be in the future.');
      const methods: PaymentMethod[] = ['CARD', 'VIRTUAL_ACCOUNT', 'BANK_TRANSFER'];
      const link = await tx.paymentLink.create({
        data: {
          token: randomBytes(16).toString('base64url'),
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
  }

  /** A bank transfer someone says was made. Nothing is posted until Finance checks the bank. */
  async addTransfer(orderId: string, dto: TransferDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      if (o.stage === 'CANCELLED') throw new BadRequestException(`${o.number} is cancelled.`);
      const pending = sum(o.payments.filter((p) => p.status === 'PENDING_VERIFICATION').map((p) => p.amount));
      const due = paymentState(o).balance.minus(pending);
      if (r2(dto.amount).greaterThan(due))
        throw new BadRequestException(`Only ${fmt(due)} is still owed and not already waiting to be checked.`);
      const payment = await tx.payment.create({
        data: {
          hardwareOrderId: orderId,
          invoiceId: o.invoice?.id ?? null,
          clientId: o.clientId,
          amount: r2(dto.amount),
          currency: 'NGN',
          method: 'BANK_TRANSFER',
          provider: 'manual',
          status: 'PENDING_VERIFICATION',
          paidAt: dto.date ? parseDate(dto.date) : today(),
          metadata: { reference: dto.reference ?? null, recordedBy: user.name },
        },
      });
      await this.note(tx, user, 'hw.transfer.add', orderId, `noted a ${fmt(dto.amount)} transfer on ${o.number}, waiting to be verified.`);
      return payment;
    });
  }

  async verifyTransfer(paymentId: string, dto: VerifyDto, user: AuthUser) {
    const found = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!found?.hardwareOrderId) throw new NotFoundException('Transfer not found.');
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, found.hardwareOrderId!);
      const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (p.status !== 'PENDING_VERIFICATION') throw new BadRequestException('This transfer has already been dealt with.');
      const bankCode = dto.bankAccountCode ?? '1100';
      const date = dto.date ? parseDate(dto.date) : (p.paidAt ?? today());
      const reference = (p.metadata as { reference?: string } | null)?.reference ?? undefined;
      let result;
      if (o.invoice) {
        const r = await this.invoices.recordManualPayment(
          o.invoice.id,
          {
            amount: D(p.amount).toNumber(),
            date: date.toISOString().slice(0, 10),
            method: 'BANK_TRANSFER',
            reference,
            bankAccountCode: bankCode,
          } as never,
          user,
          tx,
        );
        // The verified payment replaces the unverified note of it.
        await tx.payment.delete({ where: { id: p.id } });
        result = r.payment;
      } else {
        const bank = await tx.bankAccount.findUnique({ where: { ledgerAccountCode: bankCode } });
        const txn = await tx.transaction.create({
          data: {
            ref: await this.counters.next('TXN', tx, date),
            direction: 'IN',
            source: 'MANUAL',
            status: 'SUCCESSFUL',
            amount: p.amount,
            currency: 'NGN',
            counterparty: o.client.name,
            narration: `Deposit for ${o.number}`,
            bankRef: reference ?? null,
            channel: 'bank_transfer',
            occurredAt: date,
            matchStatus: 'MATCHED',
            bankAccountId: bank?.id ?? null,
          },
        });
        result = (
          await this.money.bookDeposit(tx, {
            orderId: o.id,
            amount: D(p.amount),
            debits: [{ account: bankCode, debit: p.amount, clientId: o.clientId, description: `Received from ${o.client.name}` }],
            paidAt: date,
            method: 'BANK_TRANSFER',
            provider: 'manual',
            providerRef: null,
            transactionId: txn.id,
            paymentId: p.id,
            userId: user.id,
            metadata: p.metadata as Prisma.InputJsonValue,
          })
        ).payment;
      }
      await this.note(tx, user, 'hw.transfer.verify', o.id, `verified a ${fmt(p.amount)} transfer on ${o.number}; receipt ${result.receiptNumber}.`);
      return result;
    });
  }

  async rejectTransfer(paymentId: string, reason: string, user: AuthUser) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p?.hardwareOrderId || p.status !== 'PENDING_VERIFICATION') throw new NotFoundException('Transfer not found.');
    return this.prisma.run(async (tx) => {
      const updated = await tx.payment.update({
        where: { id: paymentId },
        data: { status: 'FAILED', metadata: { ...((p.metadata as object) ?? {}), rejected: reason } },
      });
      await this.note(tx, user, 'hw.transfer.reject', p.hardwareOrderId!, `rejected a ${fmt(p.amount)} transfer: ${reason}`);
      return updated;
    });
  }

  // ---------- credit notes and refunds ----------

  async creditNote(orderId: string, dto: CreditNoteDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      const inv = o.invoice;
      if (!inv) throw new BadRequestException('There is no invoice to credit. Cancel the order instead.');
      const amount = r2(dto.amount);
      const before = sum(inv.creditNotes.map((c) => c.total));
      if (amount.greaterThan(D(inv.total).minus(before)))
        throw new BadRequestException(`Only ${fmt(D(inv.total).minus(before))} of ${inv.number} is left to credit.`);
      const share = (x: Dec) => vatShare(inv, x);
      const vat = share(before.plus(amount)).minus(share(before));
      const net = r2(amount.minus(vat));
      const applied = Prisma.Decimal.min(amount, balanceOf(inv));
      const number = await this.counters.next('CN', tx);
      const note = await tx.creditNote.create({
        data: {
          number,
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
      await tx.invoice.update({
        where: { id: inv.id },
        data: { creditedAmount: credited, ...(settled ? { status: 'PAID' as const } : {}) },
      });
      if (settled) await tx.paymentLink.updateMany({ where: { invoiceId: inv.id }, data: { active: false } });
      await this.note(tx, user, 'hw.creditnote.create', orderId, `credited ${fmt(amount)} on ${inv.number} (${number}): ${dto.reason}`);
      return note;
    });
  }

  /** How much can still be returned to the customer. */
  private refundable(o: FullOrder, fromDeposit: boolean): Dec {
    const live = o.refunds.filter((r) => r.status !== 'REJECTED' && r.fromDeposit === fromDeposit);
    if (!fromDeposit) {
      const owed = sum((o.invoice?.creditNotes ?? []).map((c) => D(c.total).minus(c.appliedAmount)));
      return r2(owed.minus(sum(live.map((r) => r.amount))));
    }
    // Paid refunds are already netted out of the deposits held.
    return r2(paidOn(o).minus(sum(live.filter((r) => r.status !== 'PAID').map((r) => r.amount))));
  }

  async requestRefund(orderId: string, dto: RefundDto, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, orderId);
      const fromDeposit = !o.invoice;
      const max = this.refundable(o, fromDeposit);
      const amount = r2(dto.amount);
      if (amount.greaterThan(max))
        throw new BadRequestException(
          max.greaterThan(0)
            ? `Only ${fmt(max)} can be returned.`
            : 'There is no money to return. Raise a credit note first if goods are being credited.',
        );
      const number = await this.counters.next('RF', tx);
      const founder = user.role === 'FOUNDER';
      const refund = await tx.refund.create({
        data: {
          number,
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
            type: 'REFUND',
            refId: refund.id,
            title: `Refund ${number} on ${o.number}: ${dto.reason}`,
            amount,
            currency: 'NGN',
            requestedById: user.id,
          },
          tx,
        );
      await this.note(tx, user, 'hw.refund.request', orderId, `${founder ? 'approved' : 'asked for'} a ${fmt(amount)} refund on ${o.number}: ${dto.reason}`);
      return refund;
    });
  }

  /** Record that an approved refund has been sent. A person sends the money; this only books it. */
  async payRefund(refundId: string, dto: RefundPaidDto, user: AuthUser) {
    const found = await this.prisma.refund.findUnique({ where: { id: refundId } });
    if (!found) throw new NotFoundException('Refund not found.');
    return this.prisma.run(async (tx) => {
      const o = await this.lock(tx, found.orderId);
      const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      if (r.status !== 'APPROVED') throw new BadRequestException('Only an approved refund can be paid.');
      if (r.fromDeposit && o.invoice)
        throw new BadRequestException('The order was invoiced after this refund was asked for. Raise a credit note instead.');
      const date = dto.date ? parseDate(dto.date) : today();
      let debits: PostLine[];
      if (r.fromDeposit) {
        const held = await this.money.held(o.id, tx);
        if (D(r.amount).greaterThan(held)) throw new BadRequestException(`Only ${fmt(held)} is held for this order.`);
        const vat = vatShare(o, held).minus(vatShare(o, held.minus(r.amount)));
        debits = [
          { account: '2200', debit: r2(D(r.amount).minus(vat)), clientId: o.clientId },
          { account: '2310', debit: vat, clientId: o.clientId },
        ];
      } else debits = [{ account: '1200', debit: r.amount, clientId: o.clientId }];
      const bank = await tx.bankAccount.findUnique({ where: { ledgerAccountCode: dto.paidFrom } });
      const txn = await tx.transaction.create({
        data: {
          ref: await this.counters.next('TXN', tx, date),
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
        data: { status: 'PAID', paidFrom: dto.paidFrom, reference: dto.reference ?? null, paidAt: date, journalEntryId: entry.id },
      });
      await this.note(tx, user, 'hw.refund.paid', o.id, `recorded refund ${r.number} of ${fmt(r.amount)} on ${o.number}.`);
      return updated;
    });
  }
}
