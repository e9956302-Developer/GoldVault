import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
import { GoldCastService } from './goldcast.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class GoldCastLineDto {
  @IsString() productId: string;
  @IsNumberString() castWeight: string;
  @IsOptional() @IsNumberString() wastePerTen?: string;
  @IsOptional() @IsNumberString() purityFactor?: string;
  @IsOptional() @IsNumberString() labourPerGram?: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateGoldCastDto {
  @IsString() branchId: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() receiveGold?: string;
  @IsOptional() @IsNumberString() receiveAmount?: string;
  @IsOptional() @IsNumberString() receiveLabour?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: GoldCastLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller('gold-cast')
export class GoldCastController {
  constructor(private readonly svc: GoldCastService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) {
    return this.svc.list(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateGoldCastDto) {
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
