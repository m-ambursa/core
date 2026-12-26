import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, CurrentUser, MANAGEMENT, Roles } from '../common/decorators';
import { PdfService } from '../pdf/pdf.service';
import { ConvertDto, QuotationDto } from './quotations.dto';
import { QuotationsService } from './quotations.service';

/** Web addresses for quotations, from draft to converted project. The work is in QuotationsService. */
@Controller('quotations')
@Roles(...MANAGEMENT)
export class QuotationsController {
  constructor(
    private quotations: QuotationsService,
    private pdf: PdfService,
  ) {}

  @Get() list(@Query('status') status?: string) {
    return this.quotations.list(status);
  }
  @Get(':id') get(@Param('id') id: string) {
    return this.quotations.get(id);
  }
  @Post() create(@Body() dto: QuotationDto, @CurrentUser() u: AuthUser) {
    return this.quotations.create(dto, u);
  }
  @Patch(':id') update(@Param('id') id: string, @Body() dto: QuotationDto, @CurrentUser() u: AuthUser) {
    return this.quotations.update(id, dto, u);
  }
  @Post(':id/send') @HttpCode(200) send(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.quotations.send(id, u);
  }
  @Post(':id/accept') @HttpCode(200) accept(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.quotations.accept(id, u);
  }
  @Post(':id/reject') @HttpCode(200) reject(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.quotations.reject(id, u);
  }
  @Post(':id/convert') @HttpCode(200) convert(
    @Param('id') id: string,
    @Body() dto: ConvertDto,
    @CurrentUser() u: AuthUser,
  ) {
    return this.quotations.convert(id, dto, u);
  }

  @Get(':id/pdf')
  async pdfFile(@Param('id') id: string, @Res() res: Response) {
    const buf = await this.pdf.quotation(id);
    const q = await this.quotations.get(id);
    res
      .set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${q.number}.pdf"` })
      .send(buf);
  }
}
