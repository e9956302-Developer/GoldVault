-- GoldVault — Company/branch contact fields for professional print/export
-- headers (owner, 16 Dec 2026): every receipt/report header shows the
-- company logo + name, branch name + code, and the branch address /
-- phone / email when set; the company carries its own contact line as
-- the fallback. All columns are optional (NULL = not set, omitted
-- cleanly from headers — never a blank label). The API normalises
-- blank input to NULL and enforces the same length caps as the CHECKs
-- below (apps/api/src/common/contact-fields.ts).
-- Idempotent throughout: safe to re-run.

ALTER TABLE branches
    ADD COLUMN IF NOT EXISTS address text,
    ADD COLUMN IF NOT EXISTS phone   text,
    ADD COLUMN IF NOT EXISTS email   text;

ALTER TABLE companies
    ADD COLUMN IF NOT EXISTS address text,
    ADD COLUMN IF NOT EXISTS phone   text,
    ADD COLUMN IF NOT EXISTS email   text,
    ADD COLUMN IF NOT EXISTS website text;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_contact_lengths') THEN
        ALTER TABLE branches ADD CONSTRAINT branches_contact_lengths CHECK (
            (address IS NULL OR (btrim(address) <> '' AND length(address) <= 500)) AND
            (phone   IS NULL OR (btrim(phone)   <> '' AND length(phone)   <= 40)) AND
            (email   IS NULL OR (btrim(email)   <> '' AND length(email)   <= 254))
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_contact_lengths') THEN
        ALTER TABLE companies ADD CONSTRAINT companies_contact_lengths CHECK (
            (address IS NULL OR (btrim(address) <> '' AND length(address) <= 500)) AND
            (phone   IS NULL OR (btrim(phone)   <> '' AND length(phone)   <= 40)) AND
            (email   IS NULL OR (btrim(email)   <> '' AND length(email)   <= 254)) AND
            (website IS NULL OR (btrim(website) <> '' AND length(website) <= 300))
        );
    END IF;
END $$;

-- Professional print frame (owner, 16 Dec 2026): the injected header/
-- footer (print-frame.ts) replaces the gold_cast sample's own head/foot,
-- so untouched seeded copies are upgraded to the frameless sample below.
-- Copies a company edited are left exactly as they are (their body is
-- framed like every other template). Byte-identical to
-- SAMPLE_TEMPLATES.gold_cast in apps/api/src/printing/sample-templates.ts
-- (asserted by sample-templates.spec.ts). Idempotent: after the update
-- no row matches the old body, so a re-run changes nothing.
UPDATE print_templates
   SET html_body = $gvhtml$<table class="meta">
  <tr><td><strong>Receipt No:</strong> {{doc_no}}</td><td class="r"><strong>Branch Serial:</strong> {{branch_serial}}</td></tr>
  <tr><td><strong>Party:</strong> {{party_name}} · {{party_mobile}}</td><td class="r"><strong>Date:</strong> {{doc_date}} · <strong>Rate:</strong> Rs {{gold_rate}} / g</td></tr>
</table>
<table class="lines">
  <thead><tr><th>Product</th><th class="r">Cast Wt (g)</th><th class="r">Waste (g)</th><th class="r">Total Wt (g)</th><th class="r">Purity</th><th class="r">Net Wt (g)</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{product_name}}</td><td class="r">{{cast_weight}}</td><td class="r">{{waste}}</td><td class="r">{{tot_weight}}</td><td class="r">{{purity_factor}}</td><td class="r">{{net_weight}}</td></tr>{{/each}}
    <tr class="tot"><td>Total</td><td class="r">{{total_cast_weight}}</td><td class="r">{{total_waste}}</td><td class="r">{{total_weight}}</td><td></td><td class="r">{{total_net_weight}}</td></tr>
  </tbody>
