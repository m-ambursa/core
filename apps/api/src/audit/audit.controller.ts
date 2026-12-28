import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from '../core/audit.service';
import { MANAGEMENT, Roles } from '../common/decorators';

/** Reads the audit log: who did what, and when. */
@Controller('audit')
export class AuditController {
  constructor(private audit: AuditService) {}

  @Get()
  @Roles(...MANAGEMENT)
  // GET the history, optionally for one record.
  list(@Query('entity') entity?: string, @Query('entityId') entityId?: string) {
    return this.audit.list(entity, entityId);
  }
}
