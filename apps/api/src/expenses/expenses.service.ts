import { saveReceipt } from './receipt-storage';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ExpenseCategory, Prisma } from '@prisma/client';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { LedgerService } from '../core/ledger.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { AuthUser, FINANCE } from '../common/decorators';
import { D, fmt, r2, sum } from '../common/money';
import { parseDate, today } from '../common/dates';
import { BANK_FOR_CURRENCY } from '../invoices/invoices.service';
import { ExpenseDto, PayExpenseDto } from './expenses.dto';

// Ledger account for each category.
export const CATEGORY_ACCOUNT: Record<ExpenseCategory, string> = {
  OFFICE: '5400',
  SOFTWARE: '5310',
  CLOUD: '5300',
  SALARIES: '5200',
  CONTRACTOR: '5100',
  MARKETING: '5500',
  TRAVEL: '5600',
  EQUIPMENT: '5700',
  UTILITIES: '5410',
  PROFESSIONAL: '5800',
  MISC: '5990',
};

/** The life of an expense: draft, submitted, approved, paid. Staff only see their own. */
@Injectable()
export class ExpensesService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private ledger: LedgerService,
    private audit: AuditService,
    private fx: FxService,
    private approvals: ApprovalsService,
  ) {}

  // onModuleInit: say what happens when an expense is decided.
  onModuleInit() {
    this.approvals.register('EXPENSE', {
      // Approved:
      onApprove: async (tx, req, user) => {
        // load it,
        const e = await tx.expense.findUniqueOrThrow({ where: { id: req.refId } });
        // it must be waiting,
        if (e.status !== 'PENDING_APPROVAL')
          throw new BadRequestException(`${e.number} is not awaiting approval.`);
        const ngn = r2(D(e.amount).times(e.fxRate));
        const fx = { currency: e.currency, fxRate: e.fxRate, amountFx: e.amount };
        // post it as owed to the payee,
        const entry = await this.ledger.post(
          {
            date: e.expenseDate,
            memo: `Expense ${e.number}: ${e.payee} — ${e.description}`,
            source: 'EXPENSE',
            sourceId: e.id,
            postedById: user.id,
            lines: [
              {
                account: CATEGORY_ACCOUNT[e.category],
                debit: ngn,
                projectId: e.projectId,
                description: e.description,
                ...fx,
              },
              {
                account: '2100',
                credit: ngn,
                description: `Payable to ${e.payee}`,
                projectId: e.projectId,
                ...fx,
              },
            ],
          },
          tx,
        );
        // and mark it approved.
        await tx.expense.update({
          where: { id: e.id },
          data: {
            status: 'APPROVED',
            approvedById: user.id,
            approvedAt: new Date(),
            accrualJournalId: entry.id,
            rejectedReason: null,
          },
        });
      },
      // Rejected: keep the reason.
      onReject: async (tx, req, _user, comment) => {
        await tx.expense.update({
          where: { id: req.refId },
          data: { status: 'REJECTED', rejectedReason: comment },
        });
      },
    });
  }

  // isFinance: may this user act on others' expenses?
  private isFinance(u: AuthUser) {
    return FINANCE.includes(u.role);
  }

  // scope: staff see only their own.
  private scope(user: AuthUser, mine?: boolean): Prisma.ExpenseWhereInput {
    return user.role === 'STAFF' || mine ? { submittedById: user.id } : {};
  }

  // list: expenses with filters.
  async list(
    q: { status?: string; category?: string; projectId?: string; from?: string; to?: string; mine?: string },
    user: AuthUser,
  ) {
    // Start from what the user may see.
    const where: Prisma.ExpenseWhereInput = { ...this.scope(user, q.mine === 'true') };
    // Status.
    if (q.status) where.status = q.status as Prisma.ExpenseWhereInput['status'];
    // Category.
    if (q.category) where.category = q.category as ExpenseCategory;
    // Project.
    if (q.projectId) where.projectId = q.projectId;
    // Dates.
    if (q.from || q.to)
      where.expenseDate = {
        ...(q.from ? { gte: parseDate(q.from) } : {}),
        ...(q.to ? { lte: parseDate(q.to) } : {}),
      };
    // Load up to 500.
    const rows = await this.prisma.expense.findMany({
      where,
      orderBy: [{ expenseDate: 'desc' }, { number: 'desc' }],
      include: { project: { select: { id: true, name: true, code: true } } },
      take: 500,
    });
    // User names.
    const users = new Map(
      (await this.prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]),
    );
    // Add naira value, names and account; hide the file path.
    return rows.map((e) => ({
      ...e,
      amountNgn: r2(D(e.amount).times(e.fxRate)),
      submittedBy: e.submittedById ? users.get(e.submittedById) : null,
      approvedBy: e.approvedById ? users.get(e.approvedById) : null,
      accountCode: CATEGORY_ACCOUNT[e.category],
      hasReceipt: !!e.receiptPath,
      receiptPath: undefined,
    }));
  }

  // summary: spending figures.
  async summary(user: AuthUser, from?: string, to?: string) {
    // Range, this year by default.
    const start = parseDate(from, new Date(Date.UTC(today().getUTCFullYear(), 0, 1)));
    const end = parseDate(to, today());
    // Everything visible.
    const all = await this.prisma.expense.findMany({ where: this.scope(user) });
    // Value in naira.
    const ngn = (e: { amount: Prisma.Decimal; fxRate: Prisma.Decimal }) => r2(D(e.amount).times(e.fxRate));
    // Approved or paid in range.
    const inRange = all.filter(
      (e) =>
        e.expenseDate >= start && e.expenseDate <= end && (e.status === 'APPROVED' || e.status === 'PAID'),
    );
    // Waiting for approval.
    const pending = all.filter((e) => e.status === 'PENDING_APPROVAL');
    // Approved but unpaid.
    const unpaid = all.filter((e) => e.status === 'APPROVED');
    // Spend by category.
    const byCat = new Map<string, Prisma.Decimal>();
    for (const e of inRange) byCat.set(e.category, (byCat.get(e.category) ?? D(0)).plus(ngn(e)));
    // Budgets of active projects.
    const budgets = await this.prisma.project.aggregate({
      where: { status: 'ACTIVE' },
      _sum: { budget: true },
    });
    // Return the figures.
    return {
      from: start,
      to: end,
      spent: sum(inRange.map(ngn)),
      activeProjectBudget: budgets._sum.budget ?? D(0),
      pendingApproval: { count: pending.length, amount: sum(pending.map(ngn)) },
      approvedUnpaid: { count: unpaid.length, amount: sum(unpaid.map(ngn)) },
      missingReceipts: all.filter((e) => e.status !== 'DRAFT' && e.status !== 'REJECTED' && !e.receiptPath)
        .length,
      byCategory: [...byCat.entries()]
        .map(([category, amount]) => ({
          category,
          account: CATEGORY_ACCOUNT[category as ExpenseCategory],
          amount,
        }))
        .sort((a, b) => b.amount.comparedTo(a.amount)),
    };
  }

  // get: one expense.
  async get(id: string, user: AuthUser) {
    // Load it.
    const e = await this.prisma.expense.findUnique({
      where: { id },
      include: { project: { select: { id: true, name: true, code: true, budget: true } } },
    });
    // Must exist.
    if (!e) throw new NotFoundException('Expense not found.');
    // Staff see only their own.
    if (user.role === 'STAFF' && e.submittedById !== user.id)
      throw new ForbiddenException('You can only see your own expenses.');
    // Its journal entries.
    const journals = await this.prisma.journalEntry.findMany({
      where: { id: { in: [e.accrualJournalId, e.paymentJournalId].filter(Boolean) as string[] } },
      include: { lines: { include: { account: { select: { code: true, name: true } } } } },
    });
    // Its history.
    const activity = await this.audit.list('Expense', id, 50);
    // Return it.
    return {
      ...e,
      amountNgn: r2(D(e.amount).times(e.fxRate)),
      hasReceipt: !!e.receiptPath,
      receiptPath: undefined,
      accountCode: CATEGORY_ACCOUNT[e.category],
      journals,
      activity,
    };
  }

  // create: record an expense.
  async create(dto: ExpenseDto, user: AuthUser, tx?: Tx) {
    // Required fields.
    if (!dto.payee || !dto.description || !dto.category || !dto.amount)
      throw new BadRequestException('Enter the payee, description, category and amount.');
    // All or nothing.
    const created = await this.prisma.run(async (t) => {
      // Date, currency and rate.
      const date = parseDate(dto.expenseDate);
      const currency = dto.currency ?? 'NGN';
      const rate = await this.fx.rate(currency, date, t);
      // Valid project.
      if (dto.projectId && !(await t.project.findUnique({ where: { id: dto.projectId } })))
        throw new BadRequestException('Choose a valid project.');
      // Next number.
      const number = await this.counters.next('EXP', t, date);
      // Save.
      const e = await t.expense.create({
        data: {
          number,
          payee: dto.payee!,
          description: dto.description!,
          category: dto.category!,
          amount: r2(dto.amount!),
          currency,
          fxRate: rate,
          expenseDate: date,
          projectId: dto.projectId ?? null,
          paidFrom: dto.paidFrom ?? null,
          submittedById: user.id,
        },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'expense.create',
          entity: 'Expense',
          entityId: e.id,
          summary: `${user.name} recorded ${number}: ${e.payee}, ${fmt(e.amount, e.currency)}.`,
        },
        t,
      );
      return e;
    }, tx);
    // Submit now if asked.
    if (dto.submit) return this.submit(created.id, user, tx);
    return created;
  }

  // update: edit an expense.
  async update(id: string, dto: ExpenseDto, user: AuthUser) {
    // Find it.
    const e = await this.prisma.expense.findUnique({ where: { id } });
    // Must exist.
    if (!e) throw new NotFoundException('Expense not found.');
    // Owner or finance.
    const owner = e.submittedById === user.id;
    if (!owner && !this.isFinance(user)) throw new ForbiddenException('You can only edit your own expenses.');
    // Before submission anything can change.
    if (e.status === 'DRAFT' || e.status === 'REJECTED') {
      const date = dto.expenseDate ? parseDate(dto.expenseDate) : e.expenseDate;
      const currency = dto.currency ?? e.currency;
      const rate = await this.fx.rate(currency, date);
      // Save.
      const updated = await this.prisma.expense.update({
        where: { id },
        data: {
          payee: dto.payee,
          description: dto.description,
          category: dto.category,
          amount: dto.amount !== undefined ? r2(dto.amount) : undefined,
          currency,
          fxRate: rate,
          expenseDate: date,
          projectId: dto.projectId === undefined ? undefined : dto.projectId || null,
          paidFrom: dto.paidFrom,
        },
      });
      // Audit line.
      await this.audit.log({
        userId: user.id,
        action: 'expense.update',
        entity: 'Expense',
        entityId: id,
        summary: `${user.name} edited ${e.number}.`,
      });
      // Submit if asked.
      if (dto.submit) return this.submit(id, user);
      return updated;
    }
    // After submission only the project tag can change, by Founder or Finance.
    // Did they try to change anything else?
    const changingOther = (
      ['payee', 'description', 'category', 'amount', 'currency', 'expenseDate'] as const
    ).some((k) => dto[k] !== undefined);
    if (changingOther)
      throw new BadRequestException(`${e.number} has been submitted. Only the project tag can change now.`);
    // Nothing to do.
    if (dto.projectId === undefined) return e;
    // Only finance can re-tag.
    if (!this.isFinance(user))
      throw new ForbiddenException('Only the Founder or a Finance Admin can re-tag a submitted expense.');
    // All or nothing.
    return this.prisma.run(async (tx) => {
      const projectId = dto.projectId || null;
      // Change the project.
      const updated = await tx.expense.update({ where: { id }, data: { projectId } });
      // And on its journal lines.
      if (e.accrualJournalId) {
        await tx.journalLine.updateMany({ where: { entryId: e.accrualJournalId }, data: { projectId } });
      }
      const p = projectId ? await tx.project.findUnique({ where: { id: projectId } }) : null;
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'expense.retag',
          entity: 'Expense',
          entityId: id,
          summary: `${user.name} re-tagged ${e.number} to ${p ? p.name : 'no project'}.`,
        },
        tx,
      );
      return updated;
    });
  }

  // submit: send for approval.
  async submit(id: string, user: AuthUser, tx?: Tx) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // Find it.
      const e = await t.expense.findUnique({ where: { id } });
      if (!e) throw new NotFoundException('Expense not found.');
      // Own, or finance.
      if (e.submittedById !== user.id && !this.isFinance(user))
        throw new ForbiddenException('You can only submit your own expenses.');
      // Draft or rejected only.
      if (e.status !== 'DRAFT' && e.status !== 'REJECTED')
        throw new BadRequestException(`${e.number} is already ${e.status.toLowerCase().replace('_', ' ')}.`);
      // Mark as waiting.
      const updated = await t.expense.update({
        where: { id },
        data: { status: 'PENDING_APPROVAL', rejectedReason: null },
      });
      // Raise the approval request.
      await this.approvals.create(
        {
          type: 'EXPENSE',
          refId: e.id,
          title: `${e.number} · ${e.payee} — ${e.description}`,
          amount: r2(D(e.amount).times(e.fxRate)),
          currency: 'NGN',
          requestedById: e.submittedById ?? user.id,
        },
        t,
      );
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'expense.submit',
          entity: 'Expense',
          entityId: id,
          summary: `${user.name} submitted ${e.number} (${fmt(e.amount, e.currency)}) for approval.`,
        },
        t,
      );
      return updated;
    }, tx);
  }

  // pay: settle an approved expense.
  async pay(id: string, dto: PayExpenseDto, user: AuthUser, tx?: Tx) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // Find it.
      const e = await t.expense.findUnique({ where: { id } });
      if (!e) throw new NotFoundException('Expense not found.');
      // Must be approved.
      if (e.status !== 'APPROVED')
        throw new BadRequestException(
          `${e.number} must be approved before it is paid. It is ${e.status.toLowerCase().replace('_', ' ')}.`,
        );
      // Date.
      const date = parseDate(dto.date);
      // Which account.
      const bankCode = dto.bankAccountCode ?? e.paidFrom ?? BANK_FOR_CURRENCY[e.currency];
      const bank = await t.bankAccount.findUnique({ where: { ledgerAccountCode: bankCode } });
      if (!bank) throw new BadRequestException('Choose the bank account the expense was paid from.');
      // Naira value.
      const ngn = r2(D(e.amount).times(e.fxRate));
      // Post the payment.
      const entry = await this.ledger.post(
        {
          date,
          memo: `Payment of ${e.number} to ${e.payee}`,
          source: 'EXPENSE_PAYMENT',
          sourceId: e.id,
          postedById: user.id,
          lines: [
            { account: '2100', debit: ngn, projectId: e.projectId, description: `Settle ${e.number}` },
            { account: bankCode, credit: ngn, description: e.payee },
          ],
        },
        t,
      );
      // Record the bank transaction.
      const ref = await this.counters.next('TXN', t, date);
      await t.transaction.create({
        data: {
          ref,
          direction: 'OUT',
          source: 'MANUAL',
          status: 'SUCCESSFUL',
          amount: e.amount,
          currency: e.currency,
          fxRate: e.fxRate,
          counterparty: e.payee,
          narration: `${e.number}: ${e.description}`,
          bankRef: dto.reference ?? null,
          channel: 'transfer',
          occurredAt: date,
          matchStatus: 'MATCHED',
          bankAccountId: bank.id,
          expenseId: e.id,
          journalEntryId: entry.id,
        },
      });
      // Mark it paid.
      const updated = await t.expense.update({
        where: { id },
        data: { status: 'PAID', paidAt: date, paidFrom: bankCode, paymentJournalId: entry.id },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'expense.pay',
          entity: 'Expense',
          entityId: id,
          summary: `${user.name} paid ${e.number} to ${e.payee} from ${bank.name} (${fmt(e.amount, e.currency)}).`,
        },
        t,
      );
      return updated;
    }, tx);
  }

  // attachReceipt: store a receipt.
  async attachReceipt(
    id: string,
    file: { buffer: Buffer; mimetype: string; originalname: string },
    user: AuthUser,
  ) {
    // Find the expense.
    const e = await this.prisma.expense.findUnique({ where: { id } });
    if (!e) throw new NotFoundException('Expense not found.');
    // Own, or finance.
    if (e.submittedById !== user.id && !this.isFinance(user))
      throw new ForbiddenException('You can only attach receipts to your own expenses.');
    // Save the file.
    const stored = await saveReceipt(file);
    // Remember where it is.
    await this.prisma.expense.update({
      where: { id },
      data: { receiptPath: stored, receiptName: file.originalname.slice(0, 200) },
    });
    // Audit line.
    await this.audit.log({
      userId: user.id,
      action: 'expense.receipt',
      entity: 'Expense',
      entityId: id,
      summary: `${user.name} attached a receipt to ${e.number}.`,
    });
    return { ok: true, receiptName: file.originalname };
  }

  // receiptFile: where a receipt is stored.
  async receiptFile(id: string, user: AuthUser) {
    // Find the expense.
    const e = await this.prisma.expense.findUnique({ where: { id } });
    // Must have one.
    if (!e || !e.receiptPath) throw new NotFoundException('No receipt is attached to this expense.');
    // Staff see only their own.
    if (user.role === 'STAFF' && e.submittedById !== user.id)
      throw new ForbiddenException('You can only see your own receipts.');
    return { path: e.receiptPath, name: e.receiptName ?? 'receipt' };
  }
}
