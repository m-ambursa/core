import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CASH_AND_CLEARING, CASH_ACCOUNTS, isDebitNature, LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { Cell } from '../common/csv';
import { balanceOf, OPEN_STATUSES, overdueDays } from '../common/invoice-utils';
import { D, Dec, r2, sum, ZERO } from '../common/money';
import { addDays, isoDate, monthKey, parseDate, today } from '../common/dates';
import { ProjectsService } from '../projects/projects.service';

// A plain table, for CSV.
export interface Table {
  // Headings.
  columns: string[];
  // Rows.
  rows: Cell[][];
}
// A date range.
export interface Range {
  // Start.
  from: Date;
  // End.
  to: Date;
}

// n: a number as two-decimal text.
const n = (d: Dec | number | null | undefined) => (d === null || d === undefined ? null : D(d).toFixed(2));
// pct: percentage change.
const pct = (a: Dec, b: Dec) => (b.isZero() ? null : r2(a.minus(b).dividedBy(b.abs()).times(100)).toNumber());

// rangeFrom: the requested range, this year by default.
export function rangeFrom(q: { from?: string; to?: string }): Range {
  const t = today();
  return { from: parseDate(q.from, new Date(Date.UTC(t.getUTCFullYear(), 0, 1))), to: parseDate(q.to, t) };
}

