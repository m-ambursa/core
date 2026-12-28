import { Injectable } from '@nestjs/common';
import { PrismaService, Tx } from './prisma.service';

// Every kind of numbered record.
type Kind =
  | 'INV'
  | 'QT'
  | 'RCT'
  | 'JE'
  | 'EXP'
  | 'TXN'
  | 'CL'
  | 'PRJ'
  | 'HW'
  | 'SUP'
  | 'ENQ'
  | 'HQ'
  | 'HO'
  | 'PF'
  | 'CN'
  | 'RF';

// For each kind: how many digits, and whether numbering restarts each year.
const SPEC: Record<Kind, { pad: number; yearly: boolean }> = {
  INV: { pad: 4, yearly: true },
  QT: { pad: 3, yearly: true },
  RCT: { pad: 4, yearly: true },
  JE: { pad: 4, yearly: true },
  EXP: { pad: 4, yearly: false },
  TXN: { pad: 6, yearly: false },
  CL: { pad: 4, yearly: false },
  PRJ: { pad: 4, yearly: false },
  HW: { pad: 5, yearly: false },
  SUP: { pad: 3, yearly: false },
  ENQ: { pad: 4, yearly: true },
  HQ: { pad: 3, yearly: true },
  HO: { pad: 4, yearly: true },
  PF: { pad: 4, yearly: true },
  CN: { pad: 4, yearly: true },
  RF: { pad: 4, yearly: true },
};

@Injectable()
export class CounterService {
  constructor(private prisma: PrismaService) {}

  // key: the name of the counter row.
  private key(kind: Kind, year: number) {
    // Yearly kinds get one row per year.
    return SPEC[kind].yearly ? `${kind}-${year}` : kind;
  }

  // format: build the reference, such as INV-2026-0001.
  private format(kind: Kind, year: number, value: number) {
    // Pad the number with leading zeros.
    const n = String(value).padStart(SPEC[kind].pad, '0');
    // Include the year for yearly kinds.
    return SPEC[kind].yearly ? `${kind}-${year}-${n}` : `${kind}-${n}`;
  }

  /** Increment inside the caller's transaction so a rollback releases the number. */
  // next: take the next number.
  async next(kind: Kind, tx: Tx, date: Date = new Date()): Promise<string> {
    // Year of the record's date.
    const year = new Date(date).getUTCFullYear();
    // Which counter to use.
    const key = this.key(kind, year);
    // Create the counter at zero if it does not exist yet.
    await tx.$executeRaw`INSERT INTO "Counter" ("key", "value") VALUES (${key}, 0) ON CONFLICT ("key") DO NOTHING`;
    // Add one; the row stays locked until the transaction ends.
    const row = await tx.counter.update({ where: { key }, data: { value: { increment: 1 } } });
    // Return the formatted reference.
    return this.format(kind, year, row.value);
  }

  // preview: show what the next numbers would be, without taking them.
  async preview(): Promise<Record<Kind, string>> {
    // This year.
    const year = new Date().getUTCFullYear();
    // Result being built.
    const out = {} as Record<Kind, string>;
    // Go through every kind.
    for (const kind of Object.keys(SPEC) as Kind[]) {
      // Read its counter.
      const row = await this.prisma.counter.findUnique({ where: { key: this.key(kind, year) } });
      // The next number would be one higher.
      out[kind] = this.format(kind, year, (row?.value ?? 0) + 1);
    }
    // Return them all.
    return out;
  }
}
