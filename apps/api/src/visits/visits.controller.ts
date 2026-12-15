import {
  Body, Controller, Delete, Get, Param, Patch, Post, Query, Res,
} from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { VisitsService } from './visits.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class CreateVisitDto {
  @IsString() partyId: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() counterId?: string;
  @IsOptional() @IsString() counterSessionId?: string;
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsString() shiftLabel?: string;
}
class UpdateVisitDto {
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsString() shiftLabel?: string;
}
class ReasonDto {
  @IsOptional() @IsString() reason?: string;
}
class LinkDto {
  @IsString() entityTable: string;
  @IsString() entityId: string;
  @IsOptional() @IsString() reason?: string;
}
class BackfillDto {
  @IsString() from: string;
  @IsString() to: string;
  @IsOptional() @IsString() branchId?: string;
}

/**
 * Customer Visits API (owner, 16 Dec 2026). Contract for web:
 *   GET    /visits?date=&from=&to=&partyId=&branchId=&status=&search=&deleted=1&counterSessionId=&shiftLabel=
 *          -> { visits: Visit[], summary }
 *   GET    /visits/open?partyId=&counterSessionId= -> Visit | null
 *   GET    /visits/export?<same filters> -> CSV (visits.export)
 *   GET    /visits/document/:entityTable/:entityId -> Visit | null
 *   GET    /visits/:id -> Visit & { entries }
 *   GET    /visits/:id/print-summary -> Visit & { entries } (visits.print)
 *   POST   /visits { partyId, branchId?, counterId?, counterSessionId?, note?, shiftLabel? } -> Visit (+warning)
 *   PATCH  /visits/:id { note?, shiftLabel? } -> Visit
 *   POST   /visits/:id/close {} -> Visit & { entries }
 *   POST   /visits/:id/reopen { reason } -> Visit
 *   DELETE /visits/:id { reason } ; POST /visits/:id/restore {}
 *   POST   /visits/:id/documents { entityTable, entityId, reason? } (link/move)
 *   POST   /visits/:id/documents/unlink { entityTable, entityId, reason }
 *   POST   /visits/backfill { from, to, branchId? }
 * Document saves need no visitId: posting auto-links to the party's
 * open visit (explicit or silently auto-created).
 */
@Controller('visits')
export class VisitsController {
  constructor(private readonly svc: VisitsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('date') date?: string, @Query('from') from?: string, @Query('to') to?: string,
    @Query('partyId') partyId?: string, @Query('branchId') branchId?: string,
    @Query('status') status?: string, @Query('search') search?: string,
    @Query('deleted') deleted?: string, @Query('counterSessionId') counterSessionId?: string,
    @Query('shiftLabel') shiftLabel?: string,
  ) {
    return this.svc.list(user, {
      date, from, to, partyId, branchId, status, search,
      deleted: deleted === '1', counterSessionId, shiftLabel,
    });
  }

  @Get('open')
  open(
    @CurrentUser() user: AuthedUser,
    @Query('partyId') partyId?: string, @Query('counterSessionId') counterSessionId?: string,
  ) {
    return this.svc.open(user, { partyId, counterSessionId });
  }

  @Get('export')
  async export(
    @CurrentUser() user: AuthedUser, @Res() res: any,
    @Query('date') date?: string, @Query('from') from?: string, @Query('to') to?: string,
    @Query('partyId') partyId?: string, @Query('branchId') branchId?: string,
    @Query('status') status?: string, @Query('search') search?: string,
  ) {
    const rows = await this.svc.exportRows(user, { date, from, to, partyId, branchId, status, search });
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Visit No', 'Branch Serial', 'Date', 'Party', 'Branch', 'Counter', 'Status',
      'Entries', 'Gold Net (g)', 'Cash Net (Rs)', 'Closing Gold (g)', 'Closing Cash (Rs)'];
    const lines = rows.map((v: any) => [
      v.visit_no, v.branch_serial_no, v.visit_date, v.party_name, v.branch_name,
      v.counter_name, v.status, v.entry_count, v.gold_net, v.cash_net,
      v.closing_gold, v.closing_cash,
    ].map(esc).join(','));
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="customer-visits.csv"');
    res.send([head.map(esc).join(','), ...lines].join('\n'));
  }

  @Get('document/:entityTable/:entityId')
  documentVisit(
    @CurrentUser() user: AuthedUser,
    @Param('entityTable') entityTable: string, @Param('entityId') entityId: string,
  ) {
    return this.svc.documentVisit(user, entityTable, entityId);
  }

  @Post('backfill')
  backfill(@CurrentUser() user: AuthedUser, @Body() dto: BackfillDto) {
    return this.svc.backfill(user, dto);
  }

  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: CreateVisitDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  @Get(':id/print-summary')
  printSummary(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.printSummary(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: UpdateVisitDto) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/close')
  close(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.close(user, id);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.svc.reopen(user, id, dto.reason ?? '');
  }

  @Delete(':id')
  delete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.svc.delete(user, id, dto.reason ?? '');
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }

  @Post(':id/documents/unlink')
  unlink(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: LinkDto) {
    return this.svc.unlink(user, id, { ...dto, reason: dto.reason ?? '' });
  }

  @Post(':id/documents')
  link(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: LinkDto) {
    return this.svc.link(user, id, dto);
  }
}
