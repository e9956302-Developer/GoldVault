import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  bucketGrowth, computeMrr, evaluateBackupStatus, last12MonthKeys, monthlyEquivalent,
} from './platform-math';
import { ActivityService } from './activity.service';
import { BackupStatusService } from './backup-status.service';
import { PlatformReportsService } from './platform-reports.service';

/**
 * SaaS Admin Phase C (options 6–8): worked-number tests for the MRR
 * formula, 12-month growth bucketing and backup alert thresholds,
 * plus platform guards and SQL-shape pins (no Postgres in sandbox).
 */

const platform: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};
const tenant: any = { ...platform, companyId: 'co-1', branchId: 'br-1', isPlatform: false, roles: ['Owner'] };

describe('MRR maths', () => {
  it('monthly-equivalent: yearly price divides by 12, monthly stays whole', () => {
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: '60000', snapshotDurationMonths: '12' })).toBe(5000);
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: 2500, snapshotDurationMonths: 1 })).toBe(2500);
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: '40000', snapshotDurationMonths: '12' })).toBeCloseTo(3333.33, 2);
  });

  it('falls back to the plan row only when the snapshot lacks price/duration', () => {
    expect(monthlyEquivalent({
      derivedStatus: 'active', snapshotPrice: null, snapshotDurationMonths: null,
      planPrice: '24000', planDurationMonths: 12,
    })).toBe(2000);
    // Snapshot wins over a since-changed plan price.
    expect(monthlyEquivalent({
      derivedStatus: 'active', snapshotPrice: '12000', snapshotDurationMonths: '12',
      planPrice: '99999', planDurationMonths: 1,
    })).toBe(1000);
  });

  it('unusable price/duration is null, never guessed', () => {
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: null, snapshotDurationMonths: 12 })).toBeNull();
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: 'abc', snapshotDurationMonths: 12 })).toBeNull();
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: 2500, snapshotDurationMonths: 0 })).toBeNull();
    expect(monthlyEquivalent({ derivedStatus: 'active', snapshotPrice: -5, snapshotDurationMonths: 1 })).toBeNull();
  });

  it('MRR sums derived-active branches only; grace apart; trial/expired/suspended/cancelled excluded', () => {
    const result = computeMrr([
      { derivedStatus: 'active', snapshotPrice: '60000', snapshotDurationMonths: '12' }, // 5000
      { derivedStatus: 'active', snapshotPrice: '2500', snapshotDurationMonths: '1' }, // 2500
      { derivedStatus: 'active', snapshotPrice: '40000', snapshotDurationMonths: '12' }, // 3333.33
      { derivedStatus: 'grace', snapshotPrice: '4000', snapshotDurationMonths: '1' }, // grace 4000
      { derivedStatus: 'trialing', snapshotPrice: '6000', snapshotDurationMonths: '1' },
      { derivedStatus: 'expired', snapshotPrice: '6000', snapshotDurationMonths: '1' },
      { derivedStatus: 'suspended', snapshotPrice: '6000', snapshotDurationMonths: '1' },
      { derivedStatus: 'cancelled', snapshotPrice: '6000', snapshotDurationMonths: '1' },
      { derivedStatus: 'active', snapshotPrice: null, snapshotDurationMonths: null }, // unpriced
    ]);
    expect(result.mrr).toBe(10833); // 5000 + 2500 + 3333.33, nearest rupee
    expect(result.graceMonthlyEquivalent).toBe(4000);
    expect(result.activeBranches).toBe(4);
    expect(result.graceBranches).toBe(1);
    expect(result.unpriced).toBe(1);
  });

  it('empty platform has MRR 0', () => {
    expect(computeMrr([])).toEqual({
      mrr: 0, graceMonthlyEquivalent: 0, activeBranches: 0, graceBranches: 0, unpriced: 0,
    });
  });
});

