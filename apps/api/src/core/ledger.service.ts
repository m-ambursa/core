import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountType, Currency, Prisma } from '@prisma/client';
import { D, Dec, fmt, r2, sum, ZERO } from '../common/money';
import { isoDate, startOfDay } from '../common/dates';
import { AuditService } from './audit.service';
import { CounterService } from './counter.service';
import { PrismaService, Tx } from './prisma.service';

// One side of a journal entry.
export interface PostLine {
  // Account code.
  account: string;
  // Money in on the debit side.
  debit?: Prisma.Decimal | number | string;
  // Money on the credit side.
  credit?: Prisma.Decimal | number | string;
  // Original currency.
  currency?: Currency;
  // Rate used to reach naira.
  fxRate?: Prisma.Decimal | number | string;
  // Amount in the original currency.
  amountFx?: Prisma.Decimal | number | string;
  // Client it relates to.
  clientId?: string | null;
  // Project it relates to.
  projectId?: string | null;
  // Note on the line.
  description?: string | null;
}

// A journal entry to be posted.
export interface PostInput {
  // Accounting date.
  date: Date;
  // What happened.
  memo: string;
  // Which part of the system posted it.
  source: string;
  // The record it came from.
  sourceId?: string | null;
  // Who posted it.
  postedById?: string | null;
  // The entry it cancels, if any.
  reversalOfId?: string | null;
  // Its lines.
  lines: PostLine[];
}

/** Accounts whose natural balance is a debit. */
// isDebitNature: does this kind of account grow with debits?
export function isDebitNature(type: AccountType) {
  // Assets and expenses do.
  return type === 'ASSET' || type === 'EXPENSE';
}

// The cash and bank accounts.
export const CASH_ACCOUNTS = ['1100', '1110', '1120', '1130'];
// Cash plus money still with payment providers.
export const CASH_AND_CLEARING = ['1100', '1110', '1120', '1130', '1150', '1160'];

