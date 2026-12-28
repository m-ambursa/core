// End-to-end checks for NexCove Hardware sales: quotation to completed order, the money and the
// ledger around it, who may see what, and the public website API. Needs a build and a freshly
// seeded database. Run with: npm run test:hardware
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { makeContext } from '../../../scripts/acceptance.mjs';

// Load the built app from an ES module.
const require = createRequire(import.meta.url);
// A made-up webhook secret, used only by these tests.
const SECRET = 'whsec_acceptance_only_not_a_real_secret';
// Keeps names unique between runs.
const stamp = Date.now();
// Records shared between the tests.
const s = {};
// The running app and the request helpers.
let app, ctx;

// Start the app on a free port.
before(async () => {
  process.env.BACHS_WEBHOOK_SECRET = SECRET;
  const { createApp } = require('../dist/main.js');
  app = await createApp();
  await app.listen(0);
  ctx = makeContext(`http://127.0.0.1:${app.getHttpServer().address().port}`);
});
// Stop it afterwards.
after(async () => {
  await app?.close();
});

// signIn: log in and keep that person's cookie.
async function signIn(who, email, password) {
  const r = await ctx.req(null, 'POST', '/auth/login', { email, password });
  assert.equal(r.status, 200, `sign in ${email}`);
  ctx.cookies[who] = (r.headers.get('set-cookie') ?? '').split(';')[0];
}

// ok: a request that must succeed.
const ok = (who, method, path, body) => ctx.ok(who, method, path, body);
// status: a request where only the status matters.
const status = async (who, method, path, body) => (await ctx.req(who, method, path, body)).status;
// n: money as two decimals.
const n = (v) => Number(v).toFixed(2);

// balance: an account's balance, after checking the books balance.
async function balance(code) {
  const tb = await ok('F', 'GET', '/ledger/trial-balance');
  assert.ok(tb.balanced, 'trial balance balances');
  const row = tb.rows.find((r) => r.code === code);
  return row ? n(Number(row.debit) - Number(row.credit)) : '0.00';
}

/** Change in each account's net (debit less credit) since the start of the run. */
async function moved(code) {
  return n(Number(await balance(code)) - Number(s.opening[code] ?? 0));
}

// checksAgree: the hardware records must match the ledger.
async function checksAgree() {
  const r = await ok('F', 'GET', '/hardware/reports/checks');
  for (const row of r.rows) assert.equal(row[3], 'Agrees', row.join(' | '));
}

// webhook: send a signed Bachs event.
async function webhook(data) {
  const body = JSON.stringify({
    id: `evt_${data.reference}`,
    type: 'collection.succeeded',
    created_at: new Date().toISOString(),
    data,
  });
  const now = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', SECRET).update(`${now}.${body}`).digest('hex');
  return ctx.req(null, 'POST', '/webhooks/bachs', undefined, {
    raw: body,
    headers: { 'content-type': 'application/json', 'x-bachs-signature-v2': `t=${now},v1=${sig}` },
  });
}

// payByBachs: pay towards a hardware order.
async function payByBachs(orderId, amount, tag) {
  const r = await webhook({
    reference: `${tag}-${stamp}`,
    status: 'SUCCEEDED',
    amount,
    currency: 'NGN',
    payment_method: 'NGN_BANK_TRANSFER',
    metadata: { hardwareOrderId: orderId },
  });
  assert.equal(r.data?.result?.status, 'booked', JSON.stringify(r.data));
}

