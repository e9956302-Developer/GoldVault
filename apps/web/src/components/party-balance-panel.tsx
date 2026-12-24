'use client';
import type { PartyBalance } from './use-party-balance';

/**
 * Counter-wise Balance / Expected panel (Lane D, 24 Dec 2026):
 * Balance + Expected are the SELECTED counter's figures (the
 * settlement basis); Overall — every counter together — is shown
 * separately underneath (current overall; Expected above is the
 * counter figure after this document). With no counter resolved
 * yet (Manager,
 * no session picked) the figures are the overall ones and are
 * labelled Overall so they never read as a counter balance.
 * Same compact panel styling as every transaction page
 * (.gv-gc-balcompact); wraps inside its panel at any width.
 */
function fmtGold(v: number): string {
  return v.toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtRs(v: number): string {
  return v.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function balanceColor(v: number): string {
  if (v > 0) return 'var(--gv-danger)';
  if (v < 0) return 'var(--gv-ok)';
  return 'var(--gv-ink)';
}

export function PartyBalancePanel({ balance, curGold, curAmount, updGold, updAmount, style, className, showOverall = true }: {
  balance: PartyBalance | null;
  curGold: number;
  curAmount: number;
  updGold: number;
  updAmount: number;
  style?: React.CSSProperties;
  className?: string;
  /** Workshop: gold is the material balance, not the party counter
   *  balance — no Overall line, plain Balance label. */
  showOverall?: boolean;
}) {
  const overallGold = balance ? Number(balance.overall_gold_balance) : 0;
  const overallAmount = balance ? Number(balance.overall_amount_balance) : 0;
  const hasCounter = !!balance?.counter_id;
  const line = (label: string, gold: number, amount: number) => (
    <div>
      <strong>{label}</strong>
      <span style={{ color: balanceColor(gold) }}>{fmtGold(gold)} g</span>
      <span aria-hidden="true">|</span>
      <span style={{ color: balanceColor(amount) }}>{fmtRs(amount)} PKR</span>
    </div>
  );
  return (
    <div className={`gv-gc-balcompact${className ? ` ${className}` : ''}`} aria-live="polite" style={style}>
      {line(hasCounter ? `Balance${balance?.counter_name ? ` — ${balance.counter_name}` : ''}` : showOverall ? 'Balance (Overall)' : 'Balance', curGold, curAmount)}
      {line('Expected', updGold, updAmount)}
      {hasCounter && showOverall && line('Overall', overallGold, overallAmount)}
    </div>
  );
}
