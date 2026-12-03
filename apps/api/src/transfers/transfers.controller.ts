import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { TransfersService } from './transfers.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class TransferLineDto {
  @IsString() productId: string;
  @IsNumberString() qty: string;
  @IsNumberString() weight: string;
}
class CreateTransferDto {
  @IsString() fromBranchId: string;
  @IsString() toBranchId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: TransferLineDto[];
}
class ReceiveLineDto {
  @IsString() lineId: string;
  @IsOptional() @IsNumberString() receivedQty?: string;
  @IsOptional() @IsNumberString() receivedWeight?: string;
}
class ReceiveDto { @IsArray() lines: ReceiveLineDto[]; }
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
}
class CreateCounterTransferDto {
  @IsString() fromSessionId: string;
  @IsString() toSessionId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldWeight?: string;
  @IsOptional() @IsNumberString() cashAmount?: string;
  @IsOptional() @IsString() narration?: string;
  @IsOptional() @IsString() correctsDocumentId?: string;
}
class UpdateTransferDto {
  @IsString() fromBranchId: string;
  @IsString() toBranchId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: TransferLineDto[];
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller()
export class TransfersController {
  constructor(private readonly svc: TransfersService) {}

  @Get('transfers')
  listTransfers(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.listTransfers(user, { status, deleted: deleted === '1' });
  }
  @Post('transfers')
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateTransferDto) { return this.svc.create(user, dto); }
  @Get('transfers/:id')
  getTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getTransfer(user, id); }
  @Patch('transfers/:id')
  updateTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateTransferDto) { return this.svc.updateTransfer(user, id, dto); }
  @Delete('transfers/:id')
  deleteTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteTransfer(user, id, dto.reason); }
  @Post('transfers/:id/restore')
  restoreTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreTransfer(user, id); }
  @Post('transfers/:id/dispatch')
  dispatch(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.dispatch(user, id); }
  @Post('transfers/:id/receive')
  receive(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReceiveDto) { return this.svc.receive(user, id, dto); }
  @Post('transfers/:id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }

  @Get('counter-transfers')
  listCounterTransfers(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.listCounterTransfers(user, { status, deleted: deleted === '1' });
  }
  @Post('counter-transfers')
  createCounterTransfer(@CurrentUser() user: AuthedUser, @Body() dto: CreateCounterTransferDto) { return this.svc.createCounterTransfer(user, dto); }
  @Get('counter-transfers/:id')
  getCounterTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getCounterTransfer(user, id); }
  @Patch('counter-transfers/:id')
  updateCounterTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CreateCounterTransferDto) { return this.svc.updateCounterTransfer(user, id, dto); }
  @Delete('counter-transfers/:id')
  deleteCounterTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteCounterTransfer(user, id, dto.reason); }
  @Post('counter-transfers/:id/restore')
  restoreCounterTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreCounterTransfer(user, id); }
  @Post('counter-transfers/:id/post')
  postCounterTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postCounterTransfer(user, id); }
}
