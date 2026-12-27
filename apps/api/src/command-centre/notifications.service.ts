import { Injectable, Logger } from '@nestjs/common';
import { addDays, isoDate, today } from '../common/dates';
import { balanceOf, OPEN_STATUSES } from '../common/invoice-utils';
import { fmt } from '../common/money';
import { config } from '../config';
import { PrismaService } from '../core/prisma.service';
import { lagosDay, StudioNotion } from './studio-notion';
import { Telegram } from './telegram';

const PROVIDER = 'telegram';
const PER_GROUP = 10;
const RECENT_DAYS = 2;
interface Alert {
  key: string;
  group: string;
  line: string;
}

const GROUPS = ['Decisions', 'Problems', 'Money', 'Projects', 'Tasks', 'Follow-ups', 'Agent activity'];

/** Text from records is shown as plain words: no links, no line breaks, not too long. */
export const clean = (v: string | null | undefined) => {
  const t = (v ?? '')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .replace(/(?:https?:\/\/|www\.)\S*|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?/gi, '[link]')
    .replace(/@(?=\w)/g, '')
    .trim();
  return !t ? 'MISSING' : t.length > 140 ? `${t.slice(0, 139)}…` : t;
};

/**
 * Works out what is worth telling the founder from the current records, and sends only what was not sent before.
 * Running it twice, or at the same time, never repeats a message. It never changes a business record.
 */
@Injectable()
export class NotificationsService {
  private log = new Logger('Notifications');
  private running: Promise<unknown> | null = null;
  constructor(
    private prisma: PrismaService,
    private notion: StudioNotion,
    private telegram: Telegram,
  ) {}

  private async fromNotion(): Promise<{ alerts: Alert[]; failed: boolean }> {
    if (!this.notion.connected) return { alerts: [], failed: false };
    const now = lagosDay();
    const soon = lagosDay(addDays(new Date(), 1));
    const recent = lagosDay(addDays(new Date(), -RECENT_DAYS));
    const [d, t, l, p, r] = await Promise.allSettled([
      this.notion.decisions(),
      this.notion.tasks(),
      this.notion.leads(),
      this.notion.projects(),
      this.notion.runs(),
    ]);
    const alerts: Alert[] = [];

    if (d.status === 'fulfilled')
      for (const x of d.value.rows) {
        const what = clean(x.action);
        if (x.expired) {
          if (x.dueDate! >= recent)
            alerts.push({
              key: `decision-expired:${x.id}:${x.dueDate}`,
              group: 'Decisions',
              line: `Expired with no answer, so it counts as no: ${what}`,
            });
        } else {
          alerts.push({
            key: `decision:${x.id}`,
            group: 'Decisions',
            line: `Waiting for you: ${what}${x.dueDate ? ` (due ${x.dueDate})` : ''}`,
          });
          if (x.dueDate && x.dueDate <= soon)
            alerts.push({
              key: `decision-due:${x.id}:${x.dueDate}`,
              group: 'Decisions',
              line: `Expires ${x.dueDate === now ? 'today' : 'tomorrow'}: ${what}`,
            });
        }
      }
    if (t.status === 'fulfilled')
      for (const x of t.value.rows) {
        if (x.due && x.due <= now && x.assignee !== 'Agent')
          alerts.push({
            key: `task:${x.id}:${x.due}`,
            group: 'Tasks',
            line: `${x.due === now ? 'Due today' : `Late since ${x.due}`}: ${clean(x.title)}`,
          });
      }
    if (l.status === 'fulfilled')
      for (const x of l.value.rows) {
        if (
          x.nextDate &&
          x.nextDate <= now &&
          x.consent !== 'Opted out' &&
          x.stage !== 'Won' &&
          x.stage !== 'Lost or later'
        )
          alerts.push({
            key: `lead:${x.id}:${x.nextDate}`,
            group: 'Follow-ups',
            line: `${clean(x.name)}: ${clean(x.nextStep)}`,
          });
      }
    if (p.status === 'fulfilled')
      for (const x of p.value.rows) {
        if (x.health === 'At risk' || x.health === 'Blocked')
          alerts.push({
            key: `project:${x.id}:${x.health}:${x.blocker ?? ''}`.slice(0, 300),
            group: 'Projects',
            line: `${x.health}: ${clean(x.name)}. ${clean(x.blocker)}`,
          });
        if (x.deadline && x.deadline <= lagosDay(addDays(new Date(), 3)))
          alerts.push({
            key: `deadline:${x.id}:${x.deadline}`,
            group: 'Projects',
            line: `Deadline ${x.deadline}: ${clean(x.name)}`,
          });
      }
    if (r.status === 'fulfilled')
      for (const x of r.value) {
        if (!x.time || lagosDay(x.time) < recent || x.result === 'Skipped - paused') continue;
        const bad = x.result !== 'Success';
        alerts.push({
          key: `run:${x.id}:${x.result}`,
          group: bad ? 'Problems' : 'Agent activity',
          line: `${clean(x.title)}: ${bad ? `${x.result ?? 'result MISSING'}. ${clean(x.error)}` : 'finished'}`,
        });
      }
    const failed = [d, t, l, p, r].some((x) => x.status === 'rejected');
    if (failed)
      alerts.push({
        key: `notion-down:${now}`,
        group: 'Problems',
        line: 'Some studio records could not be read from Notion. Notifications may be incomplete.',
      });
    return { alerts, failed };
  }

