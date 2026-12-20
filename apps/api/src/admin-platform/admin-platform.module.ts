import { Module } from '@nestjs/common';
import { AdminPlatformController } from './admin-platform.controller';
import { PlatformReportsService } from './platform-reports.service';
import { ActivityService } from './activity.service';
import { BackupStatusService } from './backup-status.service';

/**
 * SaaS Admin Phase C (options 6 Platform Reports, 7 Audit/Login
 * Activity, 8 Backup Status). DbModule and AuditModule are global, so
 * no imports are needed here. INTEGRATOR: register AdminPlatformModule
 * in AppModule (shared file — not edited by this lane).
 */
@Module({
  controllers: [AdminPlatformController],
  providers: [PlatformReportsService, ActivityService, BackupStatusService],
})
export class AdminPlatformModule {}
