import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
import { JewelleryOrderService } from './jewelleryorder.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class JoLineDto {
  @IsString() productId: string;
  @IsNumberString() itemWeight: string;
  @IsOptional() @IsNumberString() polishRate?: string;
  @IsOptional() @IsNumberString() labourRate?: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsNumberString() noOfPieces?: string;
  @IsOptional() @IsString() description?: string;
}
class CreateJoDto {
  @IsString() branchId: string;
  @IsString() partyId: string;
  @IsDateString() docDate: string;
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

@Controller('jewellery-order')
export class JewelleryOrderController {
  constructor(private readonly svc: JewelleryOrderService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) {
    return this.svc.list(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateJoDto) {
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
