import { Module } from '@nestjs/common';
import { TrialRequestsAdminController, TrialRequestsPublicController } from './trial-requests.controller';
import { TrialRequestsService } from './trial-requests.service';
import { ModulesModule } from '../modules/modules.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [ModulesModule, AuditModule],
  controllers: [TrialRequestsPublicController, TrialRequestsAdminController],
  providers: [TrialRequestsService],
})
export class TrialRequestsModule {}
