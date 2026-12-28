import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser } from '../common/decorators';
import { addDays, isoDate, parseDate, today } from '../common/dates';
import { balanceOf, overdueDays, OPEN_STATUSES } from '../common/invoice-utils';
import { D, Dec, r2, sum } from '../common/money';
import { marginOf } from './pricing';

// How a column is formatted.
export type ColumnKind = 'text' | 'money' | 'number' | 'percent' | 'date';
// A finished report.
export interface Report {
  // Its code.
  key: string;
  // Its title.
  title: string;
  // Start date.
  from: string | null;
  // End date.
  to: string | null;
  // Footnote.
  note?: string;
  // Columns.
  columns: { label: string; kind: ColumnKind }[];
  // Rows.
  rows: (string | number | null)[][];
  // Totals row.
  totals?: (string | number | null)[];
}

/** Reports a salesperson may see. None of them shows a cost. */
export const SALES_REPORTS = [
  'sales-by-order',
  'sales-by-product',
  'sales-by-client',
  'quotations',
  'orders-open',
];
// Every report and its title.
export const ALL_REPORTS: Record<string, string> = {
  'sales-by-order': 'Sales by order',
  'sales-by-product': 'Sales by product',
  'sales-by-client': 'Sales by client',
  quotations: 'Quotations and conversion',
  'orders-open': 'Open orders by stage',
  'profit-by-order': 'Profit by order',
  'profit-by-product': 'Gross profit by product (before order discounts)',
  deposits: 'Customer deposits held',
  overdue: 'Overdue balances',
  procurement: 'Purchases',
  'supplier-spend': 'Spend by supplier',
  'supplier-owed': 'Owed to suppliers',
  refunds: 'Credit notes and refunds',
  checks: 'Ledger checks',
};

// money: an amount as text.
const money = (v: Dec) => r2(v).toFixed(2);
// col: describe a column.
const col = (label: string, kind: ColumnKind = 'text') => ({ label, kind });

