import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { DbModule } from './db/db.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { ModulesModule } from './modules/modules.module';
import { FoundationModule } from './foundation.module';
import { HealthController } from './health.controller';
import { MarketModule } from './market/market.module';
import { TrialRequestsModule } from './trial-requests/trial-requests.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminCrmModule } from './admin-crm/admin-crm.module';
import { AdminSupportModule } from './admin-support/admin-support.module';
import { AdminPlatformModule } from './admin-platform/admin-platform.module';
import { PostingModule } from './posting/posting.module';
import { GoldCashModule } from './goldcash/goldcash.module';
import { GoldCastModule } from './goldcast/goldcast.module';
import { CastCalculatorModule } from './cast-calculator/cast-calculator.module';
import { GoldRatesModule } from './gold-rates/gold-rates.module';
import { GoldCastJewelleryModule } from './goldcastjewellery/goldcastjewellery.module';
import { JewelleryOrderModule } from './jewelleryorder/jewelleryorder.module';
import { JewelleryReceiveModule } from './jewelleryreceive/jewelleryreceive.module';
import { ExpensesModule } from './expenses/expenses.module';
import { ConversionsModule } from './conversions/conversions.module';
import { OldGoldPurchaseModule } from './oldgoldpurchase/oldgoldpurchase.module';
import { ReadyMadeSalesModule } from './readymadesales/readymadesales.module';
import { TransfersModule } from './transfers/transfers.module';
import { PartyBalanceTransfersModule } from './party-balance-transfers/party-balance-transfers.module';
import { MeltingModule } from './melting/melting.module';
import { RepairsModule } from './repairs/repairs.module';
import { HrModule } from './hr/hr.module';
import { PayrollModule } from './payroll/payroll.module';
import { WorkshopModule } from './workshop/workshop.module';
import { ReportsModule } from './reports/reports.module';
import { PrintingModule } from './printing/printing.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { CrmModule } from './crm/crm.module';
import { SharingModule } from './sharing/sharing.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { VisitsModule } from './visits/visits.module';
import { CompanyAdminModule } from './company-admin/company-admin.module';
import { AdminLifecycleModule } from './admin-lifecycle/admin-lifecycle.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { SubscriptionsOpsModule } from './subscriptions/subscriptions-ops.module';
import { PaymentsModule } from './payments/payments.module';
import { AdminOverviewModule } from './admin-overview/admin-overview.module';
import { AuthGuard } from './auth/auth.guard';
import { SubscriptionGuard } from './subscriptions/subscription.guard';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuditModule, AuthModule, ModulesModule, FoundationModule, PostingModule, GoldCashModule, GoldCastModule, CastCalculatorModule, GoldRatesModule, GoldCastJewelleryModule, JewelleryOrderModule, JewelleryReceiveModule, ExpensesModule, ConversionsModule, OldGoldPurchaseModule, ReadyMadeSalesModule, TransfersModule, PartyBalanceTransfersModule, MeltingModule, RepairsModule, HrModule, PayrollModule, WorkshopModule, ReportsModule, PrintingModule, AttachmentsModule, CrmModule, SharingModule, DashboardModule, VisitsModule, CompanyAdminModule, AdminLifecycleModule, SubscriptionsModule, SubscriptionsOpsModule, PaymentsModule, AdminOverviewModule, MarketModule, TrialRequestsModule, NotificationsModule, AdminCrmModule, AdminSupportModule, AdminPlatformModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: SubscriptionGuard },
  ],
})
export class AppModule {}
