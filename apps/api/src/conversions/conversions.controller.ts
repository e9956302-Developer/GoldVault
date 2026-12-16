import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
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
  @IsOptional() @IsNumberString() goldRate?: string; // omitted/blank = branch gold rate
  @IsOptional() @IsString() narration?: string;
}
class UpdateConversionDto {
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsIn(['G', 'A']) direction: string;
  @IsOptional() @IsNumberString() convGold?: string;
  @IsOptional() @IsNumberString() convAmount?: string;
  @IsOptional() @IsNumberString() goldRate?: string; // omitted/blank = branch gold rate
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
class UpdateScDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
  @IsOptional() @IsArray() outLines?: ScLineDto[];
  @IsOptional() @IsArray() inLines?: ScLineDto[];
  @IsOptional() @IsString() targetProductId?: string;
  @IsOptional() @IsNumberString() qtyUp?: string;
  @IsOptional() @IsNumberString() weightIn?: string;
  @IsOptional() @IsArray() lines?: ScLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller()
export class ConversionsController {
  constructor(private readonly svc: ConversionsService) {}

  @Get('gold-conversions')
  listConversions(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, 'conversion_documents', { status, deleted: deleted === '1' });
  }
  @Post('gold-conversions')
  createConversion(@CurrentUser() user: AuthedUser, @Body() dto: CreateConversionDto) { return this.svc.createConversion(user, dto); }
  @Get('gold-conversions/:id')
  getConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getConversion(user, id); }
  @Patch('gold-conversions/:id')
  updateConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateConversionDto) { return this.svc.updateConversion(user, id, dto); }
  @Delete('gold-conversions/:id')
  deleteConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteConversion(user, id, dto.reason); }
  @Post('gold-conversions/:id/restore')
  restoreConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreConversion(user, id); }
  @Post('gold-conversions/:id/post')
  postConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postConversion(user, id); }
  @Post('gold-conversions/:id/return')
  returnConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnConversion(user, id, dto); }

  @Get('stock-conversions')
  listStockConversions(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, 'stock_conversion_documents', { status, deleted: deleted === '1' });
  }
  @Post('stock-conversions')
  createStockConversion(@CurrentUser() user: AuthedUser, @Body() dto: CreateScDto) { return this.svc.createStockConversion(user, dto); }
  @Get('stock-conversions/:id')
  getStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getStockConversion(user, id); }
  @Patch('stock-conversions/:id')
  updateStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateScDto) { return this.svc.updateStockConversion(user, id, dto); }
  @Delete('stock-conversions/:id')
  deleteStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteStockConversion(user, id, dto.reason); }
  @Post('stock-conversions/:id/restore')
  restoreStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreStockConversion(user, id); }
  @Post('stock-conversions/:id/post')
  postStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postStockConversion(user, id); }
  @Post('stock-conversions/:id/return')
  returnStockConversion(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnStockConversion(user, id, dto); }
}
