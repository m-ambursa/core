/* eslint-disable no-console */
// Demo data for NexCove Ledger. Every name and figure here is fictional sample data.
// It is created through the real services so each figure is backed by balanced journals.
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { AppModule } from '../src/app.module';
import { ApprovalsService } from '../src/approvals/approvals.service';
import { ClientsService } from '../src/clients/clients.service';
import { AuthUser } from '../src/common/decorators';
import { addDays, today } from '../src/common/dates';
import { LedgerService } from '../src/core/ledger.service';
import { PrismaService } from '../src/core/prisma.service';
import { ExpensesService } from '../src/expenses/expenses.service';
import { InvoicesService } from '../src/invoices/invoices.service';
import { GatewayService } from '../src/payments/gateway.service';
import { SettlementsController } from '../src/payments/payments.controllers';
import { ProjectsService } from '../src/projects/projects.service';
import { QuotationsService } from '../src/quotations/quotations.service';
import { TransactionsService } from '../src/transactions/transactions.service';
import { CatalogueService } from '../src/hardware/catalogue.service';
import { SuppliersService } from '../src/hardware/suppliers.service';

// Password shared by the demo accounts, for local use only.
const DEMO_PASSWORD = 'Demo-Pass-2026';

// seedDemo: create the sample company data.
export async function seedDemo() {
  // Start the app without a web server.
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  // The services used below.
  const prisma = app.get(PrismaService);
  const clients = app.get(ClientsService);
  const projects = app.get(ProjectsService);
  const quotes = app.get(QuotationsService);
  const invoices = app.get(InvoicesService);
  const expenses = app.get(ExpensesService);
  const approvals = app.get(ApprovalsService);
  const gateway = app.get(GatewayService);
  const ledger = app.get(LedgerService);
  const txns = app.get(TransactionsService);
  const settlements = app.get(SettlementsController);

  // d and iso: a date some days from today.
  const d = (n: number) => addDays(today(), n);
  const iso = (n: number) => d(n).toISOString().slice(0, 10);
  // asUser: the fields the services need about a person.
  const asUser = (u: {
    id: string;
    email: string;
    name: string;
    role: AuthUser['role'];
    totpEnabled: boolean;
  }): AuthUser => ({ id: u.id, email: u.email, name: u.name, role: u.role, totpEnabled: u.totpEnabled });

  // Act as the Founder.
  const founderRow = await prisma.user.findFirstOrThrow({
    where: { role: 'FOUNDER' },
    orderBy: { createdAt: 'asc' },
  });
  const F = asUser(founderRow);
  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  // mk: create a demo team member if missing.
  const mk = async (email: string, name: string, role: AuthUser['role']) =>
    asUser(
      await prisma.user.upsert({
        where: { email },
        create: { email, name, role, passwordHash: hash },
        update: {},
      }),
    );
  // One person for each role.
  const P = await mk('partner@example.com', 'Kemi Adeyemi (sample)', 'PARTNER');
  const FA = await mk('finance@example.com', 'Ibrahim Musa (sample)', 'FINANCE_ADMIN');
  const S = await mk('staff@example.com', 'Chidi Okafor (sample)', 'STAFF');
  const PR = await mk('procurement@example.com', 'Bola Ade (sample)', 'PROCUREMENT');
  await mk('sales@example.com', 'Zainab Yusuf (sample)', 'SALES');
  await mk('viewer@example.com', 'Emeka Obi (sample)', 'VIEWER');
  void P;

  // Opening balances at the start of the year.
  // Opening balances at the start of the year.
  const yearStart = new Date(Date.UTC(today().getUTCFullYear(), 0, 1));
  await prisma.run((tx) =>
    ledger.post(
      {
        date: yearStart,
        memo: 'Opening balances (sample data)',
        source: 'MANUAL',
        postedById: F.id,
        lines: [
          { account: '1100', debit: 25_000_000, description: 'Operating account' },
          { account: '1110', debit: 9_000_000, description: 'Payroll account' },
          {
            account: '1120',
            debit: 12_280_000,
            currency: 'USD',
            fxRate: 1535,
            amountFx: 8000,
            description: 'USD 8,000 at ₦1,535',
          },
          { account: '1500', debit: 6_500_000, description: 'Equipment at cost' },
          { account: '3000', credit: 52_780_000, description: 'Owner’s equity' },
        ],
      },
      tx,
    ),
  );

  // A later GBP rate so the Brightwater payment shows an FX gain.
  await prisma.fxRate.upsert({
    where: { currency_date: { currency: 'GBP', date: d(-20) } },
    create: { currency: 'GBP', rate: 1955, date: d(-20), source: 'seed placeholder' },
    update: {},
  });
  await prisma.fxRate.upsert({
    where: { currency_date: { currency: 'USD', date: d(-20) } },
    create: { currency: 'USD', rate: 1548, date: d(-20), source: 'seed placeholder' },
    update: {},
  });

  // client: create a sample client with its contact.
  const client = (
    name: string,
    extra: Record<string, unknown>,
    contact: { name: string; title: string; email: string },
  ) =>
    clients.create(
      {
        name,
        city: 'Abuja',
        country: 'Nigeria',
        paymentTermsDays: 14,
        contact,
        email: contact.email,
        legalName: `${name} Ltd (sample)`,
        rcNumber: 'RC-000000',
        tin: '00000000-0000',
        phone: '+234 800 000 0000',
        ...extra,
      } as never,
      F,
    );

  // Six sample clients.
  const halden = await client(
    'Halden Logistics',
    {
      legalName: 'Halden Logistics Ltd (sample)',
      industry: 'Logistics',
      city: 'Lagos',
      rcNumber: 'RC-000101',
      tin: '00000101-0001',
      address: '1 Sample Way',
    },
    { name: 'Tolu Bankole', title: 'Head of Operations', email: 'accounts@halden.example' },
  );
  const arewa = await client(
    'Arewa Agro Cooperative',
    { industry: 'Agriculture', city: 'Kano', address: '2 Sample Road' },
    { name: 'Hauwa Sani', title: 'Treasurer', email: 'finance@arewa.example' },
  );
  const kestrel = await client(
    'Kestrel Health Partners',
    { industry: 'Healthcare', address: '3 Sample Close' },
    { name: 'Dr Femi Ade', title: 'Managing Partner', email: 'billing@kestrel.example' },
  );
  const meridian = await client(
    'Meridian Estates',
    { industry: 'Real estate', city: 'Abuja', address: '4 Sample Crescent' },
    { name: 'Ngozi Eze', title: 'Finance Manager', email: 'ap@meridian.example' },
  );
  const brightwater = await client(
    'Brightwater Capital',
    {
      industry: 'Investment',
      city: 'London',
      country: 'United Kingdom',
      currency: 'GBP',
      vatApplicable: false,
      paymentTermsDays: 30,
      address: '5 Sample Street',
    },
    { name: 'James Hale', title: 'COO', email: 'finance@brightwater.example' },
  );
  const sahel = await client(
    'Sahel Solar Distributors',
    { industry: 'Energy', city: 'Kaduna', address: '6 Sample Avenue' },
    { name: 'Musa Bello', title: 'Director', email: 'accounts@sahelsolar.example' },
  );

  // Halden: quotation, accepted, converted to a project with four 25% milestones.
  // Halden: quotation → accepted → converted project with four 25% milestones.
  const q = await quotes.create(
    {
      clientId: halden.id,
      title: 'Fleet tracking platform',
      issueDate: iso(-130),
      validUntil: iso(20),
      discountPercent: 0,
      lines: [
        { description: 'Discovery and service design', quantity: 1, unitPrice: 3_200_000 },
        { description: 'Platform build — web dashboard and driver app', quantity: 1, unitPrice: 12_600_000 },
        { description: 'Cloud hosting set-up and monitoring', quantity: 1, unitPrice: 1_450_000 },
        {
          description: 'Operator training',
          details: 'On-site sessions in Lagos',
          quantity: 4,
          unit: 'session',
          unitPrice: 225_000,
        },
      ],
      paymentSchedule: [
        { name: 'Mobilisation', percent: 25 },
        { name: 'Design sign-off', percent: 25 },
        { name: 'Beta release', percent: 25 },
        { name: 'Go-live', percent: 25 },
      ],
      notes: 'Sample quotation for demonstration.',
    },
    F,
  );
  // Send, accept and convert it.
  await quotes.send(q.id, F);
  await quotes.accept(q.id, F);
  const conv = await quotes.convert(q.id, { budget: 9_000_000 }, F);
  const haldenProject = conv.project;
  // First milestone: date it back, issue it and collect it by card.
  // M1: date it back, issue, and collect by card through the gateway booking.
  await invoices.update(conv.invoice.id, { issueDate: iso(-110), dueDate: iso(-96) }, F);
  await invoices.issue(conv.invoice.id, F);
  const m1 = await prisma.invoice.findUniqueOrThrow({ where: { id: conv.invoice.id } });
  await gateway.bookCollection({
    reference: `NCL-${m1.number.replace(/\D/g, '')}-a1b2c3d4`,
    checkoutId: 'chk_sample_0001',
    chargeId: 'ch_sample_0001',
    outcome: 'succeeded',
    providerStatus: 'SUCCEEDED',
    amount: Number(m1.total).toFixed(2),
    currency: 'NGN',
    fee: '2000.00',
    paymentMethod: 'NGN_CARD',
    paidAt: d(-101).toISOString(),
    reason: null,
    customerEmail: 'accounts@halden.example',
    customerName: null,
    card: { brand: 'visa', last4: '4081' },
    transfer: null,
    metadata: { invoiceId: m1.id, invoiceNumber: m1.number },
  });
  // Settle the payout to the bank.
  const m1Txn = await prisma.transaction.findFirstOrThrow({
    where: { providerRef: `NCL-${m1.number.replace(/\D/g, '')}-a1b2c3d4` },
  });
  await settlements.settle(
    { transactionIds: [m1Txn.id], date: iso(-99), reference: 'BACHS-PAYOUT-SAMPLE-01' },
    F,
  );
  // Second milestone: issued and part-paid by bank transfer.
  // M2: issued and part-paid by bank transfer.
  const ms = await prisma.milestone.findMany({
    where: { projectId: haldenProject.id },
    orderBy: { sequence: 'asc' },
  });
  const m2 = await invoices.createDraft(
    {
      kind: 'MILESTONE',
      clientId: halden.id,
      projectId: haldenProject.id,
      milestoneId: ms[1].id,
      issueDate: iso(-20),
      dueDate: iso(6),
      lines: [
        {
          description: `${ms[1].name} — Fleet tracking platform`,
          details: 'Milestone 2 of 4 (25%)',
          quantity: 1,
          unitPrice: Number(ms[1].amount),
        },
      ],
      issue: true,
      allowPartial: true,
    },
    F,
  );
  await invoices.recordManualPayment(
    m2.id,
    { amount: 2_500_000, date: iso(-8), method: 'BANK_TRANSFER', reference: 'NIP/SAMPLE/0001' },
    F,
  );
  await invoices.createLink(m2.id, { allowPartial: true }, F);

  // Other projects.
  // proj: create a project.
  const proj = (clientId: string, name: string, contractValue: number, budget: number, currency = 'NGN') =>
    projects.create(
      { clientId, name, contractValue, budget, currency: currency as never, startDate: iso(-90) },
      F,
    );
  const arewaP = await proj(arewa.id, 'Farmer registry app', 8_000_000, 4_500_000);
  const meridianP = await proj(meridian.id, 'Property portal redesign', 7_000_000, 3_800_000);
  const kestrelP = await proj(kestrel.id, 'Patient records integration', 12_400_000, 7_000_000);
  const sahelP = await proj(sahel.id, 'Dealer ordering portal', 4_000_000, 2_000_000);
  const brightP = await proj(brightwater.id, 'Investor reporting dashboard', 24_000, 0, 'GBP');

  // Arewa: issued, paid by a bank transfer waiting in reconciliation.
  const arewaInv = await invoices.createDraft(
    {
      clientId: arewa.id,
      projectId: arewaP.id,
      issueDate: iso(-25),
      dueDate: iso(-4),
      issue: true,
      lines: [
        {
          description: 'Farmer registry app — phase 1',
          quantity: 1,
          unitPrice: 3_400_000,
          incomeAccountCode: '4010',
        },
        {
          description: 'Managed hosting — Q4',
          quantity: 3,
          unit: 'month',
          unitPrice: 200_000,
          incomeAccountCode: '4020',
        },
      ],
    },
    F,
  );
  // Meridian: issued, overdue, part payment waiting in reconciliation.
  const meridianInv = await invoices.createDraft(
    {
      clientId: meridian.id,
      projectId: meridianP.id,
      issueDate: iso(-35),
      dueDate: iso(-5),
      issue: true,
      lines: [
        {
          description: 'Property portal redesign',
          quantity: 1,
          unitPrice: 5_800_000,
          incomeAccountCode: '4010',
        },
        {
          description: 'Search and content consulting',
          quantity: 8,
          unit: 'day',
          unitPrice: 150_000,
          incomeAccountCode: '4030',
        },
      ],
    },
    F,
  );
  // Kestrel: overdue with an active payment link.
  const kestrelInv = await invoices.createDraft(
    {
      clientId: kestrel.id,
      projectId: kestrelP.id,
      issueDate: iso(-80),
      dueDate: iso(-50),
      issue: true,
      allowPartial: true,
      minPartAmount: 1_000_000,
      lines: [{ description: 'Patient records integration — phase 1', quantity: 1, unitPrice: 6_200_000 }],
    },
    F,
  );
  await invoices.createLink(kestrelInv.id, { allowPartial: true, expiresAt: d(30).toISOString() }, F);
  // Sahel: paid in full by bank transfer.
  const sahelInv = await invoices.createDraft(
    {
      clientId: sahel.id,
      projectId: sahelP.id,
      issueDate: iso(-70),
      dueDate: iso(-56),
      issue: true,
      lines: [
        {
          description: 'Dealer ordering portal',
          quantity: 1,
          unitPrice: 2_900_000,
          incomeAccountCode: '4010',
        },
        {
          description: 'Cloud and managed service — annual',
          quantity: 1,
          unitPrice: 1_100_000,
          incomeAccountCode: '4020',
        },
      ],
    },
    F,
  );
  await invoices.recordManualPayment(
    sahelInv.id,
    { amount: 4_300_000, date: iso(-58), method: 'BANK_TRANSFER', reference: 'NIP/SAMPLE/0002' },
    F,
  );
  // Brightwater: GBP, no VAT, half paid to the GBP domiciliary account at a later rate.
  const brightInv = await invoices.createDraft(
    {
      clientId: brightwater.id,
      projectId: brightP.id,
      issueDate: iso(-60),
      dueDate: iso(-30),
      issue: true,
      lines: [
        {
          description: 'Investor reporting dashboard — build',
          quantity: 1,
          unitPrice: 12_000,
          incomeAccountCode: '4010',
        },
      ],
    },
    F,
  );
  await invoices.recordManualPayment(
    brightInv.id,
    {
      amount: 6_000,
      date: iso(-15),
      method: 'BANK_TRANSFER',
      reference: 'SWIFT/SAMPLE/0003',
      bankAccountCode: '1130',
    },
    F,
  );
  // A fresh draft for the invoices list.
  await invoices.createDraft(
    {
      clientId: sahel.id,
      projectId: sahelP.id,
      lines: [
        {
          description: 'Support retainer — January',
          quantity: 1,
          unitPrice: 450_000,
          incomeAccountCode: '4020',
        },
      ],
    },
    F,
  );

  // Expenses: paid, approved but unpaid, pending and draft.
  // Expenses: paid, approved-unpaid and pending.
  // exp: create an expense and take it to the given stage.
  const exp = async (
    by: AuthUser,
    dto: Record<string, unknown>,
    then: 'pay' | 'approve' | 'pending' | 'draft',
    approver: AuthUser = F,
  ) => {
    const e = await expenses.create({ currency: 'NGN', ...dto, submit: then !== 'draft' } as never, by);
    if (then === 'approve' || then === 'pay') {
      const req = await prisma.approvalRequest.findFirstOrThrow({
        where: { refId: e.id, status: 'PENDING' },
      });
      await approvals.decide(req.id, 'APPROVE', 'Approved (sample).', approver);
    }
    if (then === 'pay')
      await expenses.pay(
        e.id,
        {
          date: dto.payDate as string | undefined,
          bankAccountCode: (dto.paidFrom as string | undefined) ?? '1100',
          reference: 'NIP/SAMPLE/OUT',
        },
        F,
      );
    return e;
  };
  await exp(
    FA,
    {
      payee: 'Sample Cloud Provider',
      description: 'Hosting — Halden platform, last month',
      category: 'CLOUD',
      amount: 1_240_000,
      expenseDate: iso(-28),
      projectId: haldenProject.id,
      payDate: iso(-26),
    },
    'pay',
  );
  await exp(
    FA,
    {
      payee: 'Sample Contractor Studio',
      description: 'Mobile developer — Halden sprint 3',
      category: 'CONTRACTOR',
      amount: 2_400_000,
      expenseDate: iso(-45),
      projectId: haldenProject.id,
      payDate: iso(-40),
    },
    'pay',
  );
  await exp(
    FA,
    {
      payee: 'Payroll run (sample)',
      description: 'Salaries — last month',
      category: 'SALARIES',
      amount: 4_800_000,
      expenseDate: iso(-19),
      paidFrom: '1110',
      payDate: iso(-18),
    },
    'pay',
  );
  await exp(
    S,
    {
      payee: 'Sample Ads Network',
      description: 'Recruitment adverts',
      category: 'MARKETING',
      amount: 350_000,
      expenseDate: iso(-33),
      payDate: iso(-30),
    },
    'pay',
    FA,
  );
  await exp(
    FA,
    {
      payee: 'Sample Contractor Studio',
      description: 'QA contractor — Kestrel integration',
      category: 'CONTRACTOR',
      amount: 1_150_000,
      expenseDate: iso(-12),
      projectId: kestrelP.id,
    },
    'approve',
  );
  await exp(
    S,
    {
      payee: 'Sample Design Tools',
      description: 'Design and code hosting seats',
      category: 'SOFTWARE',
      amount: 185_000,
      expenseDate: iso(-6),
    },
    'approve',
    FA,
  );
  await exp(
    S,
    {
      payee: 'Sample Stationers',
      description: 'Office supplies',
      category: 'OFFICE',
      amount: 68_500,
      expenseDate: iso(-3),
    },
    'pending',
  );
  await exp(
    FA,
    {
      payee: 'Sample Computers Ltd',
      description: '3 × laptops for new engineers',
      category: 'EQUIPMENT',
      amount: 2_850_000,
      expenseDate: iso(-2),
      projectId: arewaP.id,
    },
    'pending',
  );
  await exp(
    S,
    {
      payee: 'Sample Ride Hailing',
      description: 'Client visit — Meridian site walk',
      category: 'TRAVEL',
      amount: 24_800,
      expenseDate: iso(-1),
      projectId: meridianP.id,
    },
    'draft',
  );

  // Three unmatched bank lines to try matching.
  // Three unmatched bank lines for the reconciliation demo.
  const operating = await prisma.bankAccount.findUniqueOrThrow({ where: { ledgerAccountCode: '1100' } });
  const arewaFull = await prisma.invoice.findUniqueOrThrow({ where: { id: arewaInv.id } });
  const csv = [
    'Date,Narration,Reference,Credit,Debit',
    `${iso(-3)},TRF FROM AREWA AGRO COOPERATIVE ${arewaFull.number},NIP/SAMPLE/1001,${Number(arewaFull.total).toFixed(2)},`,
    `${iso(-2)},MERIDIAN ESTATES PART PAYMENT,NIP/SAMPLE/1002,3000000.00,`,
    `${iso(-1)},SMS ALERT AND COT CHARGES,CHG/SAMPLE/1003,,5375.00`,
  ].join('\n');
  await txns.importCsv(operating.id, csv, F);

  void meridianInv;
  console.log('Demo data created through the services.');
  // Then the hardware sample data.
  await seedHardwareDemo(app, F, PR, FA);
  console.log(
    `Demo users (password ${DEMO_PASSWORD}): partner@example.com, finance@example.com, staff@example.com, sales@example.com, procurement@example.com, viewer@example.com`,
  );
  await app.close();
}

