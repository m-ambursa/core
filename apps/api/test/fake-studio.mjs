// A stand-in for Notion and Telegram with made-up records. It applies the same filters Notion would, and refuses property names or types that are not in the real lists.
import { createServer } from 'node:http';

// Each Notion list: its id and property types.
const DBS = {
  approvals: [
    '4414e473865e8165a820ffe7b925b994',
    {
      Action: 'title',
      Department: 'select',
      Recipient: 'rich_text',
      Amount: 'number',
      Currency: 'select',
      Reason: 'rich_text',
      Evidence: 'rich_text',
      Risk: 'rich_text',
      Recommendation: 'rich_text',
      'If declined': 'rich_text',
      'Due date': 'date',
      Decision: 'select',
      'Decided at': 'date',
      'Test record': 'checkbox',
    },
  ],
  tasks: [
    '42f4e473865e81a2b721c2444088857a',
    {
      Task: 'title',
      Status: 'status',
      Priority: 'select',
      Assignee: 'select',
      Due: 'date',
      Notes: 'rich_text',
      'Test record': 'checkbox',
    },
  ],
  leads: [
    '4414e473865e81b3b324caea47a2902e',
    {
      Lead: 'title',
      Contact: 'rich_text',
      Problem: 'rich_text',
      'Fit score': 'number',
      Stage: 'select',
      'Next step': 'rich_text',
      'Next date': 'date',
      'First contacted': 'date',
      'Consent status': 'select',
      Market: 'select',
      'Source link': 'url',
      'Test record': 'checkbox',
    },
  ],
  projects: [
    '42f4e473865e81f98a98fe11c0eb278d',
    {
      Project: 'title',
      Client: 'rich_text',
      'Client email': 'email',
      Status: 'status',
      Health: 'select',
      'Next milestone': 'rich_text',
      Blocker: 'rich_text',
      Deadline: 'date',
      'Ledger project': 'rich_text',
      'Test record': 'checkbox',
    },
  ],
  agentLog: [
    '4414e473865e819e97f4d104e90399bb',
    {
      Run: 'title',
      Agent: 'select',
      Time: 'date',
      Action: 'rich_text',
      Result: 'select',
      Error: 'rich_text',
      'Test record': 'checkbox',
    },
  ],
  settings: [
    '4414e473865e816b9367d8695d27d48b',
    { Setting: 'title', On: 'checkbox', Type: 'select', Value: 'rich_text' },
  ],
};
// Look a list up by its id.
const byId = Object.fromEntries(Object.entries(DBS).map(([k, [id, schema]]) => [id, { name: k, schema }]));
// bare: an id without dashes.
const bare = (s) => s.replace(/-/g, '');
// day: a date some days from today, in Lagos.
export const day = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

// enc: a plain value in Notion's shape.
const enc = (type, v) => {
  if (type === 'checkbox') return { type, checkbox: !!v };
  if (v === undefined || v === null)
    return { type, [type]: type === 'title' || type === 'rich_text' ? [] : null };
  if (type === 'title' || type === 'rich_text') return { type, [type]: [{ plain_text: v }] };
  if (type === 'select' || type === 'status') return { type, [type]: { name: v } };
  if (type === 'date') return { type, date: { start: v } };
  return { type, [type]: v };
};
// raw: a Notion property back to a plain value.
const raw = (p) => {
  const v = p[p.type];
  return p.type === 'title' || p.type === 'rich_text'
    ? v.map((x) => x.plain_text ?? x.text.content).join('')
    : (v?.name ?? v?.start ?? v);
};

