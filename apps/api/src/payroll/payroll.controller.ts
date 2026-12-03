import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { IsArray, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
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
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('payroll')
export class PayrollController {
  constructor(private readonly svc: PayrollService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, { status, deleted: deleted === '1' });
  }
  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.get(user, id); }
  @Delete(':id')
  deleteDraft(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteDraft(user, id, dto.reason); }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restore(user, id); }
  @Post('prepare')
  prepare(@CurrentUser() user: AuthedUser, @Body() dto: PrepareDto) { return this.svc.prepare(user, dto); }
  @Post(':id/lines')
  updateLines(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateLinesDto) { return this.svc.updateLines(user, id, dto); }
  @Post(':id/finalise')
  finalise(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: FinaliseDto) { return this.svc.finalise(user, id, dto); }
  @Post(':id/unfinalise')
  unfinalise(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.unfinalise(user, id); }
}
