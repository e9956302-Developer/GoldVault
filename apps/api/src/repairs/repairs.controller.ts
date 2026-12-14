import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
import { RepairsService } from './repairs.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateRepairDto {
  @IsOptional() @IsString() branchId?: string; // defaults to the caller's branch
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsString() itemDescription: string;
  @IsOptional() @IsString() intakePhotoRef?: string;
  @IsOptional() @IsNumberString() grossWeightIntake?: string;
  @IsOptional() @IsString() problem?: string;
  @IsOptional() @IsNumberString() estimatedCharges?: string;
  @IsOptional() @IsDateString() promisedDate?: string;
  @IsOptional() @IsString() narration?: string;
}
class StatusDto {
  @IsIn(['in_workshop', 'ready']) status: string;
  @IsOptional() @IsString() workshopJobId?: string;
}
class DeliverDto {
  @IsNumberString() finalCharges: string;
  @IsOptional() @IsNumberString() paidAmount?: string;
  @IsNumberString() deliveryWeight: string;
  @IsOptional() @IsString() counterSessionId?: string;
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller('repairs')
export class RepairsController {
  constructor(private readonly svc: RepairsService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, status, deleted === '1');
  }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateRepairDto) { return this.svc.create(user, dto); }
  @Post(':id/status')
  setStatus(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: StatusDto) { return this.svc.setStatus(user, id, dto); }
  @Post(':id/deliver')
  deliver(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeliverDto) { return this.svc.deliver(user, id, dto); }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
