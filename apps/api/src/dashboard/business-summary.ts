import { BadRequestException } from '@nestjs/common';

/** Employee Dashboard total-business boxes (owner, 15 Dec 2026).
 *  Four boxes, each divided Gold | Amount, never merged:
 *  Net = Assets − Liabilities per half; Assets = stock + counter +
 *  receivables; Liabilities = payables. Sign ruling: positive party
 *  balance = party owes shop (receivable), negative = payable, split
 *  per half (a party can be gold-receivable and cash-payable).
 *  Party balances are ONE per party company-wide (no branch column),
 *  so the party component is company-level and shown unallocated
 *  beside per-branch stock+counter net lines. */

export interface PeriodRange {
  period: string; from: string; to: string; asOf: string;
  prevFrom: string; prevTo: string; prevAsOf: string;
}

const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const parseDay = (s?: string): Date | null => {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return iso(d) === s ? d : null;
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

export function resolvePeriod(period = 'today', from?: string, to?: string, now = new Date()): PeriodRange {
  const today = parseDay(iso(now))!;
  if (period === 'today') {
    return { period, from: iso(today), to: iso(today), asOf: iso(today),
      prevFrom: iso(addDays(today, -1)), prevTo: iso(addDays(today, -1)), prevAsOf: iso(addDays(today, -1)) };
  }
  if (period === 'week') {
    const dow = (today.getUTCDay() + 6) % 7; // Monday = 0
    const monday = addDays(today, -dow);
    const sunday = addDays(monday, 6);
    return { period, from: iso(monday), to: iso(sunday), asOf: iso(today),
      prevFrom: iso(addDays(monday, -7)), prevTo: iso(addDays(sunday, -7)), prevAsOf: iso(addDays(today, -7)) };
  }
  if (period === 'month') {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0));
    const prevFirst = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
    const prevLast = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
    const prevAsOf = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1,
      Math.min(today.getUTCDate(), prevLast.getUTCDate())));
    return { period, from: iso(first), to: iso(last), asOf: iso(today),
      prevFrom: iso(prevFirst), prevTo: iso(prevLast), prevAsOf: iso(prevAsOf) };
  }
  if (period === 'custom') {
    const f = parseDay(from); const t = parseDay(to);
    if (!f || !t || t < f) throw new BadRequestException('Choose a valid custom date range.');
    const days = Math.round((t.getTime() - f.getTime()) / DAY) + 1;
    const prevTo = addDays(f, -1);
    const prevFrom = addDays(prevTo, -(days - 1));
    return { period, from: iso(f), to: iso(t), asOf: iso(t > today ? today : t),
      prevFrom: iso(prevFrom), prevTo: iso(prevTo), prevAsOf: iso(prevTo) };
  }
  throw new BadRequestException('Period must be today, week, month or custom.');
}

export interface BranchPosition {
  branchId: string; branchName: string; goldRate: number | null;
  stockGold: number; stockAmount: number; counterGold: number; counterCash: number;
}
export interface PartyPosition {
  receivableGold: number; receivableAmount: number;
  payableGold: number; payableAmount: number;
  overdueReceivableGold: number; overdueReceivableAmount: number;
  partiesWithBalance: number; receivableParties: number; payableParties: number;
  largestPayable: { partyId: string; name: string; gold: number; amount: number } | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeBoxes(branches: BranchPosition[], party: PartyPosition) {
  const stockGold = branches.reduce((s, b) => s + b.stockGold, 0);
  const stockAmount = branches.reduce((s, b) => s + b.stockAmount, 0);
  const counterGold = branches.reduce((s, b) => s + b.counterGold, 0);
  const counterCash = branches.reduce((s, b) => s + b.counterCash, 0);
  const assets = {
    gold: r3(stockGold + counterGold + party.receivableGold),
    amount: r2(stockAmount + counterCash + party.receivableAmount),
    split: {
      stock: { gold: r3(stockGold), amount: r2(stockAmount) },
      counter: { gold: r3(counterGold), amount: r2(counterCash) },
      receivable: { gold: r3(party.receivableGold), amount: r2(party.receivableAmount) },
    },
  };
  const liabilities = {
    gold: r3(party.payableGold), amount: r2(party.payableAmount),
    largestPayable: party.largestPayable,
  };
  const receivables = {
    gold: r3(party.receivableGold), amount: r2(party.receivableAmount),
    overdue: { gold: r3(party.overdueReceivableGold), amount: r2(party.overdueReceivableAmount) },
    partiesWithBalance: party.partiesWithBalance,
    receivableParties: party.receivableParties,
    partOfAssets: true,
  };
  const net = { gold: r3(assets.gold - liabilities.gold), amount: r2(assets.amount - liabilities.amount) };
  const perBranch = branches.map((b) => ({
    branchId: b.branchId, branchName: b.branchName, goldRate: b.goldRate,
    stockGold: r3(b.stockGold), stockAmount: r2(b.stockAmount),
    counterGold: r3(b.counterGold), counterCash: r2(b.counterCash),
    netGold: r3(b.stockGold + b.counterGold),
    netAmount: r2(b.stockAmount + b.counterCash),
  }));
  return {
    net, assets, liabilities, receivables, perBranch,
    unallocatedPartyNet: {
      gold: r3(party.receivableGold - party.payableGold),
      amount: r2(party.receivableAmount - party.payableAmount),
    },
    missingRateBranchIds: branches.filter((b) => b.goldRate === null && b.stockGold !== 0).map((b) => b.branchId),
  };
}

export function growth(current: { gold: number; amount: number }, previous: { gold: number; amount: number }) {
  const one = (cur: number, prev: number) => ({
    delta: Math.round((cur - prev) * 1000) / 1000,
    pct: prev === 0 ? null : Math.round(((cur - prev) / Math.abs(prev)) * 10000) / 100,
    previous: prev,
  });
  return { gold: one(current.gold, previous.gold), amount: one(current.amount, previous.amount) };
}
