import { Module } from '@nestjs/common';
import { AdminOverviewController } from './admin-overview.controller';
import { AdminOverviewService } from './admin-overview.service';

/**
 * SaaS dashboard aggregates + deleted-records console (admin batch SB4).
 * DbModule and AuditModule are global, so no imports are needed here.
 * Registered in AppModule by the orchestrator.
 */
@Module({
  controllers: [AdminOverviewController],
  providers: [AdminOverviewService],
})
export class AdminOverviewModule {}
