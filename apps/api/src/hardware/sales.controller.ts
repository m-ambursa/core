import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { ClientDto } from '../clients/clients.dto';
import { ClientsService } from '../clients/clients.service';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser, CurrentUser, HW_COSTS, HW_VIEW, Roles } from '../common/decorators';
import { toCsv } from '../common/csv';
import { DocKind, DocumentsService, emailReady } from './documents.service';
import { ALL_REPORTS, HardwareReportsService, SALES_REPORTS } from './hw-reports.service';
import { openapi } from './openapi';
import { OrdersService } from './orders.service';
import { SalesService } from './sales.service';
import {
  ApiClientDto,
  CreditNoteDto,
  DeliveryDto,
  EmailDocDto,
  EnquiryDto,
  EnquiryUpdateDto,
  OrderLinkDto,
  OrderUpdateDto,
  PaySupplierDto,
  ProcurementDto,
  QuoteDto,
  QuoteStatusDto,
  ReasonDto,
  RefundDto,
  RefundPaidDto,
  TransferDto,
  VerifyDto,
} from './sales.dto';

/** Who may write enquiries, quotations and orders. */
const SELL: Role[] = ['FOUNDER', 'SALES'];
/** Who may record what was bought and delivered. */
const BUY: Role[] = ['FOUNDER', 'PROCUREMENT'];
/** Who may verify money, credit and refund. */
const COLLECT: Role[] = ['FOUNDER', 'FINANCE_ADMIN'];
/** Who may send a client a link or a document. */
const LINKS: Role[] = ['FOUNDER', 'FINANCE_ADMIN', 'SALES', 'PROCUREMENT'];
/** Profit and supplier reports are for management; Sales get the sales ones. */
const REPORTS: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN', 'SALES'];
const DOC_KINDS: DocKind[] = ['quotation', 'proforma', 'invoice', 'credit-note', 'refund-note', 'receipt'];

type ListQ = { status?: string; stage?: string; search?: string; clientId?: string };

function sendPdf(res: Response, name: string, buffer: Buffer) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}

@Controller('hardware')
export class HardwareSalesController {
  constructor(
    private sales: SalesService,
    private orders: OrdersService,
    private reports: HardwareReportsService,
    private documents: DocumentsService,
    private prisma: PrismaService,
    private audit: AuditService,
    private clientRecords: ClientsService,
  ) {}

