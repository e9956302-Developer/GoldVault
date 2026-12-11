import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { Public, CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';
import { TrialRequestsService } from './trial-requests.service';

class CreateTrialRequestDto {
  @IsString() @MinLength(2) fullName: string;
  @IsString() @MinLength(2) shopName: string;
  @IsString() @MinLength(3) email: string;
  @IsString() @MinLength(7) phone: string;
  @IsString() @MinLength(7) whatsapp: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) branchesWanted?: number;
  @IsOptional() @IsString() notes?: string;
}
class UpdateStatusDto {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() notes?: string;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}
class ConvertDto {
  @IsString() @MinLength(1) planId: string;
  @IsOptional() @IsString() branchName?: string;
  @IsOptional() @IsString() branchCode?: string;
  @IsString() @MinLength(8) adminPassword: string;
}

/** Public submission endpoint for the landing-page trial form (REQ-128). */
@Controller('trial-requests')
export class TrialRequestsPublicController {
  constructor(private readonly svc: TrialRequestsService) {}

  @Public()
  @Post()
  create(@Body() dto: CreateTrialRequestDto) {
    return this.svc.create(dto);
  }
}

/** SaaS admin working surface for trial requests (REQ-128). */
@Controller('admin/trial-requests')
export class TrialRequestsAdminController {
  constructor(private readonly svc: TrialRequestsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('status') status?: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.svc.list(user, status, includeDeleted === 'true');
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.svc.summary(user);
  }

  @Patch(':id')
  updateStatus(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateStatusDto) {
    return this.svc.updateStatus(user, id, dto);
  }

  @Post(':id/convert')
  convert(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ConvertDto) {
    return this.svc.convert(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.svc.remove(user, id, dto.reason);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
}
