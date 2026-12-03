import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsDateString, IsNumberString, IsOptional, IsString, MinLength } from 'class-validator';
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
class UpdateExpenseDto {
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
class UpdateGoldExpenseDto {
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
class DeleteDocDto {
  @IsString() @MinLength(1) reason: string;
}

@Controller()
export class ExpensesController {
  constructor(private readonly svc: ExpensesService) {}

  @Get('expense-types')
  listTypes(@CurrentUser() user: AuthedUser, @Query('deleted') deleted?: string) {
    return this.svc.listTypes(user, deleted === '1');
  }
  @Post('expense-types')
  createType(@CurrentUser() user: AuthedUser, @Body() dto: CreateTypeDto) { return this.svc.createType(user, dto); }
  @Patch('expense-types/:id')
  renameType(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: CreateTypeDto) { return this.svc.renameType(user, id, dto.name); }
  @Delete('expense-types/:id')
  deleteType(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteType(user, id, dto.reason); }
  @Post('expense-types/:id/restore')
  restoreType(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreType(user, id); }

  @Get('expenses')
  listExpenses(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, 'expense_documents', { status, deleted: deleted === '1' });
  }
  @Post('expenses')
  createExpense(@CurrentUser() user: AuthedUser, @Body() dto: CreateExpenseDto) { return this.svc.createExpense(user, dto); }
  @Get('expenses/:id')
  getExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getExpense(user, id); }
  @Patch('expenses/:id')
  updateExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateExpenseDto) { return this.svc.updateExpense(user, id, dto); }
  @Delete('expenses/:id')
  deleteExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteExpense(user, id, dto.reason); }
  @Post('expenses/:id/restore')
  restoreExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreExpense(user, id); }
  @Post('expenses/:id/post')
  postExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postExpense(user, id); }
  @Post('expenses/:id/return')
  returnExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnExpense(user, id, dto); }

  @Get('gold-expenses')
  listGoldExpenses(@CurrentUser() user: AuthedUser, @Query('status') status?: string, @Query('deleted') deleted?: string) {
    return this.svc.list(user, 'gold_expense_documents', { status, deleted: deleted === '1' });
  }
  @Post('gold-expenses')
  createGoldExpense(@CurrentUser() user: AuthedUser, @Body() dto: CreateGoldExpenseDto) { return this.svc.createGoldExpense(user, dto); }
  @Get('gold-expenses/:id')
  getGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getGoldExpense(user, id); }
  @Patch('gold-expenses/:id')
  updateGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateGoldExpenseDto) { return this.svc.updateGoldExpense(user, id, dto); }
  @Delete('gold-expenses/:id')
  deleteGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDocDto) { return this.svc.deleteGoldExpense(user, id, dto.reason); }
  @Post('gold-expenses/:id/restore')
  restoreGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreGoldExpense(user, id); }
  @Post('gold-expenses/:id/post')
  postGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.postGoldExpense(user, id); }
  @Post('gold-expenses/:id/return')
  returnGoldExpense(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReturnDto) { return this.svc.returnGoldExpense(user, id, dto); }
}
