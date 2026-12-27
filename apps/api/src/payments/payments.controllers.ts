import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEmail,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { config } from '../config';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { LedgerService } from '../core/ledger.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser, CurrentUser, FINANCE, MANAGEMENT, Public, Roles } from '../common/decorators';
import { fmt, r2, sum } from '../common/money';
import { parseDate } from '../common/dates';
import { linkUrl } from '../invoices/invoices.service';
import { PdfService } from '../pdf/pdf.service';
import { GatewayService } from './gateway.service';
import { collectionFromEvent } from './bachs.client';
import { PortalService } from './portal.service';

class CardDto {
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @IsOptional() @IsEmail({}, { message: 'Enter a valid email address.' }) email?: string;
}
class TransferNoticeDto {
  @IsOptional() @IsString() @MaxLength(120) payerName?: string;
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
}
class SettlementDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one transaction.' })
  @IsString({ each: true })
  transactionIds: string[];
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @IsOptional() @IsIn(['1100']) bankAccountCode?: string;
}

@Controller('public/pay')
@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class PortalController {
  constructor(
    private portal: PortalService,
    private pdf: PdfService,
  ) {}

  @Get(':token') view(@Param('token') token: string) {
    return this.portal.view(token);
  }

  @Post(':token/card')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  card(@Param('token') token: string, @Body() dto: CardDto) {
    return this.portal.card(token, dto);
  }

  @Post(':token/virtual-account')
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  va(@Param('token') token: string) {
    return this.portal.virtualAccount(token);
  }

  @Get(':token/verify')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  verify(
    @Param('token') token: string,
    @Query('reference') reference?: string,
    @Query('checkout_id') checkoutId?: string,
  ) {
    const ref = typeof reference === 'string' ? reference.split('?')[0].trim() : '';
    const chk = typeof checkoutId === 'string' ? checkoutId.trim() : '';
    if (!ref && !chk) throw new BadRequestException('A payment reference is required.');
    if (ref.length > 128 || chk.length > 128)
      throw new BadRequestException('That payment reference is not valid.');
    return this.portal.verify(token, ref ? { reference: ref } : { checkoutId: chk });
  }

  @Post(':token/transfer-notice')
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  notice(@Param('token') token: string, @Body() dto: TransferNoticeDto) {
    return this.portal.transferNotice(token, dto);
  }

  @Get(':token/receipts/:paymentId')
  async receipt(@Param('token') token: string, @Param('paymentId') paymentId: string, @Res() res: Response) {
    const p = await this.portal.receiptFor(token, paymentId);
    const buf = await this.pdf.receipt(p.id);
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${p.receiptNumber}.pdf"`,
      })
      .send(buf);
  }
}

/**
 * Check a Bachs delivery: HMAC-SHA256 over "{timestamp}.{raw body}" with the endpoint's signing secret.
 * Prefers X-Bachs-Signature-V2 (t=…,v1=…, several v1 values during a secret rotation) and falls back to
 * X-Bachs-Timestamp + X-Bachs-Signature. Stale timestamps are refused to stop replays.
 */
export function verifyBachsSignature(
  raw: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string,
  toleranceSeconds = 300,
  now = Date.now(),
): boolean {
  if (!secret || !raw) return false;
  const h = (name: string) => {
    const v = headers[name];
    return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
  };
  let ts: string | undefined;
  let sigs: string[] = [];
  const v2 = h('x-bachs-signature-v2');
  if (v2) {
    for (const part of v2.split(',')) {
      const k = part.slice(0, part.indexOf('=')).trim();
      const v = part.slice(part.indexOf('=') + 1).trim();
      if (k === 't') ts = v;
      else if (k === 'v1' && v) sigs.push(v);
    }
  } else {
    ts = h('x-bachs-timestamp');
    const v1 = h('x-bachs-signature');
    if (v1) sigs = [v1.trim()];
  }
  if (!ts || !/^\d{1,12}$/.test(ts) || sigs.length === 0) return false;
  if (Math.abs(now / 1000 - Number(ts)) > toleranceSeconds) return false;
  const expected = Buffer.from(
    createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex'),
    'utf8',
  );
  return sigs.some((s) => {
    const b = Buffer.from(s.toLowerCase(), 'utf8');
    return b.length === expected.length && timingSafeEqual(b, expected);
  });
}

interface BachsEvent {
  id: string;
  type: string;
  created_at?: string;
  data: Record<string, any>;
} // eslint-disable-line @typescript-eslint/no-explicit-any

@Controller('webhooks')
export class WebhooksController {
  private log = new Logger('Webhook');
  constructor(
    private prisma: PrismaService,
    private gateway: GatewayService,
  ) {}

