import { computeCastCalculation, CastCalculationInput } from './cast-calculator';

/**
 * Cast Calculator exact-arithmetic tests (owner plan, 1 Jan 2027,
 * acceptance section 9). All figures are the plan's worked numbers;
 * comparisons are exact rationals, so boundary cases never flip on
 * display rounding.
 */

const ownerLots = [
  { weight: '50', purityMode: 'carat' as const, purity: '18' },
  { weight: '60', purityMode: 'carat' as const, purity: '19' },
  { weight: '40', purityMode: 'carat' as const, purity: '22' },
];

function calc(partial: Partial<CastCalculationInput>) {
  return computeCastCalculation({
    targetWeight: '200',
    targetPurityMode: 'carat',
    targetPurity: '21',
    lines: ownerLots,
    ...partial,
  });
}

describe('cast calculator — owner examples', () => {
  it("owner's example: 200 g at 21K is not possible, shortage 3.333", () => {
    const r = calc({});
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_impure');
    expect(r.availableWeight).toBe('150.000');
    expect(r.pureAvailable).toBe('121.667');
    expect(r.remainingWeight).toBe('50.000');
    expect(r.pureToAdd).toBe('53.333');
    expect(r.impurityToAdd).toBe('-3.333');
    expect(r.shortage).toBe('3.333');
    expect(r.highestReachableCarat).toBe('20.600');
    expect(r.highestReachablePoints).toBe('82.400');
    expect(r.minimumFinalWeight).toBe('226.667');
    expect(r.minimumAddition).toBe('76.667');
    expect(r.minimumAdditionKind).toBe('pure');
    expect(r.targetCarat).toBe('21.000');
    expect(r.targetPoints).toBe('84.000');
    expect(r.targetImpurityPoints).toBe('12.000');
    expect(r.lines.map((l) => l.pureGold)).toEqual(['37.500', '47.500', '36.667']);
  });

  it('feasible example: 200 g at 20K needs 45.000 pure + 5.000 impurity', () => {
    const r = calc({ targetPurity: '20' });
    expect(r.status).toBe('possible');
    expect(r.reason).toBeNull();
    expect(r.pureToAdd).toBe('45.000');
    expect(r.impurityToAdd).toBe('5.000');
    expect(r.finalWeight).toBe('200.000');
    expect(r.finalPure).toBe('166.667');
    expect(r.finalCarat).toBe('20.000');
    expect(r.finalPoints).toBe('80.000');
    expect(r.shortage).toBe('0.000');
    expect(r.excessPure).toBe('0.000');
    expect(r.excessWeight).toBe('0.000');
  });
});

describe('cast calculator — line counts', () => {
  it('one line', () => {
    const r = calc({
      targetWeight: '100', targetPurity: '21',
      lines: [{ weight: '80', purityMode: 'carat', purity: '21' }],
    });
    // 80 g at 84 points holds 70 pure; target pure 87.5.
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('17.500');
    expect(r.impurityToAdd).toBe('2.500');
  });

  it('two lines', () => {
    const r = calc({
      targetWeight: '100', targetPurityMode: 'points', targetPurity: '72',
      lines: [
        { weight: '30', purityMode: 'points', purity: '72' },
        { weight: '30', purityMode: 'points', purity: '72' },
      ],
    });
    expect(r.availableWeight).toBe('60.000');
    expect(r.pureToAdd).toBe('30.000');
    expect(r.impurityToAdd).toBe('10.000');
  });

  it('ten and twenty-five lines give the same totals as one combined lot', () => {
    const ten = Array.from({ length: 10 }, () => ({ weight: '15', purityMode: 'carat' as const, purity: '20' }));
    const twentyFive = Array.from({ length: 25 }, () => ({ weight: '6', purityMode: 'carat' as const, purity: '20' }));
    const one = [{ weight: '150', purityMode: 'carat' as const, purity: '20' }];
    const base = calc({ targetPurity: '20', lines: one });
    for (const lines of [ten, twentyFive]) {
      const r = calc({ targetPurity: '20', lines });
      expect(r.availableWeight).toBe(base.availableWeight);
      expect(r.pureAvailable).toBe(base.pureAvailable);
      expect(r.pureToAdd).toBe(base.pureToAdd);
      expect(r.impurityToAdd).toBe(base.impurityToAdd);
      expect(r.lines).toHaveLength(lines.length);
      expect(r.lines[lines.length - 1].lineNo).toBe(lines.length);
    }
  });
});