</table>
<table class="recv">
  <tr>
    <td class="cell gold">
      <div class="cap">GOLD RECEIVED</div>
      <table class="meta">
        <tr><td>Physical gold</td><td class="r">{{physical_gold_received}} g</td></tr>
        {{#if converted_gold}}<tr><td>Converted from amount</td><td class="r">{{converted_gold}} g</td></tr>{{/if}}
        <tr class="bold"><td>Total gold credited</td><td class="r">{{receive_gold}} g</td></tr>
      </table>
    </td>
    <td class="cell">
      <div class="cap">AMOUNT RECEIVED</div>
      <table class="meta">
        <tr><td>Cash received</td><td class="r">Rs {{receive_amount}}</td></tr>
        {{#if converted_gold}}<tr><td>Converted to gold @ Rs {{gold_rate}}</td><td class="r">{{converted_gold}} g</td></tr>{{/if}}
        <tr><td class="dim">Amount balance unchanged by Gold Cast</td><td></td></tr>
      </table>
    </td>
  </tr>
</table>
<div class="balstrip">
  <span>Previous gold balance <strong>{{prev_gold_balance}} g</strong></span>
  <span>This receipt <strong>{{posted_gold_delta}} g</strong></span>
  <span>Updated gold balance <strong>{{updated_gold_balance}} g</strong></span>
</div>
{{#if narration}}<div class="narr"><strong>Narration:</strong> {{narration}}</div>{{/if}}$gvhtml$,
       css = $gvcss$.meta { width: 100%; font-size: 11.5px; margin-top: 5px; }
.meta td { border: none; padding: 1px 0; }
.r { text-align: right; }
.lines { margin-top: 6px; font-size: 11.5px; }
.lines th, .lines td { padding: 2px 4px; }
.lines th { background: #fef3c7; }
.lines .tot { font-weight: 700; background: #fafaf9; }
.recv { width: 100%; margin-top: 7px; border-collapse: collapse; }
.recv .cell { width: 50%; vertical-align: top; border: 1px solid #999; padding: 5px 8px; }
.recv .cell.gold { background: #fffbeb; }
.recv .cap { font-size: 10px; font-weight: 700; letter-spacing: .08em; color: #92400e; }
.recv .meta { margin-top: 2px; }
.bold { font-weight: 700; }
.dim { color: #57534e; }
.balstrip { display: flex; justify-content: space-between; border: 1px solid #999; background: #fafaf9; padding: 4px 8px; margin-top: 7px; font-size: 11.5px; }
.narr { font-size: 11.5px; margin-top: 6px; }$gvcss$,
       updated_at = now()
 WHERE doc_type = 'gold_cast'
   AND html_body = $gvoldhtml$<div class="head">
  <div class="shop">{{company_name}}</div>
  <div class="branch">{{branch_name}}</div>
  <div class="title">GOLD CAST RECEIPT</div>
</div>
<table class="meta">
  <tr><td><strong>Receipt No:</strong> {{doc_no}}</td><td class="r"><strong>Branch Serial:</strong> {{branch_serial}}</td></tr>
  <tr><td><strong>Party:</strong> {{party_name}} · {{party_mobile}}</td><td class="r"><strong>Date:</strong> {{doc_date}} · <strong>Rate:</strong> Rs {{gold_rate}} / g</td></tr>
</table>
<table class="lines">
  <thead><tr><th>Product</th><th class="r">Cast Wt (g)</th><th class="r">Waste (g)</th><th class="r">Total Wt (g)</th><th class="r">Purity</th><th class="r">Net Wt (g)</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{product_name}}</td><td class="r">{{cast_weight}}</td><td class="r">{{waste}}</td><td class="r">{{tot_weight}}</td><td class="r">{{purity_factor}}</td><td class="r">{{net_weight}}</td></tr>{{/each}}
    <tr class="tot"><td>Total</td><td class="r">{{total_cast_weight}}</td><td class="r">{{total_waste}}</td><td class="r">{{total_weight}}</td><td></td><td class="r">{{total_net_weight}}</td></tr>
  </tbody>
</table>
<table class="recv">
  <tr>
    <td class="cell gold">
      <div class="cap">GOLD RECEIVED</div>
      <table class="meta">
        <tr><td>Physical gold</td><td class="r">{{physical_gold_received}} g</td></tr>
        {{#if converted_gold}}<tr><td>Converted from amount</td><td class="r">{{converted_gold}} g</td></tr>{{/if}}
        <tr class="bold"><td>Total gold credited</td><td class="r">{{receive_gold}} g</td></tr>
      </table>
    </td>
    <td class="cell">
      <div class="cap">AMOUNT RECEIVED</div>
      <table class="meta">
        <tr><td>Cash received</td><td class="r">Rs {{receive_amount}}</td></tr>
        {{#if converted_gold}}<tr><td>Converted to gold @ Rs {{gold_rate}}</td><td class="r">{{converted_gold}} g</td></tr>{{/if}}
        <tr><td class="dim">Amount balance unchanged by Gold Cast</td><td></td></tr>
      </table>
    </td>
  </tr>
</table>
<div class="balstrip">
  <span>Previous gold balance <strong>{{prev_gold_balance}} g</strong></span>
  <span>This receipt <strong>{{posted_gold_delta}} g</strong></span>
  <span>Updated gold balance <strong>{{updated_gold_balance}} g</strong></span>
</div>
{{#if narration}}<div class="narr"><strong>Narration:</strong> {{narration}}</div>{{/if}}
<div class="foot">Thank you for your business · Generated by GoldVault</div>$gvoldhtml$
   AND css = $gvoldcss$.head { text-align: center; border-bottom: 2px solid #b45309; padding-bottom: 4px; }
.shop { font-size: 19px; font-weight: 700; letter-spacing: .04em; color: #92400e; }
.branch { font-size: 10px; color: #57534e; }
.title { margin-top: 2px; font-size: 13px; font-weight: 700; letter-spacing: .18em; }
.meta { width: 100%; font-size: 11.5px; margin-top: 5px; }
.meta td { border: none; padding: 1px 0; }
.r { text-align: right; }
.lines { margin-top: 6px; font-size: 11.5px; }
.lines th, .lines td { padding: 2px 4px; }
.lines th { background: #fef3c7; }
.lines .tot { font-weight: 700; background: #fafaf9; }
.recv { width: 100%; margin-top: 7px; border-collapse: collapse; }
.recv .cell { width: 50%; vertical-align: top; border: 1px solid #999; padding: 5px 8px; }
.recv .cell.gold { background: #fffbeb; }
.recv .cap { font-size: 10px; font-weight: 700; letter-spacing: .08em; color: #92400e; }
.recv .meta { margin-top: 2px; }
.bold { font-weight: 700; }
.dim { color: #57534e; }
.balstrip { display: flex; justify-content: space-between; border: 1px solid #999; background: #fafaf9; padding: 4px 8px; margin-top: 7px; font-size: 11.5px; }
.narr { font-size: 11.5px; margin-top: 6px; }
.foot { text-align: center; font-size: 10px; color: #78716c; border-top: 1px solid #ddd; margin-top: 8px; padding-top: 3px; }$gvoldcss$
   AND deleted_at IS NULL;

-- Platform default templates: drop their built-in company/branch header
-- (the injected frame replaces it). Only rows still carrying the exact
-- seeded body are touched; company copies are never rewritten here.
UPDATE print_templates
   SET html_body = $gvvnew$
<table style="border:none"><tr>
<td style="border:none"><strong>Document:</strong> {{doc_no}}</td>
<td style="border:none"><strong>Serial:</strong> {{branch_serial}}</td>
<td style="border:none"><strong>Date:</strong> {{doc_date}}</td>
</tr></table>
{{#if is_return}}<p><strong>*** RETURN ***</strong></p>{{/if}}
{{#if party_name}}<p><strong>Party:</strong> {{party_name}} {{party_mobile}}</p>{{/if}}
{{#if karigar_name}}<p><strong>Karigar:</strong> {{karigar_name}}</p>{{/if}}
{{#if karigar_party_name}}<p><strong>Karigar:</strong> {{karigar_party_name}}</p>{{/if}}
<table>
<tr><th>Product</th><th>Qty</th><th>Weight</th><th>Purity</th><th>Net Wt</th><th>Amount</th></tr>
{{#each lines}}<tr><td>{{product_name}}</td><td>{{qty}}</td><td>{{weight}}{{gross_weight}}{{cast_weight}}</td><td>{{purity}}</td><td>{{net_weight}}</td><td>{{amount}}{{labour_total}}</td></tr>{{/each}}
</table>
{{#if narration}}<p>Note: {{narration}}</p>{{/if}}
<p style="margin-top:24px">Received by: ______________________</p>
$gvvnew$, updated_at = now()
 WHERE company_id IS NULL AND deleted_at IS NULL
   AND html_body = $gvvold$
<h2 style="text-align:center">{{company_name}}</h2>
<p style="text-align:center">{{branch_name}}</p>
<hr>
<table style="border:none"><tr>
<td style="border:none"><strong>Document:</strong> {{doc_no}}</td>
<td style="border:none"><strong>Serial:</strong> {{branch_serial}}</td>
<td style="border:none"><strong>Date:</strong> {{doc_date}}</td>
</tr></table>
{{#if is_return}}<p><strong>*** RETURN ***</strong></p>{{/if}}
{{#if party_name}}<p><strong>Party:</strong> {{party_name}} {{party_mobile}}</p>{{/if}}
{{#if karigar_name}}<p><strong>Karigar:</strong> {{karigar_name}}</p>{{/if}}
{{#if karigar_party_name}}<p><strong>Karigar:</strong> {{karigar_party_name}}</p>{{/if}}
<table>
<tr><th>Product</th><th>Qty</th><th>Weight</th><th>Purity</th><th>Net Wt</th><th>Amount</th></tr>
{{#each lines}}<tr><td>{{product_name}}</td><td>{{qty}}</td><td>{{weight}}{{gross_weight}}{{cast_weight}}</td><td>{{purity}}</td><td>{{net_weight}}</td><td>{{amount}}{{labour_total}}</td></tr>{{/each}}
</table>
{{#if narration}}<p>Note: {{narration}}</p>{{/if}}
<p style="margin-top:24px">Received by: ______________________</p>
$gvvold$;
UPDATE print_templates
   SET html_body = $gvpnew$
<p><strong>Month:</strong> {{month}}</p>
<p><strong>Employee:</strong> {{employee_name}} ({{designation}})</p>
<p><strong>Document:</strong> {{company_doc_no}}</p>
<table>
<tr><td>Monthly salary</td><td style="text-align:right">{{monthly_salary}}</td></tr>
<tr><td>Payable days</td><td style="text-align:right">{{payable_days}} / {{days_in_month}}</td></tr>
<tr><td>Gross pay</td><td style="text-align:right">{{gross_pay}}</td></tr>
<tr><td>Bonuses</td><td style="text-align:right">{{bonus_total}}</td></tr>
<tr><td>Advance deduction</td><td style="text-align:right">({{advance_deduction}})</td></tr>
<tr><td>Other deductions</td><td style="text-align:right">({{other_deductions_total}})</td></tr>
<tr><td><strong>Net pay</strong></td><td style="text-align:right"><strong>{{net_pay}}</strong></td></tr>
</table>
<p style="margin-top:24px">Signature: ______________________</p>
$gvpnew$, updated_at = now()
 WHERE company_id IS NULL AND doc_type = 'payslip' AND deleted_at IS NULL
   AND html_body = $gvpold$
<h2 style="text-align:center">{{company_name}}</h2>
<p style="text-align:center">Payslip — {{branch_name}} — {{month}}</p>
<hr>
<p><strong>Employee:</strong> {{employee_name}} ({{designation}})</p>
<p><strong>Document:</strong> {{company_doc_no}}</p>
<table>
<tr><td>Monthly salary</td><td style="text-align:right">{{monthly_salary}}</td></tr>
<tr><td>Payable days</td><td style="text-align:right">{{payable_days}} / {{days_in_month}}</td></tr>
<tr><td>Gross pay</td><td style="text-align:right">{{gross_pay}}</td></tr>
<tr><td>Bonuses</td><td style="text-align:right">{{bonus_total}}</td></tr>
<tr><td>Advance deduction</td><td style="text-align:right">({{advance_deduction}})</td></tr>
<tr><td>Other deductions</td><td style="text-align:right">({{other_deductions_total}})</td></tr>
<tr><td><strong>Net pay</strong></td><td style="text-align:right"><strong>{{net_pay}}</strong></td></tr>
</table>
<p style="margin-top:24px">Signature: ______________________</p>
$gvpold$;
-- Visit summary default: strip the seeded head div + its CSS rules.
UPDATE print_templates
   SET html_body = replace(html_body,
         '<div class="head"><div class="shop">{{company_name}}</div><div class="branch">{{branch_name}}</div><div class="title">CUSTOMER VISIT SUMMARY</div></div>', ''),
       css = replace(css,
         '.head{text-align:center;margin-bottom:8px}.shop{font-size:20px;font-weight:700}.branch{font-size:12px}.title{font-size:14px;font-weight:700;letter-spacing:1px;margin-top:4px}', ''),
       updated_at = now()
 WHERE company_id IS NULL AND doc_type = 'visit_summary' AND deleted_at IS NULL
   AND html_body LIKE '<div class="head"><div class="shop">{{company_name}}%';
