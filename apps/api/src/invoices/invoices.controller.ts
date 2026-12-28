import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, CurrentUser, FINANCE, MANAGEMENT, Roles } from '../common/decorators';
import { PrismaService } from '../core/prisma.service';
import { PdfService } from '../pdf/pdf.service';
import { InvoiceDto, LinkDto, ManualPaymentDto, VoidDto } from './invoices.dto';
import { InvoicesService } from './invoices.service';

/** Web addresses for invoices, receipts and payment links. The work is in InvoicesService. */
@Controller('invoices')
@Roles(...MANAGEMENT)
export class InvoicesController {
  constructor(
    private invoices: InvoicesService,
    private pdf: PdfService,
    private prisma: PrismaService,
  ) {}

  // GET the invoice list, with filters.
  @Get() list(
    @Query('status') status?: string,
    @Query('clientId') clientId?: string,
    @Query('projectId') projectId?: string,
    @Query('search') search?: string,
  ) {
    return this.invoices.list({ status, clientId, projectId, search });
  }

  @Get('receipts/:paymentId/pdf')
  // GET a receipt as PDF.
  async receipt(@Param('paymentId') paymentId: string, @Res() res: Response) {
    // Draw it.
    const buf = await this.pdf.receipt(paymentId);
    // Its number, for the file name.
    const p = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { receiptNumber: true },
    });
    // Send it.
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${p?.receiptNumber ?? 'receipt'}.pdf"`,
      })
      .send(buf);
  }

  @Post('payment-links/:linkId/deactivate')
  @HttpCode(200)
  // POST: switch a payment link off.
  deactivate(@Param('linkId') linkId: string, @CurrentUser() u: AuthUser) {
    return this.invoices.deactivateLink(linkId, u);
  }

  // GET one invoice.
  @Get(':id') get(@Param('id') id: string) {
    return this.invoices.get(id);
  }
  // POST a new draft.
  @Post() create(@Body() dto: InvoiceDto, @CurrentUser() u: AuthUser) {
    return this.invoices.createDraft(dto, u);
  }
  // PATCH a draft.
  @Patch(':id') update(@Param('id') id: string, @Body() dto: InvoiceDto, @CurrentUser() u: AuthUser) {
    return this.invoices.update(id, dto, u);
  }
  // POST: issue it.
  @Post(':id/issue') @HttpCode(200) issue(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.invoices.issue(id, u);
  }
  // POST: void it.
  @Post(':id/void') @HttpCode(200) void(
    @Param('id') id: string,
    @Body() dto: VoidDto,
    @CurrentUser() u: AuthUser,
  ) {
    return this.invoices.void(id, dto.reason, u);
  }

  @Post(':id/payments')
  @Roles(...FINANCE)
  // POST a payment received; finance only.
  pay(@Param('id') id: string, @Body() dto: ManualPaymentDto, @CurrentUser() u: AuthUser) {
    return this.invoices.recordManualPayment(id, dto, u);
  }

  @Post(':id/payment-links')
  // POST a payment link.
  link(@Param('id') id: string, @Body() dto: LinkDto, @CurrentUser() u: AuthUser) {
    return this.invoices.createLink(id, dto, u);
  }

  @Get(':id/pdf')
  // GET the invoice as PDF.
  async pdfFile(@Param('id') id: string, @Res() res: Response) {
    // Draw it.
    const buf = await this.pdf.invoice(id);
    // Its number.
    const inv = await this.prisma.invoice.findUnique({ where: { id }, select: { number: true } });
    // Send it.
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${inv?.number ?? 'invoice'}.pdf"`,
      })
      .send(buf);
  }
}
