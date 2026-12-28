import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalRequest, ApprovalStatus, ApprovalType, Currency } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser } from '../common/decorators';
import { D, Dec, fmt, r2 } from '../common/money';

// What happens after a decision, for each request type.
export interface ApprovalHandler {
  // Run when approved.
  onApprove(tx: Tx, req: ApprovalRequest, user: AuthUser, comment?: string): Promise<void>;
  // Run when rejected.
  onReject(tx: Tx, req: ApprovalRequest, user: AuthUser, comment: string): Promise<void>;
}

@Injectable()
export class ApprovalsService {
  // The handlers, by type.
  private handlers = new Map<ApprovalType, ApprovalHandler>();

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private settings: SettingsService,
  ) {}

  // register: a module says how to handle its type.
  register(type: ApprovalType, handler: ApprovalHandler) {
    this.handlers.set(type, handler);
  }

  async create(
    input: {
      type: ApprovalType;
      refId: string;
      title: string;
      amount: Dec;
      currency: Currency;
      requestedById?: string | null;
    },
    tx: Tx,
  ) {
    // One open request per object.
    await tx.approvalRequest.updateMany({
      where: { type: input.type, refId: input.refId, status: 'PENDING' },
      data: { status: 'REJECTED', comment: 'Superseded by a new request.', decidedAt: new Date() },
      // create: open an approval request.
    });
    return tx.approvalRequest.create({ data: { ...input, amount: r2(input.amount) } });
  }

  /** Who can decide this request? Returns a reason when the user cannot. */
  // canDecide: who may decide; returns why not.
  async canDecide(req: ApprovalRequest, user: AuthUser, amountNgn: Dec): Promise<string | null> {
    // The founder can decide anything.
    if (user.role === 'FOUNDER') return null;
    // Nobody else approves their own request.
    if (req.requestedById === user.id) return 'You cannot approve your own request. Ask the Founder.';
    // Only expenses can go to others,
    if (req.type !== 'EXPENSE') return 'Only the Founder can decide discount and refund approvals.';
    // and only to Finance Admin,
    if (user.role !== 'FINANCE_ADMIN') return 'Only the Founder or a Finance Admin can approve expenses.';
    const policy = await this.settings.get('policy');
    // and only up to the limit.
    if (amountNgn.greaterThan(policy.expenseApprovalThreshold)) {
      return `Expenses above ${fmt(policy.expenseApprovalThreshold)} need the Founder’s approval.`;
    }
    return null;
  }

  // list: requests with the facts needed to decide.
  async list(status: ApprovalStatus | undefined, user: AuthUser) {
    // Latest 200.
    const reqs = await this.prisma.approvalRequest.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    // People involved.
    const userIds = [
      ...new Set(reqs.flatMap((r) => [r.requestedById, r.decidedById]).filter(Boolean)),
    ] as string[];
    // Look them up.
    const users = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, role: true },
        })
      ).map((u) => [u.id, u]),
    );
    // The expenses
    const expenseIds = reqs.filter((r) => r.type === 'EXPENSE').map((r) => r.refId);
    // and quotations referred to.
    const quoteIds = reqs.filter((r) => r.type === 'QUOTATION_DISCOUNT').map((r) => r.refId);
    // Load the expenses.
    const expenses = new Map(
      (
        await this.prisma.expense.findMany({
          where: { id: { in: expenseIds } },
          include: { project: { select: { id: true, name: true, code: true, budget: true } } },
        })
      ).map((e) => [e.id, e]),
    );
    // Load the quotations.
    const quotes = new Map(
      (
        await this.prisma.quotation.findMany({
          where: { id: { in: quoteIds } },
          include: { client: { select: { name: true } } },
        })
      ).map((q) => [q.id, q]),
    );
    // Approval limits.
    const policy = await this.settings.get('policy');

    const out = [];
    // For each request:
    for (const r of reqs) {
      const expense = expenses.get(r.refId);
      const quotation = quotes.get(r.refId);
      // amount in naira.
      let amountNgn = r2(D(r.amount));
      // Checks to show.
      const checks: { label: string; ok: boolean; detail: string }[] = [];
      // For an expense:
      if (expense) {
        amountNgn = r2(D(expense.amount).times(expense.fxRate));
        // is there a receipt?
        checks.push({
          label: 'Receipt attached',
          ok: !!expense.receiptPath,
          detail: expense.receiptPath ? (expense.receiptName ?? 'Receipt on file') : 'No receipt uploaded',
        });
        // Is there a similar one within 30 days?
        const dup = await this.prisma.expense.count({
          where: {
            id: { not: expense.id },
            payee: { equals: expense.payee, mode: 'insensitive' },
            amount: expense.amount,
            status: { not: 'REJECTED' },
            expenseDate: {
              gte: new Date(expense.expenseDate.getTime() - 30 * 86_400_000),
              lte: new Date(expense.expenseDate.getTime() + 30 * 86_400_000),
            },
          },
        });
        checks.push({
          label: 'No duplicate',
          ok: dup === 0,
          detail: dup
            ? `${dup} similar expense${dup > 1 ? 's' : ''} to ${expense.payee} within 30 days`
            : 'No similar expense in 30 days',
        });
        // Is it within the project budget?
        if (expense.project?.budget) {
          // Spent so far.
          const spent = await this.prisma.$queryRaw<{ s: string | null }[]>`
            SELECT SUM(l.debit - l.credit)::text AS s FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId"
            WHERE l."projectId" = ${expense.project.id} AND a.type = 'EXPENSE'`;
          // What is left.
          const remaining = D(expense.project.budget).minus(D(spent[0]?.s ?? 0));
          checks.push({
            label: 'Within project budget',
            ok: remaining.greaterThanOrEqualTo(amountNgn),
            detail: `${fmt(remaining)} of budget remaining`,
          });
        } else {
          checks.push({
            label: 'Within project budget',
            ok: true,
            detail: expense.project ? 'Project has no budget set' : 'Not tagged to a project',
          });
        }
      }
      // Who can approve it.
      const chain =
        r.type === 'EXPENSE'
          ? amountNgn.greaterThan(policy.expenseApprovalThreshold)
            ? ['Founder']
            : ['Finance Admin', 'or Founder']
          : ['Founder'];
      // Why this user cannot, if so.
      const blockReason = r.status === 'PENDING' ? await this.canDecide(r, user, amountNgn) : null;
      // Add to the list.
      out.push({
        ...r,
        amountNgn,
        requestedBy: r.requestedById ? (users.get(r.requestedById) ?? null) : null,
        decidedBy: r.decidedById ? (users.get(r.decidedById) ?? null) : null,
        expense: expense ?? null,
        quotation: quotation
          ? {
              id: quotation.id,
              number: quotation.number,
              title: quotation.title,
              client: quotation.client.name,
              discountPercent: quotation.discountPercent,
              discountAmount: quotation.discountAmount,
              total: quotation.total,
              currency: quotation.currency,
            }
          : null,
        checks,
        chain,
        canDecide: r.status === 'PENDING' && !blockReason,
        blockReason,
      });
    }
    return out;
  }

  // decide: approve or reject a request.
  async decide(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    comment: string | undefined,
    user: AuthUser,
    tx?: Tx,
  ) {
    // A rejection needs a reason.
    if (decision === 'REJECT' && !comment?.trim())
      throw new BadRequestException('Add a comment explaining why you are rejecting this request.');
    return this.prisma.run(async (t) => {
      // Load it.
      const req = await t.approvalRequest.findUnique({ where: { id } });
      if (!req) throw new NotFoundException('Approval request not found.');
      // Only once.
      if (req.status !== 'PENDING')
        throw new BadRequestException(`This request has already been ${req.status.toLowerCase()}.`);
      // Amount in naira.
      let amountNgn = D(req.amount);
      if (req.type === 'EXPENSE') {
        const e = await t.expense.findUnique({ where: { id: req.refId } });
        if (e) amountNgn = r2(D(e.amount).times(e.fxRate));
      }
      // Check permission.
      const reason = await this.canDecide(req, user, amountNgn);
      if (reason) throw new ForbiddenException(reason);
      const status: ApprovalStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      // Save the decision.
      const updated = await t.approvalRequest.update({
        where: { id },
        data: { status, decidedById: user.id, decidedAt: new Date(), comment: comment?.trim() || null },
      });
      // Run the follow-up for this type.
      const handler = this.handlers.get(req.type);
      if (handler) {
        if (decision === 'APPROVE') await handler.onApprove(t, updated, user, comment);
        else await handler.onReject(t, updated, user, comment!.trim());
      }
      // Record it.
      await this.audit.log(
        {
          userId: user.id,
          action: `approval.${status.toLowerCase()}`,
          entity: 'ApprovalRequest',
          entityId: id,
          summary: `${user.name} ${status.toLowerCase()} “${req.title}”${comment ? `: ${comment.trim()}` : '.'}`,
        },
        t,
      );
      return updated;
    }, tx);
  }

  // pendingCount: how many are waiting.
  pendingCount() {
    return this.prisma.approvalRequest.count({ where: { status: 'PENDING' } });
  }
}
