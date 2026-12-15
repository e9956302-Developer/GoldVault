import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}

  @Get('branch')
  branch(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string) {
    return this.svc.branch(user, branchId);
  }

  @Get('business-summary')
  businessSummary(
    @CurrentUser() user: AuthedUser,
    @Query('branchIds') branchIds?: string | string[],
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.businessSummary(user, { branchIds, period, from, to });
  }
}
