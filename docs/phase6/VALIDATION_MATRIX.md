# Validation matrix (REQ-125)

Owner rule (3 Dec 2026): every field whose data affects a financial calculation — or
otherwise matters — carries a validation check. DTO decorators validate SHAPE; the
service layer validates RANGE using `apps/api/src/common/validate.ts`; the web forms
mirror the same rules client-side and block submit with the same messages.

## Universal rules

| Check | Rule |
|---|---|
| Decimal format | Strict decimal string; no exponents, no NaN/Infinity, no empty where required |
| Weights on document lines | > 0 |
| Money legs (receive/pay) | >= 0; a document must move something (at least one leg or line total > 0 where the family has no lines) |
| Gold rate | >= 0 generally; > 0 wherever a formula prices or divides by it |
| Percentages | 0..100 |
| Purity (96 scale) | > 0 and <= 96 |
| Division factors (GCJ/JR Div_Factor) | > 0 — a zero divisor is always refused |
| Other factors (waste, mul, labour/g, polish) | >= 0 |
| Quantities / pieces | Whole numbers; >= 1 on lines that move stock |
| Document date | Valid date; not in the future (one-day clock grace) |
| CNIC (when given) | 13 digits or #####-#######-# |
| Mobile (when given) | 10–15 digits (optional +, spaces/dashes ignored) |
| Names / labels | Non-empty where required; <= 80 chars for master names |

## Per-family notes

- **Gold/Cash:** each leg >= 0; at least one of the four legs > 0; conversion inputs follow the same rule on their side.
- **Gold Cast:** line castWeight > 0; wastePerTen, purityFactor, labourPerGram >= 0; header received/paid legs >= 0; header goldRate >= 0.
- **Gold Cast Jewellery:** castWeight > 0; noOfPieces >= 1; mulFactor >= 0; divFactor > 0; labourPerGram >= 0.
- **Jewellery Order:** itemWeight > 0; polishRate, labourRate >= 0; header goldRate > 0; discount percent 0..100; otherCharges >= 0; receiveAmount >= 0.
- **Jewellery Receive:** castWeight > 0; mulFactor >= 0; divFactor > 0; labourPerGram >= 0; header goldRate > 0 when any line carries labour; paidGold/paidLabour >= 0.
- **Old Gold Purchase:** grossWeight > 0; purity 96-scale; deduction: weight mode 0..grossWeight, percent mode 0..100; header goldRate > 0; paidAmount >= 0; walk-in CNIC format when given.
- **Ready-made Sales:** stock item gross/net weights > 0 with net <= gross; purity 96-scale; labour/stoneCharges >= 0; header goldRate > 0; line discount >= 0 and <= the line's gold value + labour + stones; receivedAmount >= 0.
- **Expenses:** amount > 0 (cash and gold legs: the leg that carries the expense > 0, the other >= 0).
- **Gold Conversion:** the given side > 0.
- **Stock Conversion:** OUT and IN line weights > 0 / quantities >= 1 per line; each side needs at least one line.
- **Transfers:** dispatch line qty >= 1 / weight > 0; receive quantities >= 0 and never more than dispatched (shortage flow unchanged). Counter transfer amounts: at least one of gold/cash > 0, both >= 0.
- **Melting:** issue weight > 0; purity 96-scale; receipt weights > 0; gold charges >= 0.
- **Repairs:** gross/net weights >= 0; estimated/repair charges >= 0; delivery paid >= 0.
- **Workshop:** issue weight > 0; return line weights >= 0 with the return total > 0; settlement split parts >= 0 (sum rule unchanged).
- **HR/Payroll:** salary > 0; advance amount > 0; bonus amount > 0; deductions >= 0 (outstanding cap unchanged); attendance counts >= 0.
- **Openings:** OB gold/amount are SIGNED balances (negatives allowed — the one exception); OS qty >= 0 / weight >= 0; adjustment lines signed.
- **Counters:** opening and counted gold/cash >= 0.
- **Masters:** party mobile + CNIC formats; product defaults (waste, impurity, mul) >= 0 and divFactor > 0 when set, per-gram labour >= 0; staff salary via HR rules; login email shape via DTO.
- **Subscriptions/Payments:** payment amount > 0; plan price >= 0; invoice adjustment signed (credit allowed), format-checked.

Where a family already enforced a rule (discount limit, deduction caps in payroll,
shortage rights), the existing check stays and the matrix rule is added only where missing.
