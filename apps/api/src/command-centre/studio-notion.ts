import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { config } from '../config';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Page = {
  id: string;
  archived?: boolean;
  in_trash?: boolean;
  url?: string;
  parent?: { database_id?: string };
  properties: Record<string, any>;
};
export type Db = keyof typeof config.studio.databases;

const MAX_PAGES = 5;
const bare = (id?: string) => (id ?? '').replace(/-/g, '').toLowerCase();
const plain = (rt: any[] | undefined) =>
  (rt ?? [])
    .map((x) => x.plain_text ?? x.text?.content ?? '')
    .join('')
    .trim() || null;

/** Read one Notion property as a plain value. An unknown or empty property is null, never a guess. */
function val(p: any): any {
  if (!p) return null;
  switch (p.type) {
    case 'title':
      return plain(p.title);
    case 'rich_text':
      return plain(p.rich_text);
    case 'select':
      return p.select?.name ?? null;
    case 'status':
      return p.status?.name ?? null;
    case 'number':
      return p.number ?? null;
    case 'checkbox':
      return p.checkbox === true;
    case 'date':
      return p.date?.start ?? null;
    case 'url':
      return p.url ?? null;
    default:
      return null;
  }
}

/** Only web links are passed to the browser, so a `javascript:` value in a record can never become a link. */
const webLink = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

export const lagosDay = (d: Date | string = new Date()) =>
  new Date(d).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
/** Notion dates are either a plain day or a time with an offset. */
export const dayOf = (v: string | null) => (!v ? null : v.length === 10 ? v : lagosDay(v));

const DECISION_FIELDS = [
  'Action',
  'Department',
  'Recipient',
  'Amount',
  'Currency',
  'Reason',
  'Evidence',
  'Risk',
  'Recommendation',
  'If declined',
  'Due date',
] as const;
const NEEDED_TO_APPROVE = ['Action', 'Reason', 'Evidence', 'Risk', 'Due date'] as const;

export function decision(p: Page) {
  const f = Object.fromEntries(DECISION_FIELDS.map((k) => [k, val(p.properties[k])]));
  const due = dayOf(f['Due date']);
  return {
    id: p.id,
    action: f.Action as string | null,
    department: f.Department as string | null,
    recipient: f.Recipient as string | null,
    amount: f.Amount as number | null,
    currency: f.Currency as string | null,
    reason: f.Reason as string | null,
    evidence: f.Evidence as string | null,
    risk: f.Risk as string | null,
    recommendation: f.Recommendation as string | null,
    ifDeclined: f['If declined'] as string | null,
    dueDate: due,
    decision: val(p.properties.Decision) as string | null,
    expired: !!due && due < lagosDay(),
    missing: NEEDED_TO_APPROVE.filter((k) => f[k] === null) as string[],
    /** Changes whenever the request changes, so you can only approve the text you actually read. */
    version: createHash('sha256').update(JSON.stringify(f)).digest('hex').slice(0, 24),
  };
}
export type Decision = ReturnType<typeof decision>;

export const task = (p: Page) => ({
  id: p.id,
  title: val(p.properties.Task) as string | null,
  status: val(p.properties.Status) as string | null,
  priority: val(p.properties.Priority) as string | null,
  assignee: val(p.properties.Assignee) as string | null,
  due: dayOf(val(p.properties.Due)),
  notes: val(p.properties.Notes) as string | null,
});
export const lead = (p: Page) => ({
  id: p.id,
  name: val(p.properties.Lead) as string | null,
  contact: val(p.properties.Contact) as string | null,
  problem: val(p.properties.Problem) as string | null,
  fit: val(p.properties['Fit score']) as number | null,
  stage: val(p.properties.Stage) as string | null,
  nextStep: val(p.properties['Next step']) as string | null,
  nextDate: dayOf(val(p.properties['Next date'])),
  firstContacted: dayOf(val(p.properties['First contacted'])),
  consent: val(p.properties['Consent status']) as string | null,
  market: val(p.properties.Market) as string | null,
  source: webLink(val(p.properties['Source link'])),
});
export const project = (p: Page) => ({
  id: p.id,
  name: val(p.properties.Project) as string | null,
  client: val(p.properties.Client) as string | null,
  status: val(p.properties.Status) as string | null,
  health: val(p.properties.Health) as string | null,
  nextMilestone: val(p.properties['Next milestone']) as string | null,
  blocker: val(p.properties.Blocker) as string | null,
  deadline: dayOf(val(p.properties.Deadline)),
  ledgerProject: val(p.properties['Ledger project']) as string | null,
});
export const run = (p: Page) => ({
  id: p.id,
  title: val(p.properties.Run) as string | null,
  agent: val(p.properties.Agent) as string | null,
  time: val(p.properties.Time) as string | null,
  action: val(p.properties.Action) as string | null,
  result: val(p.properties.Result) as string | null,
  error: val(p.properties.Error) as string | null,
});

