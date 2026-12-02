import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CompanyAdminController } from './company-admin.controller';
import { CompanyAdminService } from './company-admin.service';

/** Company Admin foundation (SB3): branches, staff, roles — tenant-scoped.
 *  DbModule and AuditModule are global; AuthModule is imported for
 *  AuthService.hashPassword. Registered in AppModule by the orchestrator. */
@Module({
  imports: [AuthModule],
  controllers: [CompanyAdminController],
  providers: [CompanyAdminService],
})
export class CompanyAdminModule {}
