import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { HrService } from './hr.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class SetSalaryDto {
  @IsNumberString() monthlySalary: string;
  @IsDateString() effectiveFrom: string;
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsBoolean() confirmPaidMonth?: boolean;
}
class BulkIncrementDto {
  @IsOptional() @IsArray() @IsString({ each: true }) employeeIds?: string[];
  @IsOptional() @IsString() branchId?: string;
  @IsIn(['percent', 'amount']) mode: string;
  @IsNumberString() value: string;
  @IsDateString() effectiveFrom: string;
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsBoolean() preview?: boolean;
  @IsOptional() @IsBoolean() confirmPaidMonth?: boolean;
}
class DeleteSalaryDto {
  @IsString() @MinLength(1) reason: string;
  @IsOptional() @IsBoolean() confirmPaidMonth?: boolean;
}
class ConfirmPaidMonthDto {
  @IsOptional() @IsBoolean() confirmPaidMonth?: boolean;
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
class UpdateAdvanceDto {
  @IsString() employeeId: string;
  @IsDateString() docDate: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() reason?: string;
}
class UpdateBonusDto {
  @IsDateString() bonusDate: string;
  @IsOptional() @IsString() occasion?: string;
  @IsNumberString() amount: string;
  @IsIn(['immediate', 'with_salary']) payMode: string;
  @IsOptional() @IsString() counterSessionId?: string;
}
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller('hr')
export class HrController {
  constructor(private readonly svc: HrService) {}

  @Post('employees/:id/salary')
  setSalary(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetSalaryDto) { return this.svc.setSalary(user, id, dto); }
  @Get('employees/:id/salary')
  salaryHistory(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Query('deleted') deleted?: string) {
    return this.svc.salaryHistory(user, id, deleted === '1');
  }

  // Salary Setup upgrade: overview table, entry record management, bulk.
  @Get('salary/overview')
  salaryOverview(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string,
    @Query('search') search?: string, @Query('sort') sort?: string, @Query('includeInactive') includeInactive?: string) {
    return this.svc.salaryOverview(user, { branchId, search, sort, includeInactive: includeInactive === '1' });
  }
  @Post('salary/bulk-increment')
  bulkIncrement(@CurrentUser() user: AuthedUser, @Body() dto: BulkIncrementDto) {
    return this.svc.bulkIncrement(user, dto as any);
  }
  @Get('salary/entries/:id')
  getSalaryEntry(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getSalaryEntry(user, id); }
  @Patch('salary/entries/:id')
  updateSalaryEntry(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: SetSalaryDto) {
    return this.svc.updateSalaryEntry(user, id, dto);
  }
  @Delete('salary/entries/:id')
  deleteSalaryEntry(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteSalaryDto) {
    return this.svc.deleteSalaryEntry(user, id, dto.reason, dto.confirmPaidMonth);
  }
  @Post('salary/entries/:id/restore')
  restoreSalaryEntry(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ConfirmPaidMonthDto) {
    return this.svc.restoreSalaryEntry(user, id, dto?.confirmPaidMonth);
  }

  @Post('attendance')
  upsertAttendance(@CurrentUser() user: AuthedUser, @Body() dto: UpsertAttendanceDto) { return this.svc.upsertAttendance(user, dto); }
  @Post('attendance/import')
  importAttendance(@CurrentUser() user: AuthedUser, @Body() dto: ImportAttendanceDto) { return this.svc.importAttendance(user, dto); }
  @Get('attendance/monthly')
  monthlySummary(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string, @Query('month') month: string) {
    return this.svc.monthlySummary(user, branchId, month);
  }
  @Get('attendance/daily')
  dailyRecords(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string, @Query('month') month: string) {
    return this.svc.dailyRecords(user, branchId, month);
  }
  @Get('attendance/lock')
  monthLockState(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string, @Query('month') month: string) {
    return this.svc.monthLockState(user, branchId, month);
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
  @Get('advances')
  listAdvances(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('employeeId') employeeId?: string, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.listAdvances(user, { branchId, employeeId, status, deleted: deleted === '1' });
  }
  @Get('advances/:id')
  getAdvance(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getAdvance(user, id); }
  @Patch('advances/:id')
  updateAdvance(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateAdvanceDto) { return this.svc.updateAdvance(user, id, dto); }
  @Delete('advances/:id')
  deleteAdvance(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteAdvance(user, id, dto.reason); }
  @Post('advances/:id/restore')
  restoreAdvance(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreAdvance(user, id); }

  @Post('bonuses')
  createBonus(@CurrentUser() user: AuthedUser, @Body() dto: CreateBonusDto) { return this.svc.createBonus(user, dto); }
  @Get('bonuses')
  listBonuses(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('employeeId') employeeId?: string, @Query('deleted') deleted?: string) {
    return this.svc.listBonuses(user, { branchId, employeeId, deleted: deleted === '1' });
  }
  @Get('bonuses/:id')
  getBonus(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getBonus(user, id); }
  @Patch('bonuses/:id')
  updateBonus(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateBonusDto) { return this.svc.updateBonus(user, id, dto); }
  @Delete('bonuses/:id')
  deleteBonus(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteBonus(user, id, dto.reason); }
  @Post('bonuses/:id/restore')
  restoreBonus(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreBonus(user, id); }
}
