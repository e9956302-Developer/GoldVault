import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CompanyAdminController } from './company-admin.controller';
import { CompanyAdminService } from './company-admin.service';
import { CompanyLogoService } from './company-logo.service';
import { AttachmentsModule } from '../attachments/attachments.module';
import { SubscriptionsOpsModule } from '../subscriptions/subscriptions-ops.module';

/** Company Admin foundation (SB3): branches, staff, roles — tenant-scoped.
 *  DbModule and AuditModule are global; AuthModule is imported for
 *  AuthService.hashPassword. Registered in AppModule by the orchestrator. */
@Module({
  imports: [AuthModule, SubscriptionsOpsModule, AttachmentsModule],
  controllers: [CompanyAdminController],
  providers: [CompanyAdminService, CompanyLogoService],
})
export class CompanyAdminModule {}