const notTest = { property: 'Test record', checkbox: { equals: false } };
export const STAGES = [
  'Researched',
  'Contacted',
  'Qualified',
  'Consultation',
  'Proposal',
  'Won',
  'Lost or later',
] as const;
const PAUSE_TITLE = 'Agents paused';

/** The studio's Notion records. The key stays on this server; the browser only sees the fields picked out above. */
@Injectable()
export class StudioNotion {
  get connected() {
    return !!config.studio.notionToken;
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    if (!this.connected) throw new ServiceUnavailableException('Notion is not connected yet.');
    const res = await fetch(`${config.studio.notionBaseUrl}/v1/${path}`, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${config.studio.notionToken}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => null);
    if (!res) throw new BadGatewayException('Notion did not answer. Try again in a moment.');
    if (res.status === 401)
      throw new BadGatewayException('Notion refused the key. It may have been removed or replaced.');
    if (res.status === 403)
      throw new BadGatewayException(
        'The Notion connection is not allowed to do this. Check its permissions.',
      );
    if (res.status === 404)
      throw new NotFoundException(
        'Notion could not find this. Check that the connection has access to Studio HQ.',
      );
    if (res.status === 429) throw new BadGatewayException('Notion is busy. Try again in a minute.');
    if (!res.ok) throw new BadGatewayException(`Notion returned an error (${res.status}).`);
    const data = await res.json().catch(() => null);
    if (!data) throw new BadGatewayException('Notion sent an answer we could not read.');
    return data;
  }

  private async query(
    db: Db,
    filter?: unknown,
    sorts?: unknown,
    limit = MAX_PAGES * 100,
  ): Promise<{ rows: Page[]; more: boolean }> {
    const rows: Page[] = [];
    let cursor: string | undefined;
    do {
      const r = await this.call('POST', `databases/${config.studio.databases[db]}/query`, {
        filter,
        sorts,
        page_size: Math.min(100, limit),
        start_cursor: cursor,
      });
      rows.push(...r.results);
      cursor = r.has_more ? r.next_cursor : undefined;
    } while (cursor && rows.length < limit);
    return { rows: rows.slice(0, limit), more: !!cursor };
  }

  /** Read a record again right before changing it, and check it really belongs to the expected list. */
  private async one(db: Db, id: string): Promise<Page> {
    if (!/^[0-9a-f]{32}$/.test(bare(id))) throw new BadRequestException('That is not a valid record.');
    const p: Page = await this.call('GET', `pages/${bare(id)}`);
    if (bare(p.parent?.database_id) !== bare(config.studio.databases[db]) || p.archived || p.in_trash)
      throw new NotFoundException('We could not find that record.');
    return p;
  }

  private update(id: string, properties: Record<string, unknown>): Promise<Page> {
    return this.call('PATCH', `pages/${bare(id)}`, { properties });
  }

  async decisions() {
    // An empty Decision also means "no decision yet", so it is shown rather than lost.
    const open = {
      or: [
        { property: 'Decision', select: { equals: 'Waiting' } },
        { property: 'Decision', select: { is_empty: true } },
      ],
    };
    const { rows, more } = await this.query('approvals', { and: [notTest, open] }, [
      { property: 'Due date', direction: 'ascending' },
    ]);
    return { rows: rows.map(decision), more };
  }
  async tasks() {
    const { rows, more } = await this.query(
      'tasks',
      { and: [notTest, { property: 'Status', status: { does_not_equal: 'Done' } }] },
      [{ property: 'Due', direction: 'ascending' }],
    );
    return { rows: rows.map(task), more };
  }
  async leads() {
    const { rows, more } = await this.query('leads', notTest);
    return { rows: rows.map(lead), more };
  }
  async projects() {
    const { rows, more } = await this.query(
      'projects',
      {
        and: [
          notTest,
          { property: 'Status', status: { does_not_equal: 'Delivered' } },
          { property: 'Status', status: { does_not_equal: 'Cancelled' } },
        ],
      },
      [{ property: 'Deadline', direction: 'ascending' }],
    );
    return { rows: rows.map(project), more };
  }
  async runs(limit = 30) {
    const { rows } = await this.query(
      'agentLog',
      notTest,
      [{ property: 'Time', direction: 'descending' }],
      limit,
    );
    return rows.map(run);
  }

