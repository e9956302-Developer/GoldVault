import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsArray, IsNumberString, IsOptional, IsString } from 'class-validator';
import { PayrollService } from './payroll.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class PrepareDto {
  @IsString() branchId: string;
  @IsString() month: string; // YYYY-MM
}
class OtherDeductionDto {
  @IsString() note: string;
  @IsNumberString() amount: string;
}
class UpdateLineDto {
  @IsString() lineId: string;
  @IsOptional() @IsNumberString() advanceDeduction?: string;
  @IsOptional() @IsArray() otherDeductions?: OtherDeductionDto[];
}
class UpdateLinesDto { @IsArray() lines: UpdateLineDto[]; }
class FinaliseDto { @IsString() counterSessionId: string; }

@Controller('payroll')
export class PayrollController {
  constructor(private readonly svc: PayrollService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) { return this.svc.list(user); }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Post('prepare')
  prepare(@CurrentUser() user: AuthedUser, @Body() dto: PrepareDto) { return this.svc.prepare(user, dto); }
  @Post(':id/lines')
  updateLines(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateLinesDto) { return this.svc.updateLines(user, id, dto); }
  @Post(':id/finalise')
  finalise(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: FinaliseDto) { return this.svc.finalise(user, id, dto); }
  @Post(':id/unfinalise')
  unfinalise(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.unfinalise(user, id); }
}
