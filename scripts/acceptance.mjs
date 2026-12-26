// Acceptance checks for NexCove Ledger, shared by scripts/smoke.mjs and apps/api/test/acceptance.test.mjs.
// Runs against a live API with the demo seed loaded. Every step throws on failure.
import { createHmac } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

function envFile() {
  const p = join(here, '..', 'apps', 'api', '.env');
  if (!existsSync(p)) return {};
  return Object.fromEntries(
    readFileSync(p, 'utf8')
      .split('\n')
      .filter((l) => /^\w+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const eq = (a, b, msg) => assert(String(a) === String(b), `${msg}: expected ${b}, got ${a}`);
const money = (v) => Number(v).toFixed(2);

export function makeContext(base) {
  const env = { ...envFile(), ...process.env };
  const ctx = {
    base: base.replace(/\/$/, ''),
    secret: env.BACHS_WEBHOOK_SECRET,
    founder: { email: env.SEED_FOUNDER_EMAIL ?? 'founder@example.com', password: env.SEED_FOUNDER_PASSWORD },
    cookies: {},
    state: {},
  };
  ctx.req = async (who, method, path, body, extra = {}) => {
    const headers = { ...(extra.headers ?? {}) };
    if (body !== undefined && !extra.raw) headers['content-type'] = 'application/json';
    if (who && ctx.cookies[who]) headers.cookie = ctx.cookies[who];
    const res = await fetch(ctx.base + path, {
      method,
      headers,
      body: extra.raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  };
  ctx.ok = async (who, method, path, body) => {
    const r = await ctx.req(who, method, path, body);
    assert(
      r.status >= 200 && r.status < 300,
      `${method} ${path} → ${r.status}: ${JSON.stringify(r.data?.message ?? r.data).slice(0, 300)}`,
    );
    return r.data;
  };
  return ctx;
}

async function login(ctx, who, email, password) {
  const r = await ctx.req(null, 'POST', '/auth/login', { email, password });
  eq(r.status, 200, `login for ${email}`);
  const cookie = r.headers.get('set-cookie') ?? '';
  assert(cookie.includes('nc_token=') && /httponly/i.test(cookie), 'auth cookie is set and httpOnly');
  ctx.cookies[who] = cookie.split(';')[0];
}

async function balance(ctx, code) {
  const accounts = await ctx.ok('F', 'GET', '/ledger/accounts');
  return Number(accounts.find((a) => a.code === code).balance);
}

export const steps = [
  [
    'Wrong password → 401; correct → cookie; Staff on /dashboard → 403',
    async (ctx) => {
      assert(ctx.founder.password, 'SEED_FOUNDER_PASSWORD must be set (apps/api/.env)');
      const bad = await ctx.req(null, 'POST', '/auth/login', {
        email: ctx.founder.email,
        password: 'definitely-wrong',
      });
      eq(bad.status, 401, 'wrong password status');
      await login(ctx, 'F', ctx.founder.email, ctx.founder.password);
      const stamp = Date.now().toString(36);
      const invited = await ctx.ok('F', 'POST', '/users', {
        email: `staff-${stamp}@example.com`,
        name: 'Acceptance Staff (sample)',
        role: 'STAFF',
      });
      await login(ctx, 'S', invited.user.email, invited.oneTimePassword);
      const dash = await ctx.req('S', 'GET', '/dashboard');
      eq(dash.status, 403, 'staff dashboard status');
    },
  ],

  [
    'Quotation total ₦20,139,050 (5% discount, 7.5% VAT)',
    async (ctx) => {
      const client = await ctx.ok('F', 'POST', '/clients', {
        name: `Acceptance Client ${Date.now().toString(36)}`,
        city: 'Abuja',
        contact: { name: 'Sample Contact', email: 'ap@acceptance.example' },
      });
      ctx.state.client = client;
      const q = await ctx.ok('F', 'POST', '/quotations', {
        clientId: client.id,
        title: 'Acceptance platform build',
        discountPercent: 5,
        vatRate: 7.5,
        lines: [
          { description: 'Discovery', quantity: 1, unitPrice: 2400000 },
          { description: 'Build', quantity: 1, unitPrice: 9800000 },
          { description: 'Integrations', quantity: 1, unitPrice: 4600000 },
          { description: 'Support', quantity: 12, unitPrice: 185000 },
          { description: 'Training', quantity: 2, unitPrice: 350000 },
        ],
        paymentSchedule: [
          { name: 'Deposit', percent: 40 },
          { name: 'Beta', percent: 30 },
          { name: 'Go-live', percent: 30 },
        ],
      });
      eq(money(q.total), '20139050.00', 'quotation total');
      ctx.state.quote = q;
    },
  ],

  [
    'A 12% discount quotation cannot be sent until the Founder approves it',
    async (ctx) => {
      const q = await ctx.ok('F', 'POST', '/quotations', {
        clientId: ctx.state.client.id,
        title: 'Discount check',
        discountPercent: 12,
        lines: [{ description: 'Work', quantity: 1, unitPrice: 1000000 }],
      });
      const refused = await ctx.req('F', 'POST', `/quotations/${q.id}/send`);
      eq(refused.status, 400, 'send before approval');
      const approvals = await ctx.ok('F', 'GET', '/approvals?status=PENDING');
      const a = approvals.find((x) => x.type === 'QUOTATION_DISCOUNT' && x.refId === q.id);
      assert(a, 'discount approval request exists');
      await ctx.ok('F', 'POST', `/approvals/${a.id}/decide`, {
        decision: 'APPROVE',
        comment: 'Approved in acceptance test.',
      });
      await ctx.ok('F', 'POST', `/quotations/${q.id}/send`);
    },
  ],

  [
    'Convert (40/30/30) → contract ₦18,734,000, draft invoice ₦8,055,620',
    async (ctx) => {
      const id = ctx.state.quote.id;
      await ctx.ok('F', 'POST', `/quotations/${id}/send`);
      await ctx.ok('F', 'POST', `/quotations/${id}/accept`);
      const conv = await ctx.ok('F', 'POST', `/quotations/${id}/convert`, {});
      eq(money(conv.project.contractValue), '18734000.00', 'contract value');
      eq(conv.milestones.length, 3, 'milestones');
      eq(money(conv.invoice.subtotal), '7493600.00', 'invoice net');
      eq(money(conv.invoice.vatAmount), '562020.00', 'invoice VAT');
      eq(money(conv.invoice.total), '8055620.00', 'invoice total');
      eq(conv.invoice.status, 'DRAFT', 'invoice status');
      ctx.state.invoice = conv.invoice;
    },
  ],

  [
    'Issuing posts Dr 1200 ₦8,055,620 / Cr 4010 ₦7,493,600 / Cr 2310 ₦562,020',
    async (ctx) => {
      await ctx.ok('F', 'POST', `/invoices/${ctx.state.invoice.id}/issue`);
      const inv = await ctx.ok('F', 'GET', `/invoices/${ctx.state.invoice.id}`);
      const line = (code) => inv.journal.lines.find((l) => l.account.code === code);
      eq(money(line('1200').debit), '8055620.00', 'Dr 1200');
      eq(money(line('4010').credit), '7493600.00', 'Cr 4010');
      eq(money(line('2310').credit), '562020.00', 'Cr 2310');
      eq(inv.journal.lines.length, 3, 'journal lines');
    },
  ],

  [
    'Portal shows payable with card, virtual account and transfer',
    async (ctx) => {
      const link = await ctx.ok('F', 'POST', `/invoices/${ctx.state.invoice.id}/payment-links`, {});
      ctx.state.token = link.token;
      const view = await ctx.ok(null, 'GET', `/public/pay/${link.token}`);
      eq(view.state, 'payable', 'portal state');
      for (const m of ['CARD', 'VIRTUAL_ACCOUNT', 'BANK_TRANSFER'])
        assert(view.methods.includes(m), `method ${m} offered`);
      assert(!('journalEntryId' in view) && !('issuedById' in view), 'portal hides internal fields');
    },
  ],

  [
    'Webhook: bad or stale signature → 400; signed collection.succeeded → PAID; replay → duplicate',
    async (ctx) => {
      assert(ctx.secret, 'BACHS_WEBHOOK_SECRET must be set to sign test webhooks');
      const inv = ctx.state.invoice;
      const reference = `NCL-${inv.number.replace(/\D/g, '')}-acc${Date.now().toString(16).slice(-5)}`;
      const body = JSON.stringify({
        id: `evt_acc_${Date.now()}`,
        type: 'collection.succeeded',
        created_at: new Date().toISOString(),
        organization_id: 'acct_acceptance',
        data: {
          charge_id: 'ch_acceptance',
          checkout_id: 'chk_acceptance',
          reference,
          status: 'SUCCEEDED',
          amount: '8055620.00',
          currency: 'NGN',
          settlement_amount: '8053620.00',
          settlement_currency: 'NGN',
          processing_fee: '2000.00',
          processing_fee_currency: 'NGN',
          fee_bearer: 'merchant',
          customer: { id: null, email: 'ap@acceptance.example', name: null },
          payment_method: 'NGN_CARD',
          payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4081' } },
          metadata: { invoiceId: inv.id, invoiceNumber: inv.number },
        },
      });
      const post = (headers) =>
        ctx.req(null, 'POST', '/webhooks/bachs', undefined, {
          raw: body,
          headers: { 'content-type': 'application/json', ...headers },
        });
      const now = Math.floor(Date.now() / 1000);
      const sign = (t) => createHmac('sha256', ctx.secret).update(`${t}.${body}`).digest('hex');
      eq(
        (await post({ 'x-bachs-signature-v2': `t=${now},v1=${'f'.repeat(64)}` })).status,
        400,
        'bad signature',
      );
      eq(
        (await post({ 'x-bachs-signature-v2': `t=${now - 3600},v1=${sign(now - 3600)}` })).status,
        400,
        'stale timestamp',
      );
      eq((await post({})).status, 400, 'missing signature');
      // During a secret rotation Bachs sends two v1 values; any match is enough.
      const good = await post({ 'x-bachs-signature-v2': `t=${now},v1=${'0'.repeat(64)},v1=${sign(now)}` });
      eq(good.status, 200, `signed webhook (${JSON.stringify(good.data)})`);
      eq(good.data.result?.status, 'booked', 'booking result');
      const after = await ctx.ok('F', 'GET', `/invoices/${inv.id}`);
      eq(after.status, 'PAID', 'invoice status');
      eq(money(after.balance), '0.00', 'balance');
      const pay = after.payments.find((p) => p.providerRef === reference);
      assert(pay?.receiptNumber?.startsWith('RCT-'), 'receipt issued');
      eq(money(pay.fee), '2000.00', 'fee recorded');
      ctx.state.paymentId = pay.id;
      const view = await ctx.ok(null, 'GET', `/public/pay/${ctx.state.token}`);
      eq(view.state, 'paid', 'portal shows paid');
      const txnsBefore = (await ctx.ok('F', 'GET', `/transactions?search=${reference}`)).length;
      // A redelivery of the same event id, signed with the older single-signature headers.
      const replay = await post({ 'x-bachs-timestamp': String(now), 'x-bachs-signature': sign(now) });
      eq(replay.status, 200, 'replay status');
      eq(replay.data.duplicate, true, 'replay duplicate');
      const again = await ctx.ok('F', 'GET', `/invoices/${inv.id}`);
      eq(again.payments.filter((p) => p.status === 'SUCCESSFUL').length, 1, 'payments after replay');
      eq(
        (await ctx.ok('F', 'GET', `/transactions?search=${reference}`)).length,
        txnsBefore,
        'transactions after replay',
      );
      ctx.state.reference = reference;
    },
  ],

  [
    'Invoice and receipt PDFs start with %PDF',
    async (ctx) => {
      const inv = await ctx.req('F', 'GET', `/invoices/${ctx.state.invoice.id}/pdf`);
      eq(inv.status, 200, 'invoice pdf status');
      eq(inv.data.subarray(0, 4).toString(), '%PDF', 'invoice pdf header');
      const rct = await ctx.req('F', 'GET', `/invoices/receipts/${ctx.state.paymentId}/pdf`);
      eq(rct.data.subarray(0, 4).toString(), '%PDF', 'receipt pdf header');
      const q = await ctx.req('F', 'GET', `/quotations/${ctx.state.quote.id}/pdf`);
      eq(q.data.subarray(0, 4).toString(), '%PDF', 'quotation pdf header');
    },
  ],

  [
    'Reconciliation: Arewa exact match (high), Meridian part payment, bank charge → 5900',
    async (ctx) => {
      const rec = await ctx.ok('F', 'GET', '/transactions/reconciliation');
      const arewa = rec.lines.find((l) => /AREWA/i.test(l.narration ?? ''));
      assert(arewa, 'Arewa bank line present');
      const top = arewa.suggestions[0];
      assert(
        top && top.kind === 'INVOICE' && /Arewa/.test(top.clientName),
        'Arewa suggestion is an Arewa invoice',
      );
      eq(top.confidence, 'high', 'Arewa confidence');
      eq(money(top.balance), money(arewa.amount), 'exact amount');
      await ctx.ok('F', 'POST', `/transactions/${arewa.id}/match`, {
        allocations: [{ invoiceId: top.invoiceId, amount: Number(arewa.amount) }],
      });

      const meridian = rec.lines.find((l) => /MERIDIAN/i.test(l.narration ?? ''));
      const ms = meridian.suggestions.find((s) => s.kind === 'INVOICE' && /Meridian/.test(s.clientName));
      assert(ms, 'Meridian suggestion');
      await ctx.ok('F', 'POST', `/transactions/${meridian.id}/match`, {
        allocations: [{ invoiceId: ms.invoiceId, amount: Number(meridian.amount) }],
      });
      const minv = await ctx.ok('F', 'GET', `/invoices/${ms.invoiceId}`);
      eq(minv.status, 'PARTIALLY_PAID', 'Meridian status');

      const charge = rec.lines.find((l) => l.direction === 'OUT');
      eq(charge.suggestions[0]?.accountCode, '5900', 'bank charge suggestion');
      await ctx.ok('F', 'POST', `/transactions/${charge.id}/post`, {
        accountCode: '5900',
        memo: 'Bank SMS and COT charges',
      });
      const after = await ctx.ok('F', 'GET', '/transactions/reconciliation');
      eq(after.unmatchedCount, 0, 'unmatched lines remaining');
    },
  ],

  [
    'Virtual account deposit naming an invoice in the narration is applied to it',
    async (ctx) => {
      const open = await ctx.ok('F', 'GET', '/invoices?status=OPEN');
      const target = (Array.isArray(open) ? open : (open.rows ?? [])).find(
        (i) => i.currency === 'NGN' && Number(i.balance) > 1000,
      );
      assert(target, 'an open NGN invoice');
      const before = Number(target.amountPaid);
      const now = Math.floor(Date.now() / 1000);
      const body = JSON.stringify({
        id: `evt_va_${Date.now()}`,
        type: 'collection.succeeded',
        created_at: new Date().toISOString(),
        data: {
          charge_id: `ch_va_${Date.now()}`,
          checkout_id: null,
          reference: null,
          status: 'SUCCEEDED',
          amount: '1000.00',
          currency: 'NGN',
          fee_bearer: 'merchant',
          processing_fee: '10.00',
          customer: { id: null },
          payment_method_details: {
            type: 'bank_transfer',
            bank_transfer: {
              sender_name: 'ACCEPTANCE PAYER',
              sender_bank: 'Test Bank',
              narration: `Payment for ${target.number.toLowerCase()}`,
              virtual_account: { id: 'va_acc', type: 'fixed' },
            },
          },
          metadata: {},
        },
      });
      const sig = createHmac('sha256', ctx.secret).update(`${now}.${body}`).digest('hex');
      const res = await ctx.req(null, 'POST', '/webhooks/bachs', undefined, {
        raw: body,
        headers: { 'content-type': 'application/json', 'x-bachs-signature-v2': `t=${now},v1=${sig}` },
      });
      eq(res.status, 200, `va webhook (${JSON.stringify(res.data)})`);
      eq(res.data.result?.status, 'booked', 'va booking');
      const after = await ctx.ok('F', 'GET', `/invoices/${target.id}`);
      eq(money(Number(after.amountPaid) - before), '1000.00', 'amount applied');
      const p = after.payments.find((x) => x.id === res.data.result.paymentId);
      eq(p?.method, 'VIRTUAL_ACCOUNT', 'payment method');
    },
  ],

  [
    'Bachs payout settlement moves the net amount from 1150 to 1100',
    async (ctx) => {
      const awaiting = await ctx.ok('F', 'GET', '/transactions?view=settlement');
      assert(awaiting.length > 0, 'transactions awaiting settlement');
      const net = awaiting.reduce((s, t) => s + Number(t.amount) - Number(t.fee), 0);
      const [c0, b0] = [await balance(ctx, '1150'), await balance(ctx, '1100')];
      await ctx.ok('F', 'POST', '/settlements', {
        transactionIds: awaiting.map((t) => t.id),
        reference: 'ACCEPTANCE-SETTLE',
      });
      const [c1, b1] = [await balance(ctx, '1150'), await balance(ctx, '1100')];
      eq(money(c0 - c1), money(net), '1150 decrease');
      eq(money(b1 - b0), money(net), '1100 increase');
    },
  ],

  [
    'Reject without comment refused; approving the laptops expense accrues Dr 5700 / Cr 2100',
    async (ctx) => {
      const pending = await ctx.ok('F', 'GET', '/approvals?status=PENDING');
      const laptops = pending.find((a) => /laptop/i.test(a.title));
      assert(laptops, 'laptops approval pending');
      const refused = await ctx.req('F', 'POST', `/approvals/${laptops.id}/decide`, { decision: 'REJECT' });
      eq(refused.status, 400, 'reject without comment');
      await ctx.ok('F', 'POST', `/approvals/${laptops.id}/decide`, {
        decision: 'APPROVE',
        comment: 'Budgeted hires.',
      });
      const exp = await ctx.ok('F', 'GET', `/expenses/${laptops.refId}`);
      eq(exp.status, 'APPROVED', 'expense status');
      const j = exp.journals[0];
      const dr = j.lines.find((l) => l.account.code === '5700');
      const cr = j.lines.find((l) => l.account.code === '2100');
      assert(dr && Number(dr.debit) === Number(exp.amount), 'Dr 5700');
      assert(cr && Number(cr.credit) === Number(exp.amount), 'Cr 2100');
    },
  ],

  [
    'Trial balance, balance sheet, P&L, AR ageing and CSV exports',
    async (ctx) => {
      const tb = await ctx.ok('F', 'GET', '/ledger/trial-balance');
      assert(
        tb.balanced && tb.totalDebit === tb.totalCredit,
        `trial balance Dr ${tb.totalDebit} = Cr ${tb.totalCredit}`,
      );
      const bs = await ctx.ok('F', 'GET', '/reports/balance-sheet');
      assert(bs.balanced, `balance sheet balances (${bs.totalAssets} vs ${bs.totalLiabilitiesAndEquity})`);
      const pl = await ctx.ok('F', 'GET', '/reports/profit-and-loss');
      assert(Number(pl.totalIncome) > 0 && pl.netProfit !== undefined, 'P&L totals');
      const ar = await ctx.ok('F', 'GET', '/reports/ar-aging');
      assert(ar.total !== undefined && ar.buckets, 'AR ageing totals');
      for (const r of [
        'profit-and-loss',
        'balance-sheet',
        'ar-aging',
        'cash-flow',
        'vat',
        'client-revenue',
        'project-profitability',
        'monthly',
      ]) {
        const csv = await ctx.req('F', 'GET', `/reports/${r}?format=csv`);
        eq(csv.status, 200, `${r} csv status`);
        assert((csv.headers.get('content-type') ?? '').includes('text/csv'), `${r} is CSV`);
        assert(csv.data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), `${r} CSV has a BOM`);
      }
      const dash = await ctx.ok('F', 'GET', '/dashboard');
      assert(dash.kpis && dash.series.length === 12, 'dashboard payload');
    },
  ],
];

export async function runAll(base, log = console.log) {
  const ctx = makeContext(base);
  let failed = 0;
  for (const [name, fn] of steps) {
    try {
      await fn(ctx);
      log(`  PASS  ${name}`);
    } catch (e) {
      failed++;
      log(`  FAIL  ${name}\n        ${e.message}`);
      break; // later steps depend on earlier state
    }
  }
  return failed;
}