  /** Ticked means stop. If the switch cannot be found, that is an error, never "not paused". */
  async switches() {
    const { rows } = await this.query('settings', { property: 'Type', select: { equals: 'Switch' } });
    const all = rows.map((p) => ({
      id: p.id,
      name: val(p.properties.Setting) as string | null,
      on: val(p.properties.On) === true,
    }));
    const pause = all.filter((s) => s.name === PAUSE_TITLE);
    if (pause.length !== 1)
      throw new BadGatewayException(
        'We could not read the pause switch. Agents stop when they cannot read it.',
      );
    return {
      paused: pause[0].on,
      pauseId: pause[0].id,
      departments: all
        .filter((s) => s.name?.startsWith('Department: '))
        .map((s) => ({ name: s.name!.slice(12), on: s.on }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async decide(id: string, version: string, choice: 'Approved' | 'Declined' | 'Changes requested') {
    const p = await this.one('approvals', id);
    const d = decision(p);
    if (d.decision && d.decision !== 'Waiting')
      throw new BadRequestException(`This request was already answered: ${d.decision.toLowerCase()}.`);
    if (d.version !== version)
      throw new BadRequestException(
        'This request changed after you opened it. Read it again before you decide.',
      );
    if (choice === 'Approved') {
      if (d.expired)
        throw new BadRequestException('This request has expired, which means no. The agent must ask again.');
      if (d.missing.length)
        throw new BadRequestException(
          `This request cannot be approved because it is missing: ${d.missing.join(', ')}. Ask for changes instead.`,
        );
    }
    const after = await this.update(id, {
      Decision: { select: { name: choice } },
      'Decided at': { date: { start: new Date().toISOString() } },
    });
    if (val(after.properties?.Decision) !== choice)
      throw new BadGatewayException('Notion did not confirm the decision. Refresh before trying again.');
    return d;
  }

  async setTaskDone(id: string, done: boolean) {
    const t = task(await this.one('tasks', id));
    await this.update(id, { Status: { status: { name: done ? 'Done' : 'To do' } } });
    return t;
  }

  async updateLead(
    id: string,
    input: { stage?: string; nextStep?: string; nextDate?: string | null; contactedOn?: string },
  ) {
    const l = lead(await this.one('leads', id));
    if (
      l.consent === 'Opted out' &&
      (input.contactedOn || (input.stage && input.stage !== 'Lost or later'))
    ) {
      throw new BadRequestException(
        'This business asked not to be contacted. It can only be moved to “Lost or later”.',
      );
    }
    const props: Record<string, unknown> = {};
    if (input.stage) props.Stage = { select: { name: input.stage } };
    if (input.nextStep !== undefined)
      props['Next step'] = {
        rich_text: input.nextStep ? [{ type: 'text', text: { content: input.nextStep } }] : [],
      };
    if (input.nextDate !== undefined)
      props['Next date'] = { date: input.nextDate ? { start: input.nextDate } : null };
    // Follow-up days are counted from the first contact, so a date that is already there is never replaced.
    if (input.contactedOn && !l.firstContacted)
      props['First contacted'] = { date: { start: input.contactedOn } };
    if (Object.keys(props).length) await this.update(id, props);
    return l;
  }

  async setPaused(paused: boolean) {
    const s = await this.switches();
    if (s.paused !== paused) {
      const after = await this.update(s.pauseId, { On: { checkbox: paused } });
      if (val(after.properties?.On) !== paused)
        throw new BadGatewayException('Notion did not confirm the switch. Refresh and check it.');
    }
    return s.paused;
  }
}
