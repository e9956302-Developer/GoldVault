import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
import { ConversionsService } from './conversions.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateConversionDto {
  @IsString() branchId: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsIn(['G', 'A']) direction: string;
  @IsOptional() @IsNumberString() convGold?: string;
  @IsOptional() @IsNumberString() convAmount?: string;
  @IsNumberString() goldRate: string;
  @IsOptional() @IsString() narration?: string;
}
class ScLineDto {
  @IsString() productId: string;
  @IsOptional() @IsNumberString() qty?: string;
  @IsOptional() @IsNumberString() weight?: string;
}
class CreateScDto {
  @IsString() branchId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
  // Generalized shape (decision 24): stock leaving / stock entering.
  @IsOptional() @IsArray() outLines?: ScLineDto[];
  @IsOptional() @IsArray() inLines?: ScLineDto[];
  // Legacy single-target shape, still accepted.
  @IsOptional() @IsString() targetProductId?: string;
  @IsOptional() @IsNumberString() qtyUp?: string;
  @IsOptional() @IsNumberString() weightIn?: string;
  @IsOptional() @IsArray() lines?: ScLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller()
export class ConversionsController {
  constructor(private readonly svc: ConversionsService) {}

  @Get('gold-conversions')
  listConversions(@CurrentUser() user: AuthedUser) { return this.svc.list(user, 'conversion_documents'); }
  @Post('gold-conversions')
  createConversion(@CurrentUser() user: AuthedUser, @Body() dto: CreateConversionDto) { return this.svc.createConversion(user, dto); }
  @Post('gold-conversions/:id/post')
  postConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postConversion(user, id); }
  @Post('gold-conversions/:id/return')
  returnConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnConversion(user, id, dto); }

  @Get('stock-conversions')
  listStockConversions(@CurrentUser() user: AuthedUser) { return this.svc.list(user, 'stock_conversion_documents'); }
  @Post('stock-conversions')
  createStockConversion(@CurrentUser() user: AuthedUser, @Body() dto: CreateScDto) { return this.svc.createStockConversion(user, dto); }
  @Post('stock-conversions/:id/post')
  postStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postStockConversion(user, id); }
  @Post('stock-conversions/:id/return')
  returnStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnStockConversion(user, id, dto); }
}