// The whole sales journey, in order.
describe('hardware sales', { concurrency: false }, () => {
  test('set up people, a client, a supplier and a priced product', async () => {
    await signIn('F', process.env.SEED_FOUNDER_EMAIL, process.env.SEED_FOUNDER_PASSWORD);
    for (const role of ['SALES', 'PROCUREMENT', 'FINANCE_ADMIN', 'VIEWER', 'STAFF']) {
      const u = await ok('F', 'POST', '/users', {
        email: `${role.toLowerCase()}-${stamp}@example.com`,
        name: `Test ${role}`,
        role,
      });
      await signIn(role, u.user.email, u.oneTimePassword);
    }
    // Remember the starting balances.
    s.opening = {};
    for (const code of [
      '1100',
      '1150',
      '1170',
      '1200',
      '2100',
      '2200',
      '2310',
      '4100',
      '4190',
      '5050',
      '5060',
      '5900',
    ])
      s.opening[code] = await balance(code);
    s.client = await ok('F', 'POST', '/clients', {
      name: `Hardware Client ${stamp}`,
      email: 'buyer@example.com',
      kind: 'INDIVIDUAL',
    });
    const categories = await ok('F', 'GET', '/hardware/categories');
    s.product = await ok('F', 'POST', '/hardware/products', {
      name: `Router ${stamp}`,
      categoryId: categories[0].id,
      sellingPrice: 50000,
      publicVisible: true,
    });
    s.supplier = await ok('F', 'POST', '/hardware/suppliers', { name: `Supplier ${stamp}` });
    const link = await ok('F', 'POST', '/hardware/supplier-products', {
      supplierId: s.supplier.id,
      productId: s.product.id,
    });
    await ok('F', 'POST', `/hardware/supplier-products/${link.id}/quotes`, {
      price: 40000,
      quotedOn: new Date().toISOString().slice(0, 10),
    });
  });

  // A salesperson's quotation.
  test('a salesperson quotes without seeing or setting costs', async () => {
    const enquiry = await ok('SALES', 'POST', '/hardware/enquiries', {
      name: 'Ada Buyer',
      message: 'Two routers please',
    });
    s.quote = await ok('SALES', 'POST', '/hardware/quotes', {
      clientId: s.client.id,
      enquiryId: enquiry.id,
      discountAmount: 1000,
      deliveryCharge: 2000,
      // A cost sent by a salesperson is ignored.
      lines: [{ productId: s.product.id, quantity: 2, supplierPrice: 1 }],
    });
    // 2 × 50,000 + 2,000 delivery − 1,000 = 101,000; VAT 7.5% = 7,575.
    assert.equal(n(s.quote.total), '108575.00');
    assert.equal(s.quote.estimate, undefined);
    assert.equal(s.quote.lines[0].supplierPrice, undefined);
    assert.equal(s.quote.lines[0].landedCost, undefined);
    const full = await ok('F', 'GET', `/hardware/quotes/${s.quote.id}`);
    assert.equal(n(full.lines[0].landedCost), '40000.00');
  });

  // Low prices need approval.
  test('a price below the minimum margin waits for the Founder', async () => {
    const low = await ok('SALES', 'POST', '/hardware/quotes', {
      clientId: s.client.id,
      lines: [{ productId: s.product.id, quantity: 1, unitPrice: 41000 }],
    });
    assert.equal(low.approval.status, 'PENDING');
    assert.equal(await status('SALES', 'POST', `/hardware/quotes/${low.id}/status`, { status: 'SENT' }), 400);
    const approvals = await ok('F', 'GET', '/approvals?status=PENDING');
    const request = (approvals.rows ?? approvals).find((a) => a.refId === low.id);
    await ok('F', 'POST', `/approvals/${request.id}/decide`, { decision: 'APPROVE' });
    await ok('SALES', 'POST', `/hardware/quotes/${low.id}/status`, { status: 'SENT' });
    // Editing it takes the approval away again.
    const edited = await ok('SALES', 'PATCH', `/hardware/quotes/${low.id}`, {
      clientId: s.client.id,
      lines: [{ productId: s.product.id, quantity: 1, unitPrice: 40500 }],
    });
    assert.equal(edited.status, 'DRAFT');
    assert.equal(edited.overrideApprovedAt, null);
  });

  // Quotation to order.
  test('accepted quotation becomes an order; nothing is posted yet', async () => {
    assert.equal(await status('SALES', 'POST', `/hardware/quotes/${s.quote.id}/convert`), 400);
    await ok('SALES', 'POST', `/hardware/quotes/${s.quote.id}/status`, { status: 'SENT' });
    await ok('SALES', 'POST', `/hardware/quotes/${s.quote.id}/status`, { status: 'ACCEPTED' });
    s.order = await ok('SALES', 'POST', `/hardware/quotes/${s.quote.id}/convert`);
    assert.equal(await status('SALES', 'POST', `/hardware/quotes/${s.quote.id}/convert`), 400);
    await ok('SALES', 'POST', `/hardware/orders/${s.order.id}/proforma`);
    assert.equal(await moved('4100'), '0.00');
    assert.equal(await moved('1200'), '0.00');
  });

  // Deposit.
  test('a Bachs deposit is held as a liability with its VAT, once', async () => {
    const link = await ok('SALES', 'POST', `/hardware/orders/${s.order.id}/links`, {
      amount: 53750,
      allowPartial: false,
    });
    s.token = link.url.split('/').pop();
    const view = await ok(null, 'GET', `/public/pay/${s.token}`);
    assert.equal(view.state, 'payable');
    assert.equal(view.orderId, s.order.id);
    assert.equal(view.invoiceNumber, s.order.number);
    assert.equal(n(view.amountDue), '53750.00');
    const data = {
      reference: `dep-${stamp}`,
      status: 'SUCCEEDED',
      amount: '53750.00',
      currency: 'NGN',
      processing_fee: '400.00',
      payment_method: 'CARD',
      metadata: { hardwareOrderId: s.order.id },
    };
    const first = await webhook(data);
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.result.status, 'booked', JSON.stringify(first.data));
    const again = await webhook(data);
    assert.equal(again.data.duplicate, true);
    // 53,750 of 108,575 with VAT 7,575 → VAT 3,750.00, deposit 50,000.00.
    assert.equal(await moved('1150'), '53350.00');
    assert.equal(await moved('5900'), '400.00');
    assert.equal(await moved('2310'), '-3750.00');
    assert.equal(await moved('2200'), '-50000.00');
    assert.equal(await moved('4100'), '0.00');
    await checksAgree();
  });

  // No delivery before buying.
  test('delivery is refused until the goods are bought', async () => {
    assert.equal(
      await status('PROCUREMENT', 'POST', `/hardware/orders/${s.order.id}/delivery`, {
        method: 'Van',
        deliveredTo: 'Ada',
      }),
      400,
    );
  });

  // Purchase.
  test('a purchase goes to procurement in progress', async () => {
    const order = await ok('PROCUREMENT', 'GET', `/hardware/orders/${s.order.id}`);
    const line = order.lines[0].id;
    const wrong = await ok('PROCUREMENT', 'POST', `/hardware/orders/${s.order.id}/procurement`, {
      lineId: line,
      supplierId: s.supplier.id,
      quantity: 1,
      unitCost: 1000,
      paidFrom: '1100',
    });
    await ok('PROCUREMENT', 'POST', `/hardware/procurement/${wrong.id}/reverse`, { reason: 'entered twice' });
    assert.equal(await moved('1170'), '0.00');
    s.purchase = await ok('PROCUREMENT', 'POST', `/hardware/orders/${s.order.id}/procurement`, {
      lineId: line,
      supplierId: s.supplier.id,
      quantity: 2,
      unitCost: 40000,
      transport: 4000,
    });
    assert.equal(await moved('1170'), '84000.00');
    assert.equal(await moved('2100'), '-84000.00');
    await ok('FINANCE_ADMIN', 'POST', `/hardware/procurement/${s.purchase.id}/pay`, { paidFrom: '1100' });
    assert.equal(await moved('2100'), '0.00');
    await checksAgree();
  });

  // Delivery.
  test('delivery completes the order: invoice, deposit applied, cost of sale', async () => {
    await ok('PROCUREMENT', 'POST', `/hardware/orders/${s.order.id}/delivery`, {
      method: 'Van',
      cost: 1500,
      paidFrom: '1100',
      deliveredTo: 'Ada Buyer',
    });
    const order = await ok('F', 'GET', `/hardware/orders/${s.order.id}`);
    assert.equal(order.stage, 'COMPLETED');
    assert.equal(n(order.invoice.total), '108575.00');
    assert.equal(n(order.invoice.amountPaid), '53750.00');
    assert.equal(n(order.invoice.balance), '54825.00');
    s.invoice = order.invoice;
    assert.equal(await moved('4100'), '-102000.00'); // goods and delivery, before the discount
    assert.equal(await moved('4190'), '1000.00');
    assert.equal(await moved('2200'), '0.00');
    assert.equal(await moved('2310'), '-7575.00');
    assert.equal(await moved('1200'), '54825.00');
    assert.equal(await moved('1170'), '0.00');
    assert.equal(await moved('5050'), '84000.00');
    assert.equal(await moved('5060'), '1500.00');
    assert.equal(order.profit.estimated.cost, '80000.00');
    assert.equal(order.profit.actual.cost, '85500.00');
    assert.equal(order.profit.actual.profit, '15500.00');
    assert.equal(
      await status('F', 'POST', `/invoices/${order.invoice.id}/void`, { reason: 'try to void' }),
      400,
    );
    await checksAgree();
  });

  // Balance payment.
  test('the same link then takes the balance through Bachs', async () => {
    const view = await ok(null, 'GET', `/public/pay/${s.token}`);
    assert.equal(n(view.balance), '54825.00', 'the old link now shows the invoice balance');
    assert.equal(view.bankTransfer, undefined);
    await payByBachs(s.order.id, '54825.00', 'bal');
    assert.equal(await moved('1200'), '0.00');
    const order = await ok('F', 'GET', `/hardware/orders/${s.order.id}`);
    assert.equal(order.payment.state, 'PAID');
  });

  // Credit and refund.
  test('credit note, then a refund the Founder approves', async () => {
    assert.equal(
      await status('F', 'POST', `/hardware/orders/${s.order.id}/refunds`, {
        amount: 100,
        reason: 'nothing owed yet',
      }),
      400,
    );
    const note = await ok('FINANCE_ADMIN', 'POST', `/hardware/orders/${s.order.id}/credit-notes`, {
      amount: 10750,
      reason: 'Damaged box',
    });
    assert.equal(n(note.vatAmount), '750.00');
    assert.equal(await moved('1200'), '-10750.00');
    const refund = await ok('FINANCE_ADMIN', 'POST', `/hardware/orders/${s.order.id}/refunds`, {
      amount: 10750,
      reason: 'Damaged box',
    });
    assert.equal(refund.status, 'PENDING_APPROVAL');
    assert.equal(
      await status('FINANCE_ADMIN', 'POST', `/hardware/refunds/${refund.id}/paid`, { paidFrom: '1100' }),
      400,
    );
    const approvals = await ok('F', 'GET', '/approvals?status=PENDING');
    const request = (approvals.rows ?? approvals).find((a) => a.refId === refund.id);
    await ok('F', 'POST', `/approvals/${request.id}/decide`, { decision: 'APPROVE' });
    await ok('FINANCE_ADMIN', 'POST', `/hardware/refunds/${refund.id}/paid`, { paidFrom: '1100' });
    assert.equal(await moved('1200'), '0.00');
    assert.equal(await moved('2310'), '-6825.00');
    await checksAgree();
  });

  // Cancellation.
  test('cancelling before delivery returns the deposit and leaves nothing behind', async () => {
    const q = await ok('F', 'POST', '/hardware/quotes', {
      clientId: s.client.id,
      lines: [{ productId: s.product.id, quantity: 1 }],
    });
    await ok('F', 'POST', `/hardware/quotes/${q.id}/status`, { status: 'SENT' });
    await ok('F', 'POST', `/hardware/quotes/${q.id}/status`, { status: 'ACCEPTED' });
    const o = await ok('F', 'POST', `/hardware/quotes/${q.id}/convert`);
    await payByBachs(o.id, '10000.00', 'cancel');
    await ok('F', 'POST', `/hardware/orders/${o.id}/cancel`, { reason: 'Customer changed their mind' });
    const refund = await ok('F', 'POST', `/hardware/orders/${o.id}/refunds`, {
      amount: 10000,
      reason: 'Cancelled order',
    });
    assert.equal(refund.status, 'APPROVED');
    await ok('F', 'POST', `/hardware/refunds/${refund.id}/paid`, { paidFrom: '1100' });
    assert.equal(await moved('2200'), '0.00');
    assert.equal(await moved('2310'), '-6825.00');
    await checksAgree();
  });

  // No deposit.
  test('an order with no deposit and no delivery cost still completes', async () => {
    const q = await ok('F', 'POST', '/hardware/quotes', {
      clientId: s.client.id,
      lines: [{ productId: s.product.id, quantity: 1 }],
    });
    await ok('F', 'POST', `/hardware/quotes/${q.id}/status`, { status: 'SENT' });
    await ok('F', 'POST', `/hardware/quotes/${q.id}/status`, { status: 'ACCEPTED' });
    const o = await ok('F', 'POST', `/hardware/quotes/${q.id}/convert`);
    const { lines } = await ok('F', 'GET', `/hardware/orders/${o.id}`);
    await ok('F', 'POST', `/hardware/orders/${o.id}/procurement`, {
      lineId: lines[0].id,
      supplierId: s.supplier.id,
      quantity: 1,
      unitCost: 40000,
    });
    await ok('F', 'POST', `/hardware/orders/${o.id}/delivery`, {
      method: 'Collected',
      deliveredTo: 'Ada Buyer',
    });
    const done = await ok('F', 'GET', `/hardware/orders/${o.id}`);
    assert.equal(done.stage, 'COMPLETED');
    assert.equal(n(done.invoice.balance), '53750.00');
    assert.equal(await moved('2200'), '0.00');
    await checksAgree();
  });

  // PDFs and reports.
  test('documents and reports are produced', async () => {
    for (const [kind, id] of [
      ['quotation', s.quote.id],
      ['proforma', s.order.id],
      ['invoice', s.order.id],
    ]) {
      const r = await ctx.req('F', 'GET', `/hardware/documents/${kind}/${id}`);
      assert.equal(r.status, 200, kind);
      assert.equal(r.data.subarray(0, 4).toString(), '%PDF');
    }
    const order = await ok('F', 'GET', `/hardware/orders/${s.order.id}`);
    for (const [kind, id] of [
      ['credit-note', order.invoice.creditNotes[0].id],
      ['refund-note', order.refunds[0].id],
      ['receipt', order.payments[0].id],
    ]) {
      assert.equal((await ctx.req('F', 'GET', `/hardware/documents/${kind}/${id}`)).status, 200, kind);
    }
    const list = await ok('F', 'GET', '/hardware/reports');
    for (const { key } of list)
      for (const format of ['', 'csv', 'pdf'])
        assert.equal(
          (await ctx.req('F', 'GET', `/hardware/reports/${key}?format=${format}`)).status,
          200,
          `${key} ${format}`,
        );
    const profit = await ok('F', 'GET', '/hardware/reports/profit-by-order');
    assert.equal(profit.totals[2], '141000.00'); // 101,000 less 10,000 credited, plus 50,000
    await ok('F', 'GET', '/hardware/overview');
    assert.equal(
      await status('F', 'POST', `/hardware/documents/invoice/${s.order.id}/email`, { to: 'a@example.com' }),
      400,
    );
  });

  // Permissions.
  test('each role sees and does only its part', async () => {
    for (const [who, path] of [
      ['SALES', '/hardware/suppliers'],
      ['SALES', '/hardware/reports/profit-by-order'],
      ['VIEWER', '/hardware/reports'],
      ['PROCUREMENT', '/hardware/reports'],
      ['STAFF', '/hardware/orders'],
      ['SALES', '/invoices'],
      ['SALES', '/hardware/api-clients'],
      ['FINANCE_ADMIN', '/hardware/api-clients'],
    ])
      assert.ok([403, 404].includes(await status(who, 'GET', path)), `${who} ${path}`);
    for (const who of ['SALES', 'VIEWER']) {
      const o = await ok(who, 'GET', `/hardware/orders/${s.order.id}`);
      assert.equal(o.profit, null);
      assert.equal(o.procurements, undefined);
      assert.equal(o.lines[0].expectedCost, undefined);
      assert.equal(o.lines[0].supplierId, undefined);
      // Amounts appear both as numbers and as "₦84,000.00" in the history.
      for (const secret of ['40000', '40,000', '84,000', `Supplier ${stamp}`, '"fee"'])
        assert.ok(!JSON.stringify(o).includes(secret), `${who} must not see ${secret}`);
    }
    assert.equal(
      await status('VIEWER', 'POST', '/hardware/quotes', {
        clientId: s.client.id,
        lines: [{ quantity: 1, description: 'x', unitPrice: 1 }],
      }),
      403,
    );
    assert.equal(
      await status('SALES', 'POST', `/hardware/orders/${s.order.id}/credit-notes`, {
        amount: 1,
        reason: 'no',
      }),
      403,
    );
  });

  // Website API.
  test('public API: key required, allowed websites only, public fields only', async () => {
    const base = '/public/v1/hardware';
    assert.equal(await status(null, 'GET', `${base}/products`), 401);
    const made = await ok('F', 'POST', '/hardware/api-clients', {
      name: 'Website',
      allowedOrigins: ['https://shop.example.com'],
    });
    const call = (path, extra = {}, method = 'GET', body) =>
      ctx.req(null, method, base + path, body, { headers: { 'x-api-key': made.key, ...extra } });
    assert.equal((await call('/products', { origin: 'https://evil.example.com' })).status, 403);
    const r = await call(`/products?search=${stamp}`, { origin: 'https://shop.example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), 'https://shop.example.com');
    assert.equal(r.data.products.length, 1);
    assert.equal(r.data.products[0].price, null, 'price hidden until switched on');
    const text = JSON.stringify(r.data);
    for (const secret of [
      '40000',
      'sellingPrice',
      'supplier',
      'landed',
      'internalNotes',
      'lastProcurementPrice',
    ])
      assert.ok(!text.includes(secret), `no ${secret}`);
    assert.equal((await call('/categories')).status, 200);
    const preflight = await ctx.req(null, 'OPTIONS', `${base}/enquiries`, undefined, {
      headers: { origin: 'https://shop.example.com' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://shop.example.com');
    const stranger = await ctx.req(null, 'OPTIONS', `${base}/enquiries`, undefined, {
      headers: { origin: 'https://evil.example.com' },
    });
    assert.equal(stranger.headers.get('access-control-allow-origin'), null);
    const enquiry = {
      name: 'Web Visitor',
      email: 'v@example.com',
      message: 'Do you have this router?',
      elapsedMs: 5000,
    };
    assert.equal((await call('/enquiries', {}, 'POST', enquiry)).status, 201);
    assert.equal(
      (await call('/enquiries', {}, 'POST', { ...enquiry, message: 'robot robot', website: 'x' })).status,
      201,
    );
    const found = await ok('F', 'GET', '/hardware/enquiries?search=Visitor');
    assert.equal(found.length, 1, 'the robot enquiry was not stored');
    assert.equal(found[0].source, 'website');
    await ok('F', 'DELETE', `/hardware/api-clients/${made.id}`);
    assert.equal((await call('/products')).status, 401);
  });
});
