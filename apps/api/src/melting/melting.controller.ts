import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
import { MeltingService } from './melting.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class IssueLineDto {
  @IsString() productId: string;
  @IsOptional() @IsNumberString() qty?: string;
  @IsNumberString() grossWeight: string;
  @IsNumberString() purity: string;
}
class CreateJobDto {
  @IsString() branchId: string;
  @IsString() partyId: string;
  @IsOptional() @IsString() returnProductId?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsDateString() expectedReturnDate?: string;
  @IsOptional() @IsString() chargeBasis?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: IssueLineDto[];
}
class ReceiptDto {
  @IsDateString() receiptDate: string;
  @IsOptional() @IsString() productId?: string;
  @IsNumberString() pureWeight: string;
  @IsOptional() @IsNumberString() chargesGold?: string;
  @IsOptional() @IsNumberString() chargesCash?: string;
  @IsOptional() @IsString() narration?: string;
}
class CloseDto {
  @IsOptional() @IsIn(['waive', 'leave_owed', 'charge_cash']) decision?: string;
  @IsOptional() @IsNumberString() goldRate?: string;
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller('melting')
export class MeltingController {
  constructor(private readonly svc: MeltingService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) { return this.svc.list(user); }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJobDto) { return this.svc.create(user, dto); }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post(':id/receipts')
  addReceipt(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReceiptDto) { return this.svc.addReceipt(user, id, dto); }
  @Post(':id/close')
  close(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CloseDto) { return this.svc.close(user, id, dto); }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