/** Hardware reporting, read from the orders, invoices and ledger. Nothing here writes. */
@Injectable()
export class HardwareReportsService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
  ) {}

  // range: the dates a report covers.
  private range(q: { from?: string; to?: string }) {
    // End date, today by default.
    const to = q.to ? parseDate(q.to) : today();
    // Start date, the first of that month by default.
    const from = q.from ? parseDate(q.from) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
    // Start must not follow end.
    if (from > to) throw new BadRequestException('The start date is after the end date.');
    return { from, to };
  }

  /** Orders completed in the period: that is when the sale is made. */
  // completed: delivered and invoiced orders in the period.
  private completed(from: Date, to: Date) {
    return this.prisma.hardwareOrder.findMany({
      where: { stage: 'COMPLETED', invoice: { issueDate: { gte: from, lte: to } } },
      include: {
        client: true,
        lines: true,
        deliveries: true,
        procurements: { where: { reversedAt: null } },
        invoice: { include: { creditNotes: true } },
      },
      orderBy: { completedAt: 'asc' },
    });
  }

  // figures: sales, cost and profit of one order.
  private figures(o: Awaited<ReturnType<HardwareReportsService['completed']>>[number]) {
    // Credit notes.
    const credited = sum(o.invoice!.creditNotes.map((c) => c.netAmount));
    // Sales before VAT, after discount and credit.
    const sales = r2(D(o.subtotal).minus(o.discountAmount).minus(credited));
    // Goods plus delivery.
    const cost = r2(sum(o.procurements.map((p) => p.total)).plus(sum(o.deliveries.map((d) => d.cost))));
    // Profit.
    return { sales, cost, profit: r2(sales.minus(cost)) };
  }

  // run: build one report.
  async run(key: string, q: { from?: string; to?: string }, user: AuthUser): Promise<Report> {
    // Its title.
    const title = ALL_REPORTS[key];
    // Unknown, or not allowed for this role.
    if (!title || (user.role === 'SALES' && !SALES_REPORTS.includes(key)))
      throw new NotFoundException('That report does not exist.');
    // Dates.
    const { from, to } = this.range(q);
    // The day after, for timestamp columns.
    const end = addDays(to, 1); // for timestamps
    // Heading for dated reports.
    const base = { key, title, from: isoDate(from), to: isoDate(to) };
    // Heading for "as of now" reports.
    const asOfNow = { key, title, from: null, to: null };

    // Choose the report.
    switch (key) {
      // Sales by order.
      case 'sales-by-order': {
        // One row per order.
        const rows = (await this.completed(from, to)).map((o) => ({ o, ...this.figures(o) }));
        return {
          ...base,
          note: 'Completed orders, by invoice date. Sales are before VAT, after discounts and credit notes.',
          columns: [col('Order'), col('Client'), col('Invoice'), col('Date', 'date'), col('Sales', 'money')],
          rows: rows.map(({ o, sales }) => [
            o.number,
            o.client.name,
            o.invoice!.number,
            isoDate(o.invoice!.issueDate),
            money(sales),
          ]),
          totals: ['Total', null, null, null, money(sum(rows.map((r) => r.sales)))],
        };
      }
      // Sales or profit by product.
      case 'sales-by-product':
      case 'profit-by-product': {
        // Include profit?
        const withProfit = key === 'profit-by-product';
        // Totals per product.
        const map = new Map<string, { qty: number; sales: Dec; cost: Dec }>();
        // Add up each order line.
        for (const o of await this.completed(from, to))
          for (const l of o.lines) {
            const e = map.get(l.description) ?? { qty: 0, sales: D(0), cost: D(0) };
            e.qty += l.quantity;
            e.sales = e.sales.plus(l.amount);
            e.cost = e.cost.plus(sum(o.procurements.filter((p) => p.lineId === l.id).map((p) => p.total)));
            map.set(l.description, e);
          }
        // Biggest sellers first.
        const rows = [...map].sort((a, b) => b[1].sales.comparedTo(a[1].sales));
        // Total sales.
        const sales = sum(rows.map(([, e]) => e.sales));
        // Total cost.
        const cost = sum(rows.map(([, e]) => e.cost));
        return {
          ...base,
          note: 'Line amounts before order-level discounts and delivery.',
          columns: [
            col('Product'),
            col('Quantity', 'number'),
            col('Sales', 'money'),
            ...(withProfit
              ? [col('Cost', 'money'), col('Gross profit', 'money'), col('Margin', 'percent')]
              : []),
          ],
          rows: rows.map(([name, e]) => [
            name,
            e.qty,
            money(e.sales),
            ...(withProfit ? [money(e.cost), money(e.sales.minus(e.cost)), marginOf(e.sales, e.cost)] : []),
          ]),
          totals: [
            'Total',
            rows.reduce((a, [, e]) => a + e.qty, 0),
            money(sales),
            ...(withProfit ? [money(cost), money(sales.minus(cost)), marginOf(sales, cost)] : []),
          ],
        };
      }
      // Sales by client.
      case 'sales-by-client': {
        // Totals per client.
        const map = new Map<string, { orders: number; sales: Dec }>();
        for (const o of await this.completed(from, to)) {
          const e = map.get(o.client.name) ?? { orders: 0, sales: D(0) };
          e.orders++;
          e.sales = e.sales.plus(this.figures(o).sales);
          map.set(o.client.name, e);
        }
        // Biggest first.
        const rows = [...map].sort((a, b) => b[1].sales.comparedTo(a[1].sales));
        return {
          ...base,
          columns: [col('Client'), col('Orders', 'number'), col('Sales', 'money')],
          rows: rows.map(([n, e]) => [n, e.orders, money(e.sales)]),
          totals: [
            'Total',
            rows.reduce((a, [, e]) => a + e.orders, 0),
            money(sum(rows.map(([, e]) => e.sales))),
          ],
        };
      }
      // Profit by order.
      case 'profit-by-order': {
        const rows = (await this.completed(from, to)).map((o) => ({ o, ...this.figures(o) }));
        const sales = sum(rows.map((r) => r.sales));
        const cost = sum(rows.map((r) => r.cost));
        return {
          ...base,
          note: 'Actual figures: what was bought and delivered, against what was invoiced.',
          columns: [
            col('Order'),
            col('Client'),
            col('Sales', 'money'),
            col('Cost', 'money'),
            col('Gross profit', 'money'),
            col('Margin', 'percent'),
          ],
          rows: rows.map((r) => [
            r.o.number,
            r.o.client.name,
            money(r.sales),
            money(r.cost),
            money(r.profit),
            marginOf(r.sales, r.cost),
          ]),
          totals: ['Total', null, money(sales), money(cost), money(sales.minus(cost)), marginOf(sales, cost)],
        };
      }
      // Quotations and how many became orders.
      case 'quotations': {
        const quotes = await this.prisma.hardwareQuote.findMany({
          where: { issueDate: { gte: from, lte: to } },
          include: { client: true, order: true },
          orderBy: { createdAt: 'asc' },
        });
        // Those that did.
        const won = quotes.filter((x) => x.order);
        return {
          ...base,
          note: `${won.length} of ${quotes.length} quotations became orders (${quotes.length ? Math.round((won.length / quotes.length) * 100) : 0}%).`,
          columns: [
            col('Quotation'),
            col('Client'),
            col('Date', 'date'),
            col('Status'),
            col('Order'),
            col('Total', 'money'),
          ],
          rows: quotes.map((x) => [
            x.number,
            x.client.name,
            isoDate(x.issueDate),
            x.status.toLowerCase(),
            x.order?.number ?? null,
            money(D(x.total)),
          ]),
          totals: ['Total', null, null, null, null, money(sum(quotes.map((x) => x.total)))],
        };
      }
      // Orders still in progress.
      case 'orders-open': {
        const orders = await this.prisma.hardwareOrder.findMany({
          where: { stage: { in: ['CONFIRMED', 'PROCUREMENT'] } },
          include: { client: true },
          orderBy: [{ stage: 'asc' }, { createdAt: 'asc' }],
        });
        return {
          ...asOfNow,
          columns: [
            col('Order'),
            col('Client'),
            col('Stage'),
            col('Expected', 'date'),
            col('Total', 'money'),
          ],
          rows: orders.map((o) => [
            o.number,
            o.client.name,
            o.stage.toLowerCase(),
            isoDate(o.expectedDate),
            money(D(o.total)),
          ]),
          totals: ['Total', null, null, null, money(sum(orders.map((o) => o.total)))],
        };
      }
      // Deposits held.
      case 'deposits': {
        const orders = await this.prisma.hardwareOrder.findMany({
          where: { invoice: null },
          include: {
            client: true,
            payments: { where: { status: 'SUCCESSFUL' } },
            refunds: { where: { status: 'PAID' } },
          },
        });
        // Money held on each.
        const rows = orders
          .map((o) => ({
            o,
            held: r2(sum(o.payments.map((p) => p.amount)).minus(sum(o.refunds.map((x) => x.amount)))),
          }))
          .filter((x) => !x.held.isZero());
        return {
          ...asOfNow,
          note: 'Money received for orders not yet delivered, VAT included.',
          columns: [col('Order'), col('Client'), col('Stage'), col('Held', 'money')],
          rows: rows.map(({ o, held }) => [o.number, o.client.name, o.stage.toLowerCase(), money(held)]),
          totals: ['Total', null, null, money(sum(rows.map((x) => x.held)))],
        };
      }
      // Unpaid invoices past due.
      case 'overdue': {
        const invoices = await this.prisma.invoice.findMany({
          where: { hardwareOrderId: { not: null }, status: { in: OPEN_STATUSES }, dueDate: { lt: today() } },
          include: { client: true, hardwareOrder: true },
          orderBy: { dueDate: 'asc' },
        });
        return {
          ...asOfNow,
          columns: [
            col('Invoice'),
            col('Order'),
            col('Client'),
            col('Due', 'date'),
            col('Days late', 'number'),
            col('Balance', 'money'),
          ],
          rows: invoices.map((i) => [
            i.number,
            i.hardwareOrder!.number,
            i.client.name,
            isoDate(i.dueDate),
            overdueDays(i),
            money(balanceOf(i)),
          ]),
          totals: ['Total', null, null, null, null, money(sum(invoices.map((i) => balanceOf(i))))],
        };
      }
      // Three purchase reports.
      case 'procurement':
      case 'supplier-spend':
      case 'supplier-owed': {
        // The purchases: unpaid ones, or those in the period.
        const records = await this.prisma.procurementRecord.findMany({
          where: {
            reversedAt: null,
            ...(key === 'supplier-owed' ? { paidFrom: null } : { purchasedOn: { gte: from, lte: to } }),
          },
          include: { order: true, line: true },
          orderBy: { purchasedOn: 'asc' },
        });
        // Supplier names.
        const names = new Map(
          (await this.prisma.supplier.findMany({ select: { id: true, name: true } })).map((s) => [
            s.id,
            s.name,
          ]),
        );
        // Total.
        const total = money(sum(records.map((r) => r.total)));
        // Spend grouped by supplier.
        if (key === 'supplier-spend') {
          const map = new Map<string, Dec>();
          for (const r of records) map.set(r.supplierId, (map.get(r.supplierId) ?? D(0)).plus(r.total));
          return {
            ...base,
            columns: [col('Supplier'), col('Spend', 'money')],
            rows: [...map]
              .sort((a, b) => b[1].comparedTo(a[1]))
              .map(([id, v]) => [names.get(id) ?? 'Unknown', money(v)]),
            totals: ['Total', total],
          };
        }
        // Otherwise list each purchase.
        return {
          ...(key === 'supplier-owed' ? asOfNow : base),
          columns: [
            col('Date', 'date'),
            col('Order'),
            col('Item'),
            col('Supplier'),
            col('Supplier invoice'),
            col('Paid'),
            col('Total', 'money'),
          ],
          rows: records.map((r) => [
            isoDate(r.purchasedOn),
            r.order.number,
            `${r.quantity} × ${r.line.description}`,
            names.get(r.supplierId) ?? 'Unknown',
            r.supplierInvoice,
            r.paidFrom ? 'Yes' : 'No',
            money(D(r.total)),
          ]),
          totals: ['Total', null, null, null, null, null, total],
        };
      }
      // Credit notes and refunds.
      case 'refunds': {
        // Load both.
        const [notes, refunds] = await Promise.all([
          this.prisma.creditNote.findMany({
            where: { createdAt: { gte: from, lt: end } },
            include: { invoice: { include: { client: true } } },
          }),
          this.prisma.refund.findMany({
            where: { createdAt: { gte: from, lt: end } },
            include: { order: { include: { client: true } } },
          }),
        ]);
        return {
          ...base,
          columns: [
            col('Number'),
            col('Type'),
            col('Client'),
            col('Date', 'date'),
            col('Status'),
            col('Reason'),
            col('Amount', 'money'),
          ],
          rows: [
            ...notes.map((n) => [
              n.number,
              'Credit note',
              n.invoice.client.name,
              isoDate(n.createdAt),
              'issued',
              n.reason,
              money(D(n.total)),
            ]),
            ...refunds.map((n) => [
              n.number,
              'Refund',
              n.order.client.name,
              isoDate(n.createdAt),
              n.status.toLowerCase().replace('_', ' '),
              n.reason,
              money(D(n.amount)),
            ]),
          ],
        };
      }
      // Ledger checks.
      default: {
        // Ledger checks: what the books say against what the orders say.
        // Orders not yet invoiced.
        const openOrders = await this.prisma.hardwareOrder.findMany({
          where: { invoice: null },
          include: {
            payments: { where: { status: 'SUCCESSFUL' } },
            refunds: { where: { status: 'PAID' } },
            procurements: { where: { reversedAt: null } },
          },
        });
        // Money held on them.
        const held = sum(
          openOrders.map((o) =>
            sum(o.payments.map((p) => p.amount)).minus(sum(o.refunds.map((x) => x.amount))),
          ),
        );
        // VAT within that money.
        const heldVat = sum(
          openOrders.map((o) => {
            const h = sum(o.payments.map((p) => p.amount)).minus(sum(o.refunds.map((x) => x.amount)));
            return D(o.total).isZero() ? D(0) : r2(h.times(o.vatAmount).dividedBy(o.total));
          }),
        );
        // Goods bought for them.
        const wip = sum(openOrders.flatMap((o) => o.procurements.map((p) => p.total)));
        // The books' totals.
        const tb = await this.ledger.trialBalance();
        // Pairs that should match.
        const checks: [string, Dec, Dec][] = [
          [
            '1170 procurement in progress = goods bought for undelivered orders',
            await this.ledger.balanceOf(['1170']),
            wip,
          ],
          [
            '2200 deposits = money held for undelivered orders, less VAT',
            await this.ledger.balanceOf(['2200']),
            held.minus(heldVat),
          ],
          ['Trial balance: debits = credits', D(tb.totalDebit), D(tb.totalCredit)],
        ];
        return {
          ...asOfNow,
          columns: [col('Check'), col('Ledger', 'money'), col('Records', 'money'), col('Result')],
          rows: checks.map(([label, a, b]) => [
            label,
            money(a),
            money(b),
            r2(a).equals(r2(b)) ? 'Agrees' : 'DOES NOT AGREE',
          ]),
        };
      }
    }
  }

  /** The figures at the top of the hardware screen and on the dashboard card. */
  // overview: this month's headline figures.
  async overview() {
    // Today.
    const t = today();
    // First of the month.
    const from = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));
    // Read everything together.
    const [done, stages, deposits, overdue, enquiries] = await Promise.all([
      this.completed(from, t),
      this.prisma.hardwareOrder.groupBy({
        by: ['stage'],
        _count: true,
        where: { stage: { in: ['CONFIRMED', 'PROCUREMENT'] } },
      }),
      this.run('deposits', {}, { role: 'FOUNDER' } as AuthUser),
      this.run('overdue', {}, { role: 'FOUNDER' } as AuthUser),
      this.prisma.enquiry.count({ where: { status: 'NEW' } }),
    ]);
    const figures = done.map((o) => this.figures(o));
    const sales = sum(figures.map((f) => f.sales));
    const cost = sum(figures.map((f) => f.cost));
    // Each sale's figures.
    return {
      from: isoDate(from),
      sales: money(sales),
      // Return the headlines.
      grossProfit: money(sales.minus(cost)),
      margin: marginOf(sales, cost),
      depositsHeld: (deposits.totals?.[3] as string) ?? '0.00',
      overdue: (overdue.totals?.[5] as string) ?? '0.00',
      openOrders: stages.reduce((a, s) => a + s._count, 0),
      byStage: Object.fromEntries(stages.map((s) => [s.stage, s._count])),
      newEnquiries: enquiries,
    };
  }
}
