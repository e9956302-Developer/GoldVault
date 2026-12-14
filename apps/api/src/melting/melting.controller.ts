import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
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
  @IsOptional() @IsString() branchId?: string; // defaults to the caller's branch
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
class UpdateJobDto {
  @IsString() partyId: string;
  @IsOptional() @IsString() returnProductId?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsDateString() expectedReturnDate?: string;
  @IsOptional() @IsString() chargeBasis?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: IssueLineDto[];
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('melting')
export class MeltingController {
  constructor(private readonly svc: MeltingService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJobDto) { return this.svc.create(user, dto); }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateJobDto) { return this.svc.update(user, id, dto); }
  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.delete(user, id, dto.reason); }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restore(user, id); }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post(':id/receipts')
  addReceipt(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReceiptDto) { return this.svc.addReceipt(user, id, dto); }
  @Post(':id/close')
  close(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CloseDto) { return this.svc.close(user, id, dto); }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
