import { Injectable } from '@nestjs/common';
import { addDays, isoDate, today } from '../common/dates';
import { balanceOf, OPEN_STATUSES, overdueDays } from '../common/invoice-utils';
import { D, Dec, fmt, r2, sum, ZERO } from '../common/money';
import { CASH_ACCOUNTS, LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { Range, ReportsService } from '../reports/reports.service';

// Weeks to look ahead and back.
const WEEKS = 13;
// s: an amount as text.
const s = (d: Dec) => r2(d).toFixed(2);

// The shape build returns.
export type FinanceSummary = Awaited<ReturnType<FinanceSummaryService['build']>>;

/** One read-only picture of the business for the daily briefing. It only reads: nothing here writes to the ledger. */
@Injectable()
export class FinanceSummaryService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private reports: ReportsService,
  ) {}

  // result: revenue and expenses for a range.
  private async result(range: Range) {
    // Profit and loss.
    const m = await this.reports.profitAndLoss(range);
    // FX gain/loss (4900) is left out, as on the dashboard.
    // Revenue without exchange differences.
    const revenue = sum(m.income.filter((x) => x.code !== '4900').map((x) => x.amount));
    // Return the figures.
    return {
      from: isoDate(range.from),
      to: isoDate(range.to),
      revenue: s(revenue),
      expenses: s(m.totalExpenses),
      net: s(revenue.minus(m.totalExpenses)),
    };
  }

  /** Average weekly payments to suppliers and staff over the last 13 weeks, or since the first entry if that is more recent. */
  // usualWeeklySpending: average paid out each week.
  private async usualWeeklySpending(t: Date) {
    // First ever entry.
    const first = await this.prisma.journalEntry.findFirst({
      orderBy: { date: 'asc' },
      select: { date: true },
    });
    // Thirteen weeks back.
    const from = addDays(t, -WEEKS * 7);
    // Days of history.
    const days = first ? (t.getTime() - Math.max(first.date.getTime(), from.getTime())) / 86_400_000 : 0;
    // Weeks of history.
    const weeks = Math.min(WEEKS, Math.max(1, Math.ceil(days / 7)));
    // Money paid out.
    const flow = await this.reports.cashFlow({ from, to: addDays(t, -1) });
    // Payments to suppliers.
    const paid = flow.lines.find((l) => l.source === 'EXPENSE_PAYMENT')?.outflow ?? ZERO;
    // The weekly average.
    return { weekly: r2(paid.dividedBy(weeks)), weeks, any: !paid.isZero() };
  }

  // build: the whole picture.
  async build() {
    // Today.
    const t = today();
    // Start of this month.
    const monthStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));
    // Start of last month.
    const lastMonthStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1));

    // Balances now.
    const balances = await this.ledger.balances(t);
    // Bank accounts.
    const accounts = balances
      .filter((a) => CASH_ACCOUNTS.includes(a.code))
      .map((a) => ({ code: a.code, name: a.name, balance: a.balance }));
    // Total cash.
    const cash = sum(accounts.map((a) => a.balance));
    // Money still with the gateway.
    const clearing = sum(balances.filter((a) => ['1150', '1160'].includes(a.code)).map((a) => a.balance));

    // Everything else at once.
    const [
      thisMonth,
      lastMonth,
      usual,
      open,
      approved,
      pending,
      unmatched,
      latest,
      sample,
      projects,
      quotations,
      milestones,
    ] = await Promise.all([
      this.result({ from: monthStart, to: t }),
      this.result({ from: lastMonthStart, to: addDays(monthStart, -1) }),
      this.usualWeeklySpending(t),
      this.prisma.invoice.findMany({
        where: { status: { in: OPEN_STATUSES } },
        include: { client: { select: { name: true } } },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.expense.findMany({ where: { status: 'APPROVED' }, select: { amount: true, fxRate: true } }),
      this.prisma.expense.findMany({
        where: { status: 'PENDING_APPROVAL' },
        select: { amount: true, fxRate: true },
      }),
      this.prisma.transaction.findMany({
        where: { matchStatus: 'UNMATCHED' },
        select: { direction: true, amount: true, fxRate: true },
      }),
      this.prisma.journalEntry.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      this.prisma.journalEntry.count({ where: { memo: { contains: 'sample data' } } }),
      this.reports.projectProfitability(),
      this.prisma.quotation.findMany({
        where: { status: { in: ['SENT', 'ACCEPTED', 'CONVERTED'] } },
        include: {
          client: { select: { name: true, code: true } },
          convertedProject: { select: { code: true } },
        },
        orderBy: { issueDate: 'desc' },
      }),
      this.prisma.milestone.findMany({
        where: { project: { status: 'ACTIVE' } },
        include: {
          project: { select: { code: true, currency: true } },
          invoices: { where: { status: { notIn: ['DRAFT', 'VOID'] } }, select: { number: true } },
        },
        orderBy: [{ projectId: 'asc' }, { sequence: 'asc' }],
      }),
    ]);

    // ngn: total rows in naira.
    const ngn = (rows: { amount: Dec; fxRate: Dec }[]) =>
      sum(rows.map((x) => r2(D(x.amount).times(x.fxRate))));
    // Unpaid invoices, simplified.
    const invoices = open.map((i) => ({
      number: i.number,
      client: i.client.name,
      currency: i.currency,
      balance: s(balanceOf(i)),
      balanceNgn: s(balanceOf(i).times(i.fxRate)),
      dueDate: isoDate(i.dueDate),
      daysOverdue: overdueDays(i, t),
      remindersEnabled: i.remindersEnabled,
    }));
    // Late ones.
    const overdue = invoices.filter((i) => i.daysOverdue > 0);
    // Not late.
    const notYetDue = invoices.filter((i) => i.daysOverdue === 0);
    // Unmatched money coming in.
    const moneyIn = unmatched.filter((x) => x.direction === 'IN');

    // Forecast: only money that is already invoiced and not late counts as coming in.
    // Approved bills to pay.
    const toPay = ngn(approved);
    // Running cash.
    let running = cash;
    // Week by week:
    const forecast = Array.from({ length: WEEKS }, (_, i) => {
      // the week's dates,
      const start = addDays(t, i * 7);
      const end = addDays(start, 6);
      // invoices falling due,
      const due = sum(
        notYetDue
          .filter((x) => x.dueDate! >= isoDate(start)! && x.dueDate! <= isoDate(end)!)
          .map((x) => x.balanceNgn),
      );
      // plus gateway money in week one,
      const inflow = i === 0 ? due.plus(clearing) : due;
      // less usual spending, and the bills in week one.
      const outflow = i === 0 ? usual.weekly.plus(toPay) : usual.weekly;
      running = running.plus(inflow).minus(outflow);
      // The week's line.
      return {
        week: i + 1,
        from: isoDate(start),
        to: isoDate(end),
        in: s(inflow),
        out: s(outflow),
        closing: s(running),
      };
    });
    // The lowest week.
    const lowest = forecast.reduce((a, b) => (D(b.closing).lessThan(a.closing) ? b : a));

    // Each project's currency.
    const projectCurrency = new Map(
      (await this.prisma.project.findMany({ select: { id: true, currency: true } })).map((p) => [
        p.id,
        p.currency,
      ]),
    );
    // Cautions for the reader.
    const warnings: string[] = [];
    if (sample > 0) warnings.push('Ledger contains sample data. These are not real figures.');
    if (unmatched.length)
      warnings.push(`Provisional: ${unmatched.length} bank or gateway lines are not matched yet.`);
    if (moneyIn.length)
      warnings.push(
        `${moneyIn.length} of them are money in, so an invoice shown as unpaid may already be paid. Check before sending a reminder.`,
      );
    if (!usual.any) warnings.push('No past payments on record, so the forecast leaves out usual spending.');
    if (D(lowest.closing).isNegative()) warnings.push(`The forecast goes below zero in week ${lowest.week}.`);

    // Return the summary.
    return {
      lastUpdated: new Date().toISOString(),
      latestLedgerEntry: latest?.createdAt.toISOString() ?? null,
      sampleData: sample > 0,
      provisional: unmatched.length > 0,
      cash: {
        accounts: accounts.map((a) => ({ ...a, balance: s(a.balance) })),
        total: s(cash),
        awaitingSettlement: s(clearing),
      },
      thisMonth,
      lastMonth,
      overdue: { count: overdue.length, total: s(sum(overdue.map((i) => i.balanceNgn))), invoices: overdue },
      notYetDue: {
        count: notYetDue.length,
        total: s(sum(notYetDue.map((i) => i.balanceNgn))),
        invoices: notYetDue,
      },
      unmatched: { count: unmatched.length, moneyIn: s(ngn(moneyIn)) },
      forecast: {
        opening: s(cash),
        weeks: forecast,
        lowest: { week: lowest.week, closing: lowest.closing },
        assumptions: [
          'Coming in: unpaid invoices on their due date, and gateway money awaiting settlement in week 1.',
          `Going out: approved unpaid expenses (${fmt(toPay)}) in week 1, plus usual spending of ${fmt(usual.weekly)} a week, the average over ${usual.weeks} weeks.`,
          `Left out: overdue invoices, expenses awaiting approval (${fmt(ngn(pending))}), work not invoiced yet, and tax.`,
        ],
      },
      projects: projects.rows
        .filter((p) => p.status !== 'CANCELLED')
        .map((p) => ({
          code: p.code,
          name: p.name,
          client: p.client,
          status: p.status,
          currency: projectCurrency.get(p.projectId) ?? 'NGN',
          contractValue: s(p.contractValue),
          revenue: s(p.revenue),
          costs: s(p.costs),
          marginPercent: p.marginPercent,
        })),
      // Drafts and quotations awaiting a discount approval are left out: their prices are not agreed yet.
      quotations: quotations.map((q) => ({
        number: q.number,
        title: q.title,
        client: q.client.name,
        clientCode: q.client.code,
        status: q.status,
        currency: q.currency,
        net: s(D(q.subtotal).minus(q.discountAmount)),
        vat: s(q.vatAmount),
        total: s(q.total),
        validUntil: isoDate(q.validUntil),
        expired: q.status === 'SENT' && q.validUntil < t,
        project: q.convertedProject?.code ?? null,
      })),
      milestones: milestones.map((m) => ({
        project: m.project.code,
        sequence: m.sequence,
        name: m.name,
        currency: m.project.currency,
        amount: s(m.amount),
        dueDate: isoDate(m.dueDate),
        status: m.status,
        invoices: m.invoices.map((i) => i.number),
      })),
      warnings,
    };
  }
}
