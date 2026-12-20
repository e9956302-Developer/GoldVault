import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsBoolean, IsDateString, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { SubscriptionsOpsService } from './subscriptions-ops.service';
import { BranchPlanService } from './branch-plan.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

export class ExtendDto {
  // @Type: numeric guard stringifies months before the pipe (see plans DTO).
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) months?: number;
  @IsOptional() @IsDateString() newPeriodEnd?: string;
  @IsString() @MinLength(1) reason: string;
}
class ReasonDto {
  @IsString() @MinLength(1) reason: string;
}
class AssignPlanDto {
  @IsString() @MinLength(1) planId: string;
}
class RenewPlanDto {
  @IsOptional() @IsString() planId?: string;
}
class UpdateBranchDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() @MinLength(1) code?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  // Contact fields (0060) for the print/export header; null/blank clears.
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) email?: string | null;
}
class CreateBranchDto {
  @IsString() @MinLength(1) name: string;
  @IsString() @MinLength(1) code: string;
  @IsOptional() @IsString() planId?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) email?: string | null;
}

@Controller()
export class SubscriptionsOpsController {
  constructor(private readonly ops: SubscriptionsOpsService, private readonly branchPlan: BranchPlanService) {}

  @Get('admin/companies/:id/subscriptions')
  companySubscriptions(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.ops.companySubscriptions(user, id);
  }

  @Post('admin/branch-subscriptions/:id/extend')
  extend(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ExtendDto) {
    return this.ops.extend(user, id, dto);
  }

  @Post('admin/branch-subscriptions/:id/suspend')
  suspend(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.ops.suspend(user, id, dto);
  }

  @Post('admin/branch-subscriptions/:id/reactivate')
  reactivate(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.ops.reactivate(user, id);
  }

  @Post('admin/branch-subscriptions/:id/cancel')
  cancel(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.ops.cancel(user, id, dto);
  }

  // Per-branch packages (Batch 1): SaaS Admin assigns/changes/renews a
  // branch's package; preview feeds the Batch 2 price/credit confirm.
  @Post('admin/branches/:id/assign-plan')
  assignBranchPlan(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: AssignPlanDto) {
    return this.branchPlan.assignBranchPlan(user, id, dto.planId);
  }

  @Post('admin/branches/:id/renew')
  renewBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: RenewPlanDto) {
    return this.branchPlan.renewBranch(user, id, dto.planId);
  }

  @Get('admin/branches/:id/plan-preview')
  planPreview(
    @CurrentUser() user: AuthedUser,
    @Param('id') id: string,
    @Query('planId') planId: string,
    @Query('mode') mode?: string,
  ) {
    return this.branchPlan.planPreview(user, id, planId, mode === 'renew' ? 'renew' : 'assign');
  }

  // Owner ruling 11 Dec 2026: branches are added by the SaaS Admin only.
  @Post('admin/companies/:id/branches')
  createBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CreateBranchDto) {
    return this.branchPlan.createBranchForCompany(user, id, dto);
  }

  // SaaS Admin Branches page (Batch 1): platform branch register,
  // edit, soft delete/restore with guard rails.
  @Get('admin/branches')
  listAdminBranches(
    @CurrentUser() user: AuthedUser,
    @Query('companyId') companyId?: string,
    @Query('deleted') deleted?: string,
  ) {
    return this.branchPlan.listAdminBranches(user, { companyId, deleted: deleted === '1' });
  }

  @Patch('admin/branches/:id')
  updateAdminBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateBranchDto) {
    return this.branchPlan.updateAdminBranch(user, id, dto);
  }

  @Delete('admin/branches/:id')
  deleteAdminBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.branchPlan.deleteAdminBranch(user, id, dto.reason);
  }

  @Post('admin/branches/:id/restore')
  restoreAdminBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.branchPlan.restoreAdminBranch(user, id);
  }

  @Post('admin/companies/:id/assign-plan-all')
  assignPlanAll(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: AssignPlanDto) {
    return this.branchPlan.assignPlanAll(user, id, dto.planId);
  }

  @Get('company/subscription')
  mySubscription(@CurrentUser() user: AuthedUser) {
    return this.ops.mySubscription(user);
  }

  @Get('notifications')
  myNotifications(@CurrentUser() user: AuthedUser, @Query('unread') unread?: string) {
    return this.ops.myNotifications(user, unread === '1');
  }

  @Post('notifications/:id/read')
  markRead(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.ops.markNotificationRead(user, id);
  }
}
