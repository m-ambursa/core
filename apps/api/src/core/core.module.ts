import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { CounterService } from './counter.service';
import { FxService } from './fx.service';
import { LedgerService } from './ledger.service';
import { PrismaService } from './prisma.service';
import { SettingsService } from './settings.service';

@Global()
@Module({
  providers: [PrismaService, AuditService, CounterService, SettingsService, FxService, LedgerService],
  exports: [PrismaService, AuditService, CounterService, SettingsService, FxService, LedgerService],
})
/** Services every other part of the API uses: database, audit log, journals, exchange rates and settings. */
export class CoreModule {}
