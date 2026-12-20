import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { validateNumericPayload } from './validate';
import { CreatePlanDto, UpdatePlanDto } from '../subscriptions/subscriptions.controller';
import { ExtendDto as ExtendBranchDto } from '../subscriptions/subscriptions-ops.controller';
import { ExtendDto as ExtendCompanyDto, OverridesDto } from '../admin-lifecycle/admin-lifecycle.controller';

/**
 * False "must be a number" sweep (owner bug, 20 Dec 2026): the numeric
 * guard stringifies every classified field (price, duration, limits,
 * days, months) before the ValidationPipe, so bare @IsNumber/@IsInt
 * DTO fields refused valid values. Each DTO below is fed exactly what
 * the wire + guard produce and must validate, with numbers restored
 * for the service; genuinely invalid values still fail by field.
 */
describe('DTO numeric guard stringify regression', () => {
  it('plan create: guard-stringified price/duration/limits/days validate as numbers', async () => {
    const body: any = {
      name: 'Basic', durationMonths: 1, price: 2500,
      employeeLimit: 5, counterLimit: 1, trialDays: 14, graceDays: 7,
    };
    expect(validateNumericPayload(body, '/api/admin/plans')).toEqual([]);
    expect(body.price).toBe('2500');
    expect(body.durationMonths).toBe('1');
    const dto = plainToInstance(CreatePlanDto, body);
    expect(await validate(dto)).toEqual([]);
    expect(dto.price).toBe(2500);
    expect(dto.durationMonths).toBe(1);
    expect(dto.employeeLimit).toBe(5);
    expect(dto.trialDays).toBe(14);
  });

  it('plan update: partial fields and null limits (unlimited) validate', async () => {
    const body: any = { price: 60000, employeeLimit: null, counterLimit: null, graceDays: 3 };
    expect(validateNumericPayload(body, '/api/admin/plans/x')).toEqual([]);
    const dto = plainToInstance(UpdatePlanDto, body);
    expect(await validate(dto)).toEqual([]);
    expect(dto.price).toBe(60000);
    expect(dto.employeeLimit).toBeNull();
    expect(dto.counterLimit).toBeNull();
  });

  it('branch extend months and company extend days validate after the guard', async () => {
    const branch: any = { months: 12, reason: 'renewal' };
    expect(validateNumericPayload(branch, '/api/admin/branch-subscriptions/x/extend')).toEqual([]);
    expect(branch.months).toBe('12');
    const branchDto = plainToInstance(ExtendBranchDto, branch);
    expect(await validate(branchDto)).toEqual([]);
    expect(branchDto.months).toBe(12);

    const company: any = { days: 30, reason: 'grace' };
    expect(validateNumericPayload(company, '/api/admin/companies/x/extend-subscription')).toEqual([]);
    expect(company.days).toBe('30');
    const companyDto = plainToInstance(ExtendCompanyDto, company);
    expect(await validate(companyDto)).toEqual([]);
    expect(companyDto.days).toBe(30);
  });

  it('branch limit override accepts number, string and null', async () => {
    for (const value of [10, '10', null]) {
      const dto = plainToInstance(OverridesDto, { branchLimitOverride: value, reason: 'pilot' });
      expect(await validate(dto)).toEqual([]);
      expect(dto.branchLimitOverride).toBe(value === null ? null : 10);
    }
  });

  it('genuinely invalid values still fail with clear field errors', async () => {
    const priceBody: any = { name: 'Basic', durationMonths: 1, price: 'abc' };
    expect(validateNumericPayload(priceBody, '/api/admin/plans')).toEqual(['Price must be a number']);

    const months = plainToInstance(ExtendBranchDto, { months: '0', reason: 'x' });
    expect((await validate(months)).map((e) => e.property)).toContain('months');

    const days = plainToInstance(ExtendCompanyDto, { days: '400' });
    expect((await validate(days)).map((e) => e.property)).toContain('days');

    const fractional = plainToInstance(CreatePlanDto, { name: 'Basic', durationMonths: '1.5', price: '2500' });
    expect((await validate(fractional)).map((e) => e.property)).toContain('durationMonths');
  });
});
