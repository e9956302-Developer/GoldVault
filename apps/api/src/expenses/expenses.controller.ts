import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsDateString, IsNumberString, IsOptional, IsString } from 'class-validator';
import { ExpensesService } from './expenses.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateTypeDto { @IsString() name: string; }
class CreateExpenseDto {
  @IsString() branchId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() expenseTypeId?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsNumberString() goldWeight?: string;
  @IsOptional() @IsString() counterSessionId?: string;
}
class CreateGoldExpenseDto {
  @IsString() branchId: string;
  @IsDateString() docDate: string;
  @IsOptional() @IsString() expenseTypeId?: string;
  @IsOptional() @IsString() description?: string;
  @IsNumberString() goldWeight: string;
  @IsOptional() @IsNumberString() goldRate?: string;
  @IsOptional() @IsString() counterSessionId?: string;
}
class ReturnDto {
  @IsDateString() docDate: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() narration?: string;
}

@Controller()
export class ExpensesController {
  constructor(private readonly svc: ExpensesService) {}

  @Get('expense-types')
  listTypes(@CurrentUser() user: AuthedUser) { return this.svc.listTypes(user); }
  @Post('expense-types')
  createType(@CurrentUser() user: AuthedUser, @Body() dto: CreateTypeDto) { return this.svc.createType(user, dto); }

  @Get('expenses')
  listExpenses(@CurrentUser() user: AuthedUser) { return this.svc.list(user, 'expense_documents'); }
  @Post('expenses')
  createExpense(@CurrentUser() user: AuthedUser, @Body() dto: CreateExpenseDto) { return this.svc.createExpense(user, dto); }
  @Post('expenses/:id/post')
  postExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postExpense(user, id); }
  @Post('expenses/:id/return')
  returnExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnExpense(user, id, dto); }

  @Get('gold-expenses')
  listGoldExpenses(@CurrentUser() user: AuthedUser) { return this.svc.list(user, 'gold_expense_documents'); }
  @Post('gold-expenses')
  createGoldExpense(@CurrentUser() user: AuthedUser, @Body() dto: CreateGoldExpenseDto) { return this.svc.createGoldExpense(user, dto); }
  @Post('gold-expenses/:id/post')
  postGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postGoldExpense(user, id); }
  @Post('gold-expenses/:id/return')
  returnGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnGoldExpense(user, id, dto); }
}
