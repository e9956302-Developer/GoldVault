import { Module } from '@nestjs/common';
import {
  AnnouncementsAdminController, AnnouncementsCompanyController, SupportTicketsController,
} from './admin-support.controller';
import { SupportTicketsService } from './support-tickets.service';
import { AnnouncementsService } from './announcements.service';
import { AuditModule } from '../audit/audit.module';

/**
 * SaaS Admin Phase B (options 3 + 5): Support Tickets and Announcements.
 * Integrator: import AdminSupportModule in app.module.ts (DbModule and
 * AuditModule are global/imported the same way trial-requests does).
 */
@Module({
  imports: [AuditModule],
  controllers: [SupportTicketsController, AnnouncementsAdminController, AnnouncementsCompanyController],
  providers: [SupportTicketsService, AnnouncementsService],
})
export class AdminSupportModule {}
