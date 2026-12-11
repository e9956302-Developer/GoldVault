import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AdminOverviewService } from './admin-overview.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

/**
 * SaaS overview + deleted-records console routes (admin batch SB4).
 * Platform-only — enforced in the service. Paths are explicit (no
 * controller prefix) following the payments module's shape, and none of
 * them collide with the existing admin/companies, admin/plans or
 * admin/payments routes.
 */
@Controller()
export class AdminOverviewController {
  constructor(private readonly overviewService: AdminOverviewService) {}

  @Get('admin/overview')
  overview(@CurrentUser() user: AuthedUser) {
    return this.overviewService.overview(user);
  }

  @Get('admin/login-logs')
  loginLogs(@CurrentUser() user: AuthedUser,
            @Query('email') email?: string, @Query('success') success?: string,
            @Query('from') from?: string, @Query('to') to?: string,
            @Query('limit') limit?: string) {
    return this.overviewService.listLoginLogs(user, { email, success, from, to, limit: limit ? Number(limit) : undefined });
  }

  @Get('admin/login-logs/summary')
  loginLogsSummary(@CurrentUser() user: AuthedUser) {
    return this.overviewService.loginLogsSummary(user);
  }

  @Get('admin/deleted/summary')
  deletedSummary(@CurrentUser() user: AuthedUser, @Query('companyId') companyId?: string) {
    return this.overviewService.deletedSummary(user, companyId);
  }

  @Get('admin/deleted')
  listDeleted(
    @CurrentUser() user: AuthedUser,
    @Query('entity') entity: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.overviewService.listDeleted(user, entity, companyId);
  }

  @Post('admin/deleted/:entity/:id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('entity') entity: string, @Param('id') id: string) {
    return this.overviewService.restore(user, entity, id);
  }
}
