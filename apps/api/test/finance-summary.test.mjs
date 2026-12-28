// Read-only finance summary. Needs `npm run build -w apps/api` and a freshly seeded demo database.
// It changes that database (it renames the sample-data marker), so never point it at a real one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

// Load the built app from an ES module.
const require = createRequire(import.meta.url);
// A made-up secret for these tests.
const SECRET = 'test-cron-secret-0123456789-0123456789';
// One day in milliseconds.
const DAY = 86_400_000;
// The app, database, stand-in Notion and what it received.
let app,
  base,
  db,
  notion,
  sent = [],
  notionStatus = 200;
// Sign-in cookies.
const cookies = {};

// get: a request to the API.
const get = (path, headers = {}) => fetch(base + path, { headers });
// publish: trigger the Notion publish.
const publish = (secret = SECRET) => get('/finance-summary/publish', { authorization: `Bearer ${secret}` });
// summary: the finance summary as the Founder.
const summary = async () => {
  const r = await get('/reports/finance-summary', { cookie: cookies.F });
  assert.equal(r.status, 200);
  return r.json();
};
// login: keep a person's cookie.
const login = async (who, email, password) => {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(r.status, 200);
  cookies[who] = r.headers.get('set-cookie').split(';')[0];
};
// near: two amounts match to the kobo.
const near = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) < 0.005, `${msg}: ${a} is not ${b}`);

// Start a stand-in Notion and the app, then sign in.
before(async () => {
  // Never run against a live database.
  assert.match(
    process.env.DATABASE_URL ?? '',
    /@(127\.0\.0\.1|localhost)[:/]/,
    'this test only runs against a local database',
  );
  // The stand-in records what it is sent.
  notion = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      sent.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      res.writeHead(notionStatus).end('{}');
    });
  }).listen(0);
  Object.assign(process.env, {
    CRON_SECRET: SECRET,
    NOTION_FINANCE_TOKEN: 'test-notion-token',
    NOTION_FINANCE_PAGE_ID: 'test-page',
    NOTION_BASE_URL: `http://127.0.0.1:${notion.address().port}`,
  });
  const { createApp } = require('../dist/main.js');
  app = await createApp();
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const { Client } = require('pg');
  db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await login('F', process.env.SEED_FOUNDER_EMAIL, process.env.SEED_FOUNDER_PASSWORD);
  await login('S', 'staff@example.com', 'Demo-Pass-2026');
});
// Close everything.
after(async () => {
  await db?.end();
  await app?.close();
  notion?.close();
});

// Permissions.
test('only management can view it', async () => {
  assert.equal((await get('/reports/finance-summary')).status, 401);
  assert.equal((await get('/reports/finance-summary', { cookie: cookies.S })).status, 403);
});

// Same figures as the other reports.
test('figures match the existing Ledger reports', async () => {
  const f = await summary();
  const json = async (p) => (await get(p, { cookie: cookies.F })).json();
  const [dash, aging, margin] = await Promise.all([
    json(`/dashboard?from=${f.thisMonth.from}&to=${f.thisMonth.to}`),
    json('/reports/ar-aging'),
    json('/reports/project-profitability'),
  ]);
  const bank = dash.cash.accounts
    .filter((a) => ['1100', '1110', '1120', '1130'].includes(a.code))
    .reduce((t, a) => t + Number(a.closing), 0);
  near(f.cash.total, bank, 'cash');
  near(f.thisMonth.revenue, dash.kpis.revenue.value, 'revenue');
  near(f.thisMonth.expenses, dash.kpis.opex.value, 'expenses');
  near(f.overdue.total, dash.kpis.outstanding.overdue, 'overdue total');
  assert.equal(f.overdue.count, dash.kpis.outstanding.overdueCount);
  near(Number(f.overdue.total) + Number(f.notYetDue.total), aging.total, 'all unpaid invoices');
  assert.ok(f.overdue.count > 0 && f.projects.length > 0);
  for (const p of f.projects)
    assert.equal(p.marginPercent, margin.rows.find((r) => r.code === p.code).marginPercent);
});

// Forecast.
test('the forecast covers 13 weeks, adds up, and leaves out overdue money', async () => {
  const f = await summary();
  assert.equal(f.forecast.weeks.length, 13);
  let running = Number(f.cash.total);
  for (const w of f.forecast.weeks) {
    running += Number(w.in) - Number(w.out);
    near(w.closing, running, `week ${w.week}`);
  }
  const last = f.forecast.weeks[12].to;
  const due = f.notYetDue.invoices
    .filter((i) => i.dueDate <= last)
    .reduce((t, i) => t + Number(i.balanceNgn), 0);
  near(
    f.forecast.weeks.reduce((t, w) => t + Number(w.in), 0),
    due + Number(f.cash.awaitingSettlement),
    'money in',
  );
  assert.equal(new Date(last) - new Date(f.forecast.weeks[0].from), 90 * DAY);
});

