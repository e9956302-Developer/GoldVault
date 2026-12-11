import { Module } from '@nestjs/common';
import { AdminLifecycleController } from './admin-lifecycle.controller';
import { AdminLifecycleService } from './admin-lifecycle.service';
import { OwnerAccountsController } from './owner-accounts.controller';

/**
 * Company lifecycle (SB1): company detail, rename/branding, suspend /
 * reactivate, branch-limit overrides — platform-only. DbModule and
 * AuditModule are global, so no imports are needed. Registered in
 * AppModule by the orchestrator.
 */
@Module({ controllers: [AdminLifecycleController, OwnerAccountsController], providers: [AdminLifecycleService] })
export class AdminLifecycleModule {}
