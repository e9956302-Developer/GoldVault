import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { CounterStockTransfersService } from './counter-stock-transfers.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateStockTransferDto {
  @IsString() branchId: string;
  @IsString() fromCounterId: string;
  @IsString() toCounterId: string;
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsString() stockItemId?: string;
  @IsOptional() @IsNumberString() qty?: string;
  @IsOptional() @IsNumberString() weight?: string;
  @IsOptional() @IsString() narration?: string;
}
class RejectStockTransferDto {
  @IsString() @MinLength(1) reason: string;
}

/** Counter stock transfers (migration 0079): pending until the
 *  receiving counter approves; history via GET list. */
@Controller('counter-stock-transfers')
export class CounterStockTransfersController {
  constructor(private readonly svc: CounterStockTransfersService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('branchId') branchId?: string,
    @Query('status') status?: string,
    @Query('counterId') counterId?: string,
    @Query('toCounterId') toCounterId?: string,
  ) {
    return this.svc.list(user, { branchId, status, counterId, toCounterId });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateStockTransferDto) {
    return this.svc.create(user, dto);
  }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }
  @Post(':id/approve')
  approve(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.approve(user, id);
  }
  @Post(':id/reject')
  reject(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: RejectStockTransferDto) {
    return this.svc.reject(user, id, dto.reason);
  }
}
