import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config';

// Type of a database transaction.
export type Tx = Prisma.TransactionClient;

@Injectable()
// The database client, shared by the whole API.
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    // Connect using the configured database address.
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  /** Run fn in one interactive transaction, or reuse the caller's. */
  run<T>(fn: (tx: Tx) => Promise<T>, tx?: Tx): Promise<T> {
    // Already in a transaction: just join it.
    if (tx) return fn(tx);
    // Otherwise start one, allowing 30 seconds to run and 10 to get a connection.
    return this.$transaction(fn, { timeout: 30_000, maxWait: 10_000 });
  }

  // On shutdown...
  async onModuleDestroy() {
    // ...close the connection.
    await this.$disconnect();
  }
}
