import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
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
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateJrDto {
  @IsString() branchId: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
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

@Controller('jewellery-receive')
export class JewelleryReceiveController {
  constructor(private readonly svc: JewelleryReceiveService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) {
    return this.svc.list(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJrDto) {
    return this.svc.create(user, dto);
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
