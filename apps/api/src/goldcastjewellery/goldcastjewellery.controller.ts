import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { GoldCastJewelleryService } from './goldcastjewellery.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class GcjLineDto {
  @IsString() productId: string;
  @IsNumberString() castWeight: string;
  @IsOptional() @IsNumberString() noOfPieces?: string;
  @IsOptional() @IsNumberString() mulFactor?: string;
  @IsOptional() @IsNumberString() divFactor?: string;
  @IsOptional() @IsNumberString() labourPerGram?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateGcjDto {
  // Optional branch choice: must be a branch assigned to the account
  // in Staff (or its home branch); omitted = the resolved branch.
  @IsOptional() @IsString() branchId?: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() receiveGold?: string;
  @IsOptional() @IsNumberString() receiveAmount?: string;
  @IsOptional() @IsNumberString() receiveLabour?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: GcjLineDto[];
}
class UpdateGcjDto {
  @IsString() partyId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() receiveGold?: string;
  @IsOptional() @IsNumberString() receiveAmount?: string;
  @IsOptional() @IsNumberString() receiveLabour?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: GcjLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('gold-cast-jewellery')
export class GoldCastJewelleryController {
  constructor(private readonly svc: GoldCastJewelleryService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateGcjDto) {
    return this.svc.create(user, dto);
  }
  @Get(':id')
  getOne(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.getOne(user, id);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateGcjDto) {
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
