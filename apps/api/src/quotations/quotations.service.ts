import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma, Quotation } from '@prisma/client';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser } from '../common/decorators';
import { computeTotals } from '../common/invoice-utils';
import { D, fmt, r2, sum } from '../common/money';
import { addDays, parseDate, today } from '../common/dates';
import { InvoicesService } from '../invoices/invoices.service';
import { ProjectsService } from '../projects/projects.service';
import { ConvertDto, QuotationDto, ScheduleItemDto } from './quotations.dto';

// Payment stages as stored.
type Schedule = { name: string; percent: number }[];

@Injectable()
export class QuotationsService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
    private settings: SettingsService,
    private approvals: ApprovalsService,
    private invoices: InvoicesService,
    private projects: ProjectsService,
  ) {}

  // onModuleInit: say what happens when a discount is decided.
  onModuleInit() {
    this.approvals.register('QUOTATION_DISCOUNT', {
      // Approved: record it.
      onApprove: async (tx, req, user) => {
        const q = await tx.quotation.findUniqueOrThrow({ where: { id: req.refId } });
        await this.audit.log(
          {
            userId: user.id,
            action: 'quotation.discount.approved',
            entity: 'Quotation',
            entityId: q.id,
            summary: `${user.name} approved the ${D(q.discountPercent).toString()}% discount on ${q.number}.`,
          },
          tx,
        );
      },
      // Rejected: record why.
      onReject: async (tx, req, user, comment) => {
        const q = await tx.quotation.findUniqueOrThrow({ where: { id: req.refId } });
        await this.audit.log(
          {
            userId: user.id,
            action: 'quotation.discount.rejected',
            entity: 'Quotation',
            entityId: q.id,
            summary: `${user.name} rejected the ${D(q.discountPercent).toString()}% discount on ${q.number}: ${comment}`,
          },
          tx,
        );
      },
    });
  }

  // checkSchedule: stages must total 100%.
  private checkSchedule(s?: ScheduleItemDto[]) {
    // No stages is fine.
    if (!s || s.length === 0) return;
    // Add them.
    const total = sum(s.map((x) => x.percent));
    if (!total.equals(100))
      throw new BadRequestException(
        `The payment schedule adds up to ${total.toString()}%. It must total 100%.`,
      );
  }

  /** Status shown to users: a sent quotation past its validity date reads as expired. */
  // view: add the shown status and net amount.
  private view<T extends Quotation>(q: T) {
    const expired = q.status === 'SENT' && q.validUntil < today();
    return { ...q, status: expired ? 'EXPIRED' : q.status, net: r2(D(q.subtotal).minus(q.discountAmount)) };
  }

  // list: quotations, optionally by status.
  async list(status?: string) {
    // Load up to 500.
    const rows = await this.prisma.quotation.findMany({
      orderBy: [{ issueDate: 'desc' }, { number: 'desc' }],
      include: { client: { select: { id: true, name: true, code: true } } },
      take: 500,
    });
    const views = rows.map((q) => this.view(q));
    return status ? views.filter((q) => q.status === status) : views;
  }

  async get(id: string) {
    // Add shown status.
    const q = await this.prisma.quotation.findUnique({
      // Filter.
      where: { id },
      include: {
        client: { include: { contacts: { where: { isBilling: true }, take: 1 } } },
        // get: one quotation in full.
        lines: { orderBy: { sort: 'asc' } },
        // Load it.
        convertedProject: { select: { id: true, code: true, name: true } },
        invoices: { select: { id: true, number: true, status: true } },
      },
    });
    if (!q) throw new NotFoundException('Quotation not found.');
    const approval = await this.prisma.approvalRequest.findFirst({
      where: { type: 'QUOTATION_DISCOUNT', refId: id },
      orderBy: { createdAt: 'desc' },
    });
    // Must exist.
    const policy = await this.settings.get('policy');
    // Latest approval request.
    const needsApproval = D(q.discountPercent).greaterThan(policy.discountApprovalPercent);
    const activity = await this.audit.list('Quotation', id, 100);
    return {
      ...this.view(q),
      // The discount limit.
      approval,
      needsApproval,
      // History.
      discountLimit: policy.discountApprovalPercent,
      // Return it all.
      approved: !needsApproval || approval?.status === 'APPROVED',
      activity,
    };
  }

  // maybeRequestDiscount: large discounts need the Founder.
  private async maybeRequestDiscount(tx: Tx, q: Quotation, user: AuthUser) {
    // The limit.
    const policy = await this.settings.get('policy', tx);
    // Above it:
    if (D(q.discountPercent).greaterThan(policy.discountApprovalPercent)) {
      // ask for approval
      await this.approvals.create(
        {
          type: 'QUOTATION_DISCOUNT',
          refId: q.id,
          title: `${D(q.discountPercent).toString()}% discount on ${q.number}`,
          amount: q.discountAmount,
          currency: q.currency,
          requestedById: user.id,
        },
        tx,
      );
      // and record that.
      await this.audit.log(
        {
          userId: user.id,
          action: 'quotation.discount.requested',
          entity: 'Quotation',
          entityId: q.id,
          summary: `${q.number} has a ${D(q.discountPercent).toString()}% discount, above the ${policy.discountApprovalPercent}% limit. Founder approval requested.`,
        },
        tx,
      );
      // Otherwise withdraw any pending request.
    } else {
      await tx.approvalRequest.updateMany({
        where: { type: 'QUOTATION_DISCOUNT', refId: q.id, status: 'PENDING' },
        data: { status: 'REJECTED', comment: 'Discount reduced below the limit.', decidedAt: new Date() },
      });
    }
  }

  // create: a new quotation.
  async create(dto: QuotationDto, user: AuthUser, tx?: Tx) {
    // Required fields.
    if (!dto.clientId || !dto.title || !dto.lines?.length)
      throw new BadRequestException('Choose a client, enter a title and add at least one line.');
    // Check the stages.
    this.checkSchedule(dto.paymentSchedule);
    // All or nothing.
    return this.prisma.run(async (t) => {
      // The client.
      const client = await t.client.findUnique({ where: { id: dto.clientId! } });
      if (!client) throw new BadRequestException('Choose a valid client.');
      // VAT rate.
      const policy = await this.settings.get('policy', t);
      const vatRate = dto.vatRate ?? (client.vatApplicable ? policy.vatRate : 0);
      // Totals.
      const totals = computeTotals(dto.lines!, { discountPercent: dto.discountPercent ?? 0, vatRate });
      // Date and number.
      const issueDate = parseDate(dto.issueDate);
      const number = await this.counters.next('QT', t, issueDate);
      // Save it.
      const q = await t.quotation.create({
        data: {
          number,
          clientId: client.id,
          title: dto.title!,
          currency: dto.currency ?? client.currency,
          issueDate,
          validUntil: dto.validUntil ? parseDate(dto.validUntil) : addDays(issueDate, 30),
          discountPercent: D(dto.discountPercent ?? 0),
          vatRate: D(vatRate),
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          vatAmount: totals.vatAmount,
          total: totals.total,
          notes: dto.notes,
          paymentSchedule: (dto.paymentSchedule ?? []) as unknown as Prisma.InputJsonValue,
          createdById: user.id,
          lines: {
            create: dto.lines!.map((l, i) => ({
              description: l.description,
              details: l.details,
              quantity: D(l.quantity),
              unit: l.unit,
              unitPrice: r2(l.unitPrice),
              amount: totals.amounts[i],
              sort: i,
            })),
          },
        },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'quotation.create',
          entity: 'Quotation',
          entityId: q.id,
          summary: `${user.name} created ${number} for ${client.name} (${fmt(q.total, q.currency)}).`,
        },
        t,
      );
      // Ask for approval if needed.
      await this.maybeRequestDiscount(t, q, user);
      return q;
    }, tx);
  }

  // update: edit a quotation.
  async update(id: string, dto: QuotationDto, user: AuthUser) {
    // Find it.
    const q = await this.prisma.quotation.findUnique({ where: { id }, include: { lines: true } });
    // Must exist.
    if (!q) throw new NotFoundException('Quotation not found.');
    // Converted ones are locked.
    if (q.status === 'CONVERTED')
      throw new BadRequestException(
        `${q.number} has been converted to a project and can no longer be edited.`,
      );
    // Check the stages.
    this.checkSchedule(dto.paymentSchedule);
    // All or nothing.
    return this.prisma.run(async (t) => {
      // New lines, or the old ones.
      const lines =
        dto.lines ??
        q.lines.map((l) => ({
          description: l.description,
          details: l.details ?? undefined,
          quantity: D(l.quantity).toNumber(),
          unit: l.unit ?? undefined,
          unitPrice: D(l.unitPrice).toNumber(),
        }));
      // Discount and VAT.
      const discountPercent = dto.discountPercent ?? D(q.discountPercent).toNumber();
      const vatRate = dto.vatRate ?? D(q.vatRate).toNumber();
      // Recalculate.
      const totals = computeTotals(lines, { discountPercent, vatRate });
      // Replace lines if sent.
      if (dto.lines) await t.quotationLine.deleteMany({ where: { quotationId: id } });
      // Save; editing puts it back to draft.
      const updated = await t.quotation.update({
        where: { id },
        data: {
          title: dto.title,
          currency: dto.currency,
          notes: dto.notes,
          issueDate: dto.issueDate ? parseDate(dto.issueDate) : undefined,
          validUntil: dto.validUntil ? parseDate(dto.validUntil) : undefined,
          paymentSchedule: dto.paymentSchedule
            ? (dto.paymentSchedule as unknown as Prisma.InputJsonValue)
            : undefined,
          discountPercent: D(discountPercent),
          vatRate: D(vatRate),
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          vatAmount: totals.vatAmount,
          total: totals.total,
          status: 'DRAFT',
          sentAt: null,
          acceptedAt: null,
          rejectedAt: null,
          lines: dto.lines
            ? {
                create: lines.map((l, i) => ({
                  description: l.description,
                  details: l.details,
                  quantity: D(l.quantity),
                  unit: l.unit,
                  unitPrice: r2(l.unitPrice),
                  amount: totals.amounts[i],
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
          action: 'quotation.update',
          entity: 'Quotation',
          entityId: id,
          summary: `${user.name} edited ${q.number}; it is back in draft.`,
        },
        t,
      );
      // Re-check the discount.
      if (dto.discountPercent !== undefined || dto.lines) await this.maybeRequestDiscount(t, updated, user);
      return updated;
    });
  }

  // transition: move to a new status.
  private async transition(
    id: string,
    user: AuthUser,
    from: string[],
    to: 'SENT' | 'ACCEPTED' | 'REJECTED',
    verb: string,
  ) {
    // Find it.
    const q = await this.prisma.quotation.findUnique({ where: { id } });
    // Must exist.
    if (!q) throw new NotFoundException('Quotation not found.');
    // Current status.
    const shown = this.view(q).status;
    // The move must be allowed.
    if (!from.includes(shown))
      throw new BadRequestException(`${q.number} is ${shown.toLowerCase()} and cannot be ${verb}.`);
    // Before sending,
    if (to === 'SENT') {
      const policy = await this.settings.get('policy');
      // a large discount
      if (D(q.discountPercent).greaterThan(policy.discountApprovalPercent)) {
        const a = await this.prisma.approvalRequest.findFirst({
          where: { type: 'QUOTATION_DISCOUNT', refId: id },
          orderBy: { createdAt: 'desc' },
        });
        // must have been approved.
        if (a?.status !== 'APPROVED')
          throw new BadRequestException(
            `The ${D(q.discountPercent).toString()}% discount is above the ${policy.discountApprovalPercent}% limit. The Founder must approve it before ${q.number} can be sent.`,
          );
      }
    }
    // Record when.
    const stamp =
      to === 'SENT'
        ? { sentAt: new Date() }
        : to === 'ACCEPTED'
          ? { acceptedAt: new Date() }
          : { rejectedAt: new Date() };
    // Save.
    const updated = await this.prisma.quotation.update({ where: { id }, data: { status: to, ...stamp } });
    // Audit line.
    await this.audit.log({
      userId: user.id,
      action: `quotation.${to.toLowerCase()}`,
      entity: 'Quotation',
      entityId: id,
      summary: `${user.name} marked ${q.number} as ${verb}.`,
    });
    return updated;
  }

  // send: mark it sent.
  send(id: string, user: AuthUser) {
    return this.transition(id, user, ['DRAFT', 'SENT'], 'SENT', 'sent');
  }
  // accept: the client agreed.
  accept(id: string, user: AuthUser) {
    return this.transition(id, user, ['SENT'], 'ACCEPTED', 'accepted');
  }
  // reject: the client declined.
  reject(id: string, user: AuthUser) {
    return this.transition(id, user, ['SENT', 'EXPIRED'], 'REJECTED', 'rejected');
  }

  // convert: make the project, milestones and first invoice.
  async convert(id: string, dto: ConvertDto, user: AuthUser, tx?: Tx) {
    // All or nothing.
    return this.prisma.run(async (t) => {
      // Load it.
      const q = await t.quotation.findUnique({
        where: { id },
        include: { lines: { orderBy: { sort: 'asc' } } },
      });
      // Must exist.
      if (!q) throw new NotFoundException('Quotation not found.');
      // Accepted only.
      if (q.status !== 'ACCEPTED')
        throw new BadRequestException(
          `Only accepted quotations can be converted. ${q.number} is ${q.status.toLowerCase()}.`,
        );
      // Value before VAT.
      const net = r2(D(q.subtotal).minus(q.discountAmount));
      // Create the project.
      const project = await this.projects.create(
        {
          clientId: q.clientId,
          name: q.title,
          currency: q.currency,
          contractValue: net.toNumber(),
          budget: dto.budget,
          quotationId: q.id,
          startDate: today().toISOString(),
        },
        user,
        t,
      );

      // Payment stages become milestones.
      const schedule = (q.paymentSchedule as Schedule | null) ?? [];
      const milestones = [];
      // Value still to share.
      let left = net;
      // Each stage; the last takes the remainder.
      for (let i = 0; i < schedule.length; i++) {
        const s = schedule[i];
        const amount = i === schedule.length - 1 ? left : r2(net.times(s.percent).dividedBy(100));
        left = left.minus(amount);
        milestones.push(
          await t.milestone.create({
            data: { projectId: project.id, name: s.name, sequence: i + 1, percent: D(s.percent), amount },
          }),
        );
      }

      const issueDate = today();
      const dueDate = dto.dueDate;
      let invoice;
      if (milestones.length) {
        const m = milestones[0];
        // Today and due date.
        invoice = await this.invoices.createDraft(
          {
            kind: 'MILESTONE',
            // With milestones, invoice the first one.
            clientId: q.clientId,
            projectId: project.id,
            milestoneId: m.id,
            quotationId: q.id,
            currency: q.currency,
            issueDate: issueDate.toISOString(),
            dueDate,
            vatRate: D(q.vatRate).toNumber(),
            lines: [
              {
                description: `${m.name} — ${q.title}`,
                details: `Milestone ${m.sequence} of ${milestones.length} (${D(m.percent).toString()}% of ${fmt(net, q.currency)}) per ${q.number}`,
                quantity: 1,
                unitPrice: D(m.amount).toNumber(),
              },
            ],
          },
          user,
          t,
        );
        // Otherwise invoice everything.
      } else {
        invoice = await this.invoices.createDraft(
          {
            kind: 'ONE_OFF',
            clientId: q.clientId,
            projectId: project.id,
            quotationId: q.id,
            currency: q.currency,
            issueDate: issueDate.toISOString(),
            dueDate,
            vatRate: D(q.vatRate).toNumber(),
            discountAmount: D(q.discountAmount).toNumber(),
            lines: q.lines.map((l) => ({
              description: l.description,
              details: l.details ?? undefined,
              quantity: D(l.quantity).toNumber(),
              unit: l.unit ?? undefined,
              unitPrice: D(l.unitPrice).toNumber(),
            })),
          },
          user,
          t,
        );
      }
      // Mark the quotation converted.
      await t.quotation.update({ where: { id }, data: { status: 'CONVERTED', projectId: project.id } });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'quotation.convert',
          entity: 'Quotation',
          entityId: id,
          summary: `${user.name} converted ${q.number} into project ${project.code} (${fmt(net, q.currency)}) with draft invoice ${invoice.number}.`,
        },
        t,
      );
      // Return what was made.
      return { project, milestones, invoice };
    }, tx);
  }
}
