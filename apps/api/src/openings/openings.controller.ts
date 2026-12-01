import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
import { OpeningsService } from './openings.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class BalanceLineDto {
  @IsString() partyId: string;
  @IsNumberString() gold: string;
  @IsNumberString() amount: string;
}
class StockLineDto {
  @IsString() productId: string;
  @IsNumberString() qty: string;
  @IsNumberString() weight: string;
}
class CreateBalanceDocDto {
  @IsString() branchId: string;
  @IsDateString() asOfDate: string;
  @IsOptional() @IsBoolean() isAdjustment?: boolean;
  @IsOptional() @IsString() adjustmentReason?: string;
  @IsArray() lines: BalanceLineDto[];
}
class CreateStockDocDto {
  @IsString() branchId: string;
  @IsDateString() asOfDate: string;
  @IsOptional() @IsBoolean() isAdjustment?: boolean;
  @IsOptional() @IsString() adjustmentReason?: string;
  @IsArray() lines: StockLineDto[];
}

@Controller('openings')
export class OpeningsController {
  constructor(private readonly openings: OpeningsService) {}

  @Get('balance')
  listBalance(@CurrentUser() user: AuthedUser) {
    return this.openings.listBalanceDocs(user);
  }
  @Post('balance')
  createBalance(@CurrentUser() user: AuthedUser, @Body() dto: CreateBalanceDocDto) {
    return this.openings.createBalanceDoc(user, dto);
  }
  @Post('balance/:id/post')
  postBalance(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.postBalanceDoc(user, id);
  }
  @Get('stock')
  listStock(@CurrentUser() user: AuthedUser) {
    return this.openings.listStockDocs(user);
  }
  @Post('stock')
  createStock(@CurrentUser() user: AuthedUser, @Body() dto: CreateStockDocDto) {
    return this.openings.createStockDoc(user, dto);
  }
  @Post('stock/:id/post')
  postStock(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.openings.postStockDoc(user, id);
  }
}
