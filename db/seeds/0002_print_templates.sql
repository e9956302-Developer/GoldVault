-- GoldVault — platform default print templates (spec section 10).
-- Companies inherit these until they save their own override per doc type.
INSERT INTO print_templates (company_id, doc_type, name, html_body, css, paper_size)
SELECT NULL, dt, 'Standard Voucher', $body$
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
$body$, '', 'A4'
FROM (VALUES
  ('gold_cast'), ('gold_cast_jewellery'), ('jewellery_order'), ('jewellery_receive'),
  ('gold_cash'), ('old_gold_purchase'), ('ready_made_sale'), ('repair_job'),
  ('workshop_job'), ('workshop_return'), ('melting'),
  ('expense'), ('gold_expense'), ('gold_conversion'), ('stock_conversion'),
  ('inter_branch_transfer'), ('counter_transfer')
) AS v(dt)
WHERE NOT EXISTS (SELECT 1 FROM print_templates t WHERE t.company_id IS NULL AND t.doc_type = v.dt);

INSERT INTO print_templates (company_id, doc_type, name, html_body, css, paper_size)
SELECT NULL, 'payslip', 'Standard Payslip', $body$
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
$body$, '', 'A5'
WHERE NOT EXISTS (SELECT 1 FROM print_templates t WHERE t.company_id IS NULL AND t.doc_type = 'payslip');

-- Customer Visit Summary (owner, 16 Dec 2026): combined visit print.
INSERT INTO print_templates (company_id, doc_type, name, html_body, css, paper_size)
SELECT NULL, 'visit_summary', 'Customer Visit Summary',
  '<div class="head"><div class="shop">{{company_name}}</div><div class="branch">{{branch_name}}</div><div class="title">CUSTOMER VISIT SUMMARY</div></div>'
  || '<table class="meta"><tr><td><strong>Visit No:</strong> {{doc_no}}</td><td class="r"><strong>Branch Serial:</strong> {{branch_serial}}</td></tr>'
  || '<tr><td><strong>Party:</strong> {{party_name}} · {{party_mobile}}</td><td class="r"><strong>Date:</strong> {{doc_date}}</td></tr></table>'
  || '<table class="lines"><thead><tr><th>Document</th><th>Type</th><th class="r">Gold (g)</th><th class="r">Amount (Rs)</th><th class="r">Gold Balance (g)</th><th class="r">Amount Balance (Rs)</th></tr></thead>'
  || '<tbody>{{#each lines}}<tr><td>{{document_no}}</td><td>{{type_label}}</td><td class="r">{{gold_delta}}</td><td class="r">{{cash_delta}}</td><td class="r">{{running_gold}}</td><td class="r">{{running_cash}}</td></tr>{{/each}}</tbody></table>'
  || '<table class="meta"><tr><td>Opening balance</td><td class="r">{{opening_gold}} g · Rs {{opening_cash}}</td></tr>'
  || '<tr><td><strong>Closing balance</strong></td><td class="r"><strong>{{closing_gold}} g · Rs {{closing_cash}}</strong></td></tr></table>',
  'body{font-family:Arial,sans-serif;color:#111}.head{text-align:center;margin-bottom:8px}.shop{font-size:20px;font-weight:700}.branch{font-size:12px}.title{font-size:14px;font-weight:700;letter-spacing:1px;margin-top:4px}table{width:100%;border-collapse:collapse;font-size:12px}.meta td{padding:2px 0}.lines th,.lines td{border-bottom:1px solid #ccc;padding:4px 2px;text-align:left}.r{text-align:right!important}',
  'A4'
WHERE NOT EXISTS (SELECT 1 FROM print_templates t WHERE t.company_id IS NULL AND t.doc_type = 'visit_summary');
