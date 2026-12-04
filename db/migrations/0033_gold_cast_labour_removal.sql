-- GoldVault — Gold Cast labour removal + cash-to-gold conversion (owner
-- decision, 4 Dec 2026; REQ-135): Gold Cast charges NO labour from this
-- change on. The four labour/description columns are archived first, then
-- dropped; converted_gold stores the cash-converted portion of receive_gold
-- separately so the physical counter split stays recoverable.
-- products.per_gram_lab is NOT touched (Gold Cast Jewellery still uses it).

-- (1) Archive table + copy of every existing value.
CREATE TABLE gold_cast_removed_fields_archive (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id      uuid NOT NULL,
    line_id          uuid,
    labour_per_gram  numeric(18,2),
    labour_total     numeric(18,2),
    line_description text,
    receive_labour   numeric(18,2),
    archived_at      timestamptz NOT NULL DEFAULT now()
);
INSERT INTO gold_cast_removed_fields_archive (document_id, line_id, labour_per_gram, labour_total, line_description)
SELECT document_id, id, labour_per_gram, labour_total, description FROM gold_cast_lines;
INSERT INTO gold_cast_removed_fields_archive (document_id, receive_labour)
SELECT id, receive_labour FROM gold_cast_documents;

-- (2) Converted gold (the part of receive_gold that came from cash).
ALTER TABLE gold_cast_documents
    ADD COLUMN converted_gold numeric(16,3) NOT NULL DEFAULT 0;

-- (3) Drop the removed columns from the live tables.
ALTER TABLE gold_cast_lines DROP COLUMN labour_per_gram;
ALTER TABLE gold_cast_lines DROP COLUMN labour_total;
ALTER TABLE gold_cast_lines DROP COLUMN description;
ALTER TABLE gold_cast_documents DROP COLUMN receive_labour;

-- (4) Gold Cast platform print template without the labour column, with the
-- settlement lines (gold received total, converted-from-cash portion when
-- greater than 0, cash received). resolveTemplate takes the newest platform
-- row per doc type, so this supersedes the generic voucher for gold_cast
-- only; other families keep the generic template untouched.
INSERT INTO print_templates (company_id, doc_type, name, html_body, css, paper_size)
SELECT NULL, 'gold_cast', 'Standard Voucher', $body$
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
<table>
<tr><th>Product</th><th>Cast Wt</th><th>Net Wt</th></tr>
{{#each lines}}<tr><td>{{product_name}}</td><td>{{cast_weight}}</td><td>{{net_weight}}</td></tr>{{/each}}
</table>
{{#if receive_gold}}<p>Gold received: {{receive_gold}} g</p>{{/if}}
{{#if converted_gold}}<p>Of which converted from cash: {{converted_gold}} g</p>{{/if}}
{{#if receive_amount}}<p>Cash received: Rs {{receive_amount}}</p>{{/if}}
{{#if narration}}<p>Note: {{narration}}</p>{{/if}}
<p style="margin-top:24px">Received by: ______________________</p>
$body$, '', 'A4';
