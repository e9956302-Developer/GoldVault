import { Module } from '@nestjs/common';
import { SubscriptionsOpsController } from './subscriptions-ops.controller';
import { SubscriptionsOpsService } from './subscriptions-ops.service';
import { RemindersService } from './reminders.service';
import { BranchPlanService } from './branch-plan.service';

/** SB2 operations: branch lifecycle, the company subscription view,
 *  notifications, and the hourly reminder job. The SubscriptionGuard itself
 *  is registered in AppModule (it must run after AuthGuard). */
@Module({
  controllers: [SubscriptionsOpsController],
  providers: [SubscriptionsOpsService, RemindersService, BranchPlanService],
  exports: [BranchPlanService],
})
export class SubscriptionsOpsModule {}
