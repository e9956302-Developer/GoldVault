import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { PaymentsService, PAYMENT_METHODS } from './payments.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

// Money fields are number-STRINGS here: the app-wide numeric guard
// normalises every money field to a canonical string ("2500") before
// the ValidationPipe runs, so @IsNumber() refused every valid amount
// with a false "amount must be a number" (owner bug, 20 Dec 2026).
// Whole-rupee/range rules stay with the guard + service (vAmount).
export class RecordPaymentDto {
  @IsUUID() invoiceId: string;
  // Optional assertion only — Amount is locked to the invoice and
  // derived on the server; a differing amount is refused there.
  @IsOptional() @IsNumberString() amount?: string;
  // Whole rupees 0..Amount; payable = Amount − Discount.
  @IsOptional() @IsNumberString() discount?: string;
  @IsIn(PAYMENT_METHODS) method: string;
  @IsOptional() @IsString() reference?: string;
  @IsOptional() @IsDateString() paidOn?: string;
}

export class SubmitPaymentDto {
  @IsUUID() invoiceId: string;
  @IsNumberString() amount: string;
  @IsIn(PAYMENT_METHODS) method: string;
  @IsOptional() @IsString() reference?: string;
  @IsOptional() @IsDateString() paidOn?: string;
}

class ReasonDto {
  @IsString() @MinLength(1) reason: string;
}

/**
 * Subscription payments & invoices (admin batch SB2). Platform routes are
 * SaaS-admin only (enforced in the service); company routes are the
 * tenant's renewal path and sit on the SubscriptionGuard allowlist.
 */
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  // ----- platform (SaaS Admin) -----

  @Get('admin/invoices')
  listInvoices(
    @CurrentUser() user: AuthedUser,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
  ) {
    return this.payments.listInvoices(user, { companyId, status });
  }

  @Get('admin/payments/queue')
  paymentQueue(@CurrentUser() user: AuthedUser) {
    return this.payments.paymentQueue(user);
  }

  @Get('admin/payments/summary')
  paymentsSummary(@CurrentUser() user: AuthedUser) {
    return this.payments.paymentsSummary(user);
  }

  @Get('admin/payments')
  listPayments(
    @CurrentUser() user: AuthedUser,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('method') method?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.payments.listPayments(user, { companyId, status, method, from, to });
  }

  @Post('admin/payments')
  recordPayment(@CurrentUser() user: AuthedUser, @Body() dto: RecordPaymentDto) {
    return this.payments.recordPayment(user, dto);
  }

  @Post('admin/payments/:id/approve')
  approvePayment(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.payments.approvePayment(user, id);
  }

  @Post('admin/payments/:id/reject')
  rejectPayment(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.payments.rejectPayment(user, id, dto.reason);
  }

  @Post('admin/payments/:id/reverse')
  reversePayment(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.payments.reversePayment(user, id, dto.reason);
  }

  // ----- company (tenant) -----

  @Get('company/invoices')
  listCompanyInvoices(@CurrentUser() user: AuthedUser) {
    return this.payments.listCompanyInvoices(user);
  }

  @Post('company/payments')
  submitCompanyPayment(@CurrentUser() user: AuthedUser, @Body() dto: SubmitPaymentDto) {
    return this.payments.submitCompanyPayment(user, dto);
  }
}
