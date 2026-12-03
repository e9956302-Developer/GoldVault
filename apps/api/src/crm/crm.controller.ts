import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { CrmService } from './crm.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class SaveTemplateDto {
  @IsIn(['balance_followup', 'order_ready', 'repair_ready', 'occasion', 'owner_summary']) kind: string;
  @IsString() body: string;
}
class SetActiveDto {
  @IsBoolean() isActive: boolean;
}
class SendDto {
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() @IsString() recipient?: string;
  @IsIn(['whatsapp', 'sms', 'email']) channel: string;
  @IsString() templateKind: string;
  @IsOptional() context?: Record<string, any>;
}
class NotifyReadyDto {
  @IsIn(['repair', 'order']) kind: 'repair' | 'order';
  @IsString() docId: string;
  @IsIn(['whatsapp', 'sms', 'email']) channel: string;
}

@Controller('crm')
export class CrmController {
  constructor(private readonly svc: CrmService) {}

  @Get('templates')
  listTemplates(@CurrentUser() user: AuthedUser) { return this.svc.listTemplates(user); }
  @Post('templates')
  saveTemplate(@CurrentUser() user: AuthedUser, @Body() dto: SaveTemplateDto) { return this.svc.saveTemplate(user, dto); }
  @Post('templates/:id/active')
  setTemplateActive(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetActiveDto) {
    return this.svc.setTemplateActive(user, id, dto.isActive);
  }
  @Post('send')
  send(@CurrentUser() user: AuthedUser, @Body() dto: SendDto) { return this.svc.send(user, dto); }
  @Get('log')
  messageLog(@CurrentUser() user: AuthedUser, @Query('partyId') partyId?: string) { return this.svc.messageLog(user, partyId); }
  @Get('followups')
  followups(@CurrentUser() user: AuthedUser, @Query('days') days?: string) {
    return this.svc.followups(user, days ? parseInt(days, 10) || 30 : 30);
  }
  @Get('occasions')
  occasions(@CurrentUser() user: AuthedUser, @Query('date') date: string) { return this.svc.occasions(user, date); }
  @Post('notify-ready')
  notifyReady(@CurrentUser() user: AuthedUser, @Body() dto: NotifyReadyDto) { return this.svc.notifyReady(user, dto); }
  @Get('owner-summary')
  ownerSummary(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string, @Query('date') date: string) {
    return this.svc.ownerSummary(user, branchId, date);
  }
}
