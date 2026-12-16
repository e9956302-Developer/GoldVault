import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { JewelleryOrderService } from './jewelleryorder.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class JoLineDto {
  @IsString() productId: string;
  @IsNumberString() itemWeight: string;
  @IsOptional() @IsNumberString() polishRate?: string;
  @IsOptional() @IsNumberString() labourRate?: string;
  @IsOptional() @IsNumberString() noOfPieces?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateJoDto {
  // Optional branch choice: must be a branch assigned to the account
  // in Staff (or its home branch); omitted = the resolved branch.
  @IsOptional() @IsString() branchId?: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() otherAmount?: string;
  @IsOptional() @IsNumberString() discountPercent?: string;
  @IsOptional() @IsNumberString() receiveAmount?: string;
  @IsOptional() @IsString() comments?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsArray() lines: JoLineDto[];
}
class UpdateJoDto {
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() otherAmount?: string;
  @IsOptional() @IsNumberString() discountPercent?: string;
  @IsOptional() @IsNumberString() receiveAmount?: string;
  @IsOptional() @IsString() comments?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsArray() lines: JoLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('jewellery-order')
export class JewelleryOrderController {
  constructor(private readonly svc: JewelleryOrderService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJoDto) {
    return this.svc.create(user, dto);
  }
  @Get(':id')
  getOne(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.getOne(user, id);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateJoDto) {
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
