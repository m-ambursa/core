import { fmt } from '../common/money';
import type { FinanceSummary } from './finance-summary.service';

// Longest table.
const MAX_ROWS = 40;
// text: Notion rich text, trimmed.
const text = (content: string) => [{ type: 'text', text: { content: content.slice(0, 1900) } }];
// heading: a heading block.
const heading = (t: string) => ({ object: 'block', type: 'heading_2', heading_2: { rich_text: text(t) } });
// line: a paragraph.
const line = (t: string) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: text(t) } });
// bullet: a bullet point.
const bullet = (t: string) => ({
  object: 'block',
  type: 'bulleted_list_item',
  bulleted_list_item: { rich_text: text(t) },
});
// table: a table block.
const table = (rows: string[][]) => ({
  object: 'block',
  type: 'table',
  table: {
    table_width: rows[0].length,
    has_column_header: true,
    has_row_header: false,
    children: rows.map((r) => ({ object: 'block', type: 'table_row', table_row: { cells: r.map(text) } })),
  },
});

// lagosTime: a timestamp in Lagos time.
export const lagosTime = (iso: string) =>
  `${new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} Africa/Lagos`;

/** The summary as a Notion page. Amounts are naira unless another currency is shown. */
// notionPage: lay the summary out as a page.
export function notionPage(f: FinanceSummary, parentId: string) {
  // invoices: table rows for invoices.
  const invoices = (rows: FinanceSummary['overdue']['invoices']) => [
    ['Invoice', 'Client', 'Amount left', 'Due date', 'Days late', 'Reminders'],
    ...rows
      .slice(0, MAX_ROWS)
      .map((i) => [
        i.number,
        i.client,
        fmt(i.balance, i.currency),
        i.dueDate ?? 'MISSING',
        String(i.daysOverdue),
        i.remindersEnabled ? 'On' : 'Off',
      ]),
  ];
  // more: a note about hidden rows.
  const more = (n: number) => (n > MAX_ROWS ? [line(`${n - MAX_ROWS} more are not shown. See Ledger.`)] : []);
  // list: a table, or "None".
  const list = (rows: FinanceSummary['overdue']['invoices']) =>
    rows.length ? [table(invoices(rows)), ...more(rows.length)] : [line('None.')];
  // month: one month in a sentence.
  const month = (m: FinanceSummary['thisMonth']) =>
    `revenue ${fmt(m.revenue)}, expenses ${fmt(m.expenses)}, net ${fmt(m.net)}`;

  // The page: title and then sections.
  return {
    parent: { type: 'page_id', page_id: parentId },
    properties: { title: { title: text(`Finance summary - ${lagosTime(f.lastUpdated)}`) } },
    children: [
      line(`Last updated: ${lagosTime(f.lastUpdated)} (${f.lastUpdated})`),
      line(`Latest entry in Ledger: ${f.latestLedgerEntry ? lagosTime(f.latestLedgerEntry) : 'MISSING'}`),
      ...f.warnings.map((w) => bullet(`Warning: ${w}`)),
      heading('Cash'),
      line(
        `Total in bank accounts: ${fmt(f.cash.total)}. Awaiting settlement: ${fmt(f.cash.awaitingSettlement)}. Foreign accounts are shown at their naira value.`,
      ),
      ...f.cash.accounts.map((a) => bullet(`${a.name}: ${fmt(a.balance)}`)),
      heading('Revenue and expenses'),
      bullet(`This month so far: ${month(f.thisMonth)}`),
      bullet(`Last month: ${month(f.lastMonth)}`),
      heading(`Overdue invoices: ${f.overdue.count}, ${fmt(f.overdue.total)}`),
      ...list(f.overdue.invoices),
      heading(`Unpaid, not yet due: ${f.notYetDue.count}, ${fmt(f.notYetDue.total)}`),
      ...list(f.notYetDue.invoices),
      heading('13-week forecast'),
      line(
        `Lowest point: ${fmt(f.forecast.lowest.closing)} in week ${f.forecast.lowest.week}. This is an estimate.`,
      ),
      ...f.forecast.assumptions.map(bullet),
      table([
        ['Week', 'Dates', 'In', 'Out', 'Left at end'],
        ...f.forecast.weeks.map((w) => [
          String(w.week),
          `${w.from} to ${w.to}`,
          fmt(w.in),
          fmt(w.out),
          fmt(w.closing),
        ]),
      ]),
      heading('Project margin (internal, never share with a client)'),
      ...(f.projects.length
        ? [
            table([
              ['Number', 'Project', 'Client', 'Status', 'Contract value', 'Revenue', 'Costs', 'Margin'],
              ...f.projects
                .slice(0, MAX_ROWS)
                .map((p) => [
                  p.code,
                  p.name,
                  p.client,
                  p.status,
                  fmt(p.contractValue, p.currency),
                  fmt(p.revenue),
                  fmt(p.costs),
                  p.marginPercent === null ? 'No revenue yet' : `${p.marginPercent}%`,
                ]),
            ]),
            ...more(f.projects.length),
          ]
        : [line('No projects.')]),
      heading('Quotations sent or accepted'),
      ...(f.quotations.length
        ? [
            table([
              ['Number', 'Client', 'Title', 'Status', 'Before VAT', 'VAT', 'Total', 'Valid until', 'Project'],
              ...f.quotations
                .slice(0, MAX_ROWS)
                .map((q) => [
                  q.number,
                  `${q.client} (${q.clientCode})`,
                  q.title,
                  q.expired ? 'EXPIRED' : q.status,
                  fmt(q.net, q.currency),
                  fmt(q.vat, q.currency),
                  fmt(q.total, q.currency),
                  q.validUntil ?? 'MISSING',
                  q.project ?? 'None',
                ]),
            ]),
            ...more(f.quotations.length),
          ]
        : [line('None.')]),
      heading('Milestones of active projects (before VAT)'),
      ...(f.milestones.length
        ? [
            table([
              ['Project', 'No.', 'Milestone', 'Amount', 'Due date', 'Status', 'Invoice'],
              ...f.milestones
                .slice(0, MAX_ROWS)
                .map((m) => [
                  m.project,
                  String(m.sequence),
                  m.name,
                  fmt(m.amount, m.currency),
                  m.dueDate ?? 'MISSING',
                  m.status,
                  m.invoices.join(', ') || 'None',
                ]),
            ]),
            ...more(f.milestones.length),
          ]
        : [line('None.')]),
    ],
  };
}
