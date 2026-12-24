import { Controller, Get, Param, Query } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get('party-balances')
  partyBalances(@CurrentUser() user: AuthedUser, @Query('role') role?: string,
                @Query('counterId') counterId?: string) { return this.svc.partyBalances(user, role, counterId); }
  @Get('counters')
  counters(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string) { return this.svc.counters(user, branchId); }
  @Get('party-ledger/:partyId')
  partyLedger(@CurrentUser() user: AuthedUser, @Param('partyId') partyId: string,
              @Query('from') from: string, @Query('to') to: string) { return this.svc.partyLedger(user, partyId, from, to); }
  @Get('stock')
  stock(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string,
        @Query('counterId') counterId?: string) { return this.svc.stock(user, branchId, counterId); }
  @Get('cash-in-hand')
  cashInHand(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string) { return this.svc.cashInHand(user, branchId); }
  @Get('daily')
  daily(@CurrentUser() user: AuthedUser, @Query('branchId') branchId: string, @Query('date') date: string) {
    return this.svc.daily(user, branchId, date);
  }
  @Get('old-gold-register')
  oldGoldRegister(@CurrentUser() user: AuthedUser, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.oldGoldRegister(user, from, to);
  }
  @Get('sales-register')
  salesRegister(@CurrentUser() user: AuthedUser, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.salesRegister(user, from, to);
  }
  @Get('transfers')
  transferReport(@CurrentUser() user: AuthedUser) { return this.svc.transferReport(user); }
  @Get('melting')
  meltingReport(@CurrentUser() user: AuthedUser) { return this.svc.meltingReport(user); }
  @Get('repairs')
  repairStatus(@CurrentUser() user: AuthedUser, @Query('branchId') branchId?: string) { return this.svc.repairStatus(user, branchId); }
  @Get('expenses')
  expenseReport(@CurrentUser() user: AuthedUser, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.expenseReport(user, from, to);
  }
}
