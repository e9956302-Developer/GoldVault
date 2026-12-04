import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsEmail, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { ModulesService } from './modules.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateCompanyDto {
  @IsString() @MinLength(1) name: string;
  @IsString() @MinLength(1) branchName: string;
  @IsString() @MinLength(1) branchCode: string;
  @IsString() @MinLength(1) adminName: string;
  @IsEmail() adminEmail: string;
  @IsString() @MinLength(8) adminPassword: string;
  /** Optional: assign a subscription plan atomically at onboarding (SB1). */
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsDateString() startDate?: string;
}
class SetModulesDto {
  @IsArray() modules: string[];
}
class SetThemeDto {
  @IsString() @MinLength(1) themeKey: string;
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

  @Get('modules')
  myModules(@CurrentUser() user: AuthedUser) {
    return this.modules.myModules(user);
  }

  @Get('admin/companies')
  listCompanies(@CurrentUser() user: AuthedUser) {
    return this.modules.listCompanies(user);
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
