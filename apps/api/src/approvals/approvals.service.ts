import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalRequest, ApprovalStatus, ApprovalType, Currency } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser } from '../common/decorators';
import { D, Dec, fmt, r2 } from '../common/money';

export interface ApprovalHandler {
  onApprove(tx: Tx, req: ApprovalRequest, user: AuthUser, comment?: string): Promise<void>;
  onReject(tx: Tx, req: ApprovalRequest, user: AuthUser, comment: string): Promise<void>;
}

@Injectable()
export class ApprovalsService {
  private handlers = new Map<ApprovalType, ApprovalHandler>();

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private settings: SettingsService,
  ) {}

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
    });
    return tx.approvalRequest.create({ data: { ...input, amount: r2(input.amount) } });
  }

  /** Who can decide this request? Returns a reason when the user cannot. */
  async canDecide(req: ApprovalRequest, user: AuthUser, amountNgn: Dec): Promise<string | null> {
    if (user.role === 'FOUNDER') return null;
    if (req.requestedById === user.id) return 'You cannot approve your own request. Ask the Founder.';
    if (req.type !== 'EXPENSE') return 'Only the Founder can decide discount and refund approvals.';
    if (user.role !== 'FINANCE_ADMIN') return 'Only the Founder or a Finance Admin can approve expenses.';
    const policy = await this.settings.get('policy');
    if (amountNgn.greaterThan(policy.expenseApprovalThreshold)) {
      return `Expenses above ${fmt(policy.expenseApprovalThreshold)} need the Founder’s approval.`;
    }
    return null;
  }

  async list(status: ApprovalStatus | undefined, user: AuthUser) {
    const reqs = await this.prisma.approvalRequest.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const userIds = [
      ...new Set(reqs.flatMap((r) => [r.requestedById, r.decidedById]).filter(Boolean)),
    ] as string[];
    const users = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, role: true },
        })
      ).map((u) => [u.id, u]),
    );
    const expenseIds = reqs.filter((r) => r.type === 'EXPENSE').map((r) => r.refId);
    const quoteIds = reqs.filter((r) => r.type === 'QUOTATION_DISCOUNT').map((r) => r.refId);
    const expenses = new Map(
      (
        await this.prisma.expense.findMany({
          where: { id: { in: expenseIds } },
          include: { project: { select: { id: true, name: true, code: true, budget: true } } },
        })
      ).map((e) => [e.id, e]),
    );
    const quotes = new Map(
      (
        await this.prisma.quotation.findMany({
          where: { id: { in: quoteIds } },
          include: { client: { select: { name: true } } },
        })
      ).map((q) => [q.id, q]),
    );
    const policy = await this.settings.get('policy');

    const out = [];
    for (const r of reqs) {
      const expense = expenses.get(r.refId);
      const quotation = quotes.get(r.refId);
      let amountNgn = r2(D(r.amount));
      const checks: { label: string; ok: boolean; detail: string }[] = [];
      if (expense) {
        amountNgn = r2(D(expense.amount).times(expense.fxRate));
        checks.push({
          label: 'Receipt attached',
          ok: !!expense.receiptPath,
          detail: expense.receiptPath ? (expense.receiptName ?? 'Receipt on file') : 'No receipt uploaded',
        });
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
        if (expense.project?.budget) {
          const spent = await this.prisma.$queryRaw<{ s: string | null }[]>`
            SELECT SUM(l.debit - l.credit)::text AS s FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId"
            WHERE l."projectId" = ${expense.project.id} AND a.type = 'EXPENSE'`;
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
      const chain =
        r.type === 'EXPENSE'
          ? amountNgn.greaterThan(policy.expenseApprovalThreshold)
            ? ['Founder']
            : ['Finance Admin', 'or Founder']
          : ['Founder'];
      const blockReason = r.status === 'PENDING' ? await this.canDecide(r, user, amountNgn) : null;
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

  async decide(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    comment: string | undefined,
    user: AuthUser,
    tx?: Tx,
  ) {
    if (decision === 'REJECT' && !comment?.trim())
      throw new BadRequestException('Add a comment explaining why you are rejecting this request.');
    return this.prisma.run(async (t) => {
      const req = await t.approvalRequest.findUnique({ where: { id } });
      if (!req) throw new NotFoundException('Approval request not found.');
      if (req.status !== 'PENDING')
        throw new BadRequestException(`This request has already been ${req.status.toLowerCase()}.`);
      let amountNgn = D(req.amount);
      if (req.type === 'EXPENSE') {
        const e = await t.expense.findUnique({ where: { id: req.refId } });
        if (e) amountNgn = r2(D(e.amount).times(e.fxRate));
      }
      const reason = await this.canDecide(req, user, amountNgn);
      if (reason) throw new ForbiddenException(reason);
      const status: ApprovalStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const updated = await t.approvalRequest.update({
        where: { id },
        data: { status, decidedById: user.id, decidedAt: new Date(), comment: comment?.trim() || null },
      });
      const handler = this.handlers.get(req.type);
      if (handler) {
        if (decision === 'APPROVE') await handler.onApprove(t, updated, user, comment);
        else await handler.onReject(t, updated, user, comment!.trim());
      }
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

  pendingCount() {
    return this.prisma.approvalRequest.count({ where: { status: 'PENDING' } });
  }
}
