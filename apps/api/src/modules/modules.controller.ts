import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsEmail, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { ModulesService } from './modules.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateCompanyDto {
  @IsString() @MinLength(1) name: string;
  /** Suggested company code from the create form (owner, 11 Dec 2026). */
  @IsOptional() @IsString() code?: string;
  @IsString() @MinLength(1) branchName: string;
  @IsString() @MinLength(1) branchCode: string;
  @IsString() @MinLength(1) adminName: string;
  @IsEmail() adminEmail: string;
  @IsString() @MinLength(8) adminPassword: string;
  /** Optional: assign a subscription plan atomically at onboarding (SB1). */
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsDateString() startDate?: string;
  // Contact fields (0060) for the print/export header; all optional.
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) email?: string | null;
  @IsOptional() @IsString() @MaxLength(300) website?: string | null;
  @IsOptional() @IsString() @MaxLength(500) branchAddress?: string | null;
  @IsOptional() @IsString() @MaxLength(40) branchPhone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) branchEmail?: string | null;
}
class SetModulesDto {
  @IsArray() modules: string[];
}
class CreateAdminAccountDto {
  @IsString() @MinLength(1) name: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) password: string;
}
class ResetAdminPasswordDto {
  @IsString() @MinLength(8) newPassword: string;
  @IsOptional() @IsBoolean() resetTotp?: boolean;
}
class DeleteAdminAccountDto {
  @IsString() @MinLength(3) reason: string;
}
class SetThemeDto {
  @IsString() @MinLength(1) themeKey: string;
}
class SetCompanyContactDto {
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(254) email?: string | null;
  @IsOptional() @IsString() @MaxLength(300) website?: string | null;
}

@Controller()
export class ModulesController {
  constructor(private readonly modules: ModulesService) {}

  @Get('company/profile')
  myCompanyProfile(@CurrentUser() user: AuthedUser) {
    return this.modules.myCompanyProfile(user);
  }

  @Patch('company/theme')
  setTheme(@CurrentUser() user: AuthedUser, @Body() dto: SetThemeDto) {
    return this.modules.setTheme(user, dto.themeKey);
  }

  @Patch('company/contact')
  setCompanyContact(@CurrentUser() user: AuthedUser, @Body() dto: SetCompanyContactDto) {
    return this.modules.setCompanyContact(user, dto);
  }

  // ----- SaaS Admin accounts (Part 1, REQ-140) -----
  @Get('admin/accounts')
  listAdminAccounts(@CurrentUser() user: AuthedUser, @Query('deleted') deleted?: string) {
    return this.modules.listAdminAccounts(user, deleted === '1' || deleted === 'true');
  }
  @Post('admin/accounts')
  createAdminAccount(@CurrentUser() user: AuthedUser, @Body() dto: CreateAdminAccountDto) {
    return this.modules.createAdminAccount(user, dto);
  }
  @Post('admin/accounts/:id/reset-password')
  resetAdminPassword(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ResetAdminPasswordDto) {
    return this.modules.resetAdminPassword(user, id, dto);
  }
  @Delete('admin/accounts/:id')
  deleteAdminAccount(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteAdminAccountDto) {
    return this.modules.deleteAdminAccount(user, id, dto.reason);
  }
  @Post('admin/accounts/:id/restore')
  restoreAdminAccount(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.modules.restoreAdminAccount(user, id);
  }

  @Get('modules')
  myModules(@CurrentUser() user: AuthedUser) {
    return this.modules.myModules(user);
  }

  @Get('admin/companies')
  listCompanies(@CurrentUser() user: AuthedUser, @Query('deleted') deleted?: string) {
    return this.modules.listCompanies(user, deleted === '1' || deleted === 'true');
  }

  @Delete('admin/companies/:id')
  deleteCompany(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteAdminAccountDto) {
    return this.modules.deleteCompany(user, id, dto.reason);
  }

  @Post('admin/companies/:id/restore')
  restoreCompany(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.modules.restoreCompany(user, id);
  }

  @Post('admin/companies')
  createCompany(@CurrentUser() user: AuthedUser, @Body() dto: CreateCompanyDto) {
    return this.modules.createCompany(user, dto);
  }

  @Get('admin/companies/:id/modules')
  companyModules(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.modules.companyModules(user, id);
  }

  @Post('admin/companies/:id/modules')
  setCompanyModules(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetModulesDto) {
    return this.modules.setCompanyModules(user, id, dto.modules);
  }
}
