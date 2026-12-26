import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config';

export type Tx = Prisma.TransactionClient;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  /** Run fn in one interactive transaction, or reuse the caller's. */
  run<T>(fn: (tx: Tx) => Promise<T>, tx?: Tx): Promise<T> {
    if (tx) return fn(tx);
    return this.$transaction(fn, { timeout: 30_000, maxWait: 10_000 });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
