import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountType, Currency, Prisma } from '@prisma/client';
import { D, Dec, fmt, r2, sum, ZERO } from '../common/money';
import { isoDate, startOfDay } from '../common/dates';
import { AuditService } from './audit.service';
import { CounterService } from './counter.service';
import { PrismaService, Tx } from './prisma.service';

export interface PostLine {
  account: string;
  debit?: Prisma.Decimal | number | string;
  credit?: Prisma.Decimal | number | string;
  currency?: Currency;
  fxRate?: Prisma.Decimal | number | string;
  amountFx?: Prisma.Decimal | number | string;
  clientId?: string | null;
  projectId?: string | null;
  description?: string | null;
}

export interface PostInput {
  date: Date;
  memo: string;
  source: string;
  sourceId?: string | null;
  postedById?: string | null;
  reversalOfId?: string | null;
  lines: PostLine[];
}

/** Accounts whose natural balance is a debit. */
export function isDebitNature(type: AccountType) {
  return type === 'ASSET' || type === 'EXPENSE';
}

export const CASH_ACCOUNTS = ['1100', '1110', '1120', '1130'];
export const CASH_AND_CLEARING = ['1100', '1110', '1120', '1130', '1150', '1160'];

@Injectable()
export class LedgerService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
  ) {}

  /** The single posting engine. Validates, numbers and writes one balanced NGN entry. */
  async post(input: PostInput, tx: Tx) {
    const date = startOfDay(input.date);
    const lines = input.lines
      .map((l) => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) }))
      .filter((l) => !(l.debit.isZero() && l.credit.isZero()));

    if (lines.length < 2) throw new BadRequestException('A journal entry needs at least two lines.');
    for (const l of lines) {
      if (l.debit.isNegative() || l.credit.isNegative())
        throw new BadRequestException('Journal amounts cannot be negative.');
      if (!l.debit.isZero() && !l.credit.isZero())
        throw new BadRequestException(
          `Line for account ${l.account} has both a debit and a credit. Use one or the other.`,
        );
    }
    const dr = sum(lines.map((l) => l.debit));
    const cr = sum(lines.map((l) => l.credit));
    if (!dr.equals(cr)) {
      throw new BadRequestException(`The entry does not balance: debits ${fmt(dr)}, credits ${fmt(cr)}.`);
    }
    if (!input.memo?.trim()) throw new BadRequestException('A narration is required.');

    const period = await tx.period.findUnique({
      where: { year_month: { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 } },
    });
    if (period?.status === 'LOCKED') {
      throw new BadRequestException(
        `The period ${date.toISOString().slice(0, 7)} is locked. Ask the Founder to unlock it or post in an open period.`,
      );
    }

    const codes = [...new Set(lines.map((l) => l.account))];
    const accounts = await tx.account.findMany({ where: { code: { in: codes } } });
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    for (const c of codes) {
      const a = byCode.get(c);
      if (!a) throw new BadRequestException(`Account ${c} does not exist.`);
      if (!a.active) throw new BadRequestException(`Account ${c} ${a.name} is inactive.`);
    }

    const number = await this.counters.next('JE', tx, date);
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
            const ngn = l.debit.isZero() ? l.credit : l.debit;
            const rate = D(l.fxRate ?? 1);
            return {
              accountId: byCode.get(l.account)!.id,
              debit: l.debit,
              credit: l.credit,
              currency: l.currency ?? 'NGN',
              fxRate: rate,
              amountFx:
                l.amountFx !== undefined
                  ? r2(l.amountFx)
                  : l.currency && l.currency !== 'NGN'
                    ? r2(ngn.dividedBy(rate))
                    : ngn,
              clientId: l.clientId ?? null,
              projectId: l.projectId ?? null,
              description: l.description ?? null,
            };
          }),
        },
      },
      include: { lines: { include: { account: true } } },
    });
    return entry;
  }

  /** Reverse an entry: same lines with debit and credit swapped, linked to the original. */
  async reverse(
    entryId: string,
    opts: { date?: Date; memo?: string; userId?: string | null; source?: string },
    tx: Tx,
  ) {
    const orig = await tx.journalEntry.findUnique({
      where: { id: entryId },
      include: { lines: { include: { account: true } }, reversedBy: true },
    });
    if (!orig) throw new NotFoundException('Journal entry not found.');
    if (orig.reversedBy)
      throw new BadRequestException(`${orig.number} has already been reversed by ${orig.reversedBy.number}.`);
    if (orig.reversalOfId)
      throw new BadRequestException(`${orig.number} is itself a reversal and cannot be reversed.`);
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
    return entry;
  }

  /** Balances per account as of a date (inclusive), signed to each account's natural side. */
  async balances(asOf?: Date, from?: Date) {
    const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (asOf) where.push(Prisma.sql`e."date" <= ${asOf}`);
    if (from) where.push(Prisma.sql`e."date" >= ${from}`);
    const rows = await this.prisma.$queryRaw<{ accountId: string; dr: Prisma.Decimal; cr: Prisma.Decimal }[]>`
      SELECT l."accountId", COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr
      FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId"
      WHERE ${Prisma.join(where, ' AND ')}
      GROUP BY l."accountId"`;
    const accounts = await this.prisma.account.findMany({ orderBy: { code: 'asc' } });
    const map = new Map(rows.map((r) => [r.accountId, r]));
    return accounts.map((a) => {
      const r = map.get(a.id);
      const dr = D(r?.dr);
      const cr = D(r?.cr);
      const balance = isDebitNature(a.type) ? dr.minus(cr) : cr.minus(dr);
      return { ...a, debit: dr, credit: cr, balance };
    });
  }

  async balanceOf(codes: string[], asOf?: Date): Promise<Dec> {
    const all = await this.balances(asOf);
    return sum(all.filter((a) => codes.includes(a.code)).map((a) => a.balance));
  }

  async trialBalance(asOf?: Date) {
    const bal = await this.balances(asOf);
    const rows = bal
      .filter((a) => !a.debit.isZero() || !a.credit.isZero())
      .map((a) => {
        const net = a.debit.minus(a.credit);
        return {
          code: a.code,
          name: a.name,
          type: a.type,
          debit: net.isPositive() ? net : ZERO,
          credit: net.isNegative() ? net.abs() : ZERO,
        };
      });
    const totalDebit = sum(rows.map((r) => r.debit));
    const totalCredit = sum(rows.map((r) => r.credit));
    return {
      asOf: isoDate(asOf ?? new Date()),
      rows,
      totalDebit,
      totalCredit,
      balanced: totalDebit.equals(totalCredit),
    };
  }

  async accountLedger(code: string, from?: Date, to?: Date) {
    const account = await this.prisma.account.findUnique({ where: { code } });
    if (!account) throw new NotFoundException(`Account ${code} does not exist.`);
    const debitNature = isDebitNature(account.type);
    const sign = (dr: Dec, cr: Dec) => (debitNature ? dr.minus(cr) : cr.minus(dr));
    let opening = ZERO;
    if (from) {
      const agg = await this.prisma.journalLine.aggregate({
        where: { accountId: account.id, entry: { date: { lt: from } } },
        _sum: { debit: true, credit: true },
      });
      opening = sign(D(agg._sum.debit), D(agg._sum.credit));
    }
    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId: account.id,
        entry: { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
      },
      include: { entry: true },
      orderBy: [{ entry: { date: 'asc' } }, { entry: { number: 'asc' } }],
    });
    let running = opening;
    const rows = lines.map((l) => {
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
