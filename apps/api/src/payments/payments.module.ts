import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

/**
 * Subscription payments & invoices (admin batch SB2): the SaaS approval
 * queue, verified-payment recording, reversals, and the company-side
 * invoice view + payment submission (the renewal path). DbModule and
 * AuditModule are global, so no imports are needed here. Registered in
 * AppModule by the orchestrator.
 */
@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService],
})
export class PaymentsModule {}
