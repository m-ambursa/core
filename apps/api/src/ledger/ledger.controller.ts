import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { AccountType, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AuditService } from '../core/audit.service';
import { LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser, CurrentUser, FINANCE, MANAGEMENT, Roles } from '../common/decorators';
import { parseDate } from '../common/dates';
import { fmt, sum } from '../common/money';

class JournalLineDto {
  @IsString() accountCode: string;
  @IsOptional() @IsNumber() @Min(0) debit?: number;
  @IsOptional() @IsNumber() @Min(0) credit?: number;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsString() clientId?: string;
}
class JournalDto {
  @IsDateString() date: string;
  @IsString() @MinLength(3, { message: 'A narration is required.' }) @MaxLength(500) memo: string;
  @IsArray()
  @ArrayMinSize(2, { message: 'A journal entry needs at least two lines.' })
  @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  lines: JournalLineDto[];
}
class AccountDto {
  @Matches(/^\d{4}$/, { message: 'Account codes have four digits.' }) code: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsIn(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']) type: AccountType;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}
class ReverseDto {
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(300) memo?: string;
}

/** Chart of accounts, journals, trial balance and monthly period locks. */
@Controller('ledger')
@Roles(...MANAGEMENT)
export class LedgerController {
  constructor(
    private ledger: LedgerService,
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Get('accounts')
  accounts(@Query('asOf') asOf?: string) {
    return this.ledger.balances(asOf ? parseDate(asOf) : undefined);
  }

  @Post('accounts')
  @Roles(...FINANCE)
  async createAccount(@Body() dto: AccountDto, @CurrentUser() u: AuthUser) {
    if (await this.prisma.account.findUnique({ where: { code: dto.code } }))
      throw new BadRequestException(`Account ${dto.code} already exists.`);
    const a = await this.prisma.account.create({ data: dto });
    await this.audit.log({
      userId: u.id,
      action: 'account.create',
      entity: 'Account',
      entityId: a.id,
      summary: `${u.name} added account ${a.code} ${a.name}.`,
    });
    return a;
  }

  @Get('accounts/:code')
  account(@Param('code') code: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.ledger.accountLedger(
      code,
      from ? parseDate(from) : undefined,
      to ? parseDate(to) : undefined,
    );
  }

  @Get('trial-balance')
  trial(@Query('asOf') asOf?: string) {
    return this.ledger.trialBalance(asOf ? parseDate(asOf) : undefined);
  }

  @Get('journals')
  journals(
    @Query('source') source?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('take') take?: string,
  ) {
    const where: Prisma.JournalEntryWhereInput = {};
    if (source) where.source = source;
    if (from || to)
      where.date = { ...(from ? { gte: parseDate(from) } : {}), ...(to ? { lte: parseDate(to) } : {}) };
    return this.prisma.journalEntry
      .findMany({
        where,
        orderBy: [{ date: 'desc' }, { number: 'desc' }],
        take: Math.min(Number(take) || 100, 500),
        include: {
          lines: { include: { account: { select: { code: true, name: true } } } },
          reversedBy: { select: { id: true, number: true } },
        },
      })
      .then((rows) => rows.map((e) => ({ ...e, total: sum(e.lines.map((l) => l.debit)) })));
  }

  @Get('journals/:id')
  async journal(@Param('id') id: string) {
    const e = await this.prisma.journalEntry.findUnique({
      where: { id },
      include: {
        lines: { include: { account: { select: { code: true, name: true, type: true } } } },
        reversalOf: { select: { id: true, number: true } },
        reversedBy: { select: { id: true, number: true } },
      },
    });
    if (!e) throw new NotFoundException('Journal entry not found.');
    const poster = e.postedById
      ? await this.prisma.user.findUnique({ where: { id: e.postedById }, select: { name: true } })
      : null;
    return {
      ...e,
      postedBy: poster?.name ?? 'System',
      totalDebit: sum(e.lines.map((l) => l.debit)),
      totalCredit: sum(e.lines.map((l) => l.credit)),
    };
  }

  @Post('journals')
  @Roles(...FINANCE)
  async createJournal(@Body() dto: JournalDto, @CurrentUser() u: AuthUser) {
    return this.prisma.run(async (tx) => {
      const entry = await this.ledger.post(
        {
          date: parseDate(dto.date),
          memo: dto.memo,
          source: 'MANUAL',
          postedById: u.id,
          lines: dto.lines.map((l) => ({
            account: l.accountCode,
            debit: l.debit ?? 0,
            credit: l.credit ?? 0,
            description: l.description,
            projectId: l.projectId,
            clientId: l.clientId,
          })),
        },
        tx,
      );
      await this.audit.log(
        {
          userId: u.id,
          action: 'journal.manual',
          entity: 'JournalEntry',
          entityId: entry.id,
          summary: `${u.name} posted manual journal ${entry.number} (${fmt(sum(entry.lines.map((l) => l.debit)))}): ${dto.memo}`,
        },
        tx,
      );
      return entry;
    });
  }

  @Post('journals/:id/reverse')
  @HttpCode(200)
  @Roles(...FINANCE)
  async reverse(@Param('id') id: string, @Body() dto: ReverseDto, @CurrentUser() u: AuthUser) {
    const e = await this.prisma.journalEntry.findUnique({ where: { id } });
    if (!e) throw new NotFoundException('Journal entry not found.');
    if (e.source !== 'MANUAL')
      throw new BadRequestException(
        `${e.number} was posted by ${e.source.toLowerCase()} activity. Correct it from its source document instead.`,
      );
    return this.prisma.run((tx) =>
      this.ledger.reverse(
        id,
        { date: dto.date ? parseDate(dto.date) : undefined, memo: dto.memo, userId: u.id, source: 'MANUAL' },
        tx,
      ),
    );
  }

  @Get('periods')
  async periods(@Query('year') year?: string) {
    const y = Number(year) || new Date().getUTCFullYear();
    const rows = await this.prisma.period.findMany({ where: { year: y } });
    const counts = await this.prisma.$queryRaw<
      { m: number; n: bigint }[]
    >`SELECT EXTRACT(MONTH FROM "date")::int AS m, COUNT(*) AS n FROM "JournalEntry" WHERE EXTRACT(YEAR FROM "date") = ${y} GROUP BY 1`;
    return Array.from({ length: 12 }, (_, i) => {
      const p = rows.find((r) => r.month === i + 1);
      return {
        year: y,
        month: i + 1,
        status: p?.status ?? 'OPEN',
        lockedAt: p?.lockedAt ?? null,
        entries: Number(counts.find((c) => c.m === i + 1)?.n ?? 0),
      };
    });
  }

  @Post('periods/:y/:m/:action')
  @HttpCode(200)
  @Roles('FOUNDER')
  async lock(
    @Param('y', ParseIntPipe) y: number,
    @Param('m', ParseIntPipe) m: number,
    @Param('action') action: string,
    @CurrentUser() u: AuthUser,
  ) {
    if (!['lock', 'unlock'].includes(action)) throw new NotFoundException();
    if (m < 1 || m > 12) throw new BadRequestException('Month must be between 1 and 12.');
    const status = action === 'lock' ? 'LOCKED' : 'OPEN';
    const p = await this.prisma.period.upsert({
      where: { year_month: { year: y, month: m } },
      create: {
        year: y,
        month: m,
        status,
        lockedAt: status === 'LOCKED' ? new Date() : null,
        lockedById: status === 'LOCKED' ? u.id : null,
      },
      update: {
        status,
        lockedAt: status === 'LOCKED' ? new Date() : null,
        lockedById: status === 'LOCKED' ? u.id : null,
      },
    });
    await this.audit.log({
      userId: u.id,
      action: `period.${action}`,
      entity: 'Period',
      entityId: p.id,
      summary: `${u.name} ${action}ed ${y}-${String(m).padStart(2, '0')}.`,
    });
    return p;
  }
}