/** Fictional suppliers and price quotes on a few starter-catalogue products. */
// seedHardwareDemo: sample suppliers, prices and selling prices.
async function seedHardwareDemo(
  app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>,
  F: AuthUser,
  PR: AuthUser,
  FA: AuthUser,
) {
  // Services.
  const prisma = app.get(PrismaService);
  const suppliers = app.get(SuppliersService);
  const catalogue = app.get(CatalogueService);
  // bySku: find a starter product.
  const bySku = async (sku: string) => prisma.product.findUnique({ where: { sku } });
  const router = await bySku('NET-RTR-01');
  const sw = await bySku('NET-SWT-02');
  const laptop = await bySku('CMP-LAP-01');
  const ups = await bySku('PWR-UPS-01');
  if (!router || !sw || !laptop || !ups)
    return console.log('Hardware demo skipped: starter catalogue not loaded.');
  // cats: category ids by name.
  const cats = async (...names: string[]) =>
    (await prisma.productCategory.findMany({ where: { name: { in: names }, parentId: null } })).map(
      (c) => c.id,
    );

  // Three sample suppliers.
  const a = await suppliers.create(
    {
      name: 'Sample Networks Wholesale (sample)',
      contactPerson: 'Ada Sample',
      phone: '+234 800 000 0101',
      email: 'sales@networks.example',
      location: 'Computer Village, Ikeja, Lagos',
      paymentTerms: 'Cash before delivery',
      deliveryArrangements: 'Delivers to Abuja in 2–3 days via courier',
      reliabilityNotes: 'Usually accurate on availability.',
      categoryIds: await cats('Networking', 'Cabling & Infrastructure'),
    },
    PR,
  );
  const b = await suppliers.create(
    {
      name: 'Example Tech Distributors (sample)',
      contactPerson: 'Musa Example',
      phone: '+234 800 000 0102',
      email: 'orders@techdist.example',
      location: 'Wuse 2, Abuja',
      paymentTerms: '50% deposit, balance on delivery',
      deliveryArrangements: 'Same-day pick-up in Abuja',
      reliabilityNotes: 'Prices change weekly; confirm before ordering.',
      categoryIds: await cats('Networking', 'Computers & Laptops', 'Power & Energy'),
    },
    PR,
  );
  const c = await suppliers.create(
    {
      name: 'Demo Power & IT Supplies (sample)',
      contactPerson: 'Ngozi Demo',
      phone: '+234 800 000 0103',
      location: 'Kano',
      paymentTerms: '7 days credit for repeat orders',
      categoryIds: await cats('Power & Energy', 'Computers & Laptops'),
    },
    PR,
  );

  // ago: the date some days ago.
  const ago = (n: number) => {
    const x = today();
    x.setUTCDate(x.getUTCDate() - n);
    return x.toISOString().slice(0, 10);
  };
  // quote: link a supplier to a product and record its prices.
  const quote = async (
    supplierId: string,
    productId: string,
    rows: [number, number, string?][],
    link: Record<string, unknown> = {},
  ) => {
    const l = await suppliers.link({ supplierId, productId, ...link }, PR);
    for (const [price, daysAgo, ref] of rows)
      await suppliers.addQuote(
        l.id,
        {
          price,
          quotedOn: ago(daysAgo),
          reference: ref,
          availabilityConfirmed: daysAgo < 10 && !link.availability,
          leadTimeDays: link.leadTimeDays as number | undefined,
        },
        PR,
      );
    if (link.availability)
      await suppliers.updateLink(l.id, { availability: link.availability as 'UNAVAILABLE' }, PR);
  };
  // Price history for several suppliers, so comparison has something to show.
  // The brief's example: a router at ₦40,000 from one supplier, sold at ₦50,000.
  await quote(
    a.id,
    router.id,
    [
      [41_500, 40, 'SNW-Q-0912'],
      [40_000, 3, 'SNW-Q-1027'],
    ],
    { leadTimeDays: 3, supplierModel: 'Dual-band router (sample)' },
  );
  await quote(b.id, router.id, [[42_500, 5, 'ETD-2211']], { leadTimeDays: 1 });
  await quote(a.id, sw.id, [[118_000, 6, 'SNW-Q-1019']], { leadTimeDays: 3, minOrderQty: 2 });
  await quote(b.id, sw.id, [[124_000, 45, 'ETD-1980']], { leadTimeDays: 1 });
  await quote(b.id, laptop.id, [[685_000, 4, 'ETD-2215']], { leadTimeDays: 2 });
  await quote(c.id, laptop.id, [[662_000, 12, 'DPS-311']], { leadTimeDays: 7 });
  await quote(c.id, ups.id, [[96_000, 2, 'DPS-318']], { leadTimeDays: 5 });
  await quote(b.id, ups.id, [[101_500, 8, 'ETD-2201']], { leadTimeDays: 1, availability: 'UNAVAILABLE' });

  // Selling prices and product details.
  await catalogue.update(router.id, { sellingPrice: 50_000, priceReason: 'Launch price' }, FA);
  await catalogue.update(sw.id, { sellingPrice: 145_000, priceReason: 'Launch price' }, FA);
  await catalogue.update(laptop.id, { sellingPrice: 760_000, priceReason: 'Launch price' }, FA);
  await catalogue.update(
    router.id,
    { availability: 'AVAILABLE_FOR_QUOTATION', brand: 'Example brand', model: 'EX-AX1500 (sample)' },
    PR,
  );
  void F;
}
