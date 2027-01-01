import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CastCalculatorService } from './cast-calculator.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

/**
 * Cast Calculator endpoints (owner plan, 1 Jan 2027). DTOs are
 * deliberately permissive: the service validates every field and
 * reports all errors together, so a half-filled line names each of
 * its fields instead of failing on the first DTO rule.
 */
class CastLineDto {
  @IsOptional() @IsString() weight?: string;
  @IsOptional() @IsString() purityMode?: string;
  @IsOptional() @IsString() purity?: string;
}

class CastCalculationDto {
  @IsOptional() @IsString() targetWeight?: string;
  @IsOptional() @IsString() targetPurityMode?: string;
  @IsOptional() @IsString() targetPurity?: string;
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CastLineDto)
  lines?: CastLineDto[];
}

class DeleteDto {
  @IsOptional() @IsString() reason?: string;
}

@Controller('cast-calculator')
export class CastCalculatorController {
  constructor(private readonly svc: CastCalculatorService) {}

  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CastCalculationDto) {
    return this.svc.create(user, dto);
  }

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('deleted') deleted?: string,
  ) {
    return this.svc.list(user, { search, page, pageSize, deleted: deleted === '1' });
  }

  // Declared before :id so "export" is never read as a record id.
  @Get('export')
  export(
    @CurrentUser() user: AuthedUser,
    @Query('search') search?: string,
    @Query('deleted') deleted?: string,
  ) {
    return this.svc.export(user, { search, deleted: deleted === '1' });
  }

  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  @Put(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CastCalculationDto) {
    return this.svc.update(user, id, dto);
  }

  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.svc.delete(user, id, dto?.reason ?? '');
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
}
