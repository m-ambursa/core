import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { AuthUser } from '../common/decorators';
import { balanceOf } from '../common/invoice-utils';
import { D, Dec, r2, sum, ZERO } from '../common/money';
import { parseDate } from '../common/dates';
import { MilestoneDto, ProjectDto } from './projects.dto';

export interface ProjectLedger {
  // Money earned.
  revenue: Dec;
  // Money spent.
  costs: Dec;
  // Spend by account.
  byAccount: { code: string; name: string; amount: Dec }[];
}

@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
  ) {}

  /** Revenue and costs from journal lines tagged with the project (NGN). */
  // ledgerFor: revenue and costs per project, from the books.
  async ledgerFor(projectIds: string[]): Promise<Map<string, ProjectLedger>> {
    // Results by project.
    const out = new Map<string, ProjectLedger>();
    // Nothing asked for.
    if (!projectIds.length) return out;
    // Total the debits and credits tagged to these projects.
    const rows = await this.prisma.$queryRaw<
      {
        projectId: string;
        code: string;
        name: string;
        type: string;
        dr: Prisma.Decimal;
        cr: Prisma.Decimal;
      }[]
    >`
      SELECT l."projectId", a.code, a.name, a.type::text AS type, SUM(l.debit) AS dr, SUM(l.credit) AS cr
      FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId"
      WHERE l."projectId" IN (${Prisma.join(projectIds)}) AND a.type IN ('INCOME','EXPENSE') AND a.code <> '4900'
      GROUP BY l."projectId", a.code, a.name, a.type`;
    // Start each at zero.
    for (const id of projectIds) out.set(id, { revenue: ZERO, costs: ZERO, byAccount: [] });
    // For each total:
    for (const r of rows) {
      const p = out.get(r.projectId)!;
      // income adds to revenue,
      if (r.type === 'INCOME') p.revenue = p.revenue.plus(D(r.cr).minus(r.dr));
      // expenses add to costs.
      else {
        const amount = D(r.dr).minus(r.cr);
        p.costs = p.costs.plus(amount);
        p.byAccount.push({ code: r.code, name: r.name, amount });
      }
    }
    return out;
  }

  // financials: the money figures for one project.
  private financials(
    p: {
      contractValue: Prisma.Decimal;
      budget: Prisma.Decimal | null;
      currency: string;
      invoices: {
        subtotal: Prisma.Decimal;
        discountAmount: Prisma.Decimal;
        total: Prisma.Decimal;
        amountPaid: Prisma.Decimal;
        status: string;
        fxRate: Prisma.Decimal;
      }[];
    },
    led: ProjectLedger,
  ) {
    // Ignore drafts and voids.
    const live = p.invoices.filter((i) => i.status !== 'DRAFT' && i.status !== 'VOID');
    // Invoiced before VAT.
    const invoicedNet = sum(live.map((i) => D(i.subtotal).minus(i.discountAmount)));
    // Invoiced with VAT.
    const invoicedGross = sum(live.map((i) => i.total));
    // Money received.
    const received = sum(live.map((i) => i.amountPaid));
    // Still owed.
    const outstanding = sum(
      live.filter((i) => i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID').map(balanceOf),
    );
    // Contract value.
    const contract = D(p.contractValue);
    // Profit so far.
    const grossProfit = led.revenue.minus(led.costs);
    return {
      contractValue: contract,
      invoicedNet,
      invoicedGross,
      // Share of the contract invoiced.
      percentInvoiced: contract.isZero() ? 0 : r2(invoicedNet.dividedBy(contract).times(100)).toNumber(),
      received,
      outstanding,
      remainingToInvoice: r2(contract.minus(invoicedNet)),
      budget: p.budget,
      costs: led.costs,
      remainingBudget: p.budget ? r2(D(p.budget).minus(led.costs)) : null,
      budgetUsedPercent:
        // Share of the budget used.
        p.budget && !D(p.budget).isZero() ? r2(led.costs.dividedBy(p.budget).times(100)).toNumber() : null,
      revenue: led.revenue,
      grossProfit,
      // Profit as a share of revenue.
      marginPercent: led.revenue.isZero()
        ? null
        : r2(grossProfit.dividedBy(led.revenue).times(100)).toNumber(),
      // Biggest costs first.
      costByAccount: led.byAccount.sort((a, b) => b.amount.comparedTo(a.amount)),
    };
  }

  // list: every project with its figures.
  async list(user: AuthUser) {
    // Newest first.
    const projects = await this.prisma.project.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        client: { select: { id: true, name: true, code: true } },
        invoices: {
          select: {
            subtotal: true,
            discountAmount: true,
            total: true,
            amountPaid: true,
            status: true,
            fxRate: true,
          },
        },
      },
    });
    // Book figures.
    const led = await this.ledgerFor(projects.map((p) => p.id));
    // Add figures to each;
    return projects.map(({ invoices, ...p }) => {
      const f = this.financials({ ...p, invoices }, led.get(p.id)!);
      // staff do not see money.
      return user.role === 'STAFF' ? { ...p, financials: null } : { ...p, financials: f };
    });
  }

  // get: one project with everything about it.
  async get(id: string, user: AuthUser) {
    const p = await this.prisma.project.findUnique({
      where: { id },
      include: {
        client: true,
        milestones: {
          orderBy: { sequence: 'asc' },
          include: {
            invoices: {
              where: { status: { not: 'VOID' } },
              select: { id: true, number: true, status: true },
            },
          },
        },
        invoices: { orderBy: { issueDate: 'desc' } },
        expenses: { orderBy: { expenseDate: 'desc' } },
        quotation: { select: { id: true, number: true } },
      },
    });
    // Must exist.
    if (!p) throw new NotFoundException('Project not found.');
    // Book figures.
    const led = (await this.ledgerFor([p.id])).get(p.id)!;
    // The next stage not yet invoiced.
    const nextMilestone =
      p.milestones.find((m) => m.status === 'SCHEDULED' && m.invoices.length === 0) ?? null;
    // Staff see no money.
    if (user.role === 'STAFF') {
      return { ...p, invoices: [], financials: null, nextMilestoneId: null };
    }
    return {
      ...p,
      invoices: p.invoices.map((i) => ({ ...i, balance: balanceOf(i) })),
      financials: this.financials(p, led),
      nextMilestoneId: nextMilestone?.id ?? null,
    };
  }

  // create: add a project.
  async create(dto: ProjectDto, user: AuthUser, tx?: Tx) {
    return this.prisma.run(async (t) => {
      // Client must exist.
      const client = await t.client.findUnique({ where: { id: dto.clientId! } });
      if (!client) throw new BadRequestException('Choose a valid client.');
      // Next project code.
      const code = await this.counters.next('PRJ', t);
      // Save it.
      const project = await t.project.create({
        data: {
          code,
          clientId: client.id,
          name: dto.name!,
          description: dto.description,
          currency: dto.currency ?? client.currency,
          contractValue: r2(dto.contractValue ?? 0),
          budget: dto.budget !== undefined && dto.budget !== null ? r2(dto.budget) : null,
          status: dto.status ?? 'ACTIVE',
          startDate: dto.startDate ? parseDate(dto.startDate) : null,
          endDate: dto.endDate ? parseDate(dto.endDate) : null,
          quotationId: dto.quotationId ?? null,
        },
      });
      // Record it.
      await this.audit.log(
        {
          userId: user.id,
          action: 'project.create',
          entity: 'Project',
          entityId: project.id,
          summary: `${user.name} created project ${project.name} (${code}) for ${client.name}.`,
        },
        t,
      );
      return project;
    }, tx);
  }

  // update: change a project.
  async update(id: string, dto: ProjectDto, user: AuthUser) {
    const p = await this.prisma.project.findUnique({ where: { id } });
    // Must exist.
    if (!p) throw new NotFoundException('Project not found.');
    // Only what was sent changes.
    const data: Prisma.ProjectUpdateInput = {
      name: dto.name,
      description: dto.description,
      status: dto.status,
      contractValue: dto.contractValue !== undefined ? r2(dto.contractValue) : undefined,
      budget: dto.budget !== undefined ? (dto.budget === null ? null : r2(dto.budget)) : undefined,
      startDate: dto.startDate ? parseDate(dto.startDate) : undefined,
      endDate: dto.endDate ? parseDate(dto.endDate) : undefined,
    };
    // Save.
    const updated = await this.prisma.project.update({ where: { id }, data });
    // Describe the change.
    const what = dto.budget !== undefined ? `budget set to ${updated.budget ?? 'none'}` : 'details updated';
    // Record it.
    await this.audit.log({
      userId: user.id,
      action: 'project.update',
      entity: 'Project',
      entityId: id,
      summary: `${user.name} updated ${p.name}: ${what}.`,
    });
    return updated;
  }

  // addMilestone: add a billing stage.
  async addMilestone(projectId: string, dto: MilestoneDto, user: AuthUser) {
    // Load the project.
    const p = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { milestones: true },
    });
    // Must exist.
    if (!p) throw new NotFoundException('Project not found.');
    // Its share.
    const percent = D(dto.percent ?? 0);
    // Its amount, given or worked out.
    const amount =
      dto.amount !== undefined ? r2(dto.amount) : r2(D(p.contractValue).times(percent).dividedBy(100));
    // Total share with this one.
    const total = sum(p.milestones.map((m) => m.percent)).plus(percent);
    // No more than 100%.
    if (total.greaterThan(100))
      throw new BadRequestException(
        `Milestones would add up to ${total.toFixed(2)}% of the contract. Keep the total at or below 100%.`,
      );
    // Save it.
    const m = await this.prisma.milestone.create({
      data: {
        projectId,
        name: dto.name,
        sequence: (p.milestones.at(-1)?.sequence ?? 0) + 1,
        percent,
        amount,
        dueDate: dto.dueDate ? parseDate(dto.dueDate) : null,
      },
    });
    // Record it.
    await this.audit.log({
      userId: user.id,
      action: 'milestone.create',
      entity: 'Project',
      entityId: projectId,
      summary: `${user.name} added milestone “${m.name}” to ${p.name}.`,
    });
    return m;
  }
}
