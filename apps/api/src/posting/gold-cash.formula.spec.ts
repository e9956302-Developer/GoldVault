import { goldCashDeltas } from './gold-cash.formula';

// Parity cases hand-computed from the desktop trigger text
// (addGoldCashReceiveCustomerBal / addGoldCashpayCustomerBal).
const base = { gold1: '10', amount1: '5000', gold2: '0', amount2: '0', goldConvert: '0', amountConvert: '0' };

describe('Gold/Cash parity with the desktop triggers', () => {
  it('receive, no conversion: both balances fall by the legs', () => {
    expect(goldCashDeltas('receive', { ...base, convType: 1 }, '100', '20000'))
      .toEqual({ dGold: '-10.000', dAmount: '-5000.00' });
  });
  it('payment, no conversion: both balances rise by the legs', () => {
    expect(goldCashDeltas('payment', { ...base, convType: 1 }, '100', '20000'))
      .toEqual({ dGold: '10.000', dAmount: '5000.00' });
  });
  it('receive, Gold->Amount, positive gold balance: convert subtracts gold, adds amount', () => {
    const f = { ...base, gold1: '0', amount1: '0', convType: 2 as const, goldConvert: '4', amountConvert: '90000' };
    expect(goldCashDeltas('receive', f, '50', '0')).toEqual({ dGold: '-4.000', dAmount: '90000.00' });
  });
  it('receive, Gold->Amount, NEGATIVE gold balance: conversion flips sign first', () => {
    const f = { ...base, gold1: '0', amount1: '0', convType: 2 as const, goldConvert: '4', amountConvert: '90000' };
    expect(goldCashDeltas('receive', f, '-50', '0')).toEqual({ dGold: '4.000', dAmount: '-90000.00' });
  });
  it('payment, Amount->Gold, positive amount balance', () => {
    const f = { ...base, gold1: '0', amount1: '0', convType: 3 as const, goldConvert: '2', amountConvert: '45000' };
    expect(goldCashDeltas('payment', f, '0', '80000')).toEqual({ dGold: '2.000', dAmount: '-45000.00' });
  });
  it('payment, Amount->Gold, NEGATIVE amount balance: conversion flips sign first', () => {
    const f = { ...base, gold1: '0', amount1: '0', convType: 3 as const, goldConvert: '2', amountConvert: '45000' };
    expect(goldCashDeltas('payment', f, '0', '-80000')).toEqual({ dGold: '-2.000', dAmount: '45000.00' });
  });
  it('two legs add up before conversion', () => {
    const f = { gold1: '3', gold2: '2.5', amount1: '1000', amount2: '250.50', convType: 1 as const, goldConvert: '0', amountConvert: '0' };
    expect(goldCashDeltas('receive', f, '0', '0')).toEqual({ dGold: '-5.500', dAmount: '-1250.50' });
  });
});