  /** Client names are left out: invoice numbers and amounts are enough to act on. */
  private async fromLedger(): Promise<Alert[]> {
    const t = today();
    const since = addDays(new Date(), -RECENT_DAYS);
    const [payments, overdue, approvals, unmatched, sample] = await Promise.all([
      this.prisma.payment.findMany({
        where: { status: { in: ['SUCCESSFUL', 'FAILED'] }, updatedAt: { gte: since } },
        include: { invoice: { select: { number: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
      this.prisma.invoice.findMany({
        where: { status: { in: OPEN_STATUSES }, dueDate: { lt: t } },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.approvalRequest.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.transaction.findMany({
        where: { matchStatus: 'UNMATCHED', direction: 'IN', createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.journalEntry.count({ where: { memo: { contains: 'sample data' } } }),
    ]);
    const mark = sample > 0 ? 'SAMPLE: ' : '';
    return [
      ...payments.map((p) => ({
        key: `payment:${p.id}:${p.status}`,
        group: 'Money',
        line: `${mark}Payment ${p.status === 'FAILED' ? 'failed' : 'received'}: ${fmt(p.amount, p.currency)} for ${p.invoice?.number ?? 'a hardware order'}`,
      })),
      ...unmatched.map((x) => ({
        key: `unmatched:${x.id}`,
        group: 'Money',
        line: `${mark}Money came in that is not matched to an invoice: ${fmt(x.amount, x.currency)} (${x.ref})`,
      })),
      ...overdue.map((i) => ({
        key: `overdue:${i.id}:${isoDate(i.dueDate)}`,
        group: 'Money',
        line: `${mark}Invoice overdue: ${i.number}, ${fmt(balanceOf(i), i.currency)}, due ${isoDate(i.dueDate)}`,
      })),
      ...approvals.map((a) => ({
        key: `ledger-approval:${a.id}`,
        group: 'Decisions',
        line: `${mark}Ledger approval waiting: ${clean(a.title)}, ${fmt(a.amount, a.currency)}`,
      })),
    ];
  }

  /** Only one check runs at a time in this process; the database stops repeats between processes. */
  async check(source: 'all' | 'ledger' = 'all') {
    while (this.running) await this.running.catch(() => undefined);
    const work = this.sweep(source);
    this.running = work;
    try {
      return await work;
    } finally {
      if (this.running === work) this.running = null;
    }
  }

  private async sweep(source: 'all' | 'ledger') {
    if (!(await this.telegram.connected())) return { off: true, sent: 0, notionFailed: false };
    const [studio, ledger] = await Promise.all([
      source === 'all' ? this.fromNotion() : { alerts: [], failed: false },
      this.fromLedger(),
    ]);
    const alerts = [...studio.alerts, ...ledger];

    // Claim each alert first. A claim left behind by a crash is released after five minutes.
    await this.prisma.webhookEvent.deleteMany({
      where: { provider: PROVIDER, processedAt: null, createdAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    });
    const claimed = await this.prisma.webhookEvent.createManyAndReturn({
      data: alerts.map((a) => ({
        provider: PROVIDER,
        dedupeKey: a.key,
        event: a.group,
        signatureValid: true,
        payload: {},
      })),
      skipDuplicates: true,
      select: { id: true, dedupeKey: true },
    });
    if (!claimed.length) return { sent: 0, notionFailed: studio.failed };
    const fresh = new Set(claimed.map((c) => c.dedupeKey));
    const news = alerts.filter((a) => fresh.has(a.key));
    const ids = claimed.map((c) => c.id);
    try {
      await this.telegram.send(this.compose(news));
    } catch (e) {
      await this.prisma.webhookEvent.deleteMany({ where: { id: { in: ids } } });
      await this.telegram.save({ lastError: `${new Date().toISOString()} ${(e as Error).message}` });
      throw e;
    }
    await this.prisma.webhookEvent.updateMany({
      where: { id: { in: ids } },
      data: { processedAt: new Date() },
    });
    await this.telegram.save({ lastSentAt: new Date().toISOString(), lastError: null });
    return { sent: news.length, notionFailed: studio.failed };
  }

  private compose(news: Alert[]) {
    const parts = GROUPS.map((g) => {
      const rows = news.filter((a) => a.group === g);
      if (!rows.length) return '';
      const rest = rows.length - PER_GROUP;
      return [
        g.toUpperCase(),
        ...rows.slice(0, PER_GROUP).map((a) => `- ${a.line}`),
        ...(rest > 0 ? [`- and ${rest} more in the Command centre`] : []),
      ].join('\n');
    }).filter(Boolean);
    const link = `${config.webOrigin.replace(/\/$/, '')}/command-centre`;
    let body = parts.join('\n\n');
    const room = 3900 - link.length;
    if (body.length > room) body = `${body.slice(0, room)}…`;
    return `${body}\n\nOpen: ${link}`;
  }

  /** After a change in Ledger. A Telegram problem must never break or slow down a payment, so it is only logged. */
  async afterLedgerChange() {
    const limit = new Promise((r) => setTimeout(r, 4_000).unref());
    await Promise.race([
      this.check('ledger').catch((e: Error) => this.log.warn(`Not sent: ${e.message}`)),
      limit,
    ]);
  }
}
