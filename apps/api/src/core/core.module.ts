import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { CounterService } from './counter.service';
import { FxService } from './fx.service';
import { LedgerService } from './ledger.service';
import { PrismaService } from './prisma.service';
import { SettingsService } from './settings.service';

// Available everywhere without importing it again.
@Global()
@Module({
  // Services this module creates.
  providers: [PrismaService, AuditService, CounterService, SettingsService, FxService, LedgerService],
  // Services other modules may use.
  exports: [PrismaService, AuditService, CounterService, SettingsService, FxService, LedgerService],
})
/** Services every other part of the API uses: database, audit log, journals, exchange rates and settings. */
export class CoreModule {}
