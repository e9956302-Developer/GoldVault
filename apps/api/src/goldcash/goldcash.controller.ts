import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { GoldCashService } from './goldcash.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateGoldCashDto {
  @IsString() branchId: string;
  @IsIn(['receive', 'payment']) kind: 'receive' | 'payment';
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() gold1?: string;
  @IsOptional() @IsNumberString() amount1?: string;
  @IsOptional() @IsNumberString() gold2?: string;
  @IsOptional() @IsNumberString() amount2?: string;
  @IsOptional() convType?: 1 | 2 | 3;
  @IsOptional() @IsNumberString() goldConvert?: string;
  @IsOptional() @IsNumberString() amountConvert?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class UpdateGoldCashDto {
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() gold1?: string;
  @IsOptional() @IsNumberString() amount1?: string;
  @IsOptional() @IsNumberString() gold2?: string;
  @IsOptional() @IsNumberString() amount2?: string;
  @IsOptional() convType?: 1 | 2 | 3;
  @IsOptional() @IsNumberString() goldConvert?: string;
  @IsOptional() @IsNumberString() amountConvert?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('gold-cash')
export class GoldCashController {
  constructor(private readonly svc: GoldCashService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('kind') kind?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { kind, status, deleted: deleted === '1' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateGoldCashDto) {
    return this.svc.create(user, dto);
  }
  @Get(':id')
  getOne(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.getOne(user, id);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateGoldCashDto) {
    return this.svc.update(user, id, dto);
  }
  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) {
    return this.svc.delete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.post(user, id);
  }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) {
    return this.svc.returnDocument(user, id, dto);
  }
}
