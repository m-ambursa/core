/* eslint-disable no-console */
import 'reflect-metadata';
import 'dotenv/config';
import { AccountType, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcryptjs';

// Database connection.
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL ?? 'postgresql://nexcove:nexcove@localhost:5432/nexcove',
  }),
});

// The chart of accounts: code, name, type, and whether it is a control account.
const ACCOUNTS: [string, string, AccountType, boolean?][] = [
  ['1100', 'Operating account', 'ASSET'],
  ['1110', 'Payroll account', 'ASSET'],
  ['1120', 'USD domiciliary', 'ASSET'],
  ['1130', 'GBP domiciliary', 'ASSET'],
  ['1150', 'Bachs clearing', 'ASSET'],
  ['1160', 'Flutterwave clearing', 'ASSET'],
  ['1170', 'Hardware procurement in progress', 'ASSET'],
  ['1190', 'Unreconciled receipts (suspense)', 'ASSET'],
  ['1200', 'Accounts receivable (control)', 'ASSET', true],
  ['1250', 'WHT receivable', 'ASSET'],
  ['1500', 'Equipment', 'ASSET'],
  ['1510', 'Accumulated depreciation', 'ASSET'],
  ['2100', 'Accounts payable (control)', 'LIABILITY', true],
  ['2200', 'Customer deposits: hardware', 'LIABILITY'],
  ['2310', 'VAT payable', 'LIABILITY'],
  ['2320', 'WHT payable', 'LIABILITY'],
  ['2400', 'Accrued payroll and PAYE', 'LIABILITY'],
  ['3000', 'Owner’s equity', 'EQUITY'],
  ['3100', 'Retained earnings', 'EQUITY'],
  ['4010', 'Revenue: software', 'INCOME'],
  ['4020', 'Revenue: cloud & managed', 'INCOME'],
  ['4030', 'Revenue: consulting', 'INCOME'],
  ['4100', 'Revenue: hardware sales', 'INCOME'],
  ['4190', 'Hardware sales discounts', 'INCOME'],
  ['4900', 'FX gain/loss', 'INCOME'],
  ['5050', 'Cost of hardware sold', 'EXPENSE'],
  ['5060', 'Hardware delivery costs', 'EXPENSE'],
  ['5100', 'Contractor costs', 'EXPENSE'],
  ['5200', 'Salaries and wages', 'EXPENSE'],
  ['5300', 'Cloud infrastructure', 'EXPENSE'],
  ['5310', 'Software subscriptions', 'EXPENSE'],
  ['5400', 'Office', 'EXPENSE'],
  ['5410', 'Utilities', 'EXPENSE'],
  ['5500', 'Marketing', 'EXPENSE'],
  ['5600', 'Travel', 'EXPENSE'],
  ['5700', 'Equipment (expensed)', 'EXPENSE'],
  ['5800', 'Professional services', 'EXPENSE'],
  ['5900', 'Gateway and bank charges', 'EXPENSE'],
  ['5990', 'Miscellaneous operational', 'EXPENSE'],
];

// base: create what every installation needs.
async function base() {
  // Accounts, updated if they already exist.
  for (const [code, name, type, isControl] of ACCOUNTS) {
    await prisma.account.upsert({
      where: { code },
      create: { code, name, type, isControl: !!isControl, system: true },
      update: { name, type, isControl: !!isControl, system: true },
    });
  }
  // Bank accounts, with placeholders for the bank names.
  const banks: [string, string, string, 'NGN' | 'USD' | 'GBP', string][] = [
    ['Operating account', '[BANK NAME]', '0000', 'NGN', '1100'],
    ['Payroll account', '[BANK NAME]', '0001', 'NGN', '1110'],
    ['USD domiciliary', '[BANK NAME]', '0002', 'USD', '1120'],
    ['GBP domiciliary', '[BANK NAME]', '0003', 'GBP', '1130'],
  ];
  // Add only the missing ones.
  for (const [name, bankName, last4, currency, code] of banks) {
    await prisma.bankAccount.upsert({
      where: { ledgerAccountCode: code },
      create: { name, bankName, accountNumberLast4: last4, currency, ledgerAccountCode: code },
      update: {},
    });
  }
  // Placeholder rates — replace with official rates before going live.
  // Date of the starting rates.
  const rateDate = new Date(Date.UTC(2026, 0, 1));
  // Starting exchange rates.
  for (const [currency, rate] of [
    ['USD', 1535],
    ['GBP', 1930],
    ['EUR', 1612.4],
  ] as const) {
    await prisma.fxRate.upsert({
      where: { currency_date: { currency, date: rateDate } },
      create: { currency, rate, date: rateDate, source: 'seed placeholder' },
      update: {},
    });
  }
  // The first Founder account.
  const email = (process.env.SEED_FOUNDER_EMAIL ?? 'founder@example.com').toLowerCase();
  const password = process.env.SEED_FOUNDER_PASSWORD;
  // The password must come from the environment.
  if (!password || password.length < 10)
    throw new Error('Set SEED_FOUNDER_PASSWORD (at least 10 characters) in apps/api/.env.');
  const existing = await prisma.user.findUnique({ where: { email } });
  // Create the Founder once; never overwrite.
  if (!existing) {
    await prisma.user.create({
      data: { email, name: 'Studio Founder', role: 'FOUNDER', passwordHash: await bcrypt.hash(password, 12) },
    });
    console.log(`Founder account created: ${email}`);
  }
  console.log('Chart of accounts, bank accounts, FX rates and Founder are in place.');
}

// demo: add sample data, when asked.
async function demo() {
  // On by default everywhere except production.
  const want =
    (process.env.SEED_DEMO ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true';
  if (!want) return console.log('Demo data skipped (SEED_DEMO is not true).');
  if ((await prisma.client.count()) > 0) return console.log('Demo data skipped: clients already exist.');
  // Demo data goes through the real services, so every figure is backed by balanced journals.
  const { seedDemo } = await import('./seed-demo');
  await seedDemo();
}

// hardware: load the starter catalogue, unless switched off.
async function hardware() {
  if (process.env.SEED_HW_CATALOGUE === 'false')
    return console.log('Hardware catalogue skipped (SEED_HW_CATALOGUE=false).');
  const { seedHardwareCatalogue } = await import('./seed-hardware');
  await seedHardwareCatalogue();
}

// Run the three steps in order.
base()
  .then(hardware)
  .then(demo)
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
