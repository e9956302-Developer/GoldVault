import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';
import { RemindersService } from './reminders.service';
import { LeadsService } from './leads.service';
import { RenewalsService } from './renewals.service';

// SaaS Admin Phase A (options 1 Reminders, 2 Leads, 4 Renewals).
// DTOs only whitelist shape; typed validation (mobile 03XX-XXXXXXX
// with +92 normalised, phone mobile-or-landline, strict email) runs
// in the services via common/validate, same as trial-requests.

class ReminderDto {
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() details?: string | null;
  @IsOptional() @IsString() person?: string | null;
  @IsOptional() @IsString() companyName?: string | null;
  @IsOptional() @IsString() phone?: string | null;
  @IsOptional() @IsString() whatsapp?: string | null;
  @IsOptional() @IsString() email?: string | null;
  @IsOptional() @IsString() remindAt?: string;
  @IsOptional() @IsString() repeat?: string;
  @IsOptional() @IsString() priority?: string;
  @IsOptional() @IsString() leadId?: string | null;
}
class CompleteReminderDto {
  @IsOptional() @IsBoolean() forceDone?: boolean;
}
class SnoozeReminderDto {
  @IsOptional() @IsString() until?: string;
  // Whole/fractional hours; the numeric guard may stringify counts,
  // so shape stays open and the service validates the value.
  @IsOptional() hours?: number | string;
}
class LeadDto {
  @IsOptional() @IsString() person?: string;
  @IsOptional() @IsString() shop?: string | null;
  @IsOptional() @IsString() city?: string | null;
  @IsOptional() @IsString() phone?: string | null;
  @IsOptional() @IsString() whatsapp?: string | null;
  @IsOptional() @IsString() email?: string | null;
  @IsOptional() @IsString() source?: string | null;
  @IsOptional() @IsString() interestedPlanId?: string | null;
  // Numeric guard normalises *count fields to strings; service vInt's it.
  @IsOptional() branchesCount?: number | string | null;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsString() followUpAt?: string | null;
  @IsOptional() @IsBoolean() allowDuplicate?: boolean;
}
class ConvertLeadDto {
  @IsOptional() @IsString() companyId?: string | null;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}

@Controller('admin/reminders')
export class RemindersController {
  constructor(private readonly svc: RemindersService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('due') due?: string,
    @Query('tzOffset') tzOffset?: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.svc.list(user, { status, type, due, tzOffset, includeDeleted: includeDeleted === 'true' });
  }

  @Get('due-count')
  dueCount(@CurrentUser() user: AuthedUser, @Query('tzOffset') tzOffset?: string) {
    return this.svc.dueCount(user, tzOffset);
  }

  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: ReminderDto) {
    return this.svc.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReminderDto) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/complete')
  complete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CompleteReminderDto) {
    return this.svc.complete(user, id, !!dto?.forceDone);
  }

  @Post(':id/snooze')
  snooze(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SnoozeReminderDto) {
    return this.svc.snooze(user, id, dto ?? {});
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.reopen(user, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.svc.remove(user, id, dto.reason);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
}

@Controller('admin/leads')
export class LeadsController {
  constructor(private readonly svc: LeadsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('status') status?: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.svc.list(user, { status, includeDeleted: includeDeleted === 'true' });
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.svc.summary(user);
  }

  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: LeadDto) {
    return this.svc.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: LeadDto) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/convert')
  convert(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ConvertLeadDto) {
    return this.svc.convert(user, id, dto ?? {});
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.svc.remove(user, id, dto.reason);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
}

@Controller('admin/renewals')
export class RenewalsController {
  constructor(private readonly svc: RenewalsService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('bucket') bucket?: string) {
    return this.svc.list(user, bucket);
  }
}
