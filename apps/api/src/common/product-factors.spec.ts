import { resolveProductFactors } from './product-factors';

describe('resolveProductFactors (owner 18 Dec 2026)', () => {
  const product = { mul_factor: '4', div_factor: '92' };

  it('new line calculates from Product, ignoring any client-sent factors', () => {
    expect(resolveProductFactors({ productId: 'p1' }, product)).toEqual({ mulFactor: '4', divFactor: '92', preserved: false });
    expect(resolveProductFactors({ productId: 'p1', mulFactor: '9', divFactor: '50' }, product))
      .toEqual({ mulFactor: '4', divFactor: '92', preserved: false });
  });

  it('saved line keeps its stored factors even if Product changed', () => {
    const pool = [{ productId: 'p1', mulFactor: '8', divFactor: '96' }];
    expect(resolveProductFactors({ productId: 'p1', mulFactor: '8.0000', divFactor: '96' }, product, pool))
      .toEqual({ mulFactor: '8', divFactor: '96', preserved: true });
    expect(pool).toHaveLength(0);
  });

  it('one saved line preserves only one submitted line; extras use Product', () => {
    const pool = [{ productId: 'p1', mulFactor: '8', divFactor: '96' }];
    expect(resolveProductFactors({ productId: 'p1', mulFactor: '8', divFactor: '96' }, product, pool).preserved).toBe(true);
    expect(resolveProductFactors({ productId: 'p1', mulFactor: '8', divFactor: '96' }, product, pool))
      .toEqual({ mulFactor: '4', divFactor: '92', preserved: false });
  });

  it('blank Product factors default mul 0 / div 96', () => {
    expect(resolveProductFactors({ productId: 'p1' }, { mul_factor: null, div_factor: null }))
      .toEqual({ mulFactor: '0', divFactor: '96', preserved: false });
  });
});
