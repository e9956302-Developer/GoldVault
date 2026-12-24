import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsNumberString, IsOptional, IsString, MinLength, ValidateNested } from 'class-validator';
import { OpeningsService } from './openings.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class BalanceLineDto {
  @IsString() partyId: string;
  @IsNumberString() gold: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsString() counterId?: string;
}
class StockLineDto {
  @IsString() productId: string;
  @IsNumberString() qty: string;
  @IsNumberString() weight: string;
  @IsOptional() @IsString() counterId?: string;
}
class CreateBalanceDocDto {
  @IsString() branchId: string;
  @IsDateString() asOfDate: string;
  @IsOptional() @IsBoolean() isAdjustment?: boolean;
  @IsOptional() @IsString() adjustmentReason?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => BalanceLineDto) lines: BalanceLineDto[];
}
class CreateStockDocDto {
  @IsString() branchId: string;
  @IsDateString() asOfDate: string;
  @IsOptional() @IsBoolean() isAdjustment?: boolean;
  @IsOptional() @IsString() adjustmentReason?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => StockLineDto) lines: StockLineDto[];
}
class UpdateBalanceDocDto {
  @IsDateString() asOfDate: string;
  @IsOptional() @IsBoolean() isAdjustment?: boolean;
  @IsOptional() @IsString() adjustmentReason?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => BalanceLineDto) lines: BalanceLineDto[];
}
class UpdateStockDocDto {
  @IsDateString() asOfDate: string;
  @IsOptional() @IsBoolean() isAdjustment?: boolean;
  @IsOptional() @IsString() adjustmentReason?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => StockLineDto) lines: StockLineDto[];
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('openings')
export class OpeningsController {
  constructor(private readonly openings: OpeningsService) {}

  @Get('balance')
  listBalance(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.openings.listBalanceDocs(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post('balance')
  createBalance(@CurrentUser() user: AuthedUser, @Body() dto: CreateBalanceDocDto) {
    return this.openings.createBalanceDoc(user, dto);
  }
  @Get('balance/:id')
  getBalance(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.getBalanceDoc(user, id);
  }
  @Patch('balance/:id')
  updateBalance(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateBalanceDocDto) {
    return this.openings.updateBalanceDoc(user, id, dto);
  }
  @Delete('balance/:id')
  deleteBalance(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) {
    return this.openings.deleteBalanceDoc(user, id, dto.reason);
  }
  @Post('balance/:id/restore')
  restoreBalance(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.restoreBalanceDoc(user, id);
  }
  @Post('balance/:id/post')
  postBalance(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.postBalanceDoc(user, id);
  }

  @Get('stock')
  listStock(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.openings.listStockDocs(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post('stock')
  createStock(@CurrentUser() user: AuthedUser, @Body() dto: CreateStockDocDto) {
    return this.openings.createStockDoc(user, dto);
  }
  @Get('stock/:id')
  getStock(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.getStockDoc(user, id);
  }
  @Patch('stock/:id')
  updateStock(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateStockDocDto) {
    return this.openings.updateStockDoc(user, id, dto);
  }
  @Delete('stock/:id')
  deleteStock(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) {
    return this.openings.deleteStockDoc(user, id, dto.reason);
  }
  @Post('stock/:id/restore')
  restoreStock(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.restoreStockDoc(user, id);
  }
  @Post('stock/:id/post')
  postStock(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.postStockDoc(user, id);
  }
}
