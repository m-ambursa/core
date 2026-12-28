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
// A Notion page as we receive it.
type Page = {
  id: string;
  archived?: boolean;
  in_trash?: boolean;
  url?: string;
  parent?: { database_id?: string };
  properties: Record<string, any>;
};
// Which Notion list.
export type Db = keyof typeof config.studio.databases;

// Read at most this many pages.
const MAX_PAGES = 5;
// bare: an id without dashes.
const bare = (id?: string) => (id ?? '').replace(/-/g, '').toLowerCase();
// plain: join rich text into a string.
const plain = (rt: any[] | undefined) =>
  (rt ?? [])
    .map((x) => x.plain_text ?? x.text?.content ?? '')
    .join('')
    .trim() || null;

/** Read one Notion property as a plain value. An unknown or empty property is null, never a guess. */
// val: a property as a plain value.
function val(p: any): any {
  // Missing.
  if (!p) return null;
  // By type.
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
// webLink: only real web addresses.
const webLink = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

// lagosDay: the date in Lagos.
export const lagosDay = (d: Date | string = new Date()) =>
  new Date(d).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
/** Notion dates are either a plain day or a time with an offset. */
// dayOf: the day part of a Notion date.
export const dayOf = (v: string | null) => (!v ? null : v.length === 10 ? v : lagosDay(v));

// What a decision request contains.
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
// Required before it can be approved.
const NEEDED_TO_APPROVE = ['Action', 'Reason', 'Evidence', 'Risk', 'Due date'] as const;

// decision: a page as a decision request.
export function decision(p: Page) {
  // Read the fields.
  const f = Object.fromEntries(DECISION_FIELDS.map((k) => [k, val(p.properties[k])]));
  // Due day.
  const due = dayOf(f['Due date']);
  // Return the request.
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

// task: a page as a task.
export const task = (p: Page) => ({
  id: p.id,
  title: val(p.properties.Task) as string | null,
  status: val(p.properties.Status) as string | null,
  priority: val(p.properties.Priority) as string | null,
  assignee: val(p.properties.Assignee) as string | null,
  due: dayOf(val(p.properties.Due)),
  notes: val(p.properties.Notes) as string | null,
});
// lead: a page as a sales lead.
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
// project: a page as a project.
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
// run: a page as an agent run.
export const run = (p: Page) => ({
  id: p.id,
  title: val(p.properties.Run) as string | null,
  agent: val(p.properties.Agent) as string | null,
  time: val(p.properties.Time) as string | null,
  action: val(p.properties.Action) as string | null,
  result: val(p.properties.Result) as string | null,
  error: val(p.properties.Error) as string | null,
});

// Hides test records.
const notTest = { property: 'Test record', checkbox: { equals: false } };
// Lead stages.
export const STAGES = [
  'Researched',
  'Contacted',
  'Qualified',
  'Consultation',
  'Proposal',
  'Won',
  'Lost or later',
] as const;
// Name of the pause switch.
const PAUSE_TITLE = 'Agents paused';

/** The studio's Notion records. The key stays on this server; the browser only sees the fields picked out above. */
@Injectable()
export class StudioNotion {
  // connected: is a key set?
  get connected() {
    return !!config.studio.notionToken;
  }

  // call: one request to Notion.
  private async call(method: string, path: string, body?: unknown): Promise<any> {
    // Needs the key.
    if (!this.connected) throw new ServiceUnavailableException('Notion is not connected yet.');
    // Send, with a ten-second limit.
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
    // Turn each failure into a plain message.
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
    // Read the answer.
    const data = await res.json().catch(() => null);
    if (!data) throw new BadGatewayException('Notion sent an answer we could not read.');
    return data;
  }

  // query: read a list, page by page.
  private async query(
    db: Db,
    filter?: unknown,
    sorts?: unknown,
    limit = MAX_PAGES * 100,
  ): Promise<{ rows: Page[]; more: boolean }> {
    const rows: Page[] = [];
    let cursor: string | undefined;
    // Keep going while there is more.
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
  // one: fetch a single record safely.
  private async one(db: Db, id: string): Promise<Page> {
    // A valid id.
    if (!/^[0-9a-f]{32}$/.test(bare(id))) throw new BadRequestException('That is not a valid record.');
    // Read it.
    const p: Page = await this.call('GET', `pages/${bare(id)}`);
    // It must be in the right list and not deleted.
    if (bare(p.parent?.database_id) !== bare(config.studio.databases[db]) || p.archived || p.in_trash)
      throw new NotFoundException('We could not find that record.');
    return p;
  }

  // update: change properties.
  private update(id: string, properties: Record<string, unknown>): Promise<Page> {
    return this.call('PATCH', `pages/${bare(id)}`, { properties });
  }

  // decisions: requests waiting for an answer.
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
    // Soonest first.
    return { rows: rows.map(decision), more };
  }
  // tasks: unfinished tasks.
  async tasks() {
    const { rows, more } = await this.query(
      'tasks',
      { and: [notTest, { property: 'Status', status: { does_not_equal: 'Done' } }] },
      [{ property: 'Due', direction: 'ascending' }],
    );
    return { rows: rows.map(task), more };
  }
  // leads: all leads.
  async leads() {
    const { rows, more } = await this.query('leads', notTest);
    return { rows: rows.map(lead), more };
  }
  // projects: live projects.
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
  // runs: recent agent activity.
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
  // switches: the pause switch and departments.
  async switches() {
    // Read the switches.
    const { rows } = await this.query('settings', { property: 'Type', select: { equals: 'Switch' } });
    // Simplify them.
    const all = rows.map((p) => ({
      id: p.id,
      name: val(p.properties.Setting) as string | null,
      on: val(p.properties.On) === true,
    }));
    // There must be exactly one pause switch.
    const pause = all.filter((s) => s.name === PAUSE_TITLE);
    if (pause.length !== 1)
      throw new BadGatewayException(
        'We could not read the pause switch. Agents stop when they cannot read it.',
      );
    // Return the state.
    return {
      paused: pause[0].on,
      pauseId: pause[0].id,
      departments: all
        .filter((s) => s.name?.startsWith('Department: '))
        .map((s) => ({ name: s.name!.slice(12), on: s.on }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  // decide: answer a request.
  async decide(id: string, version: string, choice: 'Approved' | 'Declined' | 'Changes requested') {
    // Read it fresh.
    const p = await this.one('approvals', id);
    const d = decision(p);
    // Not already answered.
    if (d.decision && d.decision !== 'Waiting')
      throw new BadRequestException(`This request was already answered: ${d.decision.toLowerCase()}.`);
    // Unchanged since it was read.
    if (d.version !== version)
      throw new BadRequestException(
        'This request changed after you opened it. Read it again before you decide.',
      );
    // Approving needs
    if (choice === 'Approved') {
      // it to be in date
      if (d.expired)
        throw new BadRequestException('This request has expired, which means no. The agent must ask again.');
      // and complete.
      if (d.missing.length)
        throw new BadRequestException(
          `This request cannot be approved because it is missing: ${d.missing.join(', ')}. Ask for changes instead.`,
        );
    }
    // Save the answer.
    const after = await this.update(id, {
      Decision: { select: { name: choice } },
      'Decided at': { date: { start: new Date().toISOString() } },
    });
    // Check Notion kept it.
    if (val(after.properties?.Decision) !== choice)
      throw new BadGatewayException('Notion did not confirm the decision. Refresh before trying again.');
    return d;
  }

  // setTaskDone: tick or reopen.
  async setTaskDone(id: string, done: boolean) {
    const t = task(await this.one('tasks', id));
    await this.update(id, { Status: { status: { name: done ? 'Done' : 'To do' } } });
    return t;
  }

  async updateLead(
    id: string,
    input: { stage?: string; nextStep?: string; nextDate?: string | null; contactedOn?: string },
    // updateLead: change a lead.
  ) {
    const l = lead(await this.one('leads', id));
    if (
      l.consent === 'Opted out' &&
      // Read it.
      (input.contactedOn || (input.stage && input.stage !== 'Lost or later'))
      // Respect opt-outs.
    ) {
      throw new BadRequestException(
        'This business asked not to be contacted. It can only be moved to “Lost or later”.',
      );
    }
    // Build the changes.
    const props: Record<string, unknown> = {};
    if (input.stage) props.Stage = { select: { name: input.stage } };
    if (input.nextStep !== undefined)
      props['Next step'] = {
        rich_text: input.nextStep ? [{ type: 'text', text: { content: input.nextStep } }] : [],
      };
    if (input.nextDate !== undefined)
      props['Next date'] = { date: input.nextDate ? { start: input.nextDate } : null };
    // Follow-up days are counted from the first contact, so a date that is already there is never replaced.
    // Only set the first contact once.
    if (input.contactedOn && !l.firstContacted)
      props['First contacted'] = { date: { start: input.contactedOn } };
    // Save if anything changed.
    if (Object.keys(props).length) await this.update(id, props);
    return l;
  }

  // setPaused: pause or resume.
  async setPaused(paused: boolean) {
    // Current state.
    const s = await this.switches();
    // Change only if needed,
    if (s.paused !== paused) {
      const after = await this.update(s.pauseId, { On: { checkbox: paused } });
      // and confirm it.
      if (val(after.properties?.On) !== paused)
        throw new BadGatewayException('Notion did not confirm the switch. Refresh and check it.');
    }
    // Return the previous state.
    return s.paused;
  }
}
