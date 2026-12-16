import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsDateString, IsIn, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { OldGoldPurchaseService } from './oldgoldpurchase.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class OpLineDto {
  @IsOptional() @IsString() description?: string;
  @IsNumberString() grossWeight: string;
  @IsNumberString() purity: string;
  @IsOptional() @IsIn(['weight', 'percent']) deductionMode?: string;
  @IsOptional() @IsNumberString() deductionValue?: string;
}
class WalkInDto {
  @IsString() name: string;
  @IsOptional() @IsString() cnic?: string;
  @IsOptional() @IsString() phone?: string;
}
class CreateOpDto {
  // Optional branch choice: must be a branch assigned to the account
  // in Staff (or its home branch); omitted = the resolved branch.
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() walkIn?: WalkInDto;
  @IsOptional() @IsString() sellerName?: string;
  @IsOptional() @IsString() sellerCnic?: string;
  @IsOptional() @IsString() sellerPhone?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string; // omitted/blank = branch gold rate
  @IsOptional() @IsNumberString() paidAmount?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: OpLineDto[];
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}
class UpdateOpDto {
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() walkIn?: WalkInDto;
  @IsOptional() @IsString() sellerName?: string;
  @IsOptional() @IsString() sellerCnic?: string;
  @IsOptional() @IsString() sellerPhone?: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() paidAmount?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
  @IsArray() lines: OpLineDto[];
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('old-gold-purchase')
export class OldGoldPurchaseController {
  constructor(private readonly svc: OldGoldPurchaseService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { branchId, status, deleted: deleted === '1' });
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateOpDto) { return this.svc.create(user, dto); }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateOpDto) { return this.svc.update(user, id, dto); }
  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.delete(user, id, dto.reason); }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restore(user, id); }
  @Post(':id/post')
  post(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.post(user, id); }
  @Post(':id/return')
  returnDocument(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnDocument(user, id, dto); }
}
