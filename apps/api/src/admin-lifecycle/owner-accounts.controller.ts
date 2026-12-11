import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { AdminLifecycleService } from './admin-lifecycle.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateOwnerAccountDto {
  @IsString() @MinLength(1) name: string;
  @IsEmail() email: string;
  @IsOptional() @IsString() @MinLength(8) temporaryPassword?: string;
}
class UpdateOwnerAccountDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsEmail() email?: string;
}
class ReasonDto {
  @IsString() @MinLength(1) reason: string;
}
class OptionalReasonDto {
  @IsOptional() @IsString() reason?: string;
}

/**
 * Owner Accounts page API (11 Dec 2026): the platform register of company
 * Owner (Company Admin) accounts plus every Owner-account action. The
 * create route hangs off the company; everything else off the account.
 * All platform-only (enforced in the service).
 */
@Controller()
export class OwnerAccountsController {
  constructor(private readonly lifecycle: AdminLifecycleService) {}

  @Get('admin/owner-accounts')
  list(
    @CurrentUser() user: AuthedUser,
    @Query('companyId') companyId?: string,
    @Query('deleted') deleted?: string,
  ) {
    return this.lifecycle.listOwnerAccounts(user, { companyId, deleted: deleted === '1' });
  }

  @Post('admin/companies/:id/owners')
  create(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CreateOwnerAccountDto) {
    return this.lifecycle.createOwnerAccount(user, id, dto);
  }

  @Patch('admin/owner-accounts/:id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateOwnerAccountDto) {
    return this.lifecycle.updateOwnerAccount(user, id, dto);
  }

  @Post('admin/owner-accounts/:id/suspend')
  suspend(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: OptionalReasonDto) {
    return this.lifecycle.suspendOwnerAccount(user, id, dto ?? {});
  }

  @Post('admin/owner-accounts/:id/reactivate')
  reactivate(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.lifecycle.reactivateOwnerAccount(user, id);
  }

  @Delete('admin/owner-accounts/:id')
  remove(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.lifecycle.deleteOwnerAccount(user, id, dto);
  }

  @Post('admin/owner-accounts/:id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.lifecycle.restoreOwnerAccount(user, id);
  }

  @Post('admin/owner-accounts/:id/reset-password')
  resetPassword(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.lifecycle.resetOwnerAccountPassword(user, id);
  }

  @Post('admin/owner-accounts/:id/reset-authenticator')
  resetAuthenticator(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.lifecycle.resetOwnerAccountAuthenticator(user, id);
  }
}
