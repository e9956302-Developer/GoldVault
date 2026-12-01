import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
import { GoldCastJewelleryService } from './goldcastjewellery.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class GcjLineDto {
  @IsString() productId: string;
  @IsNumberString() castWeight: string;
  @IsOptional() @IsNumberString() noOfPieces?: string;
  @IsOptional() @IsNumberString() mulFactor?: string;
  @IsOptional() @IsNumberString() divFactor?: string;
  @IsOptional() @IsNumberString() labourPerGram?: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateGcjDto {
  @IsString() branchId: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() receiveGold?: string;
  @IsOptional() @IsNumberString() receiveAmount?: string;
  @IsOptional() @IsNumberString() receiveLabour?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: GcjLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller('gold-cast-jewellery')
export class GoldCastJewelleryController {
  constructor(private readonly svc: GoldCastJewelleryService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) {
    return this.svc.list(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateGcjDto) {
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
