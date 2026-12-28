import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AuthUser, CurrentUser, FINANCE, MANAGEMENT, Roles } from '../common/decorators';
import { TransactionsService } from './transactions.service';

// Part of a payment given to one invoice.
class AllocationDto {
  // The invoice.
  @IsString() invoiceId: string;
  // The amount.
  @IsNumber() @Min(0.01) amount: number;
}
// A deduction taken before the money arrived.
class AdjustmentDto {
  // Withholding tax or a bank charge.
  @IsIn(['WHT', 'BANK_CHARGE']) type: 'WHT' | 'BANK_CHARGE';
  // How much.
  @IsNumber() @Min(0) amount: number;
}
// Matching a bank line.
class MatchDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  // Invoices it pays.
  allocations?: AllocationDto[];
  // Any deduction.
  @IsOptional() @ValidateNested() @Type(() => AdjustmentDto) adjustment?: AdjustmentDto;
  // Or the expense it settles.
  @IsOptional() @IsString() expenseId?: string;
}
// Posting a line straight to an account.
class PostDto {
  // The account.
  @IsString() accountCode: string;
  // Why.
  @IsString() @MinLength(3, { message: 'Add a short memo.' }) @MaxLength(300) memo: string;
}
// Ignoring a line.
class ExcludeDto {
  @IsString()
  @MinLength(3, { message: 'Give a reason for excluding this line.' })
  @MaxLength(300)
  // A reason is required.
  reason: string;
}
// Importing a bank statement.
class ImportDto {
  // Which bank account.
  @IsString() bankAccountId: string;
  // The file's text.
  @IsString() @MinLength(10) @MaxLength(2_000_000) csv: string;
}

/** Web addresses for bank lines and reconciliation. The work is in TransactionsService. */
@Controller('transactions')
@Roles(...MANAGEMENT)
export class TransactionsController {
  constructor(private txns: TransactionsService) {}

  // GET the transaction list, with filters.
  @Get() list(@Query() q: Record<string, string>) {
    return this.txns.list({
      direction: q.direction,
      source: q.source,
      match: q.match,
      from: q.from,
      to: q.to,
      search: q.search,
      view: q.view,
    });
  }
  // GET totals.
  @Get('summary') summary() {
    return this.txns.summary();
  }
  // GET bank accounts.
  @Get('bank-accounts') banks() {
    return this.txns.bankAccounts();
  }
  // GET the reconciliation view.
  @Get('reconciliation') recon(@Query('bankAccountId') id?: string) {
    return this.txns.reconciliation(id);
  }
  // GET suggested matches.
  @Get('reconciliation/suggestions') suggestions() {
    return this.txns.suggestions();
  }

  @Post('import')
  @HttpCode(200)
  @Roles(...FINANCE)
  // POST: import a statement; finance only.
  import(@Body() dto: ImportDto, @CurrentUser() u: AuthUser) {
    return this.txns.importCsv(dto.bankAccountId, dto.csv, u);
  }
  @Post(':id/match')
  @HttpCode(200)
  @Roles(...FINANCE)
  // POST: match a line.
  match(@Param('id') id: string, @Body() dto: MatchDto, @CurrentUser() u: AuthUser) {
    return this.txns.match(id, dto, u);
  }
  @Post(':id/post')
  @HttpCode(200)
  @Roles(...FINANCE)
  // POST: post a line to an account.
  post(@Param('id') id: string, @Body() dto: PostDto, @CurrentUser() u: AuthUser) {
    return this.txns.postToAccount(id, dto.accountCode, dto.memo, u);
  }
  @Post(':id/exclude')
  @HttpCode(200)
  @Roles(...FINANCE)
  // POST: exclude a line.
  exclude(@Param('id') id: string, @Body() dto: ExcludeDto, @CurrentUser() u: AuthUser) {
    return this.txns.exclude(id, dto.reason, u);
  }
}