// fakeStudio: start the stand-in server.
export async function fakeStudio(port = 0) {
  // What it holds and records, plus switches to fake failures.
  const s = {
    pages: new Map(),
    writes: [],
    notionStatus: 200,
    down: new Set(),
    telegramStatus: 200,
    sent: [],
    updates: [],
    calls: 0,
    pageSize: 100,
  };
  // Used to number pages.
  let n = 0;
  // add: create a record.
  s.add = (db, values) => {
    const [dbId, schema] = DBS[db];
    const id = `${String(++n).padStart(8, '0')}-0000-4000-8000-000000000000`;
    const props = Object.fromEntries(Object.entries(schema).map(([k, t]) => [k, enc(t, values[k])]));
    for (const k of Object.keys(values)) if (!schema[k]) throw new Error(`no such property: ${k}`);
    s.pages.set(bare(id), {
      object: 'page',
      id,
      parent: { type: 'database_id', database_id: dbId },
      properties: props,
    });
    return id;
  };
  // set: change one property.
  s.set = (id, k, v) => {
    const p = s.pages.get(bare(id));
    p.properties[k] = enc(p.properties[k].type, v);
  };
  // get: read one property.
  s.get = (id, k) => raw(s.pages.get(bare(id)).properties[k]) ?? null;

  // match: apply a Notion query filter to a record.
  const match = (f, p, schema) => {
    if (!f) return true;
    if (f.and) return f.and.every((x) => match(x, p, schema));
    if (f.or) return f.or.some((x) => match(x, p, schema));
    const type = schema[f.property];
    if (!type || !f[type]) throw Object.assign(new Error(`bad filter ${JSON.stringify(f)}`), { status: 400 });
    const v = raw(p.properties[f.property]);
    const c = f[type];
    if ('equals' in c) return (v ?? null) === c.equals;
    if ('does_not_equal' in c) return v !== c.does_not_equal;
    if ('is_empty' in c) return v === null || v === undefined || v === '';
    throw Object.assign(new Error('unknown filter'), { status: 400 });
  };

  // Answer the requests the app makes.
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      // send: reply with JSON.
      const send = (status, o) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      const data = body ? JSON.parse(body) : {};
      try {
        // Telegram calls.
        const tg = req.url.match(/^\/bot([^/]+)\/(\w+)$/);
        if (tg) {
          if (s.telegramStatus !== 200) return send(s.telegramStatus, { ok: false });
          if (tg[1] !== 'test-bot-token') return send(401, { ok: false });
          if (tg[2] === 'getMe') return send(200, { ok: true, result: { username: 'nexcove_test_bot' } });
          if (tg[2] === 'getUpdates') return send(200, { ok: true, result: s.updates });
          if (tg[2] === 'sendMessage') {
            s.sent.push(data);
            return send(200, { ok: true, result: {} });
          }
        }
        // Everything else is Notion.
        s.calls++;
        if (s.notionStatus !== 200) return send(s.notionStatus, {});
        if (req.headers.authorization !== 'Bearer test-studio-token') return send(401, {});
        // Query a list.
        let m = req.url.match(/^\/v1\/databases\/(\w+)\/query$/);
        if (m) {
          const db = byId[m[1]];
          if (!db || s.down.has(db.name)) return send(404, {});
          let rows = [...s.pages.values()].filter(
            (p) => p.parent.database_id === m[1] && match(data.filter, p, db.schema),
          );
          // Apply the sorting.
          for (const x of data.sorts ?? []) {
            if (!db.schema[x.property]) return send(400, {});
            const v = (p) => raw(p.properties[x.property]) ?? '9999';
            rows.sort(
              (a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * (x.direction === 'descending' ? -1 : 1),
            );
          }
          // Return one page of results.
          const from = Number(data.start_cursor ?? 0);
          const to = from + Math.min(data.page_size ?? 100, s.pageSize);
          return send(200, {
            results: rows.slice(from, to),
            has_more: to < rows.length,
            next_cursor: to < rows.length ? String(to) : null,
          });
        }
        // Read or change a single record.
        m = req.url.match(/^\/v1\/pages\/(\w{32})$/);
        const page = m && s.pages.get(m[1]);
        if (!page) return send(404, {});
        if (req.method === 'GET') return send(200, page);
        if (req.method === 'PATCH') {
          for (const [k, v] of Object.entries(data.properties))
            if (!page.properties[k] || !(page.properties[k].type in v)) return send(400, { k });
          for (const [k, v] of Object.entries(data.properties))
            page.properties[k] = { type: page.properties[k].type, ...v };
          s.writes.push({ id: page.id, properties: data.properties });
          return send(200, page);
        }
        send(405, {});
      } catch (e) {
        send(e.status ?? 500, { message: e.message });
      }
    });
  });
  // Start listening.
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  s.url = `http://127.0.0.1:${server.address().port}`;
  s.close = () => server.close();
  return s;
}