  /** Clients to choose from, for roles that cannot open the studio's client screens. */
  @Get('clients')
  @Roles(...HW_VIEW)
  clients() {
    return this.prisma.client.findMany({
      where: { archived: false },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, kind: true, email: true, phone: true, vatApplicable: true },
    });
  }

  /** A new customer, without opening the studio's client screens. The same field rules apply. */
  @Post('clients')
  @Roles(...SELL)
  async addClient(@Body() dto: ClientDto, @CurrentUser() u: AuthUser) {
    if (!dto.name) throw new BadRequestException('Enter the customer name.');
    const { archived: _a, currency: _c, paymentTermsDays: _p, vatApplicable: _v, ...safe } = dto;
    const c = await this.clientRecords.create(safe as ClientDto, u);
    return { id: c.id, name: c.name };
  }

  // ---------- enquiries ----------
  @Get('enquiries')
  @Roles(...HW_VIEW)
  enquiries(@Query() q: ListQ) {
    return this.sales.enquiries(q);
  }

  @Post('enquiries')
  @Roles(...SELL)
  createEnquiry(@Body() dto: EnquiryDto, @CurrentUser() u: AuthUser) {
    return this.sales.createEnquiry(dto, 'staff', u);
  }

  @Patch('enquiries/:id')
  @Roles(...SELL)
  updateEnquiry(@Param('id') id: string, @Body() dto: EnquiryUpdateDto, @CurrentUser() u: AuthUser) {
    return this.sales.updateEnquiry(id, dto, u);
  }

  // ---------- quotations ----------
  @Get('quotes')
  @Roles(...HW_VIEW)
  quotes(@Query() q: ListQ) {
    return this.sales.quotes(q);
  }

  @Get('quotes/:id')
  @Roles(...HW_VIEW)
  quote(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.sales.quote(id, u);
  }

  @Post('quotes')
  @Roles(...SELL)
  createQuote(@Body() dto: QuoteDto, @CurrentUser() u: AuthUser) {
    return this.sales.saveQuote(null, dto, u);
  }

  @Patch('quotes/:id')
  @Roles(...SELL)
  updateQuote(@Param('id') id: string, @Body() dto: QuoteDto, @CurrentUser() u: AuthUser) {
    return this.sales.saveQuote(id, dto, u);
  }

  @Post('quotes/:id/status')
  @Roles(...SELL)
  @HttpCode(200)
  quoteStatus(@Param('id') id: string, @Body() dto: QuoteStatusDto, @CurrentUser() u: AuthUser) {
    return this.sales.setQuoteStatus(id, dto.status, u);
  }

  @Post('quotes/:id/convert')
  @Roles(...SELL)
  convert(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.sales.convert(id, u);
  }

  // ---------- orders ----------
  @Get('orders')
  @Roles(...HW_VIEW)
  list(@Query() q: ListQ, @CurrentUser() u: AuthUser) {
    return this.orders.list(q, u);
  }

  @Get('orders/:id')
  @Roles(...HW_VIEW)
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.orders.get(id, u);
  }

  @Patch('orders/:id')
  @Roles(...SELL)
  update(@Param('id') id: string, @Body() dto: OrderUpdateDto, @CurrentUser() u: AuthUser) {
    return this.orders.update(id, dto, u);
  }

  @Post('orders/:id/cancel')
  @Roles('FOUNDER')
  cancel(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser) {
    return this.orders.cancel(id, dto.reason, u);
  }

  @Post('orders/:id/procurement')
  @Roles(...BUY)
  buy(@Param('id') id: string, @Body() dto: ProcurementDto, @CurrentUser() u: AuthUser) {
    return this.orders.addProcurement(id, dto, u);
  }

  @Post('procurement/:id/pay')
  @Roles(...COLLECT)
  paySupplier(@Param('id') id: string, @Body() dto: PaySupplierDto, @CurrentUser() u: AuthUser) {
    return this.orders.paySupplier(id, dto, u);
  }

  @Post('procurement/:id/reverse')
  @Roles(...BUY)
  reverse(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser) {
    return this.orders.reverseProcurement(id, dto.reason, u);
  }

  @Post('orders/:id/delivery')
  @Roles(...BUY)
  deliver(@Param('id') id: string, @Body() dto: DeliveryDto, @CurrentUser() u: AuthUser) {
    return this.orders.addDelivery(id, dto, u);
  }

  @Post('orders/:id/proforma')
  @Roles(...SELL, 'FINANCE_ADMIN')
  proforma(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.orders.issueProforma(id, u);
  }

  @Post('orders/:id/links')
  @Roles(...LINKS)
  link(@Param('id') id: string, @Body() dto: OrderLinkDto, @CurrentUser() u: AuthUser) {
    return this.orders.createLink(id, dto, u);
  }

  @Post('orders/:id/transfers')
  @Roles(...SELL, 'FINANCE_ADMIN')
  transfer(@Param('id') id: string, @Body() dto: TransferDto, @CurrentUser() u: AuthUser) {
    return this.orders.addTransfer(id, dto, u);
  }

  @Post('transfers/:id/verify')
  @Roles(...COLLECT)
  verify(@Param('id') id: string, @Body() dto: VerifyDto, @CurrentUser() u: AuthUser) {
    return this.orders.verifyTransfer(id, dto, u);
  }

  @Post('transfers/:id/reject')
  @Roles(...COLLECT)
  reject(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser) {
    return this.orders.rejectTransfer(id, dto.reason, u);
  }

  @Post('orders/:id/credit-notes')
  @Roles(...COLLECT)
  credit(@Param('id') id: string, @Body() dto: CreditNoteDto, @CurrentUser() u: AuthUser) {
    return this.orders.creditNote(id, dto, u);
  }

  @Post('orders/:id/refunds')
  @Roles(...COLLECT)
  refund(@Param('id') id: string, @Body() dto: RefundDto, @CurrentUser() u: AuthUser) {
    return this.orders.requestRefund(id, dto, u);
  }

  @Post('refunds/:id/paid')
  @Roles(...COLLECT)
  refundPaid(@Param('id') id: string, @Body() dto: RefundPaidDto, @CurrentUser() u: AuthUser) {
    return this.orders.payRefund(id, dto, u);
  }

  // ---------- documents ----------
  private kind(kind: string, u: AuthUser): DocKind {
    if (!DOC_KINDS.includes(kind as DocKind)) throw new NotFoundException('That document does not exist.');
    // Sales, procurement and viewers get what a client is given, not credit or refund paperwork.
    if (!HW_COSTS.includes(u.role) && ['credit-note', 'refund-note'].includes(kind))
      throw new NotFoundException('That document does not exist.');
    return kind as DocKind;
  }

  @Get('documents/:kind/:id')
  @Roles(...HW_VIEW)
  async document(@Param('kind') kind: string, @Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const { buffer, name } = await this.documents.make(this.kind(kind, u), id);
    sendPdf(res, name, buffer);
  }

  @Get('email-status')
  @Roles(...HW_VIEW)
  emailStatus() {
    return { ready: emailReady() };
  }

  @Post('documents/:kind/:id/email')
  @Roles(...LINKS)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async email(@Param('kind') kind: string, @Param('id') id: string, @Body() dto: EmailDocDto, @CurrentUser() u: AuthUser) {
    const name = await this.documents.email(this.kind(kind, u), id, dto.to);
    await this.audit.log({
      userId: u.id,
      action: 'hw.document.email',
      entity: 'Document',
      entityId: id,
      summary: `${u.name} emailed ${name} to ${dto.to}.`,
    });
    return { ok: true };
  }

  // ---------- reports ----------
  @Get('overview')
  @Roles('FOUNDER', 'PARTNER', 'FINANCE_ADMIN')
  overview() {
    return this.reports.overview();
  }

  @Get('reports')
  @Roles(...REPORTS)
  reportList(@CurrentUser() u: AuthUser) {
    return Object.entries(ALL_REPORTS)
      .filter(([k]) => u.role !== 'SALES' || SALES_REPORTS.includes(k))
      .map(([key, title]) => ({ key, title }));
  }

  @Get('reports/:key')
  @Roles(...REPORTS)
  async report(
    @Param('key') key: string,
    @Query() q: { from?: string; to?: string; format?: string },
    @CurrentUser() u: AuthUser,
    @Res() res: Response,
  ) {
    const r = await this.reports.run(key, q, u);
    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="hardware-${key}.csv"`);
      // A leading =, +, - or @ in free text would run as a formula in a spreadsheet.
      const safe = (v: string | number | null) =>
        typeof v === 'string' && /^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v;
      res.send(
        toCsv(
          r.columns.map((c) => c.label),
          [...r.rows, ...(r.totals ? [r.totals] : [])].map((row) => row.map(safe)),
        ),
      );
    } else if (q.format === 'pdf') sendPdf(res, `hardware-${key}.pdf`, await this.documents.reportPdf(r));
    else res.json(r);
  }

  // ---------- public website keys and API description ----------
  @Get('api-clients')
  @Roles('FOUNDER')
  apiClients() {
    return this.prisma.apiClient.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, keyPrefix: true, allowedOrigins: true, active: true, lastUsedAt: true, createdAt: true },
    });
  }

  @Post('api-clients')
  @Roles('FOUNDER')
  async addApiClient(@Body() dto: ApiClientDto, @CurrentUser() u: AuthUser) {
    const origins = dto.allowedOrigins.map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
    if (origins.some((o) => !/^https:\/\/[^/\s]+$|^http:\/\/localhost(:\d+)?$/.test(o)))
      throw new BadRequestException('Each website address looks like https://example.com, with nothing after it.');
    // Shown once. Only its hash is kept.
    const key = `nchw_${randomBytes(24).toString('base64url')}`;
    const c = await this.prisma.apiClient.create({
      data: { name: dto.name.trim(), keyPrefix: key.slice(0, 10), keyHash: createHash('sha256').update(key).digest('hex'), allowedOrigins: origins },
    });
    await this.audit.log({ userId: u.id, action: 'hw.apikey.create', entity: 'ApiClient', entityId: c.id, summary: `${u.name} created a website API key for ${c.name}.` });
    return { id: c.id, key };
  }

  @Delete('api-clients/:id')
  @Roles('FOUNDER')
  async revoke(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.apiClient.update({ where: { id }, data: { active: false } });
    await this.audit.log({ userId: u.id, action: 'hw.apikey.revoke', entity: 'ApiClient', entityId: id, summary: `${u.name} switched off the website API key for ${c.name}.` });
    return { ok: true };
  }

  @Get('openapi.json')
  @Roles('FOUNDER', 'PARTNER', 'FINANCE_ADMIN')
  spec() {
    return openapi;
  }
}
