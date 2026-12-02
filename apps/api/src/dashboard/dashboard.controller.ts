import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}

  @Get('branch')
  branch(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string) {
    return this.svc.branch(user, branchId);
  }
}
