import { BadRequestException, Injectable } from '@nestjs/common';
import { Currency } from '@prisma/client';
import { D, Dec } from '../common/money';
import { PrismaService, Tx } from './prisma.service';

@Injectable()
export class FxService {
  // Uses the database.
  constructor(private prisma: PrismaService) {}

  /** Latest rate on or before the date (₦ per unit). NGN is always 1. */
  async rate(currency: Currency, date: Date, tx?: Tx): Promise<Dec> {
    // Naira needs no conversion.
    if (currency === 'NGN') return D(1);
    // Find the newest rate on or before the date.
    const row = await (tx ?? this.prisma).fxRate.findFirst({
      where: { currency, date: { lte: date } },
      orderBy: { date: 'desc' },
    });
    // Without a rate we cannot convert, so stop and say how to fix it.
    if (!row) {
      throw new BadRequestException(
        `There is no ${currency} exchange rate on or before ${date.toISOString().slice(0, 10)}. Add one in Settings → Currencies.`,
      );
    }
    // Return the rate.
    return D(row.rate);
  }

  // list: the last 100 rates, newest first.
  list() {
    return this.prisma.fxRate.findMany({ orderBy: [{ date: 'desc' }, { currency: 'asc' }], take: 100 });
  }

  // latest: the newest rate for each foreign currency.
  latest() {
    return Promise.all(
      // Ask for each currency at once.
      (['USD', 'GBP', 'EUR'] as Currency[]).map((c) =>
        this.prisma.fxRate.findFirst({ where: { currency: c }, orderBy: { date: 'desc' } }),
      ),
      // Drop currencies with no rate.
    ).then((r) => r.filter(Boolean));
  }
}
