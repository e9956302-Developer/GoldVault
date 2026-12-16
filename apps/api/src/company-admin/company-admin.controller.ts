import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsArray, IsBoolean, IsEmail, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Response } from 'express';
import { CompanyAdminService } from './company-admin.service';
import { CompanyLogoService, COMPANY_LOGO_MAX_BYTES } from './company-logo.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class UpdateBranchDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() @MinLength(1) code?: string;
  // Contact fields (0060) for the print/export header; null/blank clears.
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) email?: string | null;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}
class CreateStaffDto {
  @IsString() @MinLength(1) name: string;
  @IsEmail() loginEmail: string;
  @IsString() @MinLength(8) password: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) roleIds?: string[];
  // Single branch (owner, 16 Dec 2026): branchId / branchIds /
  // homeBranchId are spellings of the employee's one branch; the
  // service refuses a payload naming two different branches.
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) branchIds?: string[];
  @IsOptional() @IsUUID() homeBranchId?: string;
}
class UpdateStaffDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) branchIds?: string[];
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
class RemoveLogoDto {
  @IsOptional() @IsString() reason?: string;
}

@Controller('company')
export class CompanyAdminController {
  constructor(
    private readonly admin: CompanyAdminService,
    private readonly logo: CompanyLogoService,
  ) {}

  // ---------- company logo/icon (owner, 15 Dec 2026) ----------
  // GET is readable by every signed-in user of the company (side-menu
  // icon beside the company name); writes are Owner/company_admin.manage
  // only, enforced in CompanyLogoService.
  @Get('logo')
  async getLogo(@CurrentUser() user: AuthedUser, @Res() res: Response) {
    const file = await this.logo.download(user);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('ETag', `"${file.attachmentId}"`);
    res.send(file.data);
  }
  @Post('logo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: COMPANY_LOGO_MAX_BYTES } }))
  uploadLogo(@CurrentUser() user: AuthedUser, @UploadedFile() file: any) {
    return this.logo.upload(user, file);
  }
  @Delete('logo')
  removeLogo(@CurrentUser() user: AuthedUser, @Body() dto: RemoveLogoDto) {
    return this.logo.remove(user, dto?.reason);
  }

  // ---------- branches (edit only — SaaS Admin adds branches, owner 11 Dec 2026) ----------
  @Get('branches')
  listBranches(@CurrentUser() user: AuthedUser, @Query('deleted') deleted = '') {
    return this.admin.listBranches(user, deleted === '1');
  }
  @Patch('branches/:id')
  updateBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateBranchDto) {
    return this.admin.updateBranch(user, id, dto);
  }
  @Post('branches/:id/toggle-active')
  toggleBranch(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.toggleBranchActive(user, id);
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
  @Get('staff/:id/permissions')
  getStaffPermissions(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.admin.getStaffPermissions(user, id);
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
