import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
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
} from './sales.dto';

/** Who may write enquiries, quotations and orders. */
// Roles that may sell.
const SELL: Role[] = ['FOUNDER', 'SALES'];
/** Who may record what was bought and delivered. */
// Roles that may buy and deliver.
const BUY: Role[] = ['FOUNDER', 'PROCUREMENT'];
/** Who may verify money, credit and refund. */
// Roles that may handle money.
const COLLECT: Role[] = ['FOUNDER', 'FINANCE_ADMIN'];
/** Who may send a client a link or a document. */
// Roles that may send links and documents.
const LINKS: Role[] = ['FOUNDER', 'FINANCE_ADMIN', 'SALES', 'PROCUREMENT'];
/** Profit and supplier reports are for management; Sales get the sales ones. */
// Roles that may open reports.
const REPORTS: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN', 'SALES'];
// The printable document types.
const DOC_KINDS: DocKind[] = ['quotation', 'proforma', 'invoice', 'credit-note', 'refund-note', 'receipt'];

// Filters accepted by lists.
type ListQ = { status?: string; stage?: string; search?: string; clientId?: string };

// sendPdf: show a PDF in the browser.
function sendPdf(res: Response, name: string, buffer: Buffer) {
  // It is a PDF.
  res.setHeader('Content-Type', 'application/pdf');
  // Name it.
  res.setHeader('Content-Disposition', `inline; filename="${name}"`);
  // Never cache it.
  res.setHeader('Cache-Control', 'private, no-store');
  // Send it.
  res.send(buffer);
}

// Addresses under /hardware.
@Controller('hardware')
export class HardwareSalesController {
  // Services used.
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
  // GET clients: the customer drop-down.
  clients() {
    // Active clients only,
    return this.prisma.client.findMany({
      where: { archived: false },
      // by name,
      orderBy: { name: 'asc' },
      // with only the fields needed.
      select: { id: true, name: true, kind: true, email: true, phone: true, vatApplicable: true },
    });
  }

  /** A new customer, without opening the studio's client screens. The same field rules apply. */
  @Post('clients')
  @Roles(...SELL)
  // POST clients: add a customer.
  async addClient(@Body() dto: ClientDto, @CurrentUser() u: AuthUser) {
    // A name is required.
    if (!dto.name) throw new BadRequestException('Enter the customer name.');
    // Drop settings sellers may not change.
    const { archived: _a, currency: _c, paymentTermsDays: _p, vatApplicable: _v, ...safe } = dto;
    // Create the client.
    const c = await this.clientRecords.create(safe as ClientDto, u);
    // Return id and name.
    return { id: c.id, name: c.name };
  }

  // ---------- enquiries ----------
  @Get('enquiries')
  @Roles(...HW_VIEW)
  // GET enquiries.
  enquiries(@Query() q: ListQ) {
    return this.sales.enquiries(q);
  }

  @Post('enquiries')
  @Roles(...SELL)
  // POST enquiries: record one.
  createEnquiry(@Body() dto: EnquiryDto, @CurrentUser() u: AuthUser) {
    return this.sales.createEnquiry(dto, 'staff', u);
  }

  @Patch('enquiries/:id')
  @Roles(...SELL)
  // PATCH an enquiry.
  updateEnquiry(@Param('id') id: string, @Body() dto: EnquiryUpdateDto, @CurrentUser() u: AuthUser) {
    return this.sales.updateEnquiry(id, dto, u);
  }

  // ---------- quotations ----------
  @Get('quotes')
  @Roles(...HW_VIEW)
  // GET quotations.
  quotes(@Query() q: ListQ) {
    return this.sales.quotes(q);
  }

  @Get('quotes/:id')
  @Roles(...HW_VIEW)
  // GET one quotation.
  quote(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.sales.quote(id, u);
  }

  @Post('quotes')
  @Roles(...SELL)
  // POST a new quotation.
  createQuote(@Body() dto: QuoteDto, @CurrentUser() u: AuthUser) {
    return this.sales.saveQuote(null, dto, u);
  }

  @Patch('quotes/:id')
  @Roles(...SELL)
  // PATCH: edit a quotation.
  updateQuote(@Param('id') id: string, @Body() dto: QuoteDto, @CurrentUser() u: AuthUser) {
    return this.sales.saveQuote(id, dto, u);
  }

  @Post('quotes/:id/status')
  @Roles(...SELL)
  @HttpCode(200)
  // POST: mark sent, accepted or rejected.
  quoteStatus(@Param('id') id: string, @Body() dto: QuoteStatusDto, @CurrentUser() u: AuthUser) {
    return this.sales.setQuoteStatus(id, dto.status, u);
  }

