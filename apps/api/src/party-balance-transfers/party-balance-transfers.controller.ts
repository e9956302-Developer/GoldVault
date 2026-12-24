import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { IsNumberString, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { PartyBalanceTransfersService } from './party-balance-transfers.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

/** gold/amount are SIGNED balance terms (+ due, - advance); the
 *  service sign-validates them against the sending counter. */
class CreateTransferDto {
  @IsUUID() partyId: string;
  @IsUUID() fromCounterId: string;
  @IsUUID() toCounterId: string;
  @IsOptional() @IsNumberString() gold?: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsString() note?: string;
}
class RejectDto {
  @IsString() @MinLength(3) reason: string;
}
class CancelDto {
  @IsOptional() @IsString() reason?: string;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}

@Controller('party-balance-transfers')
export class PartyBalanceTransfersController {
  constructor(private readonly transfers: PartyBalanceTransfersService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.transfers.list(user, { status, deleted: deleted === '1' || deleted === 'true' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateTransferDto) {
    return this.transfers.create(user, dto);
  }
  @Get(':id')
  details(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.transfers.details(user, id);
  }
  @Post(':id/approve')
  approve(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.transfers.approve(user, id);
  }
  @Post(':id/reject')
  reject(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: RejectDto) {
    return this.transfers.reject(user, id, dto.reason);
  }
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CancelDto) {
    return this.transfers.cancel(user, id, dto?.reason);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.transfers.softDelete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.transfers.restore(user, id);
  }
}