describe('cast calculator — purity modes are equivalent', () => {
  it('carat, points and impurity points give identical results', () => {
    const asCarat = calc({});
    const asPoints = calc({
      targetPurityMode: 'points', targetPurity: '84',
      lines: [
        { weight: '50', purityMode: 'points', purity: '72' },
        { weight: '60', purityMode: 'points', purity: '76' },
        { weight: '40', purityMode: 'points', purity: '88' },
      ],
    });
    const asImpurity = calc({
      targetPurityMode: 'impurity', targetPurity: '12',
      lines: [
        { weight: '50', purityMode: 'impurity', purity: '24' },
        { weight: '60', purityMode: 'impurity', purity: '20' },
        { weight: '40', purityMode: 'impurity', purity: '8' },
      ],
    });
    for (const r of [asPoints, asImpurity]) {
      expect(r.status).toBe(asCarat.status);
      expect(r.pureAvailable).toBe(asCarat.pureAvailable);
      expect(r.pureToAdd).toBe(asCarat.pureToAdd);
      expect(r.impurityToAdd).toBe(asCarat.impurityToAdd);
      expect(r.shortage).toBe(asCarat.shortage);
      expect(r.minimumFinalWeight).toBe(asCarat.minimumFinalWeight);
      expect(r.targetCarat).toBe('21.000');
      expect(r.targetPoints).toBe('84.000');
      expect(r.targetImpurityPoints).toBe('12.000');
    }
    // Mixed modes per line, same purities.
    const mixed = calc({
      lines: [
        { weight: '50', purityMode: 'carat', purity: '18' },
        { weight: '60', purityMode: 'points', purity: '76' },
        { weight: '40', purityMode: 'impurity', purity: '8' },
      ],
    });
    expect(mixed.pureToAdd).toBe(asCarat.pureToAdd);
    expect(mixed.lines[1]).toMatchObject({ carat: '19.000', points: '76.000', impurityPoints: '20.000' });
    expect(mixed.lines[2]).toMatchObject({ carat: '22.000', points: '88.000', impurityPoints: '8.000' });
  });

  it('decimal carats convert exactly (21.5K = 86 points = 10 impurity)', () => {
    const r = calc({
      targetWeight: '96', targetPurity: '21.5',
      lines: [{ weight: '96', purityMode: 'carat', purity: '21.5' }],
    });
    expect(r.targetPoints).toBe('86.000');
    expect(r.targetImpurityPoints).toBe('10.000');
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('0.000');
    expect(r.impurityToAdd).toBe('0.000');
  });
});

