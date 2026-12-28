import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, CurrentUser, MANAGEMENT, Roles } from '../common/decorators';
import { toCsv } from '../common/csv';
import { parseDate, today } from '../common/dates';
import { rangeFrom, ReportsService, Table } from './reports.service';

// Query string values.
type Q = Record<string, string | undefined>;

/** Dashboard figures and financial reports. They only read. */
@Controller()
@Roles(...MANAGEMENT)
export class ReportsController {
  constructor(private reports: ReportsService) {}

  // send: reply as CSV or JSON.
  private async send(
    res: Response,
    q: Q,
    name: string,
    data: Promise<{ table: Table } & Record<string, unknown>>,
  ) {
    // The report.
    const d = await data;
    // CSV download?
    if (q.format === 'csv') {
      // File headers.
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}-${today().toISOString().slice(0, 10)}.csv"`,
      });
      // Send the table.
      return res.send(toCsv(d.table.columns, d.table.rows));
    }
    // Otherwise all the data.
    return res.json(d);
  }

  // GET the dashboard.
  @Get('dashboard') dashboard(@Query() q: Q) {
    return this.reports.dashboard(q);
  }

  @Get('badges')
  @Roles('FOUNDER', 'PARTNER', 'FINANCE_ADMIN', 'STAFF')
  // GET sidebar counts; staff see none.
  badges(@CurrentUser() u: AuthUser) {
    return u.role === 'STAFF'
      ? { overdueInvoices: 0, unmatchedTransactions: 0, pendingApprovals: 0 }
      : this.reports.badges();
  }

  // GET profit and loss, with an optional comparison period.
  @Get('reports/profit-and-loss') pl(@Query() q: Q, @Res() res: Response) {
    const compare =
      q.compareFrom && q.compareTo
        ? { from: parseDate(q.compareFrom), to: parseDate(q.compareTo) }
        : undefined;
    return this.send(res, q, 'profit-and-loss', this.reports.profitAndLoss(rangeFrom(q), compare));
  }
  // GET balance sheet.
  @Get('reports/balance-sheet') bs(@Query() q: Q, @Res() res: Response) {
    return this.send(res, q, 'balance-sheet', this.reports.balanceSheet(parseDate(q.asOf)));
  }
  // GET receivables ageing.
  @Get('reports/ar-aging') ar(@Query() q: Q, @Res() res: Response) {
    return this.send(res, q, 'ar-ageing', this.reports.arAging(parseDate(q.asOf)));
  }
  // GET cash flow.
  @Get('reports/cash-flow') cf(@Query() q: Q, @Res() res: Response) {
    return this.send(res, q, 'cash-flow', this.reports.cashFlow(rangeFrom(q)));
  }
  // GET VAT and withholding tax.
  @Get('reports/vat') vat(@Query() q: Q, @Res() res: Response) {
    return this.send(res, q, 'vat-wht', this.reports.vat(rangeFrom(q)));
  }
  // GET revenue by client.
  @Get('reports/client-revenue') cr(@Query() q: Q, @Res() res: Response) {
    return this.send(res, q, 'client-revenue', this.reports.clientRevenue(rangeFrom(q)));
  }
  // GET project profitability.
  @Get('reports/project-profitability') pp(@Query() q: Q, @Res() res: Response) {
    return this.send(res, q, 'project-profitability', this.reports.projectProfitability());
  }
  // GET month-by-month, up to 36 months.
  @Get('reports/monthly') mo(@Query() q: Q, @Res() res: Response) {
    return this.send(
      res,
      q,
      'monthly',
      this.reports.monthly(parseDate(q.to), Math.min(Number(q.months) || 12, 36)),
    );
  }
}
