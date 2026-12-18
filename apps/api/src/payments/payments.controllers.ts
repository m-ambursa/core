import { BadRequestException, Body, Controller, Get, HttpCode, Logger, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ArrayMinSize, IsArray, IsDateString, IsEmail, IsIn, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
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
import { PaystackCharge, PaystackClient } from './paystack.client';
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
  @IsArray() @ArrayMinSize(1, { message: 'Select at least one transaction.' }) @IsString({ each: true }) transactionIds: string[];
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @IsOptional() @IsIn(['1100']) bankAccountCode?: string;
}

@Controller('public/pay')
@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class PortalController {
  constructor(private portal: PortalService, private pdf: PdfService) {}

  @Get(':token') view(@Param('token') token: string) { return this.portal.view(token); }

  @Post(':token/card') @HttpCode(200) @Throttle({ default: { limit: 6, ttl: 60_000 } })
  card(@Param('token') token: string, @Body() dto: CardDto) { return this.portal.card(token, dto); }

  @Post(':token/virtual-account') @HttpCode(200) @Throttle({ default: { limit: 4, ttl: 60_000 } })
  va(@Param('token') token: string) { return this.portal.virtualAccount(token); }

  @Get(':token/verify') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  verify(@Param('token') token: string, @Query('reference') reference: string) {
    if (!reference) throw new BadRequestException('A payment reference is required.');
    return this.portal.verify(token, reference);
  }

  @Post(':token/transfer-notice') @HttpCode(200) @Throttle({ default: { limit: 4, ttl: 60_000 } })
  notice(@Param('token') token: string, @Body() dto: TransferNoticeDto) { return this.portal.transferNotice(token, dto); }

  @Get(':token/receipts/:paymentId')
  async receipt(@Param('token') token: string, @Param('paymentId') paymentId: string, @Res() res: Response) {
    const p = await this.portal.receiptFor(token, paymentId);
    const buf = await this.pdf.receipt(p.id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${p.receiptNumber}.pdf"` }).send(buf);
  }
}

@Controller('webhooks')
export class WebhooksController {
  private log = new Logger('Webhook');
  constructor(private prisma: PrismaService, private gateway: GatewayService, private paystack: PaystackClient) {}

  @Public()
  @Post('paystack')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async paystackHook(@Req() req: Request & { rawBody?: Buffer }) {
    const raw = req.rawBody;
    const sig = req.headers['x-paystack-signature'];
    if (!raw || typeof sig !== 'string' || !config.paystack.secretKey) throw new UnauthorizedException('Invalid signature.');
    const expected = createHmac('sha512', config.paystack.secretKey).update(raw).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Invalid signature.');

    const body = JSON.parse(raw.toString('utf8')) as { event: string; data: PaystackCharge };
    const dedupeKey = `${body.event}:${body.data?.reference ?? body.data?.id ?? 'unknown'}`;
    let eventRow;
    try {
      eventRow = await this.prisma.webhookEvent.create({ data: { provider: 'paystack', dedupeKey, event: body.event, signatureValid: true, payload: body as unknown as Prisma.InputJsonValue } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { duplicate: true };
      throw e;
    }
    try {
      let result: unknown = { ignored: body.event };
      if (body.event === 'charge.success' || body.event === 'charge.failed') {
        const charge = body.event === 'charge.success' && config.paystack.verifyWebhooks ? await this.paystack.verify(body.data.reference) : body.data;
        if (body.event === 'charge.failed') charge.status = 'failed';
        result = await this.gateway.bookPaystackCharge(charge);
      }
      await this.prisma.webhookEvent.update({ where: { id: eventRow.id }, data: { processedAt: new Date() } });
      return { received: true, result };
    } catch (e) {
      // Remove the event so Paystack's retry is processed.
      await this.prisma.webhookEvent.delete({ where: { id: eventRow.id } }).catch(() => undefined);
      this.log.error(`Failed to process ${dedupeKey}: ${(e as Error).message}`);
      throw e;
    }
  }
}

@Controller('settlements')
@Roles(...FINANCE)
export class SettlementsController {
  constructor(private prisma: PrismaService, private ledger: LedgerService, private counters: CounterService, private audit: AuditService) {}

  @Post()
  async settle(@Body() dto: SettlementDto, @CurrentUser() user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const txns = await tx.transaction.findMany({ where: { id: { in: dto.transactionIds } } });
      if (txns.length !== dto.transactionIds.length) throw new BadRequestException('Some selected transactions no longer exist. Refresh and try again.');
      for (const t of txns) {
        if (t.source !== 'PAYSTACK' || t.status !== 'SUCCESSFUL' || t.settlementStatus !== 'Pending settlement') {
          throw new BadRequestException(`${t.ref} is not a Paystack payment awaiting settlement.`);
        }
      }
      const net = r2(sum(txns.map((t) => r2(t.amount).minus(t.fee))));
      const date = parseDate(dto.date);
      const bankCode = dto.bankAccountCode ?? '1100';
      const bank = await tx.bankAccount.findUnique({ where: { ledgerAccountCode: bankCode } });
      const ref = await this.counters.next('TXN', tx, date);
      const landing = await tx.transaction.create({
        data: { ref, direction: 'IN', source: 'BANK', status: 'SUCCESSFUL', amount: net, currency: 'NGN', counterparty: 'Paystack', narration: `Paystack settlement of ${txns.length} payment${txns.length > 1 ? 's' : ''}`, bankRef: dto.reference ?? null, channel: 'settlement', occurredAt: date, matchStatus: 'MATCHED', bankAccountId: bank?.id ?? null },
      });
      const entry = await this.ledger.post({
        date, memo: `Paystack settlement ${dto.reference ?? ''} (${txns.map((t) => t.ref).join(', ')})`.replace('  ', ' '), source: 'SETTLEMENT', sourceId: landing.id, postedById: user.id,
        lines: [{ account: bankCode, debit: net, description: 'Paystack settlement' }, { account: '1150', credit: net, description: 'Clear Paystack balance' }],
      }, tx);
      await tx.transaction.update({ where: { id: landing.id }, data: { journalEntryId: entry.id } });
      await tx.transaction.updateMany({ where: { id: { in: dto.transactionIds } }, data: { settlementStatus: 'Settled', settledAt: date } });
      await this.audit.log({ userId: user.id, action: 'settlement.record', entity: 'Transaction', entityId: landing.id, summary: `${user.name} recorded a Paystack settlement of ${fmt(net)} for ${txns.length} payment${txns.length > 1 ? 's' : ''}; posted ${entry.number}.` }, tx);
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
      orderBy: { createdAt: 'desc' }, take: 300,
      include: { invoice: { select: { id: true, number: true } }, client: { select: { id: true, name: true } } },
    });
    const links = await this.prisma.paymentLink.findMany({
      where: { active: true, expiresAt: { gte: new Date() }, invoice: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } },
      orderBy: { createdAt: 'desc' },
      include: { invoice: { select: { id: true, number: true, total: true, amountPaid: true, currency: true, client: { select: { name: true } } } } },
    });
    return { payments, links: links.map((l) => ({ ...l, url: linkUrl(l.token) })) };
  }
}
