import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { IsNumberString, IsOptional, IsString } from 'class-validator';
import { GoldRatesService } from './gold-rates.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class SetRateDto {
  @IsOptional() @IsString() branchId?: string;
  @IsNumberString() rate: string;
  @IsOptional() @IsString() source?: string;
}

/** Branch gold rate register (REQ-136). Read + append only — there is no
 *  PATCH or DELETE route by design (append-only register). */
@Controller('gold-rates')
export class GoldRatesController {
  constructor(private readonly svc: GoldRatesService) {}

  @Get('current')
  current(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string, @Query('date') date?: string) {
    return this.svc.current(user, branchId, date);
  }

  @Get()
  history(
    @CurrentUser() user: AuthedUser,
    @Query('branchId') branchId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.history(user, { branchId, from, to, limit: limit ? Number(limit) : undefined });
  }

  @Post()
  setRate(@CurrentUser() user: AuthedUser, @Body() dto: SetRateDto) {
    return this.svc.setRate(user, dto);
  }
}
