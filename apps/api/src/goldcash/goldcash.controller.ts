import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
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
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller('gold-cash')
export class GoldCashController {
  constructor(private readonly svc: GoldCashService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('kind') kind?: string) {
    return this.svc.list(user, kind);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateGoldCashDto) {
    return this.svc.create(user, dto);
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
