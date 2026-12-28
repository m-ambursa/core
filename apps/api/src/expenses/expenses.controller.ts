import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser, CurrentUser, FINANCE, Roles } from '../common/decorators';
import { ExpenseDto, PayExpenseDto } from './expenses.dto';
import { ExpensesService } from './expenses.service';
import { openReceipt, RECEIPT_MAX_BYTES, RECEIPT_MAX_LABEL, RECEIPT_TYPES } from './receipt-storage';

/** Web addresses for expenses and their receipts. The work is in ExpensesService. */
@Controller('expenses')
export class ExpensesController {
  constructor(private expenses: ExpensesService) {}

  // GET the expense list.
  @Get() list(@Query() q: Record<string, string>, @CurrentUser() u: AuthUser) {
    return this.expenses.list(q, u);
  }
  // GET totals.
  @Get('summary') summary(
    @CurrentUser() u: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.expenses.summary(u, from, to);
  }
  // GET one expense.
  @Get(':id') get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.expenses.get(id, u);
  }
  // POST a new expense.
  @Post() create(@Body() dto: ExpenseDto, @CurrentUser() u: AuthUser) {
    return this.expenses.create(dto, u);
  }
  // PATCH an expense.
  @Patch(':id') update(@Param('id') id: string, @Body() dto: ExpenseDto, @CurrentUser() u: AuthUser) {
    return this.expenses.update(id, dto, u);
  }
  // POST: send for approval.
  @Post(':id/submit') @HttpCode(200) submit(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.expenses.submit(id, u);
  }

  @Post(':id/pay')
  @HttpCode(200)
  @Roles(...FINANCE)
  // POST: pay it; finance only.
  pay(@Param('id') id: string, @Body() dto: PayExpenseDto, @CurrentUser() u: AuthUser) {
    return this.expenses.pay(id, dto, u);
  }

  @Post(':id/receipt')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: RECEIPT_MAX_BYTES, files: 1 },
      fileFilter: (_req, file, cb) =>
        RECEIPT_TYPES.has(file.mimetype)
          ? cb(null, true)
          : cb(
              new BadRequestException(`Upload a PDF, JPG, PNG or WebP file up to ${RECEIPT_MAX_LABEL}.`),
              false,
            ),
      storage: memoryStorage(),
    }),
  )
  // POST a receipt file, checked for size and type.
  receipt(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose a receipt file to upload.');
    return this.expenses.attachReceipt(id, file, u);
    // A file is required.
  }
  // Attach it.

  @Get(':id/receipt')
  // GET the receipt file.
  async receiptFile(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    // Check access.
    const f = await this.expenses.receiptFile(id, u);
    // Open it.
    const { stream, contentType } = await openReceipt(f.path);
    // Headers: type, safe name, no sniffing, no caching.
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${f.name.replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    // Stop on a read error.
    stream.on('error', () => res.destroy());
    // Send it.
    stream.pipe(res);
  }
}
