import { Module } from '@nestjs/common';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

/**
 * SaaS subscription administration (admin batch SB1).
 * This slice owns subscription plan templates only; invoices, payments and
 * onboarding live in later SB1/SB2 slices. DbModule and AuditModule are
 * global, so no imports are needed here. Registered in AppModule by the
 * orchestrator.
 */
@Module({
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService],
})
export class SubscriptionsModule {}
