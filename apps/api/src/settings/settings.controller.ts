import { BadRequestException, Body, Controller, Get, Post, Put } from '@nestjs/common';
import { Currency } from '@prisma/client';
import { IsDateString, IsIn, IsNumber, IsObject, IsOptional, Min } from 'class-validator';
import { bachsMode, config } from '../config';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser, CurrentUser, FINANCE, MANAGEMENT, Roles } from '../common/decorators';
import { parseDate } from '../common/dates';
import { r2 } from '../common/money';

// A settings change.
class SettingDto {
  @IsIn(['org', 'policy']) key: 'org' | 'policy';
  @IsObject() value: Record<string, unknown>;
}
// An exchange rate.
class FxDto {
  @IsIn(['USD', 'GBP', 'EUR']) currency: Currency;
  @IsNumber() @Min(0.0001) rate: number;
  @IsOptional() @IsDateString() date?: string;
}

/** Organisation settings and exchange rates. */
@Controller('settings')
export class SettingsController {
  constructor(
    // The services this one uses.
    private settings: SettingsService,
    private counters: CounterService,
    private fx: FxService,
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Get()
  @Roles(...MANAGEMENT)
  // get: everything the settings screen shows.
  async get() {
    // Test or live payments.
    const mode = bachsMode();
    return {
      ...(await this.settings.all()),
      nextNumbers: await this.counters.preview(),
      bachs: {
        configured: !!mode,
        mode,
        webhookSecretSet: !!config.bachs.webhookSecret,
        // Only the start of the key.
        keyPrefix: mode ? `${config.bachs.secretKey.slice(0, 14)}…` : null,
      },
      flutterwave: { configured: false, status: 'Coming soon' },
      payPortalUrl: config.payPortalUrl,
      fxRates: await this.fx.latest(),
      bankAccounts: await this.prisma.bankAccount.findMany({ orderBy: { ledgerAccountCode: 'asc' } }),
    };
  }

  @Put()
  @Roles('FOUNDER')
  // put: save company details or rules.
  async put(@Body() dto: SettingDto, @CurrentUser() me: AuthUser) {
    // Rules must be numbers,
    if (dto.key === 'policy') {
      const v = dto.value as Record<string, unknown>;
      for (const k of [
        'vatRate',
        'expenseApprovalThreshold',
        'discountApprovalPercent',
        'defaultPaymentTermsDays',
      ]) {
        // zero or more.
        if (v[k] !== undefined && (typeof v[k] !== 'number' || (v[k] as number) < 0))
          throw new BadRequestException(`${k} must be a positive number.`);
      }
    }
    // Save.
    const value = await this.settings.set(dto.key, dto.value);
    // Record it.
    await this.audit.log({
      userId: me.id,
      action: 'settings.update',
      entity: 'Setting',
      entityId: dto.key,
      summary: `${me.name} updated ${dto.key} settings.`,
      data: dto.value,
    });
    return value;
  }

  @Get('fx-rates')
  @Roles(...MANAGEMENT)
  // rates: list exchange rates.
  rates() {
    return this.fx.list();
  }

  @Post('fx-rates')
  @Roles(...FINANCE)
  // addRate: set a rate for a date.
  async addRate(@Body() dto: FxDto, @CurrentUser() me: AuthUser) {
    // The day.
    const date = parseDate(dto.date);
    // To 2 decimals.
    const rate = r2(dto.rate);
    // Add it, or replace that day's.
    const row = await this.prisma.fxRate.upsert({
      where: { currency_date: { currency: dto.currency, date } },
      create: { currency: dto.currency, date, rate, source: 'manual' },
      update: { rate, source: 'manual' },
    });
    // Record it.
    await this.audit.log({
      userId: me.id,
      action: 'fx.set',
      entity: 'FxRate',
      entityId: row.id,
      summary: `${me.name} set ${dto.currency} at ₦${rate.toFixed(2)} for ${date.toISOString().slice(0, 10)}.`,
    });
    return row;
  }
}
