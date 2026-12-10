import { Controller, Delete, Get, Param, Post, Query, Sse } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

/**
 * In-app notification centre endpoints (Batch 0). Every route is scoped to
 * the signed-in user's own rows — there is no notifications right to grant
 * (plan section 6); scoping is by audience at creation and by recipient
 * here. /api/notifications is on the subscription-gate allowlist, so a
 * blocked company's users still see their subscription notifications.
 */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthedUser,
    @Query('limit') limit?: string,
    @Query('deleted') deleted?: string,
    @Query('unread') unread?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
  ) {
    const parsed = limit ? Number.parseInt(limit, 10) : undefined;
    return this.svc.list(user, {
      limit: Number.isFinite(parsed) ? parsed : undefined,
      deleted: deleted === '1',
      unread: unread === '1',
      type: type || undefined,
      q: q || undefined,
    });
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthedUser) {
    return this.svc.unreadCount(user);
  }

  @Get('types')
  types(@CurrentUser() user: AuthedUser) {
    return this.svc.types(user);
  }

  /** Live push: one SSE stream per signed-in session. Events:
   *  { kind: 'notification', notification, unreadCount } plus a named
   *  'heartbeat' event every 25s. */
  @Sse('stream')
  stream(@CurrentUser() user: AuthedUser) {
    return this.svc.stream(user.employeeId);
  }

  @Post('read-all')
  markAllRead(@CurrentUser() user: AuthedUser) {
    return this.svc.markAllRead(user);
  }

  @Post(':id/read')
  markRead(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.markRead(user, id);
  }

  @Post(':id/unread')
  markUnread(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.markUnread(user, id);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.remove(user, id);
  }
}
