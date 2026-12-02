import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
import { ReadyMadeSalesService } from './readymadesales.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateTagDto {
  @IsString() branchId: string;
  @IsString() productId: string;
  @IsOptional() @IsString() tagNo?: string;
  @IsNumberString() grossWeight: string;
  @IsNumberString() netWeight: string;
  @IsNumberString() purity: string;
  @IsOptional() @IsNumberString() labour?: string;
  @IsOptional() @IsNumberString() stoneCharges?: string;
}
class SaleLineDto {
  @IsString() stockItemId: string;
  @IsNumberString() goldRate: string;
  @IsOptional() @IsNumberString() discount?: string;
}
class CreateSaleDto {
  @IsString() branchId: string;
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() receivedAmount?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: SaleLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller()
export class ReadyMadeSalesController {
  constructor(private readonly svc: ReadyMadeSalesService) {}

  @Post('stock-items')
  createTag(@CurrentUser() user: AuthedUser, @Body() dto: CreateTagDto) { return this.svc.createTag(user, dto); }
  @Get('stock-items')
  listItems(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string) {
    return this.svc.listItems(user, branchId, status);
  }
  @Get('stock-items/by-tag/:tagNo')
  getByTag(@CurrentUser() user: AuthedUser, @Param('tagNo') tagNo: string) { return this.svc.getByTag(user, tagNo); }

  @Get('sales')
  list(@CurrentUser() user: AuthedUser) { return this.svc.list(user); }
  @Post('sales')
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateSaleDto) { return this.svc.create(user, dto); }
  @Post('sales/:id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post('sales/:id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
