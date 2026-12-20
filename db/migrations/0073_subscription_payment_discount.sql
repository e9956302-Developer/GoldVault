-- GoldVault — SaaS Admin payment Discount (owner, 20 Dec 2026; plan
-- goldvault-shortcut-audit-payments-plan.md, Payments section).
--
-- Record-verified payment: Amount is locked to the invoice outstanding
-- (package/invoice amount + adjustment - already paid) and derived on
-- the server; Discount is whole rupees 0..Amount; payable =
-- Amount - Discount is the cash actually paid.
--
-- Schema check first: subscription_invoices.adjustment already exists,
-- but it is the plan-change credit written at invoice creation
-- (branch-plan.service) with its own reason — folding a payment-time
-- discount into it would overwrite that reason, conflate two different
-- concessions, and make reversing a discounted payment unable to
-- restore the invoice exactly. The discount therefore lives on the
-- payment row it was granted with:
--   subscription_payments.amount   = payable (cash paid)
--   subscription_payments.discount = discount granted (>= 0, whole Rs)
-- Settlement credits amount + discount against the invoice, so a
-- discounted payment closes the invoice in full; a reversal row
-- negates both (-amount, -discount) and re-opens it exactly.
-- Company-submitted payments keep discount 0 (only SaaS Admin grants
-- a discount). Existing rows default to 0 — no backfill, no data move.
-- RLS already covers subscription_payments (0024); no new table.

ALTER TABLE subscription_payments
  ADD COLUMN IF NOT EXISTS discount numeric(18,2) NOT NULL DEFAULT 0;

-- Whole rupees only (owner money rule); reversal rows carry the exact
-- negation, which is whole whenever the original is.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'subscription_payments_discount_whole'
       AND conrelid = 'subscription_payments'::regclass
  ) THEN
    ALTER TABLE subscription_payments
      ADD CONSTRAINT subscription_payments_discount_whole
      CHECK (discount = trunc(discount));
  END IF;
END $$;

-- A discount is granted, never negative; only a reversal row negates it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'subscription_payments_discount_sign'
       AND conrelid = 'subscription_payments'::regclass
  ) THEN
    ALTER TABLE subscription_payments
      ADD CONSTRAINT subscription_payments_discount_sign
      CHECK (discount >= 0 OR is_reversal);
  END IF;
END $$;