describe('cast calculator — impossible and boundary cases', () => {
  it('too pure: excess pure, reachable purity, impurity-only minimum', () => {
    // 100 g at 22K (91.667 pure) into 120 g at 18K (90 pure needed).
    const r = calc({
      targetWeight: '120', targetPurity: '18',
      lines: [{ weight: '100', purityMode: 'carat', purity: '22' }],
    });
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_pure');
    expect(r.excessPure).toBe('1.667');
    expect(r.pureToAdd).toBe('-1.667');
    // All remaining 20 g as impurity: 91.667/120 x 96 = 73.333 points.
    expect(r.highestReachablePoints).toBe('73.333');
    expect(r.highestReachableCarat).toBe('18.333');
    // Impurity only: final = 91.667 / 0.75 = 122.222, add 22.222.
    expect(r.minimumFinalWeight).toBe('122.222');
    expect(r.minimumAddition).toBe('22.222');
    expect(r.minimumAdditionKind).toBe('impurity');
  });

  it('available weight exceeds target weight', () => {
    const r = calc({
      targetWeight: '100', targetPurity: '21',
      lines: [{ weight: '150', purityMode: 'carat', purity: '20' }],
    });
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('available_exceeds_target');
    expect(r.excessWeight).toBe('50.000');
    expect(r.remainingWeight).toBe('-50.000');
    expect(r.minimumFinalWeight).toBe('150.000');
    expect(r.minimumAddition).toBe('0.000');
    expect(r.minimumAdditionKind).toBeNull();
    expect(r.finalWeight).toBe('150.000');
    expect(r.finalCarat).toBe('20.000');
  });

  it('equal weight, exact purity: possible with zero additions', () => {
    const r = calc({
      targetWeight: '150', targetPurityMode: 'points', targetPurity: '80',
      lines: [{ weight: '150', purityMode: 'carat', purity: '20' }],
    });
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('0.000');
    expect(r.impurityToAdd).toBe('0.000');
    expect(r.minimumFinalWeight).toBe('150.000');
    expect(r.minimumAdditionKind).toBeNull();
  });

  it('equal weight, too impure: guidance with remaining weight 0', () => {
    const r = calc({
      targetWeight: '150', targetPurity: '21',
      lines: [{ weight: '150', purityMode: 'carat', purity: '20' }],
    });
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_impure');
    expect(r.remainingWeight).toBe('0.000');
    expect(r.shortage).toBe('6.250');
    expect(r.highestReachableCarat).toBe('20.000');
    // Pure only: x = (131.25 - 125) / 0.125 = 50.
    expect(r.minimumFinalWeight).toBe('200.000');
    expect(r.minimumAddition).toBe('50.000');
    expect(r.minimumAdditionKind).toBe('pure');
  });

  it('equal weight, too pure', () => {
    const r = calc({
      targetWeight: '150', targetPurity: '20',
      lines: [{ weight: '150', purityMode: 'carat', purity: '21' }],
    });
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_pure');
    expect(r.excessPure).toBe('6.250');
    // Impurity only: final = 131.25 / (80/96) = 157.5.
    expect(r.minimumFinalWeight).toBe('157.500');
    expect(r.minimumAddition).toBe('7.500');
    expect(r.minimumAdditionKind).toBe('impurity');
  });

  it('pure-only boundary: impurity to add exactly 0 is possible', () => {
    // 100 g at 18K (75 pure) + 25 pure = 125 g at 96x100/125... target
    // 125 g at 19.2K (76.8 points, 100 pure): pure 25, impurity 0.
    const r = calc({
      targetWeight: '125', targetPurity: '19.2',
      lines: [{ weight: '100', purityMode: 'carat', purity: '18' }],
    });
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('25.000');
    expect(r.impurityToAdd).toBe('0.000');
  });

  it('impurity-only boundary: pure to add exactly 0 is possible', () => {
    // 100 g at 21K (87.5 pure) + 25 impurity = 125 g at 16.8K.
    const r = calc({
      targetWeight: '125', targetPurity: '16.8',
      lines: [{ weight: '100', purityMode: 'carat', purity: '21' }],
    });
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('0.000');
    expect(r.impurityToAdd).toBe('25.000');
  });

  it('24-carat target with impurity present: unreachable by addition', () => {
    const r = calc({
      targetWeight: '200', targetPurity: '24',
      lines: [{ weight: '100', purityMode: 'carat', purity: '22' }],
    });
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_impure');
    expect(r.minimumFinalWeight).toBeNull();
    expect(r.minimumAddition).toBeNull();
    expect(r.minimumAdditionKind).toBeNull();
    // All remaining pure: (91.667 + 100) / 200 x 96 = 92 points.
    expect(r.highestReachablePoints).toBe('92.000');
    expect(r.highestReachableCarat).toBe('23.000');
  });

  it('24-carat target from pure gold: possible, pure only', () => {
    const r = calc({
      targetWeight: '200', targetPurityMode: 'impurity', targetPurity: '0',
      lines: [{ weight: '100', purityMode: 'points', purity: '96' }],
    });
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('100.000');
    expect(r.impurityToAdd).toBe('0.000');
    expect(r.minimumFinalWeight).toBe('100.000');
    expect(r.minimumAdditionKind).toBeNull();
  });

  it('0-point target with pure gold present: unreachable by addition', () => {
    const r = calc({
      targetWeight: '200', targetPurityMode: 'points', targetPurity: '0',
      lines: [{ weight: '100', purityMode: 'carat', purity: '18' }],
    });
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_pure');
    expect(r.excessPure).toBe('75.000');
    expect(r.minimumFinalWeight).toBeNull();
    expect(r.minimumAddition).toBeNull();
    expect(r.minimumAdditionKind).toBeNull();
  });

  it('0-point target from fully impure gold: possible, impurity only', () => {
    const r = calc({
      targetWeight: '200', targetPurityMode: 'carat', targetPurity: '0',
      lines: [{ weight: '100', purityMode: 'impurity', purity: '96' }],
    });
    expect(r.status).toBe('possible');
    expect(r.pureToAdd).toBe('0.000');
    expect(r.impurityToAdd).toBe('100.000');
  });

  it('exact comparison decides boundaries, not display rounding', () => {
    // Pure to add is a hair above remaining weight: impurity would
    // display as -0.000 but the exact result is not possible.
    const r = calc({
      targetWeight: '100.001', targetPurityMode: 'points', targetPurity: '96',
      lines: [{ weight: '100', purityMode: 'points', purity: '95.999' }],
    });
    // P = 99.998958..., pure to add = 100.001 - P = 0.002042 > R 0.001.
    expect(r.status).toBe('not_possible');
    expect(r.reason).toBe('too_impure');
    expect(r.shortage).toBe('0.001');
  });

  it('third-decimal weights stay exact', () => {
    const r = calc({
      targetWeight: '10.005', targetPurityMode: 'points', targetPurity: '48',
      lines: [{ weight: '10.005', purityMode: 'points', purity: '48' }],
    });
    expect(r.status).toBe('possible');
    expect(r.pureAvailable).toBe('5.003'); // 5.0025 half-up
    expect(r.pureToAdd).toBe('0.000');
    expect(r.impurityToAdd).toBe('0.000');
  });
});
