import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';
import { PlatformReportsService } from './platform-reports.service';
import { ActivityService } from './activity.service';
import { BackupStatusService } from './backup-status.service';

class RecordCheckDto {
  @IsString() kind: string;
  @IsString() status: string;
  @IsOptional() @IsString() checkedAt?: string;
  @IsOptional() @IsInt() @Min(0) sizeBytes?: number | null;
  @IsOptional() @IsString() note?: string | null;
}

class DeleteDto {
  @IsString() reason: string;
}

/**
 * SaaS Admin Phase C routes (options 6–8). Platform-only, enforced in
 * each service (admin/* bypasses the rights guard by design). Explicit
 * paths, no controller prefix — same shape as admin-overview.
 */
@Controller()
export class AdminPlatformController {
  constructor(
    private readonly reports: PlatformReportsService,
    private readonly activity: ActivityService,
    private readonly backup: BackupStatusService,
  ) {}

  @Get('admin/platform-reports')
  platformReports(@CurrentUser() user: AuthedUser) {
    return this.reports.platformReports(user);
  }

  @Get('admin/activity')
  listActivity(
    @CurrentUser() user: AuthedUser,
    @Query('type') type?: string,
    @Query('companyId') companyId?: string,
    @Query('actor') actor?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.activity.listActivity(user, {
      type, companyId, actor, q, from, to,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('admin/activity/companies')
  activityCompanies(@CurrentUser() user: AuthedUser) {
    return this.activity.listCompanies(user);
  }

  @Get('admin/backup-status')
  backupStatus(@CurrentUser() user: AuthedUser) {
    return this.backup.status(user);
  }

  @Get('admin/backup-status/checks')
  listChecks(@CurrentUser() user: AuthedUser, @Query('includeDeleted') includeDeleted?: string) {
    return this.backup.listChecks(user, includeDeleted === 'true');
  }

  @Post('admin/backup-status/checks')
  recordCheck(@CurrentUser() user: AuthedUser, @Body() dto: RecordCheckDto) {
    return this.backup.recordCheck(user, dto);
  }

  @Delete('admin/backup-status/checks/:id')
  removeCheck(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.backup.removeCheck(user, id, dto.reason);
  }

  @Post('admin/backup-status/checks/:id/restore')
  restoreCheck(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.backup.restoreCheck(user, id);
  }
}
