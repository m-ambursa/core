import { BadRequestException, Injectable } from '@nestjs/common';
import { Currency } from '@prisma/client';
import { D, Dec } from '../common/money';
import { PrismaService, Tx } from './prisma.service';

@Injectable()
export class FxService {
  constructor(private prisma: PrismaService) {}

  /** Latest rate on or before the date (₦ per unit). NGN is always 1. */
  async rate(currency: Currency, date: Date, tx?: Tx): Promise<Dec> {
    if (currency === 'NGN') return D(1);
    const row = await (tx ?? this.prisma).fxRate.findFirst({
      where: { currency, date: { lte: date } },
      orderBy: { date: 'desc' },
    });
    if (!row) {
      throw new BadRequestException(
        `There is no ${currency} exchange rate on or before ${date.toISOString().slice(0, 10)}. Add one in Settings → Currencies.`,
      );
    }
    return D(row.rate);
  }

  list() {
    return this.prisma.fxRate.findMany({ orderBy: [{ date: 'desc' }, { currency: 'asc' }], take: 100 });
  }

  latest() {
    return Promise.all(
      (['USD', 'GBP', 'EUR'] as Currency[]).map((c) =>
        this.prisma.fxRate.findFirst({ where: { currency: c }, orderBy: { date: 'desc' } }),
      ),
    ).then((r) => r.filter(Boolean));
  }
}
