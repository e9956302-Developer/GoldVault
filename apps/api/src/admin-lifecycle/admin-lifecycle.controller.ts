import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { AdminLifecycleService } from './admin-lifecycle.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class UpdateCompanyDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() code?: string | null;
  @IsOptional() @IsString() softwareName?: string | null;
  @IsOptional() @IsString() tagline?: string | null;
  @IsOptional() @IsString() receiptFooter?: string | null;
  // Contact fields (0060) for the print/export header; null/blank clears.
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) email?: string | null;
  @IsOptional() @IsString() @MaxLength(300) website?: string | null;
}
class SuspendDto {
  @IsString() @MinLength(3) reason: string;
}
export class ExtendDto {
  // @Type: numeric guard stringifies days before the pipe (see plans DTO).
  @Type(() => Number) @IsInt() @Min(1) @Max(366) days: number;
  @IsOptional() @IsString() reason?: string;
}
class ResetOwnerPasswordDto {
  @IsString() @MinLength(8) newPassword: string;
  @IsOptional() @IsBoolean() resetTotp?: boolean;
}
export class OverridesDto {
  // null clears the override back to the plan's snapshotted limit.
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) branchLimitOverride?: number | null;
  @IsString() @MinLength(1) reason: string;
}

/**
 * Company lifecycle routes (SB1). ModulesController owns
 * GET/POST /admin/companies and GET/POST /admin/companies/:id/modules;
 * these routes add the detail view, edit, suspend/reactivate and overrides
 * without colliding with them.
 */
@Controller('admin/companies')
export class AdminLifecycleController {
  constructor(private readonly lifecycle: AdminLifecycleService) {}

  @Get(':id')
  companyDetail(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.lifecycle.companyDetail(user, id);
  }

  @Post(':id/owners/:employeeId/reset-password')
  resetOwnerPassword(
    @CurrentUser() user: AuthedUser,
    @Param('id') id: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: ResetOwnerPasswordDto,
  ) {
    return this.lifecycle.resetOwnerPassword(user, id, employeeId, dto);
  }

  @Patch(':id')
  updateCompany(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateCompanyDto) {
    return this.lifecycle.updateCompany(user, id, dto);
  }

  @Post(':id/suspend')
  suspendCompany(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SuspendDto) {
    return this.lifecycle.suspendCompany(user, id, dto);
  }

  @Post(':id/cancel')
  cancelCompany(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SuspendDto) {
    return this.lifecycle.cancelCompany(user, id, dto);
  }

  @Post(':id/extend-subscription')
  extendSubscription(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ExtendDto) {
    return this.lifecycle.extendSubscription(user, id, dto);
  }

  @Post(':id/reactivate')
  reactivateCompany(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.lifecycle.reactivateCompany(user, id);
  }

  @Patch(':id/overrides')
  setOverrides(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: OverridesDto) {
    return this.lifecycle.setOverrides(user, id, dto);
  }
}
