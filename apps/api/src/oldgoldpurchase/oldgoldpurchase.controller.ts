import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
import { OldGoldPurchaseService } from './oldgoldpurchase.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class OpLineDto {
  @IsOptional() @IsString() description?: string;
  @IsNumberString() grossWeight: string;
  @IsNumberString() purity: string;
  @IsOptional() @IsIn(['weight', 'percent']) deductionMode?: string;
  @IsOptional() @IsNumberString() deductionValue?: string;
  @IsNumberString() goldRate: string;
}
class WalkInDto {
  @IsString() name: string;
  @IsOptional() @IsString() cnic?: string;
  @IsOptional() @IsString() phone?: string;
}
class CreateOpDto {
  @IsString() branchId: string;
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() walkIn?: WalkInDto;
  @IsOptional() @IsString() sellerName?: string;
  @IsOptional() @IsString() sellerCnic?: string;
  @IsOptional() @IsString() sellerPhone?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() paidAmount?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: OpLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller('old-gold-purchase')
export class OldGoldPurchaseController {
  constructor(private readonly svc: OldGoldPurchaseService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) { return this.svc.list(user); }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateOpDto) { return this.svc.create(user, dto); }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
