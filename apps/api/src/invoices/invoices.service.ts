import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, Invoice, PaymentMethod, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { config } from '../config';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { LedgerService, PostLine } from '../core/ledger.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser } from '../common/decorators';
import { balanceOf, computeTotals, isOpen, OPEN_STATUSES, overdueDays } from '../common/invoice-utils';
import { D, Dec, fmt, r2, sum } from '../common/money';
import { addDays, parseDate, today } from '../common/dates';
import { InvoiceDto, LinkDto, ManualPaymentDto } from './invoices.dto';

// Default bank account for each currency.
export const BANK_FOR_CURRENCY: Record<Currency, string> = {
  NGN: '1100',
  USD: '1120',
  GBP: '1130',
  EUR: '1100',
};

// linkUrl: the public address of a payment link.
export function linkUrl(token: string) {
  return `${config.payPortalUrl}/${token}`;
}

@Injectable()
export class InvoicesService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private ledger: LedgerService,
    private audit: AuditService,
    private fx: FxService,
    private settings: SettingsService,
  ) {}

  // ---------- queries ----------

  // list: invoices for the list screen.
  async list(q: { status?: string; clientId?: string; projectId?: string; search?: string }) {
    // Filters.
    const where: Prisma.InvoiceWhereInput = {};
    // By client.
    if (q.clientId) where.clientId = q.clientId;
    // By project.
    if (q.projectId) where.projectId = q.projectId;
    // Search number or client.
    if (q.search)
      where.OR = [
        { number: { contains: q.search, mode: 'insensitive' } },
        { client: { name: { contains: q.search, mode: 'insensitive' } } },
      ];
    // Open means still payable.
    if (q.status === 'OPEN') {
      where.status = { in: OPEN_STATUSES };
      // Overdue means open and past due.
    } else if (q.status === 'OVERDUE') {
      where.status = { in: OPEN_STATUSES };
      where.dueDate = { lt: today() };
      // Otherwise a single status.
    } else if (q.status && ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'].includes(q.status)) {
      where.status = q.status as Invoice['status'];
    }
    // Load up to 500.
    const rows = await this.prisma.invoice.findMany({
      where,
      orderBy: [{ issueDate: 'desc' }, { number: 'desc' }],
      include: {
        client: { select: { id: true, name: true, code: true } },
        project: { select: { id: true, name: true, code: true } },
      },
      take: 500,
    });
    // Count per status.
    const counts = await this.prisma.invoice.groupBy({ by: ['status'], _count: true });
    // Count overdue.
    const overdue = await this.prisma.invoice.count({
      where: { status: { in: OPEN_STATUSES }, dueDate: { lt: today() } },
    });
    // Add balances and naira values.
    return {
      rows: rows.map((i) => ({
        ...i,
        balance: balanceOf(i),
        balanceNgn: r2(balanceOf(i).times(i.fxRate)),
        totalNgn: r2(D(i.total).times(i.fxRate)),
        overdueDays: overdueDays(i),
      })),
      counts: { ...Object.fromEntries(counts.map((c) => [c.status, c._count])), OVERDUE: overdue },
    };
  }

  // get: one invoice in full.
  async get(id: string) {
    // Load it with everything.
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        client: { include: { contacts: { where: { isBilling: true }, take: 1 } } },
        project: { select: { id: true, name: true, code: true } },
        milestone: true,
        quotation: { select: { id: true, number: true } },
        lines: { orderBy: { sort: 'asc' } },
        links: { orderBy: { createdAt: 'desc' } },
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });
    // Must exist.
    if (!inv) throw new NotFoundException('Invoice not found.');
    // Its journal entry.
    const journal = inv.journalEntryId
      ? await this.prisma.journalEntry.findUnique({
          where: { id: inv.journalEntryId },
          include: {
            lines: { include: { account: { select: { code: true, name: true } } } },
            reversedBy: { select: { id: true, number: true } },
          },
        })
      : null;
    // Its history.
    const activity = await this.audit.list('Invoice', id, 100);
    const now = new Date();
    // Add balance, link states and history.
    return {
      ...inv,
      balance: balanceOf(inv),
      overdueDays: overdueDays(inv),
      links: inv.links.map((l) => ({
        ...l,
        url: linkUrl(l.token),
        expired: l.expiresAt < now,
        usable: l.active && l.expiresAt >= now && isOpen(inv),
      })),
      journal,
      activity,
    };
  }

  // ---------- drafts ----------

  // resolveVat: which VAT rate applies.
  private async resolveVat(dto: InvoiceDto, clientVat: boolean) {
    // A given rate wins.
    if (dto.vatRate !== undefined) return dto.vatRate;
    // Exempt clients pay none.
    if (!clientVat) return 0;
    // Otherwise the standard rate.
    return (await this.settings.get('policy')).vatRate;
  }

  // createDraft: start an invoice.
  async createDraft(dto: InvoiceDto, user: AuthUser, tx?: Tx) {
    // Needs a client.
    if (!dto.clientId) throw new BadRequestException('Choose a client.');
    // And a line.
    if (!dto.lines?.length) throw new BadRequestException('Add at least one line item.');
    // All or nothing.
    const created = await this.prisma.run(async (t) => {
      // The client.
      const client = await t.client.findUnique({ where: { id: dto.clientId! } });
      if (!client) throw new BadRequestException('Choose a valid client.');
      // Issue date.
      const issueDate = parseDate(dto.issueDate);
      // Due date from the client's payment terms.
      const dueDate = dto.dueDate ? parseDate(dto.dueDate) : addDays(issueDate, client.paymentTermsDays);
      // Due cannot precede issue.
      if (dueDate < issueDate) throw new BadRequestException('The due date cannot be before the issue date.');
      // Project must be the client's.
      if (dto.projectId) {
        const p = await t.project.findUnique({ where: { id: dto.projectId } });
        if (!p || p.clientId !== client.id)
          throw new BadRequestException('That project does not belong to this client.');
      }
      // Milestone checks:
      if (dto.milestoneId) {
        const m = await t.milestone.findUnique({
          where: { id: dto.milestoneId },
          include: { invoices: { where: { status: { not: 'VOID' } } } },
        });
        // it belongs to the project,
        if (!m || (dto.projectId && m.projectId !== dto.projectId))
          throw new BadRequestException('That milestone does not belong to this project.');
        // and is not already invoiced.
        if (m.invoices.length)
          throw new BadRequestException(`Milestone “${m.name}” already has invoice ${m.invoices[0].number}.`);
      }
      // VAT rate.
      const vatRate = await this.resolveVat(dto, client.vatApplicable);
      // Totals.
      const totals = computeTotals(dto.lines!, {
        discountPercent: dto.discountPercent,
        discountAmount: dto.discountAmount,
        vatRate,
      });
      // Discount within the subtotal.
      if (totals.discountAmount.greaterThan(totals.subtotal))
        throw new BadRequestException('The discount cannot be larger than the subtotal.');
      // Invoice number.
      const number = await this.counters.next('INV', t, issueDate);
      // Save it.
      const invoice = await t.invoice.create({
        data: {
          number,
          clientId: client.id,
          projectId: dto.projectId ?? null,
          milestoneId: dto.milestoneId ?? null,
          quotationId: dto.quotationId ?? null,
          kind: dto.kind ?? (dto.milestoneId ? 'MILESTONE' : 'ONE_OFF'),
          currency: dto.currency ?? client.currency,
          issueDate,
          dueDate,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          vatRate: D(vatRate),
          vatAmount: totals.vatAmount,
          total: totals.total,
          notes: dto.notes,
          allowPartial: dto.allowPartial ?? false,
          minPartAmount: dto.minPartAmount !== undefined ? r2(dto.minPartAmount) : null,
          remindersEnabled: dto.remindersEnabled ?? true,
          recurrence:
            dto.kind === 'RECURRING' ? { interval: 'monthly', automation: 'coming-soon' } : undefined,
          // With its lines.
          lines: {
            create: dto.lines!.map((l, i) => ({
              description: l.description,
              details: l.details,
              quantity: D(l.quantity),
              unit: l.unit,
              unitPrice: r2(l.unitPrice),
              amount: totals.amounts[i],
              incomeAccountCode: l.incomeAccountCode ?? '4010',
              sort: i,
            })),
          },
        },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'invoice.create',
          entity: 'Invoice',
          entityId: invoice.id,
          summary: `${user.name} created draft ${number} for ${client.name} (${fmt(invoice.total, invoice.currency)}).`,
        },
        t,
      );
      // Return it.
      return invoice;
    }, tx);
    // Issue now if asked.
    if (dto.issue) return this.issue(created.id, user, tx);
    return created;
  }

  // update: edit a draft.
  async update(id: string, dto: InvoiceDto, user: AuthUser) {
    // Load it.
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: { lines: true, client: true },
    });
    // Must exist.
    if (!inv) throw new NotFoundException('Invoice not found.');
    // Only drafts can change.
    if (inv.status !== 'DRAFT')
      throw new BadRequestException(
        `${inv.number} has been issued and can no longer be edited. Void it and create a new one.`,
      );
    // All or nothing.
    const updated = await this.prisma.run(async (t) => {
      // New lines, or the old ones.
      const lines =
        dto.lines ??
        inv.lines.map((l) => ({
          description: l.description,
          details: l.details ?? undefined,
          quantity: D(l.quantity).toNumber(),
          unit: l.unit ?? undefined,
          unitPrice: D(l.unitPrice).toNumber(),
          incomeAccountCode: l.incomeAccountCode,
        }));
      // VAT rate.
      const vatRate = dto.vatRate ?? D(inv.vatRate).toNumber();
      // Discount.
      const discount =
        dto.discountPercent !== undefined
          ? { discountPercent: dto.discountPercent }
          : { discountAmount: dto.discountAmount ?? inv.discountAmount };
      // Recalculate.
      const totals = computeTotals(lines, { ...discount, vatRate });
      // Replace lines if sent.
      if (dto.lines) await t.invoiceLine.deleteMany({ where: { invoiceId: id } });
      // Save.
      const res = await t.invoice.update({
        where: { id },
        data: {
          projectId: dto.projectId ?? undefined,
          currency: dto.currency ?? undefined,
          issueDate: dto.issueDate ? parseDate(dto.issueDate) : undefined,
          dueDate: dto.dueDate ? parseDate(dto.dueDate) : undefined,
          notes: dto.notes ?? undefined,
          allowPartial: dto.allowPartial ?? undefined,
          minPartAmount: dto.minPartAmount !== undefined ? r2(dto.minPartAmount) : undefined,
          remindersEnabled: dto.remindersEnabled ?? undefined,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          vatRate: D(vatRate),
          vatAmount: totals.vatAmount,
          total: totals.total,
          lines: dto.lines
            ? {
                create: lines.map((l, i) => ({
                  description: l.description,
                  details: l.details,
                  quantity: D(l.quantity),
                  unit: l.unit,
                  unitPrice: r2(l.unitPrice),
                  amount: totals.amounts[i],
                  incomeAccountCode: l.incomeAccountCode ?? '4010',
                  sort: i,
                })),
              }
            : undefined,
        },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'invoice.update',
          entity: 'Invoice',
          entityId: id,
          summary: `${user.name} edited draft ${inv.number}.`,
        },
        t,
      );
      return res;
    });
    // Issue now if asked.
    if (dto.issue) return this.issue(id, user);
    return updated;
  }

  // ---------- issue / void ----------

  // issue: make an invoice official and post it.
  async issue(id: string, user: AuthUser, tx?: Tx) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // Load it.
      const inv = await t.invoice.findUnique({
        where: { id },
        include: { lines: { orderBy: { sort: 'asc' } }, client: true },
      });
      // Must exist.
      if (!inv) throw new NotFoundException('Invoice not found.');
      // Only a draft.
      if (inv.status !== 'DRAFT')
        throw new BadRequestException(
          `${inv.number} is already ${inv.status.toLowerCase().replace('_', ' ')}.`,
        );
      // Must be above zero.
      if (D(inv.total).lessThanOrEqualTo(0))
        throw new BadRequestException('An invoice must have a total above zero.');
      // Exchange rate on the issue date.
      const rate = await this.fx.rate(inv.currency, inv.issueDate, t);

      // Revenue per income account, with the discount spread pro rata (last account takes the remainder).
      // Income per account.
      const groups = new Map<string, Dec>();
      for (const l of inv.lines)
        groups.set(l.incomeAccountCode, (groups.get(l.incomeAccountCode) ?? D(0)).plus(l.amount));
      // Subtotal and discount.
      const subtotal = D(inv.subtotal);
      const discount = D(inv.discountAmount);
      const entries = [...groups.entries()];
      // Discount still to share.
      let discountLeft = discount;
      // Share the discount across accounts.
      const revenue = entries.map(([code, gross], idx) => {
        const share =
          idx === entries.length - 1
            ? discountLeft
            : r2(subtotal.isZero() ? 0 : discount.times(gross).dividedBy(subtotal));
        discountLeft = discountLeft.minus(share);
        return { code, netFx: r2(gross.minus(share)) };
      });
      // Amount owed, in naira.
      const arNgn = r2(D(inv.total).times(rate));
      // Labels for every journal line.
      const tag = { clientId: inv.clientId, projectId: inv.projectId, currency: inv.currency, fxRate: rate };
      // Hardware sales show discounts in their own account: revenue gross, discount as a debit.
      // Hardware shows discounts separately.
      const hwDiscount = inv.hardwareOrderId && !discount.isZero() ? r2(discount.times(rate)) : null;
      if (hwDiscount) revenue[0].netFx = r2(revenue[0].netFx.plus(discount));
      // Income credits.
      const credits: PostLine[] = revenue.map((r) => ({
        account: r.code,
        credit: r2(r.netFx.times(rate)),
        amountFx: r.netFx,
        description: 'Revenue',
        ...tag,
      }));
      // VAT credit.
      if (!D(inv.vatAmount).isZero())
        credits.push({
          account: '2310',
          credit: r2(D(inv.vatAmount).times(rate)),
          amountFx: inv.vatAmount,
          description: `VAT ${D(inv.vatRate).toString()}%`,
          ...tag,
        });
      // Absorb kobo rounding from FX conversion in the last credit line.
      // Fix rounding on the last line.
      const diff = arNgn.plus(hwDiscount ?? 0).minus(sum(credits.map((c) => c.credit)));
      if (!diff.isZero())
        credits[credits.length - 1].credit = D(credits[credits.length - 1].credit).plus(diff);

      // Post the entry.
      const entry = await this.ledger.post(
        {
          date: inv.issueDate,
          memo: `Invoice ${inv.number} issued to ${inv.client.name}`,
          source: 'INVOICE',
          sourceId: inv.id,
          postedById: user.id,
          lines: [
            {
              // The client owes us this.
              account: '1200',
              debit: arNgn,
              amountFx: inv.total,
              description: `Receivable ${inv.number}`,
              ...tag,
            },
            ...credits,
            ...(hwDiscount ? [{ account: '4190', debit: hwDiscount, description: 'Discount', ...tag }] : []),
          ],
        },
        t,
      );

      // Mark it issued.
      const updated = await t.invoice.update({
        where: { id },
        data: {
          status: 'ISSUED',
          fxRate: rate,
          issuedAt: new Date(),
          issuedById: user.id,
          journalEntryId: entry.id,
        },
      });
      // Mark the milestone invoiced.
      if (inv.milestoneId)
        await t.milestone.update({ where: { id: inv.milestoneId }, data: { status: 'INVOICED' } });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'invoice.issue',
          entity: 'Invoice',
          entityId: id,
          summary: `${user.name} issued ${inv.number} for ${fmt(inv.total, inv.currency)}; posted ${entry.number}.`,
        },
        t,
      );
      // Return it.
      return updated;
    }, tx);
  }

  // void: cancel an issued invoice.
  async void(id: string, reason: string, user: AuthUser) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // Find it.
      const inv = await t.invoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found.');
      // Not twice.
      if (inv.status === 'VOID') throw new BadRequestException(`${inv.number} is already void.`);
      // Hardware invoices use credit notes.
      if (inv.hardwareOrderId)
        throw new BadRequestException(
          `${inv.number} belongs to a hardware order. Raise a credit note instead of voiding it.`,
        );
      // Not once money has been paid.
      if (!D(inv.amountPaid).isZero())
        throw new BadRequestException(
          `${inv.number} has payments of ${fmt(inv.amountPaid, inv.currency)}. Refund or reallocate them before voiding.`,
        );
      // Reverse its journal.
      if (inv.journalEntryId) {
        await this.ledger.reverse(
          inv.journalEntryId,
          { memo: `Void of ${inv.number}: ${reason}`, userId: user.id, source: 'INVOICE_VOID' },
          t,
        );
      }
      // Switch off links.
      await t.paymentLink.updateMany({ where: { invoiceId: id }, data: { active: false } });
      // Free the milestone.
      if (inv.milestoneId)
        await t.milestone.update({ where: { id: inv.milestoneId }, data: { status: 'SCHEDULED' } });
      // Mark it void.
      const updated = await t.invoice.update({
        where: { id },
        data: { status: 'VOID', voidedAt: new Date(), voidReason: reason },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'invoice.void',
          entity: 'Invoice',
          entityId: id,
          summary: `${user.name} voided ${inv.number}: ${reason}`,
        },
        t,
      );
      return updated;
    });
  }

  // ---------- payments ----------

  /**
   * Apply a payment to an invoice inside the caller's transaction. Validates the amount,
   * updates amountPaid and status, closes links and the milestone when fully paid, and
   * returns the NGN amount by which receivables are relieved (at the invoice's booking rate).
   */
  // applyToInvoice: reduce what is owed.
  async applyToInvoice(tx: Tx, invoiceId: string, amount: Dec, currency: Currency) {
    // Find it.
    const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new NotFoundException('Invoice not found.');
    // It must be open.
    if (!isOpen(inv))
      throw new BadRequestException(
        `${inv.number} is ${inv.status.toLowerCase().replace('_', ' ')} and cannot take payments.`,
      );
    // Same currency.
    if (inv.currency !== currency)
      throw new BadRequestException(
        `${inv.number} is billed in ${inv.currency}; this payment is in ${currency}.`,
      );
    // Balance.
    const balance = balanceOf(inv);
    // Positive amount.
    if (amount.lessThanOrEqualTo(0)) throw new BadRequestException('The payment amount must be above zero.');
    // No overpaying.
    if (amount.greaterThan(balance))
      throw new BadRequestException(
        `Payment exceeds the balance of ${inv.number} (${fmt(balance, inv.currency)}).`,
      );
    // Paid before.
    const oldPaid = D(inv.amountPaid);
    // Paid after.
    const newPaid = r2(oldPaid.plus(amount));
    // The invoice's exchange rate.
    const rate = D(inv.fxRate);
    // Naira value cleared from what was owed.
    const relief = r2(newPaid.times(rate)).minus(r2(oldPaid.times(rate)));
    // Fully settled?
    const paid = newPaid.plus(D(inv.creditedAmount)).equals(D(inv.total));
    // Save.
    const updated = await tx.invoice.update({
      where: { id: inv.id },
      data: { amountPaid: newPaid, status: paid ? 'PAID' : 'PARTIALLY_PAID' },
    });
    // If so,
    if (paid) {
      // switch off links,
      await tx.paymentLink.updateMany({
        where: { invoiceId: inv.id, active: true },
        data: { active: false },
      });
      // and mark the milestone paid.
      if (inv.milestoneId)
        await tx.milestone.update({ where: { id: inv.milestoneId }, data: { status: 'PAID' } });
    }
    // Return the details.
    return { invoice: updated, before: inv, relief, rate, paid };
  }

  /** Cr 1200 at the invoice rate and the FX difference to 4900, given the debit lines. */
  // receivableCredits: the credit side of a payment.
  receivableCredits(inv: Invoice, amount: Dec, relief: Dec, debits: PostLine[]): PostLine[] {
    // Labels.
    const tag = { clientId: inv.clientId, projectId: inv.projectId };
    // Clear what the client owed.
    const lines: PostLine[] = [
      {
        account: '1200',
        credit: relief,
        currency: inv.currency,
        fxRate: inv.fxRate,
        amountFx: amount,
        description: `Payment on ${inv.number}`,
        ...tag,
      },
    ];
    // Exchange rate difference.
    const fxDiff = r2(sum(debits.map((d) => d.debit ?? 0)).minus(relief));
    // A gain is credited,
    if (fxDiff.isPositive())
      lines.push({ account: '4900', credit: fxDiff, description: `FX gain on ${inv.number}`, ...tag });
    // a loss is debited.
    if (fxDiff.isNegative())
      lines.push({ account: '4900', debit: fxDiff.abs(), description: `FX loss on ${inv.number}`, ...tag });
    // Return the lines.
    return lines;
  }

  // recordManualPayment: record money received outside Bachs.
  async recordManualPayment(id: string, dto: ManualPaymentDto, user: AuthUser, tx?: Tx) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // The invoice.
      const inv = await t.invoice.findUnique({ where: { id }, include: { client: true } });
      if (!inv) throw new NotFoundException('Invoice not found.');
      // Date.
      const date = parseDate(dto.date);
      // Amount.
      const amount = r2(dto.amount);
      // Apply it.
      const applied = await this.applyToInvoice(t, id, amount, inv.currency);
      // Rate on the payment date.
      const payRate = await this.fx.rate(inv.currency, date, t);
      // Which account.
      const bankCode = dto.bankAccountCode ?? BANK_FOR_CURRENCY[inv.currency];
      const bank = await t.bankAccount.findUnique({ where: { ledgerAccountCode: bankCode } });
      // Naira received.
      const receivedNgn = r2(amount.times(payRate));
      // Money in.
      const debits: PostLine[] = [
        {
          account: bankCode,
          debit: receivedNgn,
          currency: inv.currency,
          fxRate: payRate,
          amountFx: amount,
          description: `Received from ${inv.client.name}`,
          clientId: inv.clientId,
        },
      ];
      // Next reference.
      const ref = await this.counters.next('TXN', t);
      // Record the transaction.
      const txn = await t.transaction.create({
        data: {
          ref,
          direction: 'IN',
          source: 'MANUAL',
          status: 'SUCCESSFUL',
          amount,
          currency: inv.currency,
          fxRate: payRate,
          counterparty: inv.client.name,
          narration: `Payment for ${inv.number}`,
          bankRef: dto.reference ?? null,
          channel: dto.method.toLowerCase(),
          occurredAt: date,
          matchStatus: 'MATCHED',
          bankAccountId: bank?.id ?? null,
        },
      });
      // Post it.
      const entry = await this.ledger.post(
        {
          date,
          memo: `Payment received for ${inv.number} (${dto.method.replace('_', ' ').toLowerCase()})`,
          source: 'PAYMENT',
          sourceId: txn.id,
          postedById: user.id,
          lines: [...debits, ...this.receivableCredits(inv, amount, applied.relief, debits)],
        },
        t,
      );
      // Link the journal.
      await t.transaction.update({ where: { id: txn.id }, data: { journalEntryId: entry.id } });
      // Create the payment and receipt.
      const payment = await this.createPayment(t, {
        invoice: inv,
        amount,
        rate: payRate,
        method: dto.method,
        provider: 'manual',
        providerRef: null,
        fee: D(0),
        paidAt: date,
        journalEntryId: entry.id,
        transactionId: txn.id,
        metadata: { reference: dto.reference ?? null, recordedBy: user.name },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'invoice.payment',
          entity: 'Invoice',
          entityId: id,
          summary: `${user.name} recorded ${fmt(amount, inv.currency)} against ${inv.number}; receipt ${payment.receiptNumber}.`,
        },
        t,
      );
      // Return them.
      return { payment, invoice: applied.invoice };
    }, tx);
  }

  // createPayment: save a successful payment.
  async createPayment(
    t: Tx,
    p: {
      invoice: Invoice;
      amount: Dec;
      rate: Dec;
      method: PaymentMethod;
      provider: string;
      providerRef: string | null;
      fee: Dec;
      paidAt: Date;
      journalEntryId: string;
      transactionId: string;
      metadata?: Prisma.InputJsonValue;
    },
  ) {
    // Next receipt number.
    const receiptNumber = await this.counters.next('RCT', t, p.paidAt);
    // Save.
    return t.payment.create({
      data: {
        receiptNumber,
        invoiceId: p.invoice.id,
        hardwareOrderId: p.invoice.hardwareOrderId,
        clientId: p.invoice.clientId,
        amount: p.amount,
        currency: p.invoice.currency,
        fxRate: p.rate,
        method: p.method,
        provider: p.provider,
        providerRef: p.providerRef,
        fee: p.fee,
        status: 'SUCCESSFUL',
        paidAt: p.paidAt,
        verifiedAt: new Date(),
        journalEntryId: p.journalEntryId,
        transactionId: p.transactionId,
        metadata: p.metadata,
      },
    });
  }

  // ---------- payment links ----------

  // createLink: a payment link for an invoice.
  async createLink(id: string, dto: LinkDto, user: AuthUser, tx?: Tx) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // Find the invoice.
      const inv = await t.invoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found.');
      // Must be issued and unpaid.
      if (!isOpen(inv)) throw new BadRequestException(`Issue ${inv.number} before creating a payment link.`);
      // Balance.
      const balance = balanceOf(inv);
      // Not more than owed.
      if (dto.amount !== undefined && r2(dto.amount).greaterThan(balance))
        throw new BadRequestException(
          `The link amount is more than the balance of ${inv.number} (${fmt(balance, inv.currency)}).`,
        );
      // Naira only.
      if (inv.currency !== 'NGN')
        throw new BadRequestException(
          `Bachs takes naira only, so ${inv.number} (${inv.currency}) cannot have a payment link.`,
        );
      // Card and transfer by default.
      const methods: PaymentMethod[] = dto.methods?.length ? dto.methods : ['CARD', 'VIRTUAL_ACCOUNT'];
      // Expires the day after the due date.
      const expiresAt = dto.expiresAt
        ? new Date(dto.expiresAt)
        : new Date(addDays(inv.dueDate, 1).getTime() + 86_399_000);
      // Must be in the future.
      if (expiresAt < new Date()) throw new BadRequestException('The expiry date must be in the future.');
      // Save with a random token.
      const link = await t.paymentLink.create({
        data: {
          token: randomBytes(16).toString('base64url'),
          invoiceId: id,
          amount: dto.amount !== undefined ? r2(dto.amount) : null,
          allowPartial: dto.allowPartial ?? inv.allowPartial,
          methods,
          expiresAt,
          createdById: user.id,
        },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'link.create',
          entity: 'Invoice',
          entityId: id,
          summary: `${user.name} created a payment link for ${inv.number} (${methods.map((m) => m.toLowerCase().replace('_', ' ')).join(', ')}).`,
        },
        t,
      );
      // Return it with its address.
      return { ...link, url: linkUrl(link.token) };
    }, tx);
  }

  // deactivateLink: switch a link off.
  async deactivateLink(linkId: string, user: AuthUser) {
    // Find it.
    const link = await this.prisma.paymentLink.findUnique({
      where: { id: linkId },
      include: { invoice: true },
    });
    // Must exist.
    if (!link) throw new NotFoundException('Payment link not found.');
    // Mark inactive.
    await this.prisma.paymentLink.update({ where: { id: linkId }, data: { active: false } });
    // Audit line.
    await this.audit.log({
      userId: user.id,
      action: 'link.disable',
      entity: 'Invoice',
      entityId: link.invoiceId ?? link.hardwareOrderId,
      summary: `${user.name} disabled a payment link for ${link.invoice?.number ?? 'a hardware order'}.`,
    });
    // Confirm.
    return { ok: true };
  }
}
