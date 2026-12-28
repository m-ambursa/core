import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { config } from './config';
import { Public } from './common/decorators';
import { JwtAuthGuard, RolesGuard } from './common/guards';
import { CoreModule } from './core/core.module';
import { ApprovalsController } from './approvals/approvals.controller';
import { ApprovalsService } from './approvals/approvals.service';
import { AuditController } from './audit/audit.controller';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { FinanceSummaryController } from './finance-summary/finance-summary.controller';
import { FinanceSummaryService } from './finance-summary/finance-summary.service';
import { CommandCentreController, NotificationsController } from './command-centre/command-centre.controller';
import { NotificationsService } from './command-centre/notifications.service';
import { NotifyInterceptor } from './command-centre/notify.interceptor';
import { StudioNotion } from './command-centre/studio-notion';
import { Telegram } from './command-centre/telegram';
import { ClientsController } from './clients/clients.controller';
import { ClientsService } from './clients/clients.service';
import { ExpensesController } from './expenses/expenses.controller';
import { ExpensesService } from './expenses/expenses.service';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { LedgerController } from './ledger/ledger.controller';
import { GatewayService } from './payments/gateway.service';
import {
  PaymentsController,
  PortalController,
  SettlementsController,
  WebhooksController,
} from './payments/payments.controllers';
import { BachsClient } from './payments/bachs.client';
import { PortalService } from './payments/portal.service';
import { PdfService } from './pdf/pdf.service';
import { ProjectsController } from './projects/projects.controller';
import { ProjectsService } from './projects/projects.service';
import { QuotationsController } from './quotations/quotations.controller';
import { QuotationsService } from './quotations/quotations.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { SettingsController } from './settings/settings.controller';
import { TransactionsController } from './transactions/transactions.controller';
import { TransactionsService } from './transactions/transactions.service';
import { UsersController } from './users/users.controller';
import { CatalogueService } from './hardware/catalogue.service';
import { SuppliersService } from './hardware/suppliers.service';
import { DocumentsService } from './hardware/documents.service';
import { HardwareReportsService } from './hardware/hw-reports.service';
import { OrderMoneyService } from './hardware/order-money.service';
import { OrdersService } from './hardware/orders.service';
import { ApiKeyGuard, PublicCatalogueController } from './hardware/public.controller';
import { HardwareSalesController } from './hardware/sales.controller';
import { SalesService } from './hardware/sales.service';
import {
  HardwareCategoriesController,
  HardwareMiscController,
  HardwareProductsController,
  HardwareSupplierProductsController,
  HardwareSuppliersController,
} from './hardware/hardware.controller';

// A check that the API is up.
@Controller()
class HealthController {
  @Public()
  @Get('health')
  // GET health.
  health() {
    return { ok: true, service: 'nexcove-ledger-api', time: new Date().toISOString() };
  }
}

// Everything the API is made of.
@Module({
  // Shared services, sign-in tokens and rate limiting.
  imports: [
    CoreModule,
    JwtModule.register({
      global: true,
      secret: config.jwtSecret || 'unset',
      signOptions: { expiresIn: `${config.jwtTtlHours}h` },
    }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
  ],
  // The routes.
  controllers: [
    HealthController,
    AuthController,
    UsersController,
    AuditController,
    SettingsController,
    ClientsController,
    ProjectsController,
    QuotationsController,
    InvoicesController,
    PortalController,
    WebhooksController,
    SettlementsController,
    PaymentsController,
    TransactionsController,
    ExpensesController,
    ApprovalsController,
    LedgerController,
    ReportsController,
    FinanceSummaryController,
    CommandCentreController,
    NotificationsController,
    HardwareCategoriesController,
    HardwareProductsController,
    HardwareSuppliersController,
    HardwareSupplierProductsController,
    HardwareMiscController,
    HardwareSalesController,
    PublicCatalogueController,
  ],
  // Services, plus checks that run on every request: rate limit, sign-in, role.
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: NotifyInterceptor },
    AuthService,
    ClientsService,
    ProjectsService,
    ApprovalsService,
    InvoicesService,
    QuotationsService,
    PdfService,
    BachsClient,
    GatewayService,
    PortalService,
    TransactionsService,
    ExpensesService,
    ReportsService,
    FinanceSummaryService,
    StudioNotion,
    Telegram,
    NotificationsService,
    CatalogueService,
    SuppliersService,
    OrderMoneyService,
    SalesService,
    OrdersService,
    HardwareReportsService,
    DocumentsService,
    ApiKeyGuard,
  ],
})
/** Connects every part of the API. */
export class AppModule {}
