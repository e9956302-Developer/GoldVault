import { Module } from '@nestjs/common';
import { LeadsController, RemindersController, RenewalsController } from './admin-crm.controller';
import { RemindersService } from './reminders.service';
import { LeadsService } from './leads.service';
import { RenewalsService } from './renewals.service';

// SaaS Admin Phase A: Reminders + Leads + Renewals (migration 0074).
// INTEGRATOR: register AdminCrmModule in app.module.ts imports —
// this lane does not edit that shared file.
@Module({
  controllers: [RemindersController, LeadsController, RenewalsController],
  providers: [RemindersService, LeadsService, RenewalsService],
})
export class AdminCrmModule {}
