import { Injectable } from '@nestjs/common';
import { PrismaService, Tx } from './prisma.service';

type Kind = 'INV' | 'QT' | 'RCT' | 'JE' | 'EXP' | 'TXN' | 'CL' | 'PRJ' | 'HW' | 'SUP' | 'ENQ' | 'HQ' | 'HO' | 'PF' | 'CN' | 'RF';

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

  private key(kind: Kind, year: number) {
    return SPEC[kind].yearly ? `${kind}-${year}` : kind;
  }

  private format(kind: Kind, year: number, value: number) {
    const n = String(value).padStart(SPEC[kind].pad, '0');
    return SPEC[kind].yearly ? `${kind}-${year}-${n}` : `${kind}-${n}`;
  }

  /** Increment inside the caller's transaction so a rollback releases the number. */
  async next(kind: Kind, tx: Tx, date: Date = new Date()): Promise<string> {
    const year = new Date(date).getUTCFullYear();
    const key = this.key(kind, year);
    await tx.$executeRaw`INSERT INTO "Counter" ("key", "value") VALUES (${key}, 0) ON CONFLICT ("key") DO NOTHING`;
    const row = await tx.counter.update({ where: { key }, data: { value: { increment: 1 } } });
    return this.format(kind, year, row.value);
  }

  async preview(): Promise<Record<Kind, string>> {
    const year = new Date().getUTCFullYear();
    const out = {} as Record<Kind, string>;
    for (const kind of Object.keys(SPEC) as Kind[]) {
      const row = await this.prisma.counter.findUnique({ where: { key: this.key(kind, year) } });
      out[kind] = this.format(kind, year, (row?.value ?? 0) + 1);
    }
    return out;
  }
}