@Injectable()
export class ReportsService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private projects: ProjectsService,
  ) {}

  /** Net movement per account in a date range (natural sign). */
  // movements: what moved on each account.
  private async movements(r: Range) {
    // Ask the database for totals.
    const rows = await this.prisma.$queryRaw<
      { code: string; name: string; type: string; dr: Prisma.Decimal; cr: Prisma.Decimal }[]
    >`
      SELECT a.code, a.name, a.type::text AS type, COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE e."date" >= ${r.from} AND e."date" <= ${r.to}
      GROUP BY a.code, a.name, a.type ORDER BY a.code`;
    // Sign each one by account type.
    return rows.map((x) => ({
      ...x,
      amount: isDebitNature(x.type as never) ? D(x.dr).minus(x.cr) : D(x.cr).minus(x.dr),
    }));
  }

  // profitAndLoss: income, expenses and profit.
  async profitAndLoss(r: Range, compare?: Range) {
    // build: the figures for one range.
    const build = async (range: Range) => {
      // Movements.
      const m = await this.movements(range);
      // Income accounts.
      const income = m
        .filter((x) => x.type === 'INCOME')
        .map((x) => ({ code: x.code, name: x.name, amount: x.amount }));
      // Expense accounts.
      const expenses = m
        .filter((x) => x.type === 'EXPENSE')
        .map((x) => ({ code: x.code, name: x.name, amount: x.amount }));
      // Totals.
      const totalIncome = sum(income.map((x) => x.amount));
      const totalExpenses = sum(expenses.map((x) => x.amount));
      return { income, expenses, totalIncome, totalExpenses, netProfit: totalIncome.minus(totalExpenses) };
    };
    // This period.
    const cur = await build(r);
    // Comparison period.
    const prev = compare ? await build(compare) : null;
    // prevOf: the comparison figure for an account.
    const prevOf = (code: string, side: 'income' | 'expenses') =>
      prev?.[side].find((x) => x.code === code)?.amount ?? (prev ? ZERO : null);
    // Lay out the table.
    const table: Table = {
      columns: ['Section', 'Code', 'Account', 'Amount (NGN)', ...(prev ? ['Comparison (NGN)'] : [])],
      rows: [],
    };
    // Income rows.
    for (const x of cur.income)
      table.rows.push([
        'Income',
        x.code,
        x.name,
        n(x.amount),
        ...(prev ? [n(prevOf(x.code, 'income'))] : []),
      ]);
    // Income total.
    table.rows.push([
      'Income',
      '',
      'Total income',
      n(cur.totalIncome),
      ...(prev ? [n(prev.totalIncome)] : []),
    ]);
    // Expense rows.
    for (const x of cur.expenses)
      table.rows.push([
        'Expenses',
        x.code,
        x.name,
        n(x.amount),
        ...(prev ? [n(prevOf(x.code, 'expenses'))] : []),
      ]);
    // Expense total.
    table.rows.push([
      'Expenses',
      '',
      'Total expenses',
      n(cur.totalExpenses),
      ...(prev ? [n(prev.totalExpenses)] : []),
    ]);
    // The bottom line.
    table.rows.push(['', '', 'Net profit', n(cur.netProfit), ...(prev ? [n(prev.netProfit)] : [])]);
    // Return both.
    return {
      title: 'Profit and loss',
      from: isoDate(r.from),
      to: isoDate(r.to),
      ...cur,
      comparison: prev,
      table,
    };
  }

  // balanceSheet: what is owned and owed on a date.
  async balanceSheet(asOf: Date) {
    // Balances then.
    const bal = await this.ledger.balances(asOf);
    // Start of that year.
    const yearStart = new Date(Date.UTC(asOf.getUTCFullYear(), 0, 1));
    // pick: non-zero accounts of one type.
    const pick = (type: string) =>
      bal
        .filter((a) => a.type === type && !a.balance.isZero())
        .map((a) => ({ code: a.code, name: a.name, amount: a.balance }));
    // Income and expense before this year roll into retained earnings; this year's is the current result.
    // Balances before this year.
    const prior = await this.ledger.balances(addDays(yearStart, -1));
    // ie: income less expenses.
    const ie = (rows: typeof bal) =>
      sum(rows.filter((a) => a.type === 'INCOME').map((a) => a.balance)).minus(
        sum(rows.filter((a) => a.type === 'EXPENSE').map((a) => a.balance)),
      );
    // Earlier years' profit.
    const priorResult = ie(prior);
    // This year's.
    const currentResult = ie(bal).minus(priorResult);
    // Three sections.
    const assets = pick('ASSET');
    const liabilities = pick('LIABILITY');
    const equity = pick('EQUITY');
    // Their totals.
    const totalAssets = sum(assets.map((a) => a.amount));
    const totalLiabilities = sum(liabilities.map((a) => a.amount));
    const totalEquity = sum(equity.map((a) => a.amount))
      .plus(priorResult)
      .plus(currentResult);
    // Lay out the table.
    const table: Table = { columns: ['Section', 'Code', 'Account', 'Amount (NGN)'], rows: [] };
    for (const a of assets) table.rows.push(['Assets', a.code, a.name, n(a.amount)]);
    table.rows.push(['Assets', '', 'Total assets', n(totalAssets)]);
    for (const a of liabilities) table.rows.push(['Liabilities', a.code, a.name, n(a.amount)]);
    table.rows.push(['Liabilities', '', 'Total liabilities', n(totalLiabilities)]);
    for (const a of equity) table.rows.push(['Equity', a.code, a.name, n(a.amount)]);
    table.rows.push(
      ['Equity', '', 'Retained earnings (prior years)', n(priorResult)],
      ['Equity', '', 'Current year result', n(currentResult)],
      ['Equity', '', 'Total equity', n(totalEquity)],
    );
    table.rows.push(['', '', 'Total liabilities and equity', n(totalLiabilities.plus(totalEquity))]);
    // Return it, with a check that it balances.
    return {
      title: 'Balance sheet',
      asOf: isoDate(asOf),
      assets,
      liabilities,
      equity,
      retainedEarningsPrior: priorResult,
      currentYearResult: currentResult,
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalLiabilitiesAndEquity: totalLiabilities.plus(totalEquity),
      balanced: totalAssets.equals(totalLiabilities.plus(totalEquity)),
      table,
    };
  }

  // arAging: unpaid invoices grouped by how late.
  async arAging(asOf: Date) {
    // Unpaid invoices.
    const invoices = await this.prisma.invoice.findMany({
      where: { status: { in: OPEN_STATUSES }, issueDate: { lte: asOf } },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { dueDate: 'asc' },
    });
    // The age bands.
    const buckets = ['current', '1-30', '31-60', '61-90', '90+'] as const;
    // bucketOf: which band.
    const bucketOf = (d: number) =>
      d <= 0 ? 'current' : d <= 30 ? '1-30' : d <= 60 ? '31-60' : d <= 90 ? '61-90' : '90+';
    // Each invoice's lateness and balance.
    const rows = invoices.map((i) => {
      const days = overdueDays(i, asOf);
      const bal = balanceOf(i);
      return {
        invoiceId: i.id,
        number: i.number,
        client: i.client.name,
        clientId: i.client.id,
        currency: i.currency,
        dueDate: i.dueDate,
        daysOverdue: days,
        balance: bal,
        balanceNgn: r2(bal.times(i.fxRate)),
        bucket: bucketOf(days),
      };
    });
    // Total per band.
    const totals = Object.fromEntries(
      buckets.map((b) => [b, sum(rows.filter((r) => r.bucket === b).map((r) => r.balanceNgn))]),
    ) as Record<(typeof buckets)[number], Dec>;
    // And per client.
    const clients = new Map<string, { client: string; total: Dec } & Record<string, Dec | string>>();
    for (const r of rows) {
      const c = clients.get(r.clientId) ?? {
        client: r.client,
        total: ZERO,
        ...Object.fromEntries(buckets.map((b) => [b, ZERO])),
      };
      c[r.bucket] = D(c[r.bucket] as Dec).plus(r.balanceNgn);
      c.total = c.total.plus(r.balanceNgn);
      clients.set(r.clientId, c);
    }
    // Table.
    const table: Table = {
      columns: [
        'Invoice',
        'Client',
        'Currency',
        'Due date',
        'Days overdue',
        'Balance',
        'Balance (NGN)',
        'Bucket',
      ],
      rows: rows.map((r) => [
        r.number,
        r.client,
        r.currency,
        isoDate(r.dueDate),
        r.daysOverdue,
        n(r.balance),
        n(r.balanceNgn),
        r.bucket,
      ]),
    };
    // Return it.
    return {
      title: 'Accounts receivable ageing',
      asOf: isoDate(asOf),
      rows,
      buckets: totals,
      total: sum(rows.map((r) => r.balanceNgn)),
      byClient: [...clients.values()].sort((a, b) => b.total.comparedTo(a.total)),
      table,
    };
  }

  // cashFlow: money in and out by activity.
  async cashFlow(r: Range) {
    // Cash movements by source.
    const rows = await this.prisma.$queryRaw<{ source: string; dr: Prisma.Decimal; cr: Prisma.Decimal }[]>`
      SELECT e.source, COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE a.code IN (${Prisma.join(CASH_ACCOUNTS)}) AND e."date" >= ${r.from} AND e."date" <= ${r.to}
      GROUP BY e.source ORDER BY e.source`;
    // Readable names.
    const label: Record<string, string> = {
      PAYMENT: 'Receipts from clients',
      SETTLEMENT: 'Gateway settlements',
      EXPENSE_PAYMENT: 'Payments to suppliers',
      BANK: 'Other bank movements',
      MANUAL: 'Manual journals',
      REVERSAL: 'Reversals',
      INVOICE_VOID: 'Voids',
    };
    // Each activity.
    const lines = rows.map((x) => ({
      source: x.source,
      label: label[x.source] ?? x.source,
      inflow: D(x.dr),
      outflow: D(x.cr),
      net: D(x.dr).minus(x.cr),
    }));
    // Cash at the start.
    const opening = await this.ledger.balanceOf(CASH_ACCOUNTS, addDays(r.from, -1));
    // Net change.
    const net = sum(lines.map((l) => l.net));
    // Table.
    const table: Table = {
      columns: ['Activity', 'Inflows (NGN)', 'Outflows (NGN)', 'Net (NGN)'],
      rows: [
        ['Opening cash', '', '', n(opening)],
        ...lines.map((l) => [l.label, n(l.inflow), n(l.outflow), n(l.net)] as Cell[]),
        ['Closing cash', '', '', n(opening.plus(net))],
      ],
    };
    // Return it.
    return {
      title: 'Cash flow (direct)',
      from: isoDate(r.from),
      to: isoDate(r.to),
      opening,
      lines,
      totalInflow: sum(lines.map((l) => l.inflow)),
      totalOutflow: sum(lines.map((l) => l.outflow)),
      net,
      closing: opening.plus(net),
      table,
    };
  }

  // vat: VAT and withholding tax by month.
  async vat(r: Range) {
    // Totals per month and account.
    const rows = await this.prisma.$queryRaw<
      { month: string; code: string; dr: Prisma.Decimal; cr: Prisma.Decimal }[]
    >`
      SELECT to_char(e."date", 'YYYY-MM') AS month, a.code, COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE a.code IN ('2310','1250','2320') AND e."date" >= ${r.from} AND e."date" <= ${r.to}
      GROUP BY 1, 2 ORDER BY 1`;
    // The months.
    const months = [...new Set(rows.map((x) => x.month))];
    // get: one cell.
    const get = (m: string, c: string) => rows.find((x) => x.month === m && x.code === c);
    // Work out each month.
    const lines = months.map((m) => ({
      month: m,
      outputVat: D(get(m, '2310')?.cr).minus(D(get(m, '2310')?.dr)),
      whtReceivable: D(get(m, '1250')?.dr).minus(D(get(m, '1250')?.cr)),
      whtPayable: D(get(m, '2320')?.cr).minus(D(get(m, '2320')?.dr)),
    }));
    // VAT still owed.
    const payable = await this.ledger.balanceOf(['2310'], r.to);
    // Table.
    const table: Table = {
      columns: ['Month', 'Output VAT (NGN)', 'WHT credited by clients (NGN)', 'WHT payable (NGN)'],
      rows: lines.map((l) => [l.month, n(l.outputVat), n(l.whtReceivable), n(l.whtPayable)]),
    };
    // Return it.
    return {
      title: 'VAT and WHT',
      from: isoDate(r.from),
      to: isoDate(r.to),
      lines,
      totalOutputVat: sum(lines.map((l) => l.outputVat)),
      totalWht: sum(lines.map((l) => l.whtReceivable)),
      vatPayableBalance: payable,
      table,
    };
  }

  /** Income lines grouped by client tag. */
  // clientRevenue: income per client.
  async clientRevenue(r: Range) {
    // Income by client.
    const rows = await this.prisma.$queryRaw<{ clientId: string | null; revenue: Prisma.Decimal }[]>`
      SELECT l."clientId", SUM(l.credit - l.debit) AS revenue
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE a.type = 'INCOME' AND a.code <> '4900' AND e."date" >= ${r.from} AND e."date" <= ${r.to}
      GROUP BY l."clientId"`;
    // Client names.
    const clients = new Map(
      (await this.prisma.client.findMany({ select: { id: true, name: true, code: true } })).map((c) => [
        c.id,
        c,
      ]),
    );
    // Money collected.
    const payments = await this.prisma.payment.findMany({
      where: { status: 'SUCCESSFUL', paidAt: { gte: r.from, lte: addDays(r.to, 1) } },
      select: { clientId: true, amount: true, fxRate: true },
    });
    // Per client, in naira.
    const collected = new Map<string, Dec>();
    for (const p of payments)
      collected.set(p.clientId, (collected.get(p.clientId) ?? ZERO).plus(r2(D(p.amount).times(p.fxRate))));
    // Total.
    const total = sum(rows.map((x) => x.revenue));
    // Build the rows, biggest first.
    const list = rows
      .map((x) => ({
        clientId: x.clientId,
        client: x.clientId ? (clients.get(x.clientId)?.name ?? 'Unknown') : 'Untagged',
        code: x.clientId ? clients.get(x.clientId)?.code : null,
        revenue: D(x.revenue),
        collected: x.clientId ? (collected.get(x.clientId) ?? ZERO) : ZERO,
        share: total.isZero() ? 0 : r2(D(x.revenue).dividedBy(total).times(100)).toNumber(),
      }))
      .sort((a, b) => b.revenue.comparedTo(a.revenue));
    // Return them.
    return {
      title: 'Revenue by client',
      from: isoDate(r.from),
      to: isoDate(r.to),
      rows: list,
      total,
      table: {
        columns: ['Client', 'Code', 'Revenue (NGN)', 'Collected (NGN)', 'Share %'],
        rows: list.map((x) => [x.client, x.code, n(x.revenue), n(x.collected), x.share]),
      },
    };
  }

  // projectProfitability: profit per project.
  async projectProfitability() {
    // Projects.
    const projects = await this.prisma.project.findMany({
      include: { client: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    // Their ledger figures.
    const led = await this.projects.ledgerFor(projects.map((p) => p.id));
    // Work out profit and margin.
    const rows = projects.map((p) => {
      const l = led.get(p.id)!;
      const profit = l.revenue.minus(l.costs);
      return {
        projectId: p.id,
        code: p.code,
        name: p.name,
        client: p.client.name,
        status: p.status,
        contractValue: D(p.contractValue),
        budget: p.budget,
        revenue: l.revenue,
        costs: l.costs,
        grossProfit: profit,
        marginPercent: l.revenue.isZero() ? null : r2(profit.dividedBy(l.revenue).times(100)).toNumber(),
      };
    });
    // Return with a table.
    return {
      title: 'Project profitability',
      rows,
      totalRevenue: sum(rows.map((r) => r.revenue)),
      totalCosts: sum(rows.map((r) => r.costs)),
      table: {
        columns: [
          'Project',
          'Code',
          'Client',
          'Status',
          'Contract',
          'Revenue (NGN)',
          'Costs (NGN)',
          'Gross profit (NGN)',
          'Margin %',
        ],
        rows: rows.map((r) => [
          r.name,
          r.code,
          r.client,
          r.status,
          n(r.contractValue),
          n(r.revenue),
          n(r.costs),
          n(r.grossProfit),
          r.marginPercent,
        ]),
      },
    };
  }

  /** 12-month revenue vs expenses — one query grouped by month and account type. */
  // monthly: revenue against expenses by month.
  async monthly(to: Date = today(), months = 12) {
    // First month.
    const start = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - (months - 1), 1));
    // Totals per month.
    const rows = await this.prisma.$queryRaw<{ month: string; type: string; amount: Prisma.Decimal }[]>`
      SELECT to_char(e."date", 'YYYY-MM') AS month, a.type::text AS type,
             SUM(CASE WHEN a.type = 'INCOME' THEN l.credit - l.debit ELSE l.debit - l.credit END) AS amount
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE a.type IN ('INCOME','EXPENSE') AND a.code <> '4900' AND e."date" >= ${start} AND e."date" <= ${to}
      GROUP BY 1, 2`;
    // One entry per month, including empty ones.
    const series = Array.from({ length: months }, (_, i) => {
      const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
      const key = monthKey(d);
      const revenue = D(rows.find((r) => r.month === key && r.type === 'INCOME')?.amount);
      const expenses = D(rows.find((r) => r.month === key && r.type === 'EXPENSE')?.amount);
      return {
        month: key,
        label: d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
        revenue,
        expenses,
        net: revenue.minus(expenses),
      };
    });
    // Return with a table.
    return {
      title: 'Monthly comparison',
      series,
      table: {
        columns: ['Month', 'Revenue (NGN)', 'Expenses (NGN)', 'Net (NGN)'],
        rows: series.map((s) => [s.month, n(s.revenue), n(s.expenses), n(s.net)]),
      },
    };
  }

  // ---------- dashboard ----------

  // kpis: headline figures for a range.
  private async kpis(r: Range) {
    // Movements.
    const m = await this.movements(r);
    // Revenue, without exchange differences.
    const revenue = sum(m.filter((x) => x.type === 'INCOME' && x.code !== '4900').map((x) => x.amount));
    // Expenses.
    const opex = sum(m.filter((x) => x.type === 'EXPENSE').map((x) => x.amount));
    // Payments received.
    const payments = await this.prisma.payment.findMany({
      where: { status: 'SUCCESSFUL', paidAt: { gte: r.from, lt: addDays(r.to, 1) } },
      select: { amount: true, fxRate: true },
    });
    const collected = sum(payments.map((p) => r2(D(p.amount).times(p.fxRate))));
    // Invoices raised.
    const issued = await this.prisma.invoice.findMany({
      where: { status: { notIn: ['DRAFT', 'VOID'] }, issueDate: { gte: r.from, lte: r.to } },
      select: { total: true, fxRate: true },
    });
    const billed = sum(issued.map((i) => r2(D(i.total).times(i.fxRate))));
    // Return them.
    return { revenue, opex, collected, billed, net: revenue.minus(opex) };
  }

  // dashboard: everything on the home screen.
  async dashboard(q: { from?: string; to?: string; compareFrom?: string; compareTo?: string }) {
    // Range.
    const r = rangeFrom(q);
    const span = r.to.getTime() - r.from.getTime();
    // Compare with the same dates last year unless told otherwise.
    const compare: Range =
      q.compareFrom && q.compareTo
        ? { from: parseDate(q.compareFrom), to: parseDate(q.compareTo) }
        : {
            from: new Date(Date.UTC(r.from.getUTCFullYear() - 1, r.from.getUTCMonth(), r.from.getUTCDate())),
            to: new Date(Date.UTC(r.to.getUTCFullYear() - 1, r.to.getUTCMonth(), r.to.getUTCDate())),
          };
    void span;
    // Both periods.
    const [cur, prev] = await Promise.all([this.kpis(r), this.kpis(compare)]);
    // Unpaid invoices.
    const open = await this.prisma.invoice.findMany({
      where: { status: { in: OPEN_STATUSES } },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { dueDate: 'asc' },
    });
    // Overdue ones.
    const overdue = open.filter((i) => overdueDays(i) > 0);
    // Balance in naira.
    const ngnBal = (i: (typeof open)[number]) => r2(balanceOf(i).times(i.fxRate));
    // Total owed to us.
    const outstanding = await this.ledger.balanceOf(['1200']);

    // Cash this month by account across 1100–1160.
    // Cash per account this month.
    const t = today();
    const monthStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));
    // Opening balances.
    const openingBal = await this.ledger.balances(addDays(monthStart, -1));
    // Movements.
    const monthMov = await this.prisma.$queryRaw<{ code: string; dr: Prisma.Decimal; cr: Prisma.Decimal }[]>`
      SELECT a.code, COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE a.code IN (${Prisma.join(CASH_AND_CLEARING)}) AND e."date" >= ${monthStart} AND e."date" <= ${t}
      GROUP BY a.code`;
    // Combine them.
    const cashAccounts = openingBal
      .filter((a) => CASH_AND_CLEARING.includes(a.code))
      .map((a) => {
        const mv = monthMov.find((x) => x.code === a.code);
        const inflow = D(mv?.dr);
        const outflow = D(mv?.cr);
        return {
          code: a.code,
          name: a.name,
          opening: a.balance,
          inflow,
          outflow,
          closing: a.balance.plus(inflow).minus(outflow),
        };
      });

    // Twelve-month trend.
    const monthly = await this.monthly(r.to);
    // Revenue by client.
    const clientRev = await this.clientRevenue(r);
    // Income and costs by project.
    const projRows = await this.prisma.$queryRaw<
      { projectId: string; type: string; amount: Prisma.Decimal }[]
    >`
      SELECT l."projectId", a.type::text AS type, SUM(CASE WHEN a.type = 'INCOME' THEN l.credit - l.debit ELSE l.debit - l.credit END) AS amount
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "Account" a ON a.id = l."accountId"
      WHERE l."projectId" IS NOT NULL AND a.type IN ('INCOME','EXPENSE') AND a.code <> '4900' AND e."date" >= ${r.from} AND e."date" <= ${r.to}
      GROUP BY 1, 2`;
    // Project details.
    const projIds = [...new Set(projRows.map((x) => x.projectId))];
    const projMeta = new Map(
      (
        await this.prisma.project.findMany({
          where: { id: { in: projIds } },
          include: { client: { select: { name: true } } },
        })
      ).map((p) => [p.id, p]),
    );
    // Figures per project.
    const revenueByProject = projIds
      .map((id) => {
        const revenue = D(projRows.find((x) => x.projectId === id && x.type === 'INCOME')?.amount);
        const costs = D(projRows.find((x) => x.projectId === id && x.type === 'EXPENSE')?.amount);
        const p = projMeta.get(id);
        return {
          projectId: id,
          name: p?.name ?? '—',
          code: p?.code,
          client: p?.client.name,
          revenue,
          costs,
          marginPercent: revenue.isZero()
            ? null
            : r2(revenue.minus(costs).dividedBy(revenue).times(100)).toNumber(),
        };
      })
      .sort((a, b) => b.revenue.comparedTo(a.revenue));

    // Latest transactions.
    const recent = await this.prisma.transaction.findMany({
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      take: 8,
    });
    // Pending approvals.
    const approvals = await this.prisma.approvalRequest.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: 6,
    });
    // Expenses waiting to be paid.
    const unpaid = await this.prisma.expense.findMany({
      where: { status: 'APPROVED' },
      orderBy: { expenseDate: 'asc' },
      take: 6,
    });
    // Thirty days ahead.
    const in30 = addDays(t, 30);

    // rate: a as a percentage of b.
    const rate = (a: Dec, b: Dec) => (b.isZero() ? null : r2(a.dividedBy(b).times(100)).toNumber());
    // Return the dashboard.
    return {
      range: {
        from: isoDate(r.from),
        to: isoDate(r.to),
        compareFrom: isoDate(compare.from),
        compareTo: isoDate(compare.to),
      },
      kpis: {
        revenue: { value: cur.revenue, previous: prev.revenue, change: pct(cur.revenue, prev.revenue) },
        collected: {
          value: cur.collected,
          previous: prev.collected,
          change: pct(cur.collected, prev.collected),
          collectionRate: rate(cur.collected, cur.billed),
        },
        billed: { value: cur.billed, previous: prev.billed, change: pct(cur.billed, prev.billed) },
        outstanding: { value: outstanding, overdue: sum(overdue.map(ngnBal)), overdueCount: overdue.length },
        opex: { value: cur.opex, previous: prev.opex, change: pct(cur.opex, prev.opex) },
        net: {
          value: cur.net,
          previous: prev.net,
          change: pct(cur.net, prev.net),
          margin: rate(cur.net, cur.revenue),
        },
      },
      cash: {
        monthStart: isoDate(monthStart),
        accounts: cashAccounts,
        opening: sum(cashAccounts.map((a) => a.opening)),
        inflow: sum(cashAccounts.map((a) => a.inflow)),
        outflow: sum(cashAccounts.map((a) => a.outflow)),
        closing: sum(cashAccounts.map((a) => a.closing)),
      },
      series: monthly.series,
      revenueByClient: clientRev.rows.slice(0, 8),
      revenueByProject: revenueByProject.slice(0, 8),
      recentTransactions: recent.map(({ raw, ...x }) => ({
        ...x,
        amountNgn: r2(D(x.amount).times(x.fxRate)),
      })),
      pendingApprovals: approvals,
      overdueInvoices: overdue
        .sort((a, b) => overdueDays(b) - overdueDays(a))
        .slice(0, 6)
        .map((i) => ({
          id: i.id,
          number: i.number,
          client: i.client.name,
          currency: i.currency,
          balance: balanceOf(i),
          balanceNgn: ngnBal(i),
          daysOverdue: overdueDays(i),
        })),
      upcomingPayments: open
        .filter((i) => overdueDays(i) === 0 && i.dueDate <= in30)
        .slice(0, 6)
        .map((i) => ({
          id: i.id,
          number: i.number,
          client: i.client.name,
          currency: i.currency,
          balance: balanceOf(i),
          dueDate: i.dueDate,
        })),
      approvedUnpaidExpenses: unpaid.map((e) => ({
        id: e.id,
        number: e.number,
        payee: e.payee,
        amount: e.amount,
        currency: e.currency,
        expenseDate: e.expenseDate,
      })),
    };
  }

  // badges: counts for the sidebar.
  async badges() {
    const [overdue, unmatched, approvals] = await Promise.all([
      this.prisma.invoice.count({ where: { status: { in: OPEN_STATUSES }, dueDate: { lt: today() } } }),
      this.prisma.transaction.count({ where: { matchStatus: 'UNMATCHED' } }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
    ]);
    return { overdueInvoices: overdue, unmatchedTransactions: unmatched, pendingApprovals: approvals };
  }
}
