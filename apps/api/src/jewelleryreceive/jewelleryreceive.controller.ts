import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { JewelleryReceiveService } from './jewelleryreceive.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class JrLineDto {
  @IsString() productId: string;
  @IsNumberString() castWeight: string;
  @IsOptional() @IsNumberString() noOfPieces?: string;
  @IsOptional() @IsNumberString() mulFactor?: string;
  @IsOptional() @IsNumberString() divFactor?: string;
  @IsOptional() @IsNumberString() labourAmount?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateJrDto {
  // Optional branch choice: must be a branch assigned to the account
  // in Staff (or its home branch); omitted = the resolved branch.
  @IsOptional() @IsString() branchId?: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsBoolean() saleReturn?: boolean;
  @IsOptional() @IsString() orderRef?: string;
  @IsOptional() @IsNumberString() paidGold?: string;
  @IsOptional() @IsNumberString() paidAmount?: string;
  @IsOptional() @IsNumberString() paidLabour?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: JrLineDto[];
}
class UpdateJrDto {
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsBoolean() saleReturn?: boolean;
  @IsOptional() @IsString() orderRef?: string;
  @IsOptional() @IsNumberString() paidGold?: string;
  @IsOptional() @IsNumberString() paidAmount?: string;
  @IsOptional() @IsNumberString() paidLabour?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: JrLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('jewellery-receive')
export class JewelleryReceiveController {
  constructor(private readonly svc: JewelleryReceiveService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJrDto) {
    return this.svc.create(user, dto);
  }
  @Get(':id')
  getOne(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.getOne(user, id);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateJrDto) {
    return this.svc.update(user, id, dto);
  }
  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) {
    return this.svc.delete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.post(user, id);
  }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) {
    return this.svc.returnDocument(user, id, dto);
  }
}