describe('monthly growth bucketing', () => {
  it('last 12 month keys cross the year boundary', () => {
    expect(last12MonthKeys('2026-12-20')).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
      '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
    ]);
    expect(last12MonthKeys('2027-02-01')[0]).toBe('2026-03');
    expect(last12MonthKeys('2027-02-01')[11]).toBe('2027-02');
  });

  it('zero-fills missing months, merges both sources, ignores out-of-window rows', () => {
    const buckets = bucketGrowth('2026-12-20', [
      { month: '2026-12', companies: 3 },
      { month: '2026-12', revenue: '12500.60' },
      { month: '2026-10', companies: 1 },
      { month: '2026-10', revenue: 2500 },
      { month: '2025-12', companies: 99, revenue: 99999 }, // outside window
    ]);
    expect(buckets).toHaveLength(12);
    expect(buckets[11]).toEqual({ month: '2026-12', companiesCreated: 3, revenueCollected: 12501 });
    expect(buckets[9]).toEqual({ month: '2026-10', companiesCreated: 1, revenueCollected: 2500 });
    expect(buckets[0]).toEqual({ month: '2026-01', companiesCreated: 0, revenueCollected: 0 });
  });
});

describe('backup alert thresholds', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const ok = (kind: any, hoursAgo: number) => ({
    kind, status: 'ok' as const,
    checkedAt: new Date(now.getTime() - hoursAgo * 3600_000).toISOString(),
    sizeBytes: 1024, note: null, recordedByName: 'Admin',
  });

  it('nothing recorded is unknown with an alert per kind — never ok', () => {
    const r = evaluateBackupStatus({}, now);
    expect(r.state).toBe('unknown');
    expect(r.alerts).toHaveLength(3);
    expect(r.kinds.every((k) => k.latest === null && k.ageHours === null)).toBe(true);
  });

  it('fresh ok records for all three kinds is ok', () => {
    const r = evaluateBackupStatus(
      { backup: ok('backup', 2), wal: ok('wal', 1), restore_test: ok('restore_test', 24 * 10) }, now);
    expect(r.state).toBe('ok');
    expect(r.alerts).toEqual([]);
  });

  it('backup older than 26h alerts; exactly 26h does not', () => {
    const base = { wal: ok('wal', 1), restore_test: ok('restore_test', 24) };
    expect(evaluateBackupStatus({ ...base, backup: ok('backup', 26) }, now).state).toBe('ok');
    const stale = evaluateBackupStatus({ ...base, backup: ok('backup', 26.1) }, now);
    expect(stale.state).toBe('alert');
    expect(stale.alerts[0]).toContain('over 26 hours');
  });

  it('restore test older than 30 days alerts; exactly 30 days does not', () => {
    const base = { backup: ok('backup', 1), wal: ok('wal', 1) };
    expect(evaluateBackupStatus({ ...base, restore_test: ok('restore_test', 24 * 30) }, now).state).toBe('ok');
    const stale = evaluateBackupStatus({ ...base, restore_test: ok('restore_test', 24 * 30 + 1) }, now);
    expect(stale.state).toBe('alert');
    expect(stale.alerts[0]).toContain('over 30 days');
  });

  it('failed or unknown latest status alerts even when fresh; missing kind alerts', () => {
    const failed = evaluateBackupStatus(
      { backup: { ...ok('backup', 1), status: 'failed' }, wal: ok('wal', 1), restore_test: ok('restore_test', 24) }, now);
    expect(failed.state).toBe('alert');
    expect(failed.alerts[0]).toContain('FAILED');
    const unknown = evaluateBackupStatus(
      { backup: { ...ok('backup', 1), status: 'unknown' }, wal: ok('wal', 1), restore_test: ok('restore_test', 24) }, now);
    expect(unknown.alerts[0]).toContain('unknown');
    const missing = evaluateBackupStatus({ backup: ok('backup', 1) }, now);
    expect(missing.state).toBe('alert');
    expect(missing.alerts).toHaveLength(2);
  });
});

