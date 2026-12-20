import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';
import { SupportTicketsService } from './support-tickets.service';
import { AnnouncementsService } from './announcements.service';

class CreateTicketDto {
  @IsString() @MinLength(1) companyId: string;
  @IsOptional() @IsString() branchId?: string | null;
  @IsString() @MinLength(2) reportedByName: string;
  @IsOptional() @IsString() reportedByPhone?: string | null;
  @IsOptional() @IsString() reportedByEmail?: string | null;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() priority?: string;
  @IsString() @MinLength(3) subject: string;
  @IsString() @MinLength(3) description: string;
  @IsOptional() @IsString() assignedAdminId?: string | null;
}
class UpdateTicketDto {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() branchId?: string | null;
  @IsOptional() @IsString() reportedByName?: string;
  @IsOptional() @IsString() reportedByPhone?: string | null;
  @IsOptional() @IsString() reportedByEmail?: string | null;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() priority?: string;
  @IsOptional() @IsString() subject?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() assignedAdminId?: string | null;
}
class AssignDto {
  @IsOptional() @IsString() assignedAdminId?: string | null;
}
class StatusDto {
  @IsString() @MinLength(1) status: string;
}
class ReplyDto {
  @IsString() @MinLength(1) body: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() isInternalNote?: boolean;
}
class UpdateReplyDto {
  @IsString() @MinLength(1) body: string;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}
class CreateAnnouncementDto {
  @IsString() @MinLength(3) title: string;
  @IsString() @MinLength(3) body: string;
  @IsOptional() @IsString() audience?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) companyIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) planIds?: string[];
  @IsOptional() @IsString() startsAt?: string | null;
  @IsOptional() @IsString() endsAt?: string | null;
  @IsOptional() @IsString() priority?: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() isActive?: boolean;
}
class UpdateAnnouncementDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() body?: string;
  @IsOptional() @IsString() audience?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) companyIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) planIds?: string[];
  @IsOptional() @IsString() startsAt?: string | null;
  @IsOptional() @IsString() endsAt?: string | null;
  @IsOptional() @IsString() priority?: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() isActive?: boolean;
}

/** SaaS Admin support tickets (Phase B, option 3). Platform-only in the
 *  service; company-side submit/view is a later phase. */
@Controller('admin/support-tickets')
export class SupportTicketsController {
  constructor(private readonly svc: SupportTicketsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('companyId') companyId?: string,
    @Query('assignedAdminId') assignedAdminId?: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.svc.list(user, {
      status, priority, companyId, assignedAdminId,
      includeDeleted: includeDeleted === 'true',
    });
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.svc.summary(user);
  }

  @Get('options')
  options(@CurrentUser() user: AuthedUser) {
    return this.svc.options(user);
  }

  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateTicketDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.detail(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateTicketDto) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/assign')
  assign(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: AssignDto) {
    return this.svc.assign(user, id, dto.assignedAdminId?.trim() || null);
  }

  @Post(':id/status')
  setStatus(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: StatusDto) {
    return this.svc.setStatus(user, id, dto.status);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.reopen(user, id);
  }

  @Post(':id/replies')
  reply(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReplyDto) {
    return this.svc.reply(user, id, dto);
  }

  @Patch(':id/replies/:replyId')
  updateReply(
    @CurrentUser() user: AuthedUser, @Param('id') id: string,
    @Param('replyId') replyId: string, @Body() dto: UpdateReplyDto,
  ) {
    return this.svc.updateReply(user, id, replyId, dto.body);
  }

  @Delete(':id/replies/:replyId')
  removeReply(
    @CurrentUser() user: AuthedUser, @Param('id') id: string,
    @Param('replyId') replyId: string, @Body() dto: DeleteDto,
  ) {
    return this.svc.removeReply(user, id, replyId, dto.reason);
  }

  @Post(':id/replies/:replyId/restore')
  restoreReply(
    @CurrentUser() user: AuthedUser, @Param('id') id: string,
    @Param('replyId') replyId: string,
  ) {
    return this.svc.restoreReply(user, id, replyId);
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

/** SaaS Admin announcements (Phase B, option 5). Platform-only. */
@Controller('admin/announcements')
export class AnnouncementsAdminController {
  constructor(private readonly svc: AnnouncementsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('audience') audience?: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.svc.list(user, { audience, includeDeleted: includeDeleted === 'true' });
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.svc.summary(user);
  }

  @Get('options')
  options(@CurrentUser() user: AuthedUser) {
    return this.svc.options(user);
  }

  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateAnnouncementDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.detail(user, id);
  }

  @Get(':id/reads')
  reads(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.reads(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateAnnouncementDto) {
    return this.svc.update(user, id, dto);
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

/** Company-facing announcement banner API: live announcements for the
 *  signed-in company user + mark-read. Platform accounts get []. */
@Controller('announcements')
export class AnnouncementsCompanyController {
  constructor(private readonly svc: AnnouncementsService) {}

  @Get('active')
  active(@CurrentUser() user: AuthedUser) {
    return this.svc.activeForCompany(user);
  }

  @Post(':id/read')
  markRead(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.markRead(user, id);
  }
}
