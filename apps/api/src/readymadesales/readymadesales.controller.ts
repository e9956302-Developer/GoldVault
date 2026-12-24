import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { ReadyMadeSalesService } from './readymadesales.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateTagDto {
  @IsString() branchId: string;
  @IsOptional() @IsString() counterId?: string;
  @IsString() productId: string;
  @IsOptional() @IsString() tagNo?: string;
  @IsNumberString() grossWeight: string;
  @IsNumberString() netWeight: string;
  @IsNumberString() purity: string;
  @IsOptional() @IsNumberString() labour?: string;
  @IsOptional() @IsNumberString() stoneCharges?: string;
}
class UpdateTagDto {
  @IsOptional() @IsString() branchId?: string;
  // Same counter only — a counter move is an approved stock transfer.
  @IsOptional() @IsString() counterId?: string;
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsString() tagNo?: string;
  @IsOptional() @IsNumberString() grossWeight?: string;
  @IsOptional() @IsNumberString() netWeight?: string;
  @IsOptional() @IsNumberString() purity?: string;
  @IsOptional() @IsNumberString() labour?: string;
  @IsOptional() @IsNumberString() stoneCharges?: string;
}
class DeleteItemDto {
  @IsString() @MinLength(1) reason: string;
}
class SaleLineDto {
  @IsString() stockItemId: string;
  @IsOptional() @IsNumberString() discount?: string;
}
class CreateSaleDto {
  @IsString() branchId: string;
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string; // omitted/blank = branch gold rate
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
class UpdateSaleDto {
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() receivedAmount?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: SaleLineDto[];
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller()
export class ReadyMadeSalesController {
  constructor(private readonly svc: ReadyMadeSalesService) {}

  @Post('stock-items')
  createTag(@CurrentUser() user: AuthedUser, @Body() dto: CreateTagDto) { return this.svc.createTag(user, dto); }
  @Get('stock-items')
  listItems(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string, @Query('picker') picker?: string) {
    // picker=1: minimal tag list for a sale (sales.create/add may
    // read it without stock_items.view — separate pages, 17 Dec 2026).
    return this.svc.listItems(user, branchId, status, deleted === '1', picker === '1');
  }
  @Get('stock-items/by-tag/:tagNo')
  getByTag(@CurrentUser() user: AuthedUser, @Param('tagNo') tagNo: string) { return this.svc.getByTag(user, tagNo); }
  @Get('stock-items/:id')
  getItem(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getItem(user, id); }
  @Patch('stock-items/:id')
  updateItem(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateTagDto) { return this.svc.updateItem(user, id, dto); }
  @Post('stock-items/:id/restore')
  restoreItem(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreItem(user, id); }
  @Delete('stock-items/:id')
  deleteItem(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteItemDto) { return this.svc.deleteItem(user, id, dto.reason); }

  @Get('sales')
  list(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post('sales')
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateSaleDto) { return this.svc.create(user, dto); }
  @Get('sales/:id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Patch('sales/:id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateSaleDto) { return this.svc.update(user, id, dto); }
  @Delete('sales/:id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.delete(user, id, dto.reason); }
  @Post('sales/:id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restore(user, id); }
  @Post('sales/:id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post('sales/:id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
