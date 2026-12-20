import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  IsArray,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SubscriptionsService } from './subscriptions.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

// Numeric fields carry @Type(() => Number): the app-wide numeric
// guard normalises price/duration/limits/days to canonical strings
// before the ValidationPipe, so bare @IsNumber/@IsInt refused every
// valid value with a false "must be a number" (same owner bug as
// payments amount, 20 Dec 2026). @Type converts back for the service.
export class CreatePlanDto {
  @IsString() @MinLength(1) name: string;
  // The service enforces the product rule with a specific error message:
  // durationMonths must be one of 1, 2, 6, or 12 months.
  @Type(() => Number) @IsInt() durationMonths: number;
  @Type(() => Number) @IsNumber() price: number;
  // Per-branch packages: branch cap retired — accepted for old clients,
  // never required; the service stores an effectively-unlimited value.
  @IsOptional() @Type(() => Number) @IsInt() branchLimit?: number;
  @IsOptional() @Type(() => Number) @IsInt() employeeLimit?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() counterLimit?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() trialDays?: number;
  @IsOptional() @Type(() => Number) @IsInt() graceDays?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) moduleKeys?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) pageKeys?: string[];
  @IsOptional() @IsObject() featureFlags?: Record<string, unknown>;
}

export class UpdatePlanDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @Type(() => Number) @IsInt() durationMonths?: number;
  @IsOptional() @Type(() => Number) @IsNumber() price?: number;
  @IsOptional() @Type(() => Number) @IsInt() branchLimit?: number;
  @IsOptional() @Type(() => Number) @IsInt() employeeLimit?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() counterLimit?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() trialDays?: number;
  @IsOptional() @Type(() => Number) @IsInt() graceDays?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) moduleKeys?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) pageKeys?: string[];
  @IsOptional() @IsObject() featureFlags?: Record<string, unknown>;
}

class DeletePlanDto {
  @IsString() @MinLength(3) reason: string;
}

@Controller('admin/plans')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  listPlans(@CurrentUser() user: AuthedUser, @Query('deleted') deleted = '') {
    return this.subscriptions.listPlans(user, deleted === '1');
  }

  @Get(':id')
  getPlan(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.subscriptions.getPlan(user, id);
  }

  @Post()
  createPlan(@CurrentUser() user: AuthedUser, @Body() dto: CreatePlanDto) {
    return this.subscriptions.createPlan(user, dto);
  }

  @Patch(':id')
  updatePlan(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdatePlanDto) {
    return this.subscriptions.updatePlan(user, id, dto);
  }

  @Post(':id/activate')
  activatePlan(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.subscriptions.activatePlan(user, id);
  }

  @Post(':id/deactivate')
  deactivatePlan(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.subscriptions.deactivatePlan(user, id);
  }

  @Delete(':id')
  deletePlan(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeletePlanDto) {
    return this.subscriptions.deletePlan(user, id, dto.reason);
  }

  @Post(':id/restore')
  restorePlan(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.subscriptions.restorePlan(user, id);
  }
}