function fakeDb(handler: (sql: string, params: any[]) => any[]) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    calls.push({ sql: sql.replace(/\s+/g, ' '), params });
    return handler(sql.replace(/\s+/g, ' '), params);
  };
  return {
    calls,
    platformQuery: jest.fn(run),
    withTransaction: jest.fn(async (fn: any) =>
      fn({ query: async (sql: string, params: any[] = []) => ({ rows: await run(sql, params) }) })),
  };
}

describe('platform guards + SQL shape', () => {
  it('all three services reject non-platform users', async () => {
    const db = fakeDb(() => []);
    await expect(new PlatformReportsService(db as any).platformReports(tenant))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(new ActivityService(db as any).listActivity(tenant, {}))
      .rejects.toBeInstanceOf(ForbiddenException);
    const backup = new BackupStatusService(db as any, { log: jest.fn() } as any);
    await expect(backup.status(tenant)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(backup.recordCheck(tenant, { kind: 'backup', status: 'ok' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(db.calls).toHaveLength(0);
  });

  it('activity feed unions login_logs with SaaS-Admin audit rows; lockout is reason=locked', async () => {
    const db = fakeDb(() => [{
      id: 'login:1', occurred_at: '2026-12-20T10:00:00Z', type: 'lockout',
      actor_name: 'Waqar', actor_email: 'w@example.com', company_id: 'co-1',
      company_name: 'Gujrat Jewellers', ip_address: '1.2.3.4', device: 'UA',
      reason: 'locked', action: null, entity_table: null, document_no: null,
      field_name: null, old_value: null, new_value: null,
    }]);
    const svc = new ActivityService(db as any);
    const result = await svc.listActivity(platform, { type: 'lockout' });
    expect(result.items[0].summary).toContain('locked');
    expect(result.counts.lockout).toBe(1);
    const sql = db.calls[0].sql;
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain("l.reason = 'locked'");
    expect(sql).toContain("r.name = 'SaaS Admin'");
    expect(sql).toContain('pc.is_platform = true');
    expect(db.calls[0].params[0]).toBe('lockout');
    await expect(svc.listActivity(platform, { type: 'bogus' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.listActivity(platform, { from: '20-12-2026' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.listActivity(platform, { from: '2026-12-21', to: '2026-12-20' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('backup record validates kind/status/future/size and audits the create', async () => {
    const audit = { log: jest.fn(async () => undefined) };
    const db = fakeDb((sql) => (sql.includes('INSERT INTO admin_backup_checks')
      ? [{ id: 'bc-1', kind: 'backup', status: 'ok' }] : []));
    const svc = new BackupStatusService(db as any, audit as any);
    await expect(svc.recordCheck(platform, { kind: 'tape', status: 'ok' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.recordCheck(platform, { kind: 'backup', status: 'fine' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.recordCheck(platform, {
      kind: 'backup', status: 'ok', checkedAt: new Date(Date.now() + 3600_000).toISOString(),
    })).rejects.toThrow('future');
    await expect(svc.recordCheck(platform, { kind: 'backup', status: 'ok', sizeBytes: -1 }))
      .rejects.toBeInstanceOf(BadRequestException);
    const row = await svc.recordCheck(platform, { kind: 'backup', status: 'ok', sizeBytes: 2048, note: ' nightly ' });
    expect(row.id).toBe('bc-1');
    expect(audit.log).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ entityTable: 'admin_backup_checks', action: 'create', companyId: null }));
    await expect(svc.removeCheck(platform, 'bc-1', 'x')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('backup status with no records reports unknown + not configured', async () => {
    const db = fakeDb(() => []);
    const svc = new BackupStatusService(db as any, { log: jest.fn() } as any);
    const status = await svc.status(platform);
    expect(status.state).toBe('unknown');
    expect(status.integration.configured).toBe(false);
    expect(status.alerts).toHaveLength(3);
    expect(db.calls[0].sql).toContain('DISTINCT ON (bc.kind)');
    expect(db.calls[0].sql).toContain('bc.deleted_at IS NULL');
  });
});