  @Post('quotes/:id/convert')
  @Roles(...SELL)
  // POST: turn into an order.
  convert(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.sales.convert(id, u);
  }

  // ---------- orders ----------
  @Get('orders')
  @Roles(...HW_VIEW)
  // GET orders.
  list(@Query() q: ListQ, @CurrentUser() u: AuthUser) {
    return this.orders.list(q, u);
  }

  @Get('orders/:id')
  @Roles(...HW_VIEW)
  // GET one order.
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.orders.get(id, u);
  }

  @Patch('orders/:id')
  @Roles(...SELL)
  // PATCH order details.
  update(@Param('id') id: string, @Body() dto: OrderUpdateDto, @CurrentUser() u: AuthUser) {
    return this.orders.update(id, dto, u);
  }

  @Post('orders/:id/cancel')
  @Roles('FOUNDER')
  // POST cancel; Founder only.
  cancel(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser) {
    return this.orders.cancel(id, dto.reason, u);
  }

  @Post('orders/:id/procurement')
  @Roles(...BUY)
  // POST a purchase.
  buy(@Param('id') id: string, @Body() dto: ProcurementDto, @CurrentUser() u: AuthUser) {
    return this.orders.addProcurement(id, dto, u);
  }

  @Post('procurement/:id/pay')
  @Roles(...COLLECT)
  // POST pay a supplier.
  paySupplier(@Param('id') id: string, @Body() dto: PaySupplierDto, @CurrentUser() u: AuthUser) {
    return this.orders.paySupplier(id, dto, u);
  }

  @Post('procurement/:id/reverse')
  @Roles(...BUY)
  // POST reverse a purchase.
  reverse(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser) {
    return this.orders.reverseProcurement(id, dto.reason, u);
  }

  @Post('orders/:id/delivery')
  @Roles(...BUY)
  // POST a delivery.
  deliver(@Param('id') id: string, @Body() dto: DeliveryDto, @CurrentUser() u: AuthUser) {
    return this.orders.addDelivery(id, dto, u);
  }

  @Post('orders/:id/proforma')
  @Roles(...SELL, 'FINANCE_ADMIN')
  // POST a proforma.
  proforma(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.orders.issueProforma(id, u);
  }

  @Post('orders/:id/links')
  @Roles(...LINKS)
  // POST a payment link.
  link(@Param('id') id: string, @Body() dto: OrderLinkDto, @CurrentUser() u: AuthUser) {
    return this.orders.createLink(id, dto, u);
  }

  @Post('orders/:id/credit-notes')
  @Roles(...COLLECT)
  // POST a credit note.
  credit(@Param('id') id: string, @Body() dto: CreditNoteDto, @CurrentUser() u: AuthUser) {
    return this.orders.creditNote(id, dto, u);
  }

  @Post('orders/:id/refunds')
  @Roles(...COLLECT)
  // POST a refund request.
  refund(@Param('id') id: string, @Body() dto: RefundDto, @CurrentUser() u: AuthUser) {
    return this.orders.requestRefund(id, dto, u);
  }

  @Post('refunds/:id/paid')
  @Roles(...COLLECT)
  // POST refund sent.
  refundPaid(@Param('id') id: string, @Body() dto: RefundPaidDto, @CurrentUser() u: AuthUser) {
    return this.orders.payRefund(id, dto, u);
  }

  // ---------- documents ----------
  // kind: check the document type is allowed.
  private kind(kind: string, u: AuthUser): DocKind {
    // Unknown type.
    if (!DOC_KINDS.includes(kind as DocKind)) throw new NotFoundException('That document does not exist.');
    // Sales, procurement and viewers get what a client is given, not credit or refund paperwork.
    // Some paperwork is for cost roles only.
    if (!HW_COSTS.includes(u.role) && ['credit-note', 'refund-note'].includes(kind))
      throw new NotFoundException('That document does not exist.');
    // Allowed.
    return kind as DocKind;
  }

  @Get('documents/:kind/:id')
  @Roles(...HW_VIEW)
  // GET a document as PDF.
  async document(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @CurrentUser() u: AuthUser,
    @Res() res: Response,
  ) {
    // Make it,
    const { buffer, name } = await this.documents.make(this.kind(kind, u), id);
    // and send it.
    sendPdf(res, name, buffer);
  }

  @Get('email-status')
  @Roles(...HW_VIEW)
  // GET whether email is set up.
  emailStatus() {
    // Yes or no.
    return { ready: emailReady() };
  }

  @Post('documents/:kind/:id/email')
  @Roles(...LINKS)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  // POST: email a document.
  async email(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() dto: EmailDocDto,
    @CurrentUser() u: AuthUser,
  ) {
    // Send it,
    const name = await this.documents.email(this.kind(kind, u), id, dto.to);
    // record who sent it,
    await this.audit.log({
      userId: u.id,
      action: 'hw.document.email',
      entity: 'Document',
      entityId: id,
      summary: `${u.name} emailed ${name} to ${dto.to}.`,
    });
    // and confirm.
    return { ok: true };
  }

  // ---------- reports ----------
  @Get('overview')
  @Roles('FOUNDER', 'PARTNER', 'FINANCE_ADMIN')
  // GET the hardware overview.
  overview() {
    return this.reports.overview();
  }

  @Get('reports')
  @Roles(...REPORTS)
  // GET the list of reports.
  reportList(@CurrentUser() u: AuthUser) {
    return (
      Object.entries(ALL_REPORTS)
        // Sales see only sales reports.
        .filter(([k]) => u.role !== 'SALES' || SALES_REPORTS.includes(k))
        .map(([key, title]) => ({ key, title }))
    );
  }

  @Get('reports/:key')
  @Roles(...REPORTS)
  // GET one report.
  async report(
    @Param('key') key: string,
    @Query() q: { from?: string; to?: string; format?: string },
    @CurrentUser() u: AuthUser,
    @Res() res: Response,
  ) {
    // Run it.
    const r = await this.reports.run(key, q, u);
    // As a spreadsheet file:
    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      // download headers,
      res.setHeader('Content-Disposition', `attachment; filename="hardware-${key}.csv"`);
      // A leading =, +, - or @ in free text would run as a formula in a spreadsheet.
      // disarm cells that could run as formulas,
      const safe = (v: string | number | null) =>
        typeof v === 'string' && /^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v;
      // and send.
      res.send(
        toCsv(
          r.columns.map((c) => c.label),
          [...r.rows, ...(r.totals ? [r.totals] : [])].map((row) => row.map(safe)),
        ),
      );
      // As PDF,
    } else if (q.format === 'pdf') sendPdf(res, `hardware-${key}.pdf`, await this.documents.reportPdf(r));
    // otherwise as data.
    else res.json(r);
  }

  // ---------- public website keys and API description ----------
  @Get('api-clients')
  @Roles('FOUNDER')
  // GET website keys.
  apiClients() {
    // Never includes the key itself.
    return this.prisma.apiClient.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        allowedOrigins: true,
        active: true,
        lastUsedAt: true,
        createdAt: true,
      },
    });
  }

  @Post('api-clients')
  @Roles('FOUNDER')
  // POST a new website key.
  async addApiClient(@Body() dto: ApiClientDto, @CurrentUser() u: AuthUser) {
    // Tidy the web addresses.
    const origins = dto.allowedOrigins.map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
    // Each must be a plain https address, or localhost.
    if (origins.some((o) => !/^https:\/\/[^/\s]+$|^http:\/\/localhost(:\d+)?$/.test(o)))
      throw new BadRequestException(
        'Each website address looks like https://example.com, with nothing after it.',
      );
    // Shown once. Only its hash is kept.
    // Make a random key.
    const key = `nchw_${randomBytes(24).toString('base64url')}`;
    // Save only its fingerprint.
    const c = await this.prisma.apiClient.create({
      data: {
        name: dto.name.trim(),
        keyPrefix: key.slice(0, 10),
        keyHash: createHash('sha256').update(key).digest('hex'),
        allowedOrigins: origins,
      },
    });
    // Record it.
    await this.audit.log({
      userId: u.id,
      action: 'hw.apikey.create',
      entity: 'ApiClient',
      entityId: c.id,
      summary: `${u.name} created a website API key for ${c.name}.`,
    });
    // Show the key this once.
    return { id: c.id, key };
  }

  @Delete('api-clients/:id')
  @Roles('FOUNDER')
  async revoke(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    // DELETE: switch a key off.
    const c = await this.prisma.apiClient.update({ where: { id }, data: { active: false } });
    // Mark it inactive,
    await this.audit.log({
      // record it,
      userId: u.id,
      action: 'hw.apikey.revoke',
      entity: 'ApiClient',
      entityId: id,
      summary: `${u.name} switched off the website API key for ${c.name}.`,
    });
    return { ok: true };
    // and confirm.
  }

  @Get('openapi.json')
  @Roles('FOUNDER', 'PARTNER', 'FINANCE_ADMIN')
  // GET the public API description.
  spec() {
    // Return it.
    return openapi;
  }
}
