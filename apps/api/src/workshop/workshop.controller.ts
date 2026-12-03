import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { WorkshopService } from './workshop.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class IssueLineDto {
  @IsString() productId: string;
  @IsOptional() @IsNumberString() purity?: string;
  @IsOptional() @IsNumberString() qty?: string;
  @IsNumberString() weight: string;
  @IsOptional() @IsIn(['stock', 'customer']) source?: string;
}
class CreateJobDto {
  @IsString() branchId: string;
  @IsOptional() @IsString() karigarEmployeeId?: string;
  @IsOptional() @IsString() karigarPartyId?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() workDescription?: string;
  @IsOptional() @IsDateString() expectedReturnDate?: string;
  @IsOptional() @IsString() linkedOrderRef?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: IssueLineDto[];
}
class SettleDto {
  @IsNumberString() amount: string;
  @IsNumberString() waive: string;
  @IsNumberString() chargeGold: string;
  @IsNumberString() chargeCashWeight: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsString() reason?: string;
}
class ReturnLineDto {
  @IsString() productId: string;
  @IsOptional() @IsIn(['finished', 'extra']) kind?: string;
  @IsOptional() @IsNumberString() qty?: string;
  @IsNumberString() weight: string;
}
class AddReturnDto {
  @IsDateString() returnDate: string;
  @IsArray() lines: ReturnLineDto[];
  @IsOptional() settle?: SettleDto;
  @IsOptional() @IsString() narration?: string;
}
class CloseDto { @IsOptional() settle?: SettleDto; }
class UpdateJobDto {
  @IsOptional() @IsString() karigarEmployeeId?: string;
  @IsOptional() @IsString() karigarPartyId?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() workDescription?: string;
  @IsOptional() @IsDateString() expectedReturnDate?: string;
  @IsOptional() @IsString() linkedOrderRef?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: IssueLineDto[];
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('workshop')
export class WorkshopController {
  constructor(private readonly svc: WorkshopService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { status, deleted: deleted === '1' });
  }
  @Get('karigars')
  karigarBalances(@CurrentUser() user: AuthedUser) { return this.svc.karigarBalances(user); }
  @Get('loss-entries')
  lossEntries(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string) { return this.svc.lossEntries(user, branchId); }
  @Get('pending-charges')
  pendingCharges(@CurrentUser() user: AuthedUser) { return this.svc.pendingCharges(user); }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateJobDto) { return this.svc.update(user, id, dto); }
  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.delete(user, id, dto.reason); }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restore(user, id); }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJobDto) { return this.svc.create(user, dto); }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post(':id/returns')
  addReturn(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: AddReturnDto) { return this.svc.addReturn(user, id, dto); }
  @Post(':id/close')
  close(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CloseDto) { return this.svc.close(user, id, dto); }
}
