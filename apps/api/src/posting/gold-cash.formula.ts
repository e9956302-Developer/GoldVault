import { dAdd, dIsNegative, dNeg, dSub, GOLD_SCALE, MONEY_SCALE } from './dec';

export interface GoldCashFields {
  gold1: string;
  amount1: string;
  gold2: string;
  amount2: string;
  convType: 1 | 2 | 3;
  goldConvert: string;
  amountConvert: string;
}

/**
 * PARITY — the desktop balance triggers, transcribed line for line:
 *   addGoldCashReceiveCustomerBal / addGoldCashpayCustomerBal
 *   (Phase 0 extraction: docs/phase0/all_defs, replay-validated in the audit).
 *
 * Balance convention: positive = the party owes the shop. A RECEIVE reduces
 * both balances; a PAYMENT increases them. Conversion (the only place it
 * exists — decision 21): conv 2 = Gold -> Amount, conv 3 = Amount -> Gold.
 * The desktop quirk is preserved exactly: for conv 2 the conversion amounts
 * are NEGATED first when the current GOLD balance is negative; for conv 3
 * they are negated when the current AMOUNT balance is negative. The flip is
 * evaluated on the balance BEFORE this posting.
 */
export function goldCashDeltas(
  kind: 'receive' | 'payment',
  f: GoldCashFields,
  oldGold: string,
  oldAmount: string,
): { dGold: string; dAmount: string } {
  const legGold = dAdd(f.gold1, f.gold2, GOLD_SCALE);
  const legAmount = dAdd(f.amount1, f.amount2, MONEY_SCALE);
  const signed = (v: string, scale: number) => (kind === 'receive' ? dNeg(v, scale) : v);

  if (f.convType === 1) {
    return { dGold: signed(legGold, GOLD_SCALE), dAmount: signed(legAmount, MONEY_SCALE) };
  }
  if (f.convType === 2) {
    let gc = f.goldConvert;
    let ac = f.amountConvert;
    if (dIsNegative(oldGold, GOLD_SCALE)) {
      gc = dNeg(gc, GOLD_SCALE);
      ac = dNeg(ac, MONEY_SCALE);
    }
    return {
      dGold: dSub(signed(legGold, GOLD_SCALE), gc, GOLD_SCALE),
      dAmount: dAdd(signed(legAmount, MONEY_SCALE), ac, MONEY_SCALE),
    };
  }
  // convType === 3
  let gc = f.goldConvert;
  let ac = f.amountConvert;
  if (dIsNegative(oldAmount, MONEY_SCALE)) {
    gc = dNeg(gc, GOLD_SCALE);
    ac = dNeg(ac, MONEY_SCALE);
  }
  return {
    dGold: dAdd(signed(legGold, GOLD_SCALE), gc, GOLD_SCALE),
    dAmount: dSub(signed(legAmount, MONEY_SCALE), ac, MONEY_SCALE),
  };
}
