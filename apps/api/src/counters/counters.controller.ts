import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { CountersService } from './counters.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateCounterDto {
  @IsString() companyId: string;
  @IsString() branchId: string;
  @IsString() @MinLength(1) name: string;
}
class AssignDto {
  @IsString() employeeId: string;
}
class OpenDto {
  @IsNumberString() openingGold: string;
  @IsNumberString() openingCash: string;
}
class CloseDto {
  @IsNumberString() countedGold: string;
  @IsNumberString() countedCash: string;
  @IsOptional() @IsString() differenceNote?: string;
}
class RenameDto {
  @IsString() @MinLength(1) name: string;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}
class VerifyDto {
  @IsOptional() @IsString() note?: string;
}
class RejectVerificationDto {
  @IsString() @MinLength(3) reason: string;
}

@Controller('counters')
export class CountersController {
  constructor(private readonly counters: CountersService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('deleted') deleted?: string, @Query('picker') picker?: string) {
    return this.counters.list(user, deleted === '1' || deleted === 'true', picker === '1');
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.counters.restore(user, id);
  }
  @Get('sessions')
  sessions(@CurrentUser() user: AuthedUser) {
    return this.counters.sessions(user);
  }
  @Get('my')
  my(@CurrentUser() user: AuthedUser) {
    return this.counters.myCounter(user);
  }
  @Get('assignments')
  assignments(@CurrentUser() user: AuthedUser) {
    return this.counters.assignments(user);
  }
  @Get('assignment-options')
  assignmentOptions(@CurrentUser() user: AuthedUser) {
    return this.counters.assignmentOptions(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateCounterDto) {
    return this.counters.create(user, dto);
  }
  @Post(':id/assign')
  assign(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: AssignDto) {
    return this.counters.assign(user, id, dto.employeeId);
  }
  @Patch(':id')
  rename(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: RenameDto) {
    return this.counters.rename(user, id, dto.name);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.counters.softDelete(user, id, dto.reason);
  }
  @Post(':id/open')
  open(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: OpenDto) {
    return this.counters.open(user, id, dto);
  }
  @Post('sessions/:sessionId/close')
  close(@CurrentUser() user: AuthedUser, @Param('sessionId') sessionId: string, @Body() dto: CloseDto) {
    return this.counters.close(user, sessionId, dto);
  }
  @Post('sessions/:sessionId/verify')
  verify(@CurrentUser() user: AuthedUser, @Param('sessionId') sessionId: string, @Body() dto: VerifyDto) {
    return this.counters.verify(user, sessionId, dto.note);
  }
  @Post('sessions/:sessionId/reject-verification')
  rejectVerification(@CurrentUser() user: AuthedUser, @Param('sessionId') sessionId: string, @Body() dto: RejectVerificationDto) {
    return this.counters.rejectVerification(user, sessionId, dto.reason);
  }
}

@Controller('admin/counters')
export class AdminCountersController {
  constructor(private readonly counters: CountersService) {}
  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('deleted') deleted?: string) {
    return this.counters.adminList(user, deleted === '1' || deleted === 'true');
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateCounterDto) {
    return this.counters.create(user, dto);
  }
  @Patch(':id')
  rename(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: RenameDto) {
    return this.counters.rename(user, id, dto.name);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.counters.softDelete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.counters.restore(user, id);
  }
}
