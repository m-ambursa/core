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

class AllocationDto {
  @IsString() invoiceId: string;
  @IsNumber() @Min(0.01) amount: number;
}
class AdjustmentDto {
  @IsIn(['WHT', 'BANK_CHARGE']) type: 'WHT' | 'BANK_CHARGE';
  @IsNumber() @Min(0) amount: number;
}
class MatchDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations?: AllocationDto[];
  @IsOptional() @ValidateNested() @Type(() => AdjustmentDto) adjustment?: AdjustmentDto;
  @IsOptional() @IsString() expenseId?: string;
}
class PostDto {
  @IsString() accountCode: string;
  @IsString() @MinLength(3, { message: 'Add a short memo.' }) @MaxLength(300) memo: string;
}
class ExcludeDto {
  @IsString()
  @MinLength(3, { message: 'Give a reason for excluding this line.' })
  @MaxLength(300)
  reason: string;
}
class ImportDto {
  @IsString() bankAccountId: string;
  @IsString() @MinLength(10) @MaxLength(2_000_000) csv: string;
}

/** Web addresses for bank lines and reconciliation. The work is in TransactionsService. */
@Controller('transactions')
@Roles(...MANAGEMENT)
export class TransactionsController {
  constructor(private txns: TransactionsService) {}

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
  @Get('summary') summary() {
    return this.txns.summary();
  }
  @Get('bank-accounts') banks() {
    return this.txns.bankAccounts();
  }
  @Get('reconciliation') recon(@Query('bankAccountId') id?: string) {
    return this.txns.reconciliation(id);
  }
  @Get('reconciliation/suggestions') suggestions() {
    return this.txns.suggestions();
  }

  @Post('import')
  @HttpCode(200)
  @Roles(...FINANCE)
  import(@Body() dto: ImportDto, @CurrentUser() u: AuthUser) {
    return this.txns.importCsv(dto.bankAccountId, dto.csv, u);
  }
  @Post(':id/match')
  @HttpCode(200)
  @Roles(...FINANCE)
  match(@Param('id') id: string, @Body() dto: MatchDto, @CurrentUser() u: AuthUser) {
    return this.txns.match(id, dto, u);
  }
  @Post(':id/post')
  @HttpCode(200)
  @Roles(...FINANCE)
  post(@Param('id') id: string, @Body() dto: PostDto, @CurrentUser() u: AuthUser) {
    return this.txns.postToAccount(id, dto.accountCode, dto.memo, u);
  }
  @Post(':id/exclude')
  @HttpCode(200)
  @Roles(...FINANCE)
  exclude(@Param('id') id: string, @Body() dto: ExcludeDto, @CurrentUser() u: AuthUser) {
    return this.txns.exclude(id, dto.reason, u);
  }
}
