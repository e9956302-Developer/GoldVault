import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
import { HrService } from './hr.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class SetSalaryDto {
  @IsNumberString() monthlySalary: string;
  @IsDateString() effectiveFrom: string;
  @IsOptional() @IsString() note?: string;
}
class AttendanceEntryDto {
  @IsString() employeeId: string;
  @IsDateString() date: string;
  @IsIn(['present', 'absent', 'leave_paid', 'leave_unpaid', 'half_day']) status: string;
  @IsOptional() @IsString() inTime?: string;
  @IsOptional() @IsString() outTime?: string;
  @IsOptional() @IsString() note?: string;
}
class UpsertAttendanceDto {
  @IsString() branchId: string;
  @IsArray() entries: AttendanceEntryDto[];
}
class ImportRowDto {
  @IsString() employeeCode: string;
  @IsDateString() date: string;
  @IsIn(['present', 'absent', 'leave_paid', 'leave_unpaid', 'half_day']) status: string;
  @IsOptional() @IsString() inTime?: string;
  @IsOptional() @IsString() outTime?: string;
  @IsOptional() @IsString() note?: string;
}
class ImportAttendanceDto {
  @IsString() branchId: string;
  @IsArray() rows: ImportRowDto[];
}
class MonthLockDto {
  @IsString() branchId: string;
  @IsString() month: string; // YYYY-MM
  @IsBoolean() locked: boolean;
}
class CreateAdvanceDto {
  @IsString() branchId: string;
  @IsString() employeeId: string;
  @IsDateString() docDate: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() reason?: string;
}
class CreateBonusDto {
  @IsString() branchId: string;
  @IsString() employeeId: string;
  @IsDateString() bonusDate: string;
  @IsOptional() @IsString() occasion?: string;
  @IsNumberString() amount: string;
  @IsIn(['immediate', 'with_salary']) payMode: string;
  @IsOptional() @IsString() counterSessionId?: string;
}

@Controller('hr')
export class HrController {
  constructor(private readonly svc: HrService) {}

  @Post('employees/:id/salary')
  setSalary(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetSalaryDto) { return this.svc.setSalary(user, id, dto); }
  @Get('employees/:id/salary')
  salaryHistory(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.salaryHistory(user, id); }

  @Post('attendance')
  upsertAttendance(@CurrentUser() user: AuthedUser, @Body() dto: UpsertAttendanceDto) { return this.svc.upsertAttendance(user, dto); }
  @Post('attendance/import')
  importAttendance(@CurrentUser() user: AuthedUser, @Body() dto: ImportAttendanceDto) { return this.svc.importAttendance(user, dto); }
  @Get('attendance/monthly')
  monthlySummary(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string, @Query('month') month: string) {
    return this.svc.monthlySummary(user, branchId, month);
  }
  @Post('attendance/lock')
  setMonthLock(@CurrentUser() user: AuthedUser, @Body() dto: MonthLockDto) { return this.svc.setMonthLock(user, dto); }

  @Post('advances')
  createAdvance(@CurrentUser() user: AuthedUser, @Body() dto: CreateAdvanceDto) { return this.svc.createAdvance(user, dto); }
  @Post('advances/:id/post')
  postAdvance(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postAdvance(user, id); }
  @Get('advances/outstanding')
  outstandingAdvances(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string) {
    return this.svc.outstandingAdvances(user, branchId);
  }

  @Post('bonuses')
  createBonus(@CurrentUser() user: AuthedUser, @Body() dto: CreateBonusDto) { return this.svc.createBonus(user, dto); }
}
