import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, Prisma, Transaction } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { LedgerService, PostLine } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser } from '../common/decorators';
import { parseCsv } from '../common/csv';
import { balanceOf, OPEN_STATUSES } from '../common/invoice-utils';
import { D, Dec, fmt, r2, sum, ZERO } from '../common/money';
import { parseDate, startOfDay, today } from '../common/dates';
import { BANK_FOR_CURRENCY, InvoicesService } from '../invoices/invoices.service';
import { methodFor } from '../payments/gateway.service';

export interface MatchInput {
  allocations?: { invoiceId: string; amount: number }[];
  adjustment?: { type: 'WHT' | 'BANK_CHARGE'; amount: number };
  expenseId?: string;
}

const CHARGE_RE = /charge|fee|commission|sms|cot|stamp duty|maintenance|vat on/i;

/** Bank and gateway lines: import them, then match each to an invoice, an expense or an account. */
@Injectable()
export class TransactionsService {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private counters: CounterService,
    private audit: AuditService,
    private fx: FxService,
    private invoices: InvoicesService,
  ) {}

  async list(q: {
    direction?: string;
    source?: string;
    match?: string;
    from?: string;
    to?: string;
    search?: string;
    view?: string;
  }) {
    const where: Prisma.TransactionWhereInput = {};
    if (q.direction === 'IN' || q.direction === 'OUT') where.direction = q.direction;
    if (q.source && ['BACHS', 'FLUTTERWAVE', 'BANK', 'MANUAL'].includes(q.source))
      where.source = q.source as Transaction['source'];
    if (q.match && ['UNMATCHED', 'MATCHED', 'EXCLUDED'].includes(q.match))
      where.matchStatus = q.match as Transaction['matchStatus'];
    if (q.from || q.to)
      where.occurredAt = {
        ...(q.from ? { gte: parseDate(q.from) } : {}),
        ...(q.to ? { lt: new Date(parseDate(q.to).getTime() + 86_400_000) } : {}),
      };
    if (q.search)
      where.OR = ['ref', 'counterparty', 'narration', 'providerRef', 'bankRef'].map((f) => ({
        [f]: { contains: q.search, mode: 'insensitive' },
      }));
    if (q.view === 'settlement') {
      where.source = 'BACHS';
      where.settlementStatus = 'Pending settlement';
    }
    if (q.view === 'refunds')
      where.OR = [{ status: 'REVERSED' }, { narration: { contains: 'refund', mode: 'insensitive' } }];
    const rows = await this.prisma.transaction.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { ref: 'desc' }],
      take: 500,
      include: { bankAccount: { select: { name: true, ledgerAccountCode: true } } },
    });
    const payments = await this.prisma.payment.findMany({
      where: { transactionId: { in: rows.map((r) => r.id) }, status: 'SUCCESSFUL' },
      select: { transactionId: true, invoice: { select: { id: true, number: true } } },
    });
    const byTxn = new Map<string, { id: string; number: string }[]>();
    for (const p of payments)
      if (p.invoice) byTxn.set(p.transactionId!, [...(byTxn.get(p.transactionId!) ?? []), p.invoice]);
    return rows.map(({ raw, ...t }) => ({
      ...t,
      signedAmount: t.direction === 'IN' ? t.amount : D(t.amount).negated(),
      amountNgn: r2(D(t.amount).times(t.fxRate)),
      invoices: byTxn.get(t.id) ?? [],
      inSuspense: t.source === 'BACHS' && t.matchStatus === 'UNMATCHED',
    }));
  }

  async summary() {
    const monthStart = new Date(Date.UTC(today().getUTCFullYear(), today().getUTCMonth(), 1));
    const month = await this.prisma.transaction.findMany({
      where: { occurredAt: { gte: monthStart }, status: 'SUCCESSFUL' },
    });
    const ngn = (t: Transaction) => r2(D(t.amount).times(t.fxRate));
    const unmatched = await this.prisma.transaction.findMany({ where: { matchStatus: 'UNMATCHED' } });
    const awaiting = await this.prisma.transaction.findMany({
      where: { source: 'BACHS', settlementStatus: 'Pending settlement' },
    });
    return {
      inflowsMonth: sum(month.filter((t) => t.direction === 'IN' && t.channel !== 'settlement').map(ngn)),
      outflowsMonth: sum(month.filter((t) => t.direction === 'OUT').map(ngn)),
      feesMonth: sum(month.map((t) => t.fee)),
      unmatchedCount: unmatched.length,
      unmatchedNet: sum(unmatched.map((t) => (t.direction === 'IN' ? ngn(t) : ngn(t).negated()))),
      awaitingSettlementCount: awaiting.length,
      awaitingSettlementNet: sum(awaiting.map((t) => D(t.amount).minus(t.fee))),
    };
  }

  async bankAccounts() {
    const accounts = await this.prisma.bankAccount.findMany({ orderBy: { ledgerAccountCode: 'asc' } });
    const bal = await this.ledger.balances();
    return accounts.map((a) => ({
      ...a,
      balance: bal.find((b) => b.code === a.ledgerAccountCode)?.balance ?? ZERO,
    }));
  }

  // ---------- reconciliation ----------

  private tokens(s: string) {
    return s
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter(
        (w) =>
          w.length > 3 &&
          ![
            'limited',
            'ltd',
            'nigeria',
            'transfer',
            'payment',
            'partners',
            'services',
            'from',
            'with',
          ].includes(w),
      );
  }

  async suggestions(only?: string[]) {
    const lines = await this.prisma.transaction.findMany({
      where: { matchStatus: 'UNMATCHED', ...(only ? { id: { in: only } } : {}) },
      orderBy: { occurredAt: 'asc' },
    });
    const invoices = await this.prisma.invoice.findMany({
      where: { status: { in: OPEN_STATUSES } },
      include: { client: { select: { id: true, name: true } } },
    });
    const expenses = await this.prisma.expense.findMany({ where: { status: 'APPROVED' } });
    const out: Record<string, unknown[]> = {};
    for (const t of lines) {
      const text = `${t.counterparty ?? ''} ${t.narration ?? ''} ${t.bankRef ?? ''}`;
      const words = new Set(this.tokens(text));
      const raw = (t.raw ?? {}) as Record<string, unknown>;
      const list: {
        kind: string;
        score: number;
        confidence: string;
        reason: string;
        invoiceId?: string;
        invoiceNumber?: string;
        clientName?: string;
        balance?: Dec;
        amount: Dec;
        accountCode?: string;
        expenseId?: string;
        expenseNumber?: string;
      }[] = [];
      if (t.direction === 'IN') {
        for (const inv of invoices) {
          if (inv.currency !== t.currency) continue;
          const bal = balanceOf(inv);
          let score = 0;
          const why: string[] = [];
          if (text.toUpperCase().includes(inv.number)) {
            score += 45;
            why.push('invoice number in narration');
          }
          const nameHits = this.tokens(inv.client.name).filter((w) => words.has(w)).length;
          if (nameHits || raw.clientHint === inv.clientId || raw.invoiceHint === inv.id) {
            score += 30;
            why.push('client name matches');
          }
          if (bal.equals(t.amount)) {
            score += 40;
            why.push('amount equals balance');
          } else if (D(t.amount).lessThan(bal) && score > 0) {
            score += 15;
            why.push('part payment of the balance');
          } else if (D(t.amount).greaterThan(bal)) score -= 30;
          if (score <= 20) continue;
          list.push({
            kind: 'INVOICE',
            score: Math.min(score, 99),
            confidence: score >= 70 ? 'high' : score >= 45 ? 'medium' : 'low',
            reason: why.join(', '),
            invoiceId: inv.id,
            invoiceNumber: inv.number,
            clientName: inv.client.name,
            balance: bal,
            amount: D(t.amount).lessThan(bal) ? D(t.amount) : bal,
          });
        }
      } else {
        if (CHARGE_RE.test(text))
          list.push({
            kind: 'ACCOUNT',
            score: 85,
            confidence: 'high',
            reason: 'narration looks like a bank charge',
            accountCode: '5900',
            amount: D(t.amount),
          });
        for (const e of expenses) {
          if (!D(e.amount).equals(t.amount) || e.currency !== t.currency) continue;
          const hit = this.tokens(e.payee).some((w) => words.has(w));
          list.push({
            kind: 'EXPENSE',
            score: hit ? 90 : 60,
            confidence: hit ? 'high' : 'medium',
            reason: hit ? 'amount and payee match an approved expense' : 'amount matches an approved expense',
            expenseId: e.id,
            expenseNumber: e.number,
            amount: D(e.amount),
          });
        }
      }
      out[t.id] = list.sort((a, b) => b.score - a.score).slice(0, 5);
    }
    return out;
  }

  async reconciliation(bankAccountId?: string) {
    const bank = bankAccountId
      ? await this.prisma.bankAccount.findUnique({ where: { id: bankAccountId } })
      : await this.prisma.bankAccount.findFirst({ where: { ledgerAccountCode: '1100' } });
    const code = bank?.ledgerAccountCode ?? '1100';
    const ledgerBalance = await this.ledger.balanceOf([code]);
    const lines = await this.prisma.transaction.findMany({
      where: {
        matchStatus: 'UNMATCHED',
        OR: [{ bankAccountId: bank?.id ?? '__none__' }, { source: 'BACHS' }],
      },
      orderBy: { occurredAt: 'asc' },
    });
    const bankLines = lines.filter((l) => l.source !== 'BACHS');
    const unmatchedNet = sum(
      bankLines.map((t) => (t.direction === 'IN' ? D(t.amount) : D(t.amount).negated())),
    );
    const matched = await this.prisma.transaction.count({
      where: { matchStatus: 'MATCHED', bankAccountId: bank?.id ?? '__none__' },
    });
    const sugg = await this.suggestions(lines.map((l) => l.id));
    return {
      bankAccount: bank,
      ledgerBalance,
      unmatchedNet,
      expectedStatementBalance: r2(ledgerBalance.plus(unmatchedNet)),
      matchedCount: matched,
      unmatchedCount: lines.length,
      lines: lines.map(({ raw, ...t }) => ({
        ...t,
        inSuspense: t.source === 'BACHS',
        suggestions: sugg[t.id] ?? [],
      })),
    };
  }

  private bankCodeFor(t: Transaction & { bankAccount?: { ledgerAccountCode: string } | null }) {
    if (t.source === 'BACHS' || t.source === 'FLUTTERWAVE') return '1190'; // already booked to suspense
    return t.bankAccount?.ledgerAccountCode ?? BANK_FOR_CURRENCY[t.currency];
  }

  async match(id: string, input: MatchInput, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const t = await tx.transaction.findUnique({ where: { id }, include: { bankAccount: true } });
      if (!t) throw new NotFoundException('Transaction not found.');
      if (t.matchStatus !== 'UNMATCHED')
        throw new BadRequestException(`${t.ref} is already ${t.matchStatus.toLowerCase()}.`);
      const debitCode = this.bankCodeFor(t);
      const rate = D(t.fxRate);

      if (input.expenseId) {
        if (t.direction !== 'OUT')
          throw new BadRequestException('Only money going out can be matched to an expense.');
        const e = await tx.expense.findUnique({ where: { id: input.expenseId } });
        if (!e || e.status !== 'APPROVED')
          throw new BadRequestException('Choose an approved, unpaid expense.');
        if (!D(e.amount).equals(t.amount))
          throw new BadRequestException(
            `${e.number} is ${fmt(e.amount, e.currency)}; this line is ${fmt(t.amount, t.currency)}.`,
          );
        const ngn = r2(D(e.amount).times(e.fxRate));
        const entry = await this.ledger.post(
          {
            date: t.occurredAt,
            memo: `Payment of ${e.number} to ${e.payee}`,
            source: 'EXPENSE_PAYMENT',
            sourceId: e.id,
            postedById: user.id,
            lines: [
              { account: '2100', debit: ngn, projectId: e.projectId },
              { account: debitCode, credit: ngn },
            ],
          },
          tx,
        );
        await tx.expense.update({
          where: { id: e.id },
          data: { status: 'PAID', paidAt: t.occurredAt, paymentJournalId: entry.id, paidFrom: debitCode },
        });
        await tx.transaction.update({
          where: { id },
          data: { matchStatus: 'MATCHED', expenseId: e.id, journalEntryId: entry.id },
        });
        await this.audit.log(
          {
            userId: user.id,
            action: 'recon.match',
            entity: 'Transaction',
            entityId: id,
            summary: `${user.name} matched ${t.ref} to expense ${e.number}.`,
          },
          tx,
        );
        return { ok: true, journal: entry };
      }

      const allocations = (input.allocations ?? []).map((a) => ({
        invoiceId: a.invoiceId,
        amount: r2(a.amount),
      }));
      if (!allocations.length) throw new BadRequestException('Choose at least one invoice to match.');
      if (t.direction !== 'IN')
        throw new BadRequestException('Only money coming in can be matched to invoices.');
      if (new Set(allocations.map((a) => a.invoiceId)).size !== allocations.length)
        throw new BadRequestException('Each invoice can appear only once.');
      const adj =
        input.adjustment && input.adjustment.amount > 0
          ? { type: input.adjustment.type, amount: r2(input.adjustment.amount) }
          : null;
      if (adj && debitCode === '1190')
        throw new BadRequestException(
          'Deductions apply to bank lines only. Gateway fees are already booked.',
        );
      const allocTotal = sum(allocations.map((a) => a.amount));
      const expected = r2(D(t.amount).plus(adj?.amount ?? 0));
      if (!allocTotal.equals(expected)) {
        throw new BadRequestException(
          `Allocations total ${fmt(allocTotal, t.currency)} but the line is ${fmt(t.amount, t.currency)}${adj ? ` plus ${fmt(adj.amount, t.currency)} ${adj.type === 'WHT' ? 'WHT' : 'bank charge'}` : ''} = ${fmt(expected, t.currency)}.`,
        );
      }

      const cashNgn = r2(D(t.amount).times(rate));
      const adjNgn = adj ? r2(adj.amount.times(rate)) : ZERO;
      const debits: PostLine[] = [
        {
          account: debitCode,
          debit: cashNgn,
          currency: t.currency,
          fxRate: rate,
          amountFx: t.amount,
          description: t.narration ?? t.ref,
        },
      ];
      if (adj)
        debits.push({
          account: adj.type === 'WHT' ? '1250' : '5900',
          debit: adjNgn,
          currency: t.currency,
          fxRate: rate,
          amountFx: adj.amount,
          description: adj.type === 'WHT' ? 'Withholding tax deducted by client' : 'Bank charge deducted',
        });
      const totalDebitNgn = cashNgn.plus(adjNgn);

      const credits: PostLine[] = [];
      const applied: {
        inv: Awaited<ReturnType<InvoicesService['applyToInvoice']>>['before'];
        amount: Dec;
      }[] = [];
      let debitLeft = totalDebitNgn;
      for (let i = 0; i < allocations.length; i++) {
        const a = allocations[i];
        const res = await this.invoices.applyToInvoice(tx, a.invoiceId, a.amount, t.currency as Currency);
        const share = i === allocations.length - 1 ? debitLeft : r2(a.amount.times(rate));
        debitLeft = debitLeft.minus(share);
        credits.push(
          ...this.invoices.receivableCredits(res.before, a.amount, res.relief, [
            { account: debitCode, debit: share },
          ]),
        );
        applied.push({ inv: res.before, amount: a.amount });
      }
      const client = applied[0].inv.clientId;
      debits.forEach((d) => (d.clientId = client));
      const entry = await this.ledger.post(
        {
          date: t.occurredAt,
          memo: `${t.ref} matched to ${applied.map((a) => a.inv.number).join(', ')}`,
          source: 'PAYMENT',
          sourceId: t.id,
          postedById: user.id,
          lines: [...debits, ...credits],
        },
        tx,
      );
      const receipts = [];
      for (const a of applied) {
        receipts.push(
          await this.invoices.createPayment(tx, {
            invoice: a.inv,
            amount: a.amount,
            rate,
            method: t.source === 'BACHS' ? methodFor(t.channel) : 'BANK_TRANSFER',
            provider: t.source === 'BACHS' ? 'bachs' : 'bank',
            providerRef: null,
            fee: ZERO,
            paidAt: t.occurredAt,
            journalEntryId: entry.id,
            transactionId: t.id,
            metadata: {
              reference: t.bankRef ?? t.providerRef ?? t.ref,
              reconciledBy: user.name,
              ...(adj ? { adjustment: { type: adj.type, amount: adj.amount.toString() } } : {}),
            },
          }),
        );
        await this.audit.log(
          {
            userId: user.id,
            action: 'invoice.payment',
            entity: 'Invoice',
            entityId: a.inv.id,
            summary: `${user.name} matched bank line ${t.ref} for ${fmt(a.amount, t.currency)} to ${a.inv.number}.`,
          },
          tx,
        );
      }
      await tx.transaction.update({
        where: { id },
        data: { matchStatus: 'MATCHED', journalEntryId: entry.id },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'recon.match',
          entity: 'Transaction',
          entityId: id,
          summary: `${user.name} matched ${t.ref} (${fmt(t.amount, t.currency)}) to ${applied.map((a) => a.inv.number).join(', ')}.`,
        },
        tx,
      );
      return { ok: true, journal: entry, receipts };
    });
  }

  async postToAccount(id: string, accountCode: string, memo: string, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const t = await tx.transaction.findUnique({ where: { id }, include: { bankAccount: true } });
      if (!t) throw new NotFoundException('Transaction not found.');
      if (t.matchStatus !== 'UNMATCHED')
        throw new BadRequestException(`${t.ref} is already ${t.matchStatus.toLowerCase()}.`);
      const bankCode = this.bankCodeFor(t);
      if (accountCode === bankCode)
        throw new BadRequestException('Choose an account other than the bank account itself.');
      const ngn = r2(D(t.amount).times(t.fxRate));
      const fx = { currency: t.currency, fxRate: t.fxRate, amountFx: t.amount };
      const lines: PostLine[] =
        t.direction === 'IN'
          ? [
              { account: bankCode, debit: ngn, ...fx },
              { account: accountCode, credit: ngn, ...fx, description: memo },
            ]
          : [
              { account: accountCode, debit: ngn, ...fx, description: memo },
              { account: bankCode, credit: ngn, ...fx },
            ];
      const entry = await this.ledger.post(
        {
          date: t.occurredAt,
          memo: `${t.ref}: ${memo}`,
          source: 'BANK',
          sourceId: t.id,
          postedById: user.id,
          lines,
        },
        tx,
      );
      await tx.transaction.update({
        where: { id },
        data: { matchStatus: 'MATCHED', journalEntryId: entry.id },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'recon.post',
          entity: 'Transaction',
          entityId: id,
          summary: `${user.name} posted ${t.ref} (${fmt(t.amount, t.currency)}) to account ${accountCode}: ${memo}`,
        },
        tx,
      );
      return { ok: true, journal: entry };
    });
  }

  async exclude(id: string, reason: string, user: AuthUser) {
    const t = await this.prisma.transaction.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Transaction not found.');
    if (t.matchStatus !== 'UNMATCHED')
      throw new BadRequestException(`${t.ref} is already ${t.matchStatus.toLowerCase()}.`);
    if (t.journalEntryId)
      throw new BadRequestException(
        `${t.ref} is already booked to suspense. Match it or post it to an account instead.`,
      );
    await this.prisma.transaction.update({
      where: { id },
      data: { matchStatus: 'EXCLUDED', raw: { ...((t.raw as object) ?? {}), excludedReason: reason } },
    });
    await this.audit.log({
      userId: user.id,
      action: 'recon.exclude',
      entity: 'Transaction',
      entityId: id,
      summary: `${user.name} excluded ${t.ref} from reconciliation: ${reason}`,
    });
    return { ok: true };
  }

  async importCsv(bankAccountId: string, csv: string, user: AuthUser) {
    const bank = await this.prisma.bankAccount.findUnique({ where: { id: bankAccountId } });
    if (!bank) throw new BadRequestException('Choose a bank account.');
    const rows = parseCsv(csv);
    if (rows.length < 2)
      throw new BadRequestException(
        'The file has no transactions. Include a header row and at least one line.',
      );
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const find = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.includes(n)));
    const iDate = find('date', 'value date', 'posted');
    const iDesc = find('narration', 'description', 'details', 'remarks', 'particulars');
    const iAmount = header.findIndex((h) => h === 'amount');
    const iCredit = find('credit', 'money in', 'deposit');
    const iDebit = find('debit', 'money out', 'withdrawal');
    const iRef = find('reference', 'ref', 'transaction id');
    const iParty = find('counterparty', 'payer', 'beneficiary', 'name');
    if (iDate < 0 || iDesc < 0 || (iAmount < 0 && iCredit < 0 && iDebit < 0)) {
      throw new BadRequestException(
        'Columns not recognised. The header needs Date, Narration (or Description) and either Amount or Credit/Debit.',
      );
    }
    const money = (s?: string) =>
      s && s.trim() ? D(s.replace(/[₦,\s]/g, '').replace(/^\((.*)\)$/, '-$1')) : ZERO;
    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      try {
        const date = startOfDay(new Date(row[iDate]));
        if (Number.isNaN(date.getTime())) throw new Error(`unreadable date “${row[iDate]}”`);
        let amount = iAmount >= 0 ? money(row[iAmount]) : money(row[iCredit]).minus(money(row[iDebit]));
        if (amount.isZero()) {
          skipped++;
          continue;
        }
        const direction = amount.isNegative() ? 'OUT' : 'IN';
        amount = r2(amount.abs());
        const bankRef = iRef >= 0 ? row[iRef]?.trim() || null : null;
        const dup = await this.prisma.transaction.findFirst({
          where: {
            bankAccountId: bank.id,
            occurredAt: date,
            amount,
            direction,
            ...(bankRef ? { bankRef } : { narration: row[iDesc]?.trim() }),
          },
        });
        if (dup) {
          skipped++;
          continue;
        }
        const rate = await this.fx.rate(bank.currency, date);
        await this.prisma.run(async (tx) => {
          const ref = await this.counters.next('TXN', tx, date);
          await tx.transaction.create({
            data: {
              ref,
              direction,
              source: 'BANK',
              status: 'SUCCESSFUL',
              amount,
              currency: bank.currency,
              fxRate: rate,
              counterparty: iParty >= 0 ? row[iParty]?.trim() || null : null,
              narration: row[iDesc]?.trim() || null,
              bankRef,
              channel: 'bank',
              occurredAt: date,
              matchStatus: 'UNMATCHED',
              bankAccountId: bank.id,
              raw: { row },
            },
          });
        });
        imported++;
      } catch (e) {
        errors.push(`Row ${r + 1}: ${(e as Error).message}`);
      }
    }
    await this.audit.log({
      userId: user.id,
      action: 'bank.import',
      entity: 'BankAccount',
      entityId: bank.id,
      summary: `${user.name} imported ${imported} line${imported === 1 ? '' : 's'} into ${bank.name} (${skipped} skipped${errors.length ? `, ${errors.length} with errors` : ''}).`,
    });
    return { imported, skipped, errors };
  }
}