// Quotations and milestones.
test('quotations and milestones match Ledger, and unsent quotations are left out', async () => {
  const f = await summary();
  const all = await (await get('/quotations', { cookie: cookies.F })).json();
  const rows = Array.isArray(all) ? all : (all.items ?? all.rows ?? all.data);
  assert.ok(f.quotations.length > 0 && f.milestones.length === 4);
  for (const q of f.quotations) {
    near(q.total, rows.find((r) => r.number === q.number).total, q.number);
    near(Number(q.net) + Number(q.vat), q.total, 'net plus VAT');
  }
  assert.ok(f.quotations.every((q) => ['SENT', 'ACCEPTED', 'CONVERTED'].includes(q.status)));
  const project = f.projects.find((p) => p.code === f.milestones[0].project);
  near(
    f.milestones.reduce((t, m) => t + Number(m.amount), 0),
    project.contractValue,
    'milestones add up to the contract',
  );
  assert.equal(f.milestones.filter((m) => m.invoices.length).length, 2);
});

// Freshness and warnings.
test('it shows when it was updated and warns about unmatched payments', async () => {
  const f = await summary();
  assert.ok(Date.now() - new Date(f.lastUpdated) < 60_000);
  assert.ok(new Date(f.latestLedgerEntry) <= new Date(f.lastUpdated));
  assert.equal(f.provisional, true);
  assert.ok(f.warnings.some((w) => w.includes('may already be paid')));
});

// Secret.
test('publishing needs the right secret', async () => {
  for (const r of [
    await get('/finance-summary/publish'),
    await publish('wrong'),
    await get('/finance-summary/publish', { cookie: cookies.F }),
  ])
    assert.equal(r.status, 401);
  assert.equal(sent.length, 0);
});

// Sample data.
test('sample data is never published', async () => {
  assert.equal((await publish()).status, 409);
  assert.equal(sent.length, 0);
});

// Publishing must only read.
test('it works on a read-only database connection and adds one complete page', async () => {
  await db.query(`UPDATE "JournalEntry" SET memo = replace(memo, 'sample data', 'test')`);
  // From here every new connection refuses writes, so any write to Ledger would fail the call.
  const name = (await db.query('SELECT current_database() AS d')).rows[0].d;
  await db.query(`ALTER DATABASE "${name}" SET default_transaction_read_only = on`);
  await db.query(
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
    [name],
  );
  await new Promise((r) => setTimeout(r, 300));
  const { Client } = require('pg');
  const probe = new Client({ connectionString: process.env.DATABASE_URL });
  await probe.connect();
  await assert.rejects(probe.query(`UPDATE "Setting" SET key = key`), /read-only/);
  await probe.end();

  const r = await publish();
  assert.equal(r.status, 200, await r.text());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/v1/pages');
  assert.equal(sent[0].auth, 'Bearer test-notion-token');
  assert.equal(sent[0].body.parent.page_id, 'test-page');
  const page = JSON.stringify(sent[0].body);
  for (const t of [
    'Last updated: ',
    'Latest entry in Ledger: ',
    'Cash',
    'Revenue and expenses',
    'Overdue invoices: ',
    'Unpaid, not yet due: ',
    '13-week forecast',
    'Project margin',
    'Quotations sent or accepted',
    'Milestones of active projects',
    'PRJ-0001',
    'QT-',
    'CL-0001',
    'may already be paid',
  ])
    assert.ok(page.includes(t), t);
  assert.ok(sent[0].body.children.length <= 100);
  for (const secret of [SECRET, process.env.SEED_FOUNDER_EMAIL, '@halden.example', process.env.JWT_SECRET])
    assert.ok(!page.includes(secret));
});

// Failure.
test('a Notion failure is reported, not hidden', async () => {
  notionStatus = 500;
  assert.equal((await publish()).status, 502);
});

// Switched off.
test('it is off without its settings', async () => {
  const { config } = require('../dist/config.js');
  const keep = config.financeSummary.notionToken;
  config.financeSummary.notionToken = '';
  assert.equal((await publish()).status, 404);
  config.financeSummary.notionToken = keep;
});