  @Public()
  @Post('bachs')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async bachsHook(@Req() req: Request & { rawBody?: Buffer }) {
    const raw = req.rawBody;
    // Bachs stops retrying on a 4xx other than 408/429, which is right for a forged or stale delivery.
    if (
      !raw ||
      !verifyBachsSignature(raw, req.headers, config.bachs.webhookSecret, config.bachs.webhookTolerance)
    )
      throw new BadRequestException('Invalid signature.');

    let body: BachsEvent;
    try {
      body = JSON.parse(raw.toString('utf8')) as BachsEvent;
    } catch {
      throw new BadRequestException('The body is not valid JSON.');
    }
    if (!body?.id || !body.type) throw new BadRequestException('Not a Bachs event.');
    let eventRow;
    try {
      eventRow = await this.prisma.webhookEvent.create({
        data: {
          provider: 'bachs',
          dedupeKey: body.id,
          event: body.type,
          signatureValid: true,
          payload: body as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { duplicate: true };
      throw e;
    }
    try {
      let result: unknown = { ignored: body.type };
      const d = body.data ?? {};
      if (body.type === 'collection.succeeded' || body.type === 'collection.failed') {
        const c = collectionFromEvent(body.type, d, body.created_at);
        const final =
          body.type === 'collection.failed' &&
          ['EXPIRED', 'CANCELLED'].includes(String(d.status ?? '').toUpperCase());
        result = await this.gateway.bookCollection(c, { final });
      } else if (body.type === 'checkout.expired' && typeof d.reference === 'string') {
        result = await this.gateway.bookCollection(
          {
            ...collectionFromEvent('collection.failed', { ...d, status: 'EXPIRED' }, body.created_at),
            reason: 'The checkout expired before it was paid.',
          },
          { final: true },
        );
      }
      await this.prisma.webhookEvent.update({
        where: { id: eventRow.id },
        data: { processedAt: new Date() },
      });
      return { received: true, result };
    } catch (e) {
      // Remove the event so Bachs' retry (on our 5xx) is processed.
      await this.prisma.webhookEvent.delete({ where: { id: eventRow.id } }).catch(() => undefined);
      this.log.error(`Failed to process ${body.type} ${body.id}: ${(e as Error).message}`);
      throw e;
    }
  }
}

@Controller('settlements')
@Roles(...FINANCE)
export class SettlementsController {
  constructor(
    private prisma: PrismaService,
    private ledger: LedgerService,
    private counters: CounterService,
    private audit: AuditService,
  ) {}

  @Post()
  async settle(@Body() dto: SettlementDto, @CurrentUser() user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const txns = await tx.transaction.findMany({ where: { id: { in: dto.transactionIds } } });
      if (txns.length !== dto.transactionIds.length)
        throw new BadRequestException('Some selected transactions no longer exist. Refresh and try again.');
      for (const t of txns) {
        if (
          t.source !== 'BACHS' ||
          t.status !== 'SUCCESSFUL' ||
          t.settlementStatus !== 'Pending settlement'
        ) {
          throw new BadRequestException(`${t.ref} is not a Bachs payment awaiting settlement.`);
        }
      }
      const net = r2(sum(txns.map((t) => r2(t.amount).minus(t.fee))));
      const date = parseDate(dto.date);
      const bankCode = dto.bankAccountCode ?? '1100';
      const bank = await tx.bankAccount.findUnique({ where: { ledgerAccountCode: bankCode } });
      const ref = await this.counters.next('TXN', tx, date);
      const landing = await tx.transaction.create({
        data: {
          ref,
          direction: 'IN',
          source: 'BANK',
          status: 'SUCCESSFUL',
          amount: net,
          currency: 'NGN',
          counterparty: 'Bachs',
          narration: `Bachs settlement of ${txns.length} payment${txns.length > 1 ? 's' : ''}`,
          bankRef: dto.reference ?? null,
          channel: 'settlement',
          occurredAt: date,
          matchStatus: 'MATCHED',
          bankAccountId: bank?.id ?? null,
        },
      });
      const entry = await this.ledger.post(
        {
          date,
          memo: `Bachs settlement ${dto.reference ?? ''} (${txns.map((t) => t.ref).join(', ')})`.replace(
            '  ',
            ' ',
          ),
          source: 'SETTLEMENT',
          sourceId: landing.id,
          postedById: user.id,
          lines: [
            { account: bankCode, debit: net, description: 'Bachs payout' },
            { account: '1150', credit: net, description: 'Clear Bachs balance' },
          ],
        },
        tx,
      );
      await tx.transaction.update({ where: { id: landing.id }, data: { journalEntryId: entry.id } });
      await tx.transaction.updateMany({
        where: { id: { in: dto.transactionIds } },
        data: { settlementStatus: 'Settled', settledAt: date },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'settlement.record',
          entity: 'Transaction',
          entityId: landing.id,
          summary: `${user.name} recorded a Bachs settlement of ${fmt(net)} for ${txns.length} payment${txns.length > 1 ? 's' : ''}; posted ${entry.number}.`,
        },
        tx,
      );
      return { settlement: landing, journal: entry, net };
    });
  }
}

@Controller('payments')
@Roles(...MANAGEMENT)
export class PaymentsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list() {
    const payments = await this.prisma.payment.findMany({
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: {
        invoice: { select: { id: true, number: true } },
        client: { select: { id: true, name: true } },
      },
    });
    const links = await this.prisma.paymentLink.findMany({
      where: {
        active: true,
        expiresAt: { gte: new Date() },
        OR: [
          { invoice: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } },
          { hardwareOrder: { stage: { not: 'CANCELLED' } } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: {
        hardwareOrder: { select: { number: true, total: true, client: { select: { name: true } } } },
        invoice: {
          select: {
            id: true,
            number: true,
            total: true,
            amountPaid: true,
            creditedAmount: true,
            currency: true,
            client: { select: { name: true } },
          },
        },
      },
    });
    return { payments, links: links.map((l) => ({ ...l, url: linkUrl(l.token) })) };
  }
}
