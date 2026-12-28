import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, Tx } from './prisma.service';

// What one audit entry records.
export interface AuditInput {
  // Who did it, if a person.
  userId?: string | null;
  // A short code for the action.
  action: string;
  // The kind of record affected.
  entity: string;
  // Which record.
  entityId?: string | null;
  // Plain-English description.
  summary: string;
  // Extra detail.
  data?: unknown;
  // Network address it came from.
  ip?: string | null;
}

/** Writes one plain-English line to the audit log for every change. */
@Injectable()
export class AuditService {
  // Uses the database.
  constructor(private prisma: PrismaService) {}

  // log: write one entry.
  log(input: AuditInput, tx?: Tx) {
    // Use the caller's transaction if given, so both succeed or fail together.
    const db = tx ?? this.prisma;
    // Insert the row.
    return db.auditLog.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        summary: input.summary,
        data: (input.data ?? undefined) as Prisma.InputJsonValue | undefined,
        ip: input.ip ?? null,
      },
    });
  }

  // list: recent entries, optionally for one record.
  async list(entity?: string, entityId?: string, take = 200) {
    // Read them...
    const rows = await this.prisma.auditLog.findMany({
      // ...filtered by record kind and id if given...
      where: { ...(entity ? { entity } : {}), ...(entityId ? { entityId } : {}) },
      // ...newest first.
      orderBy: { createdAt: 'desc' },
      take,
    });
    // The distinct people mentioned.
    const userIds = [...new Set(rows.map((r) => r.userId).filter(Boolean))] as string[];
    // Load their names.
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    // Map id to name.
    const names = new Map(users.map((u) => [u.id, u.name]));
    // Add a readable name to each entry.
    return rows.map((r) => ({
      ...r,
      userName: r.userId ? (names.get(r.userId) ?? 'Unknown user') : 'System',
    }));
  }
}
