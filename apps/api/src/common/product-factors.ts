/**
 * Multiplication / Div factors (owner, 18 Dec 2026): Wholesale and
 * Jewellery Receive do not accept factor entry — a new line always
 * calculates from the Product's stored factors. The one exception is a
 * line that already exists on the saved document being edited: its stored
 * factors are kept even if the Product master has since changed.
 *
 * Preservation is matched against the document's existing lines (same
 * product and same factor values the client read back), and each existing
 * line can preserve at most one submitted line, so a client cannot invent
 * factor overrides for new lines.
 */
export interface PreservedLineFactors {
  productId: string;
  mulFactor: string;
  divFactor: string;
}

function sameNumber(a: unknown, b: unknown): boolean {
  if (a === undefined || a === null || a === '' || b === undefined || b === null || b === '') return false;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

export function resolveProductFactors(
  line: { productId: string; mulFactor?: string; divFactor?: string },
  product: { mul_factor?: string | number | null; div_factor?: string | number | null },
  preservedPool: PreservedLineFactors[] = [],
): { mulFactor: string; divFactor: string; preserved: boolean } {
  const idx = preservedPool.findIndex(
    (p) => p.productId === line.productId && sameNumber(p.mulFactor, line.mulFactor) && sameNumber(p.divFactor, line.divFactor),
  );
  if (idx >= 0) {
    const [kept] = preservedPool.splice(idx, 1);
    return { mulFactor: String(kept.mulFactor), divFactor: String(kept.divFactor), preserved: true };
  }
  return {
    mulFactor: String(product.mul_factor ?? '0'),
    divFactor: String(product.div_factor ?? '96'),
    preserved: false,
  };
}
