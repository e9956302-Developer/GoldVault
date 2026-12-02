import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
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

@Controller()
export class TransfersController {
  constructor(private readonly svc: TransfersService) {}

  @Get('transfers')
  listTransfers(@CurrentUser() user: AuthedUser) { return this.svc.listTransfers(user); }
  @Post('transfers')
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateTransferDto) { return this.svc.create(user, dto); }
  @Post('transfers/:id/dispatch')
  dispatch(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.dispatch(user, id); }
  @Post('transfers/:id/receive')
  receive(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReceiveDto) { return this.svc.receive(user, id, dto); }
  @Post('transfers/:id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }

  @Get('counter-transfers')
  listCounterTransfers(@CurrentUser() user: AuthedUser) { return this.svc.listCounterTransfers(user); }
  @Post('counter-transfers')
  createCounterTransfer(@CurrentUser() user: AuthedUser, @Body() dto: CreateCounterTransferDto) { return this.svc.createCounterTransfer(user, dto); }
  @Post('counter-transfers/:id/post')
  postCounterTransfer(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postCounterTransfer(user, id); }
}