@Injectable()
export class LedgerService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
  ) {}

  /** The single posting engine. Validates, numbers and writes one balanced NGN entry. */
  // post: check an entry and save it.
  async post(input: PostInput, tx: Tx) {
    // Ignore the time of day.
    const date = startOfDay(input.date);
    // Round every amount...
    const lines = input.lines
      .map((l) => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) }))
      // ...and drop empty lines.
      .filter((l) => !(l.debit.isZero() && l.credit.isZero()));

    // Double entry needs two sides.
    if (lines.length < 2) throw new BadRequestException('A journal entry needs at least two lines.');
    // Check each line.
    for (const l of lines) {
      // No negative amounts.
      if (l.debit.isNegative() || l.credit.isNegative())
        throw new BadRequestException('Journal amounts cannot be negative.');
      // A line is a debit or a credit, never both.
      if (!l.debit.isZero() && !l.credit.isZero())
        throw new BadRequestException(
          `Line for account ${l.account} has both a debit and a credit. Use one or the other.`,
        );
    }
    // Total debits.
    const dr = sum(lines.map((l) => l.debit));
    // Total credits.
    const cr = sum(lines.map((l) => l.credit));
    // They must be equal.
    if (!dr.equals(cr)) {
      throw new BadRequestException(`The entry does not balance: debits ${fmt(dr)}, credits ${fmt(cr)}.`);
    }
    // Every entry needs an explanation.
    if (!input.memo?.trim()) throw new BadRequestException('A narration is required.');

    // Find the month the entry falls in.
    const period = await tx.period.findUnique({
      where: { year_month: { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 } },
    });
    // A locked month cannot be changed.
    if (period?.status === 'LOCKED') {
      throw new BadRequestException(
        `The period ${date.toISOString().slice(0, 7)} is locked. Ask the Founder to unlock it or post in an open period.`,
      );
    }

    // The distinct account codes used.
    const codes = [...new Set(lines.map((l) => l.account))];
    // Load those accounts.
    const accounts = await tx.account.findMany({ where: { code: { in: codes } } });
    // Map code to account.
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    // Each account...
    for (const c of codes) {
      const a = byCode.get(c);
      // ...must exist...
      if (!a) throw new BadRequestException(`Account ${c} does not exist.`);
      // ...and be active.
      if (!a.active) throw new BadRequestException(`Account ${c} ${a.name} is inactive.`);
    }

    // Take the next journal number.
    const number = await this.counters.next('JE', tx, date);
    // Save the entry and its lines together.
    const entry = await tx.journalEntry.create({
      data: {
        number,
        date,
        memo: input.memo.trim(),
        source: input.source,
        sourceId: input.sourceId ?? null,
        reversalOfId: input.reversalOfId ?? null,
        postedById: input.postedById ?? null,
        lines: {
          create: lines.map((l) => {
            // The line's naira amount, whichever side it is on.
            const ngn = l.debit.isZero() ? l.credit : l.debit;
            // Exchange rate, 1 for naira.
            const rate = D(l.fxRate ?? 1);
            // The row to insert.
            return {
              accountId: byCode.get(l.account)!.id,
              debit: l.debit,
              credit: l.credit,
              currency: l.currency ?? 'NGN',
              fxRate: rate,
              // Foreign amount: use the one given...
              amountFx:
                l.amountFx !== undefined
                  ? r2(l.amountFx)
                  : // ...or divide naira by the rate...
                    l.currency && l.currency !== 'NGN'
                    ? r2(ngn.dividedBy(rate))
                    : // ...or, for naira, the same amount.
                      ngn,
              clientId: l.clientId ?? null,
              projectId: l.projectId ?? null,
              description: l.description ?? null,
            };
          }),
        },
      },
      include: { lines: { include: { account: true } } },
    });
    // Return the saved entry.
    return entry;
  }

  /** Reverse an entry: same lines with debit and credit swapped, linked to the original. */
  // reverse: cancel an entry by posting its mirror image.
  async reverse(
    entryId: string,
    opts: { date?: Date; memo?: string; userId?: string | null; source?: string },
    tx: Tx,
  ) {
    // Load the original with its lines.
    const orig = await tx.journalEntry.findUnique({
      where: { id: entryId },
      include: { lines: { include: { account: true } }, reversedBy: true },
    });
    // It must exist.
    if (!orig) throw new NotFoundException('Journal entry not found.');
    // It cannot be reversed twice.
    if (orig.reversedBy)
      throw new BadRequestException(`${orig.number} has already been reversed by ${orig.reversedBy.number}.`);
    // A reversal cannot itself be reversed.
    if (orig.reversalOfId)
      throw new BadRequestException(`${orig.number} is itself a reversal and cannot be reversed.`);
    // Post the new entry.
    const entry = await this.post(
      {
        date: opts.date ?? new Date(),
        memo: opts.memo ?? `Reversal of ${orig.number}: ${orig.memo}`,
        source: opts.source ?? 'REVERSAL',
        sourceId: orig.sourceId,
        reversalOfId: orig.id,
        postedById: opts.userId ?? null,
        lines: orig.lines.map((l) => ({
          account: l.account.code,
          // Debit and credit swap places.
          debit: l.credit,
          credit: l.debit,
          currency: l.currency,
          fxRate: l.fxRate,
          amountFx: l.amountFx,
          clientId: l.clientId,
          projectId: l.projectId,
          description: l.description,
        })),
      },
      tx,
    );
    // Record the reversal in the audit log.
    await this.audit.log(
      {
        userId: opts.userId,
        action: 'journal.reverse',
        entity: 'JournalEntry',
        entityId: orig.id,
        summary: `Reversed ${orig.number} with ${entry.number}.`,
      },
      tx,
    );
    // Return the new entry.
    return entry;
  }

  /** Balances per account as of a date (inclusive), signed to each account's natural side. */
  // balances: totals for every account.
  async balances(asOf?: Date, from?: Date) {
    // Conditions for the query; starts as "everything".
    const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
    // Up to a date, if given.
    if (asOf) where.push(Prisma.sql`e."date" <= ${asOf}`);
    // From a date, if given.
    if (from) where.push(Prisma.sql`e."date" >= ${from}`);
    // Add up debits and credits per account in the database.
    const rows = await this.prisma.$queryRaw<{ accountId: string; dr: Prisma.Decimal; cr: Prisma.Decimal }[]>`
      SELECT l."accountId", COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId"
      WHERE ${Prisma.join(where, ' AND ')}
      GROUP BY l."accountId"`;
    // Load all accounts in code order.
    const accounts = await this.prisma.account.findMany({ orderBy: { code: 'asc' } });
    // Map account id to its totals.
    const map = new Map(rows.map((r) => [r.accountId, r]));
    // Combine them.
    return accounts.map((a) => {
      const r = map.get(a.id);
      // Total debits, zero if none.
      const dr = D(r?.dr);
      // Total credits, zero if none.
      const cr = D(r?.cr);
      // Sign the balance to the account's normal side.
      const balance = isDebitNature(a.type) ? dr.minus(cr) : cr.minus(dr);
      return { ...a, debit: dr, credit: cr, balance };
    });
  }

  // balanceOf: the combined balance of some accounts.
  async balanceOf(codes: string[], asOf?: Date): Promise<Dec> {
    // Get all balances.
    const all = await this.balances(asOf);
    // Add the ones asked for.
    return sum(all.filter((a) => codes.includes(a.code)).map((a) => a.balance));
  }

  // trialBalance: the check that the books agree.
  async trialBalance(asOf?: Date) {
    // Get balances.
    const bal = await this.balances(asOf);
    const rows = bal
      // Keep accounts that have activity.
      .filter((a) => !a.debit.isZero() || !a.credit.isZero())
      .map((a) => {
        // Net position of the account.
        const net = a.debit.minus(a.credit);
        return {
          code: a.code,
          name: a.name,
          type: a.type,
          // A net debit goes in the debit column.
          debit: net.isPositive() ? net : ZERO,
          // A net credit goes in the credit column.
          credit: net.isNegative() ? net.abs() : ZERO,
        };
      });
    // Total the debit column.
    const totalDebit = sum(rows.map((r) => r.debit));
    // Total the credit column.
    const totalCredit = sum(rows.map((r) => r.credit));
    return {
      asOf: isoDate(asOf ?? new Date()),
      rows,
      totalDebit,
      totalCredit,
      // The books balance when the two totals match.
      balanced: totalDebit.equals(totalCredit),
    };
  }

  // accountLedger: the history of one account.
  async accountLedger(code: string, from?: Date, to?: Date) {
    // Find the account.
    const account = await this.prisma.account.findUnique({ where: { code } });
    // It must exist.
    if (!account) throw new NotFoundException(`Account ${code} does not exist.`);
    // Which side it grows on.
    const debitNature = isDebitNature(account.type);
    // Turns a debit/credit pair into a signed amount.
    const sign = (dr: Dec, cr: Dec) => (debitNature ? dr.minus(cr) : cr.minus(dr));
    // Balance before the period.
    let opening = ZERO;
    // If a start date was given...
    if (from) {
      // ...total everything before it.
      const agg = await this.prisma.journalLine.aggregate({
        where: { accountId: account.id, entry: { date: { lt: from } } },
        _sum: { debit: true, credit: true },
      });
      opening = sign(D(agg._sum.debit), D(agg._sum.credit));
    }
    // Load the lines in the period, oldest first.
    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId: account.id,
        entry: { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
      },
      include: { entry: true },
      orderBy: [{ entry: { date: 'asc' } }, { entry: { number: 'asc' } }],
    });
    // Running balance.
    let running = opening;
    // Build each row.
    const rows = lines.map((l) => {
      // Update the running balance.
      running = running.plus(sign(D(l.debit), D(l.credit)));
      return {
        id: l.id,
        entryId: l.entryId,
        number: l.entry.number,
        date: l.entry.date,
        memo: l.entry.memo,
        source: l.entry.source,
        description: l.description,
        debit: l.debit,
        credit: l.credit,
        currency: l.currency,
        amountFx: l.amountFx,
        fxRate: l.fxRate,
        balance: running,
      };
    });
    // Return the account, balances, rows and totals.
    return {
      account,
      opening,
      closing: running,
      rows,
      totalDebit: sum(lines.map((l) => l.debit)),
      totalCredit: sum(lines.map((l) => l.credit)),
    };
  }
}
