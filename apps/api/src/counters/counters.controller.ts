import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
import { CountersService } from './counters.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateCounterDto {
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

@Controller('counters')
export class CountersController {
  constructor(private readonly counters: CountersService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) {
    return this.counters.list(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateCounterDto) {
    return this.counters.create(user, dto);
  }
  @Post(':id/assign')
  assign(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: AssignDto) {
    return this.counters.assign(user, id, dto.employeeId);
  }
  @Post(':id/open')
  open(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: OpenDto) {
    return this.counters.open(user, id, dto);
  }
  @Post('sessions/:sessionId/close')
  close(@CurrentUser() user: AuthedUser, @Param('sessionId') sessionId: string, @Body() dto: CloseDto) {
    return this.counters.close(user, sessionId, dto);
  }
}
