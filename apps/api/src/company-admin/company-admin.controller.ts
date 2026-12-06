import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsEmail, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { CompanyAdminService } from './company-admin.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateBranchDto {
  @IsString() @MinLength(1) name: string;
  @IsString() @MinLength(1) code: string;
}
class UpdateBranchDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() @MinLength(1) code?: string;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}
class CreateStaffDto {
  @IsString() @MinLength(1) name: string;
  @IsEmail() loginEmail: string;
  @IsString() @MinLength(8) password: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) roleIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) branchIds?: string[];
  @IsOptional() @IsUUID() homeBranchId?: string;
}
class UpdateStaffDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsUUID() homeBranchId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class ResetPasswordDto {
  @IsString() @MinLength(8) newPassword: string;
}
class SetRolesDto {
  @IsArray() @IsUUID('4', { each: true }) roleIds: string[];
}
class SetBranchesDto {
  @IsArray() @IsUUID('4', { each: true }) branchIds: string[];
  @IsOptional() @IsUUID() primaryBranchId?: string;
}
class SetStaffRightsDto {
  // Entries are { right_key, effect: 'grant' | 'revoke' }; validated in the
  // service so the error names the exact problem (incl. the package cut).
  @IsArray() rights: { right_key: string; effect: string }[];
}
class RoleDto {
  @IsString() @MinLength(1) name: string;
}
class DeleteRoleDto {
  @IsString() @MinLength(3) reason: string;
}
class SetRightsDto {
  @IsArray() @IsString({ each: true }) rights: string[];
}

@Controller('company')
export class CompanyAdminController {
  constructor(private readonly admin: CompanyAdminService) {}

  // ---------- branches ----------
  @Get('branches')
  listBranches(@CurrentUser() user: AuthedUser, @Query('deleted') deleted = '') {
    return this.admin.listBranches(user, deleted === '1');
  }
  @Post('branches')
  createBranch(@CurrentUser() user: AuthedUser, @Body() dto: CreateBranchDto) {
    return this.admin.createBranch(user, dto);
  }
  @Patch('branches/:id')
  updateBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateBranchDto) {
    return this.admin.updateBranch(user, id, dto);
  }
  @Post('branches/:id/toggle-active')
  toggleBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.toggleBranchActive(user, id);
  }
  @Delete('branches/:id')
  deleteBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.admin.deleteBranch(user, id, dto.reason);
  }
  @Post('branches/:id/restore')
  restoreBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.restoreBranch(user, id);
  }

  // ---------- staff ----------
  @Get('staff')
  listStaff(@CurrentUser() user: AuthedUser, @Query('deleted') deleted = '') {
    return this.admin.listStaff(user, deleted === '1');
  }
  @Post('staff')
  createStaff(@CurrentUser() user: AuthedUser, @Body() dto: CreateStaffDto) {
    return this.admin.createStaff(user, dto as any);
  }
  @Patch('staff/:id')
  updateStaff(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateStaffDto) {
    return this.admin.updateStaff(user, id, dto as any);
  }
  @Post('staff/:id/reset-password')
  resetPassword(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ResetPasswordDto) {
    return this.admin.resetStaffPassword(user, id, dto.newPassword);
  }
  @Post('staff/:id/reset-totp')
  resetTotp(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.resetStaffTotp(user, id);
  }
  @Get('audit-log')
  auditLog(@CurrentUser() user: AuthedUser,
           @Query('branchId') branchId?: string, @Query('employeeId') employeeId?: string,
           @Query('entityTable') entityTable?: string, @Query('action') action?: string,
           @Query('from') from?: string, @Query('to') to?: string,
           @Query('search') search?: string,
           @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.admin.listAuditLog(user, {
      branchId, employeeId, entityTable, action, from, to, search,
      limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined,
    });
  }
  @Delete('staff/:id')
  deleteStaff(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.admin.deleteStaff(user, id, dto.reason);
  }
  @Post('staff/:id/restore')
  restoreStaff(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.restoreStaff(user, id);
  }
  @Put('staff/:id/roles')
  setStaffRoles(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetRolesDto) {
    return this.admin.setStaffRoles(user, id, dto.roleIds);
  }
  @Put('staff/:id/branches')
  setStaffBranches(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetBranchesDto) {
    return this.admin.setStaffBranches(user, id, dto.branchIds, dto.primaryBranchId);
  }
  @Get('staff/:id/rights')
  getStaffRights(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.getStaffRights(user, id);
  }
  @Put('staff/:id/rights')
  setStaffRights(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetStaffRightsDto) {
    return this.admin.setStaffRights(user, id, dto.rights);
  }

  // ---------- roles ----------
  @Get('roles')
  listRoles(@CurrentUser() user: AuthedUser, @Query('deleted') deleted = '') {
    return this.admin.listRoles(user, deleted === '1');
  }
  @Post('roles')
  createRole(@CurrentUser() user: AuthedUser, @Body() dto: RoleDto) {
    return this.admin.createRole(user, dto.name);
  }
  @Patch('roles/:id')
  renameRole(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: RoleDto) {
    return this.admin.renameRole(user, id, dto.name);
  }
  @Delete('roles/:id')
  deleteRole(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteRoleDto) {
    return this.admin.deleteRole(user, id, dto.reason);
  }
  @Post('roles/:id/restore')
  restoreRole(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.restoreRole(user, id);
  }
  @Get('roles/:id/rights')
  getRoleRights(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.getRoleRights(user, id);
  }
  @Put('roles/:id/rights')
  setRoleRights(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetRightsDto) {
    return this.admin.setRoleRights(user, id, dto.rights);
  }
}
