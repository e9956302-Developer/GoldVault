# Jewellers POS — SaaS Product Specification

Version 2.6 — 3 December 2026 (v2.5 plus: the gold rate lives on the transaction HEADER only, never repeated per line, §3 rule 8 and §12 item 25)
Basis: deep analysis of the current desktop software (Irshad Jewellers POS / J_POS) plus the owner's confirmed direction and design decisions of 30 Nov 2026. This document is the master specification for building the new web-based SaaS product. Where the current desktop software already defines a calculation, that calculation is carried over unchanged and is referenced to the analysis document (`analysis/DEEP_ANALYSIS.md`).

---

## 1. Product shape

One hosted web application serving many jewellery businesses:

- **Company (tenant)** — a jewellery business subscribed to the platform. Companies are fully isolated: no company can ever see another company's data, and this isolation is enforced on the server for every request, not merely hidden in the interface.
- **Branch** — each company has one or more branches. Every transaction, stock item, employee and cash counter belongs to exactly one branch. Company-level users can see all their branches consolidated; branch-level users see only their branch.
- **Employee** — every user of the system is an employee record of a branch, with one login and one role. An employee belongs to one home branch but may be authorised to work in the system at multiple counters (see §8) and, if the company allows, at more than one branch.
- **Role / rights** — permissions are not hard-coded. A role is a named set of rights: for each module, whether the employee can view, add, edit, delete, print, and perform special actions (approve, charge a loss, edit a closed payroll, etc.). Companies can use the supplied standard roles (Owner, Branch Manager, Cashier, Karigar/Workshop In-charge, Accountant, View-only) and can also define their own roles. Every screen, button and report checks the signed-in employee's rights on the server before acting.
- **Platform administration** — a separate platform (super-admin) area, used only by the software provider, to create companies, activate/suspend them, and set how many branches/users each company may have. Platform staff cannot see a company's business data. The platform administration also controls the **sharing grants** for §9.10 (which companies may share product pictures outward and receive them inward, and can suspend a company from sharing), without ever seeing the pictures' owning company's other data.

## 2. What carries over from the current software

Everything in the current desktop version, as analysed, becomes the **Core module** of the SaaS product, with the same calculations:

- Setup: company profile, gold rate (daily, latest rate auto-used), customers and customer types, products (purity, labour rate), expense types.
- Transactions: Gold Cast, Gold Cast Return, Gold Cast Jewellery, Jewellery Order, Jewellery Receive, Gold/Cash Receive, Gold/Cash Payment, Expenses — with their exact existing calculation chains (wastage per 10 g, purity out of 96, net-weight and labour formulas, gold↔cash conversion at the current rate), as documented formula-by-formula in the deep analysis.
- The dual-balance rule: every customer carries a **gold balance (grams)** and a **cash balance (rupees)**; every transaction posts its effect to both, and correcting or deleting a transaction reverses its effect automatically. In the SaaS build this posting is done by server-side transactional logic equivalent to the current trigger system — the visible behaviour must be identical.
- Payment/receipt vouchers may be edited or deleted only while they are the customer's latest transaction of that type.
- Reports and vouchers as listed in §10, fed by the same data definitions as today.
- Search on every screen (the F2 pattern becomes a search box/button), Enter-to-next-field data-entry flow, and the balance colour convention (zero black, negative green, positive red) are retained as interface behaviour.

Deliberate upgrades over the desktop version (owner-approved deviations): passwords are stored hashed, never in plain text; the two fixed roles are replaced by the rights system in §1; the three menu-less desktop features (Gold Conversion, Stock Conversion, Gold Expense) become normal menu modules (§5).

## 3. Core data rules (apply to every module)

1. Every business table carries `company_id` and `branch_id`; every query is scoped by them on the server.
2. Every transaction records: branch, counter (where cash/gold physically moved — §8), created-by employee, created date/time, and last-edited-by/at. Nothing is ever hard-deleted anywhere in the system: deletion is always a soft delete under §11 (effects reversed, record kept, restorable), and every create, edit, delete and restore is written to the complete audit log defined in §11.
3. Gold weights are stored in grams with the same precision and rounding helpers as the desktop version (3-decimal working precision; whole-rupee rounding for amounts; the same round-up helper where the desktop uses it). **Owner's rulings (v1.1): 1 tola = 11.664 g everywhere a tola conversion is needed, and labour is charged per gram everywhere** (the desktop Goldcast Jewellery form's per-tola labour is superseded by this ruling). **Exception: Jewellery Order's calculations are different by design** — its own calculation chain (polish and labour on its ItemWt/12 basis, as analysed) is kept exactly as it is and is not unified with the other forms.
4. Stock is kept per branch and per product, in quantity and weight, and moves only through transactions (purchase/receive, issue, conversion, sale/order, return) — never by direct editing.
5. The current gold rate is per company (a company may optionally allow branch-level rates; default is one rate for the whole company, as today).
6. **Settlement fields live in the HEADER, never in the detail (owner's ruling, v1.2).** In the desktop database, amounts the customer hands over or takes back were stored per detail line (for example `Recieve_Gold` and `Recieve_Labour` inside `tbl_GoldCastDetail1`). In the SaaS schema, every Gold/Amount **received** or **paid** field moves to the transaction's HEADER table — one received gold, one received amount, one paid gold, one paid amount per document — in Gold Cast, Gold Cast Jewellery, Jewellery Receive, and every other transaction built the same way. Balance posting therefore reads the settlement once from the header instead of summing it across lines.
7. **Gold conversion lives ONLY in the Gold/Cash documents (owner's ruling, v2.2).** The desktop Gold Cast, Gold Cast Jewellery and Jewellery Receive documents — and their Returns — carry per-line conversion fields (`Gold_Convert` / `Gold_Price`) that convert gold dues into cash, or cash into gold, inside the document itself. The SaaS schema drops those fields from all of those documents, and their posting formulas are the desktop formulas with the conversion terms removed (Gold Cast gold effect becomes −Received Gold + Net Weight; Gold Cast Jewellery and Jewellery Receive likewise lose their −Gold_Convert gold term and +Gold_Price amount term). Converting a party's gold balance to cash or cash to gold is done **only** through a Gold/Cash Receive or Gold/Cash Payment document — which keep their conversion facility exactly as today — or through the standalone Gold Conversion utility (§5). Migration consequence: the desktop conversion columns are not carried over as fields; their effect is already inside the stored balances that migration adopts as-is (Phase 0 verdict), and the two empty legacy conversion tables (`tbl_GoldJewelleryConvert`, `tbl_JewelleryRecieveConvert`) are not migrated. Jewellery Order's `Gold_Price` is a price component of the order line, not a conversion, and is unaffected by this ruling. The desktop database and desktop application are NOT changed — this ruling applies to the web build and migration only. Fields that are genuinely per-line calculations (each line's own weight, purity, waste and labour charge) stay in the detail, unchanged.
8. **The gold rate lives in the HEADER, never repeated per line (owner's ruling, v2.6).** In every transaction built as a header with detail lines (one-to-many) that needs a gold rate — Gold Cast, Gold Cast Jewellery, Jewellery Order, Jewellery Receive, Old Gold Purchase, Ready-made Sales, and any future family built the same way — the rate is stored ONCE on the header table and every line's calculation reads that single rate. Detail tables do not carry a gold-rate column. This extends the header principle of rule 6: a document is priced at one agreed rate, so the rate is a fact about the document, not about each line.

## 4. Core module — screens

Setup: Company Profile (per company, with branch profiles), Gold Rate, Parties (the unified customer/vendor master, §9.4), Customer Types, Products, Expense Types, Employees & Roles (links to §6), Opening Stock & Opening Balances (§9.11).
Transactions: Gold Cast, Gold Cast Return, Gold Cast Jewellery, Gold Cast Jewellery Return (new — §5A), Jewellery Order, Jewellery Receive, Jewellery Receive Return (new — §5A), Gold/Cash Receive, Gold/Cash Payment, Expenses, Gold Conversion, Stock Conversion, Gold Expense. Under the universal returns rule (§5A), every transaction type has a paired Return transaction.
Each transaction screen keeps its desktop field order, field interconnections and calculation triggers (which field recalculates what, on leaving the field), as mapped in the analysis event maps.

## 5. The three enabled modules (from the desktop code)

- **Gold Conversion** — convert a customer's gold balance to cash or cash to gold at the current rate (unrounded, as today), posting to the customer's balances with a conversion record for audit.
- **Stock Conversion** — convert stock within the same branch in any direction: one product into one or more products, one or more products into one product, or many into many (owner's addition, §12 item 24). Each document carries OUT lines (stock leaving) and IN lines (stock entering), each with quantity and weight; movements aggregate per product.
- **Gold Expense** — expenses paid in gold. (Note: its table/procedure were not present in the supplied database backup; its behaviour is specified from the source code and must be confirmed against a live database before build sign-off.)


## 5A. Returns — universal inversion rule (v1.1)

**Every transaction type has, and must have, a paired Return transaction.** A Return is not a fresh opposite entry and not a delete: it is a document that **inverts its original transaction exactly** — every balance effect, stock effect, counter effect and (where relevant) workshop/order effect of the original is reversed by the same amounts, through the same calculation path with signs reversed, so that after a full return the position is exactly as if the original had never happened, while both documents remain on record and linked.

Rules:
1. **Linkage**: every Return carries the original transaction's identity (original document number and original line references). A return can be full (whole document) or partial (selected lines / part quantities), in which case each returned line inverts only its own portion, and the original shows its returned-so-far and remaining quantities.
2. **Naming (SQL)**: return tables and fields are named after their originals so the pairing is obvious in the schema: the return table takes the original table's name with the `Return` suffix (as the existing `tbl_GoldCastHeadReturn` / `tbl_GoldCastDetailReturn` already do), return fields mirror the original field names, and the link fields are named for the original they invert (for example `Original_Order_No`, `Original_PK`). No return may introduce differently-named fields for the same concept.
3. **Coverage**: Gold Cast ↔ Gold Cast Return (exists today; brought under this rule — including balance posting identical in reverse, closing the desktop gap where no triggers were found on the return tables); **Gold Cast Jewellery ↔ Gold Cast Jewellery Return (new)**; Jewellery Order ↔ Jewellery Order Return (cancellation/return of an order, inverting its balance and stock effects); **Jewellery Receive ↔ Jewellery Receive Return (new)** — Jewellery Receive and Jewellery Receive Return are treated as a pair, both fully specified; Gold/Cash Receive ↔ its Return and Gold/Cash Payment ↔ its Return (recorded as Return documents linked to the original voucher, not as unlinked opposite vouchers); Expenses ↔ Expense Return where an expense is refunded.
4. **Effects**: a Return posts through the same balance/stock machinery as its original with inverted signs (in the desktop pattern: the same trigger family, add/update/delete, applied to the return tables). Editing or deleting a Return likewise re-inverts. A Return is itself subject to the same latest-transaction and audit rules as any transaction.
5. **Reports**: every Return has its own voucher (per-customer template, §10) and appears in the customer ledger and product ledger as a linked reversal of its original.

## 6. HR module (new)

### 6.1 Employee master
One record per employee: name, photo (optional), CNIC, phone, address, designation, home branch, joining date, employment status (active/left), login account and role (from §1), and salary profile (current monthly salary, effective from date). Every salary change is kept as dated history (see Increments), so past payrolls never change.

### 6.2 Attendance
- **Daily attendance entry** per branch: for each employee and date — Present / Absent / Leave (paid or unpaid) / Half day, with optional in/out times and a note. Entry is manual by default (a simple monthly grid per branch, one click per cell).
- **Monthly attendance view**: one screen per branch per month showing every employee's days summary (present, absent, leaves, half days, total payable days) — this summary feeds payroll.
- **Machine/biometric import**: the system accepts attendance import files (CSV/Excel in a documented column format, and device-export files) and merges them into the same daily attendance records, matched by employee code. Imported days can be reviewed and corrected manually before payroll. Manual entry remains fully supported whether or not a machine is used.
- Attendance for a month is **locked** once that month's payroll is finalised (users with the HR override right can unlock, with the change audit-logged).

### 6.3 Advances
- An advance is money paid to an employee before salary day, recorded with date, amount, paid-from counter, and reason.
- **Deduction is manual each month (confirmed decision):** the system does NOT auto-schedule instalments. During the monthly payroll, the operator sees each employee's outstanding advance balance and types how much to deduct this month (the system suggests the full outstanding amount but accepts any amount, including zero). The advance balance carries forward automatically.
- Reports: outstanding advances per employee and per branch at any date.

### 6.4 Bonuses and increments
- **Bonus**: a dated entry per employee (occasion/type, amount, paid or payable-with-salary flag). Bonuses marked "with salary" are added in that month's payroll; others are paid immediately from a counter like an advance.
- **Increment**: a dated salary-change record (old salary, new salary, effective date, note/approved-by). Payroll always uses the salary effective for that month.

### 6.5 Monthly payroll (per branch)
One payroll run per branch per month, prepared in steps:
1. Pull the month's attendance summary (payable days per employee).
2. Salary for the month is pro-rated on payable days where the company uses daily-wage logic for that employee; monthly-salaried employees are paid full salary minus unpaid-absence deduction — the method is a per-employee setting (Monthly / Daily-rated).
3. Add: bonuses marked payable with salary. Deduct: advance deduction (typed manually per §6.3), and any other manual deduction lines the operator adds (with a note — e.g. a workshop loss charged to the employee under §7.4, fines, etc.).
4. Net payable per employee → payslip (printable, per-customer template) → on finalising, the total posts as a salary expense paid from a chosen counter, and each employee's advance balance is reduced by the deducted amount.
5. A finalised payroll cannot be edited; corrections are made by a reversal entry or in the next month (users with the HR override right may unfinalise, audit-logged).

### 6.6 HR reports
Monthly attendance register; payroll register (per branch/month, all employees, full breakup); payslips; advance outstanding report; increment history per employee; employee list with current salary (restricted by right — salary figures are visible only to roles with the HR salary-view right).

## 7. Jewellery Workshop module (new)

Purpose: gold/jewellery is handed to a karigar (workshop employee) to make or repair an item. The system must always be able to answer: **what material is lying with which karigar, since when, for which job — and when it came back, how much came back and how much weight was lost in making.**

### 7.1 Concepts
- **Karigar** — any employee (or outside worker, kept as a "worker" record like a customer) flagged as a workshop worker. Each karigar carries a **material balance in gold weight** — maintained exactly like a customer's gold balance: issues increase it, returns decrease it. A karigar's material balance can be viewed at any time, with a full job-wise ledger.
- **Job card** — one assigned job: job number, date issued, branch, karigar, issued-by employee, description of work (make new / repair / resize / polish etc.), the **issued lines** (one or more: product, karat/purity, weight in grams, quantity, and the source — branch stock or a customer's material against a Jewellery Order), expected return date, and the linked customer order if the material is a customer's.
- **Return** — material coming back against a job. **A job can be returned partially, in pieces, over any number of returns (confirmed decision).** Each return records: date, returned lines (product — which may be the **same product or a different finished product**, e.g. 21K cast issued and a ring received — quantity and finished weight), and any **extra material returned** (unused gold, scrap, dust) as its own line.
- **Loss / wastage** — computed per return and per job: **Loss on a return = (weight issued so far − weight already returned) attributable to the returned portion − weight returned in this return − extra material returned in this return.** In plain terms, at any moment: **Total loss so far = Total issued − Total returned (finished + extra)** for the portion of the job that has been returned. The job screen always shows issued, returned, still-with-karigar, and loss-so-far.
- **Job status**: Open → Partially Returned → Completed (when everything is returned or the remaining balance is settled as loss) → Closed. A job cannot be closed while material is still shown with the karigar unless the remaining weight is recorded as loss (and, if applicable, charged — §7.4).

### 7.2 Stock and balance effects
- Issuing material **decreases branch stock** (product/weight) and **increases the karigar's material balance** by the issued weight.
- A return **increases branch stock** of the returned product (finished product goes into stock at its returned weight; extra material goes back to its product) and **decreases the karigar's material balance** by the total returned weight.
- The loss portion decreases the karigar's material balance when the job (or that portion) is settled, and is written to a **Workshop Loss account** (per branch, per karat) so total workshop loss is reportable for any period — loss is a real, visible number, never silently absorbed.
- If the issued material was a customer's (against an order), the finished item's delivery to the customer continues through the existing Jewellery Receive flow; the workshop job and the order are linked for reference, and settlement with the customer remains through the customer balance, as today.

### 7.3 Wastage expectation
Each product/process may carry an **expected wastage rate** (for example per 10 g, consistent with the casting wastage convention already used in Gold Cast, or a percentage — one method per company setting). On each return the system shows: actual loss, expected loss at the set rate, and **excess loss = actual − expected** (never less than zero).

### 7.4 Charging the karigar for excess loss — optional, by decision (confirmed)
- The system **calculates** excess loss automatically but **never charges it automatically**.
- On a return (or at job closing), an employee holding the **"charge workshop loss" right** sees the excess loss in grams and its cash value at the current gold rate, and chooses one of: **Waive** (company bears it; the amount stays only in the Workshop Loss account), **Charge in gold** (the excess stays as a gold balance the karigar owes, visible in his material ledger), or **Charge in cash** (a cash amount the karigar owes, which can be added as a manual deduction line in his next payroll — §6.5 step 3 — or paid by him through a payment voucher).
- The decision, the decider, and the reason are recorded on the job permanently. Jobs can also be closed with a part-waive/part-charge split.

### 7.5 Workshop screens and reports
Screens: Issue Job (new job card), Return Against Job (with job search), Job List (open/partial/completed, filter by karigar, branch, age), Karigar Material Ledger (per karigar: issues, returns, losses, charges, current balance).
Reports: Material lying with karigars (as of any date, per branch/karigar); Job-wise loss report (issued/returned/loss/excess/charged/waived per job); Karigar-wise loss summary for a period; Workshop Loss account summary (per branch/karat/period); Overdue jobs (past expected return date).

## 8. Cash counters (new, within each branch)

- A branch can have **multiple cash counters** (confirmed requirement) — for example Counter 1 (sales desk), Counter 2, and a workshop desk counter. Counters handle cash; a counter may optionally also handle gold (a "gold counter" flag) for branches that keep gold at more than one desk.
- **Employees can work at multiple counters (confirmed decision):** rights to work at a counter are given per employee (an employee may be authorised for one, several, or all counters of the branch). Every money transaction asks for (or defaults to) the counter the employee is working at; switching counter is one click and is always visible on screen.
- **Counter sessions**: a counter is opened for the day with an opening cash (and gold, if applicable) figure — normally carried forward from the previous closing — and closed at day end with a counted closing figure. The system shows the expected closing (opening + receipts − payments) and any **difference (short/excess)** at closing, which must be explained by a note and is reportable.
- Every receipt, payment, expense, advance, salary payment and counter transfer is stamped with its counter. **Counter-to-counter transfer** is its own simple transaction (from counter, to counter, amount, note) so no counter's position is ever unexplained.
- Reports: Cash/Gold In Hand **per counter** and consolidated per branch (the existing report gains the counter dimension); counter day-closing report with differences; counter transfer history.
- Customer transactions that do not move physical cash/gold (pure balance adjustments) are recorded against a system "no-counter" bucket so counter closings are never distorted.


## 8A. Document numbering convention (v1.4 — dual numbers)

Every document carries **two numbers**, both printed on its voucher and both searchable:

1. **Company Document No. — unique at company level.** Format: `PREFIX-YEAR-SEQUENCE`, for example `GC-26-001245`. The sequence runs from one counter per **company + transaction type + year**, so this number can never repeat anywhere in the company, in any branch. This is the number used whenever a document is referenced across branches, in head-office reports, and in a Return's `Original_Order_No`.
2. **Branch Serial No. — gapless within the branch.** Format: `PREFIX-BRANCH-YEAR-SEQUENCE`, for example `GC-01-26-000078`. The sequence runs from a separate counter per **company + branch + transaction type + year**, so within its own branch and type, a branch's documents run 1, 2, 3… with **no gaps** — exactly what a branch needs for its daily tally and for detecting a missing voucher.

Rules that make both promises hold at once:
- Both numbers are assigned **at the moment the document is successfully saved**, from transactional counters — a draft that is abandoned, or a save that fails, consumes neither number, which is what keeps the branch serial truly gapless.
- Two employees (or two counters) saving at the same moment can never receive the same number in either series; each counter hands out its next value atomically inside the save transaction.
- **PREFIX** identifies the transaction type (table below); returns use the original's prefix plus **R**. **BRANCH** is the branch's short code within the company (01, 02, … or a company-chosen code like LHR). **YEAR** is the two-digit calendar year; both sequences restart each year.
- A Return document gets its own pair of numbers in the return type's series, and stores the original's **Company Document No.** in `Original_Order_No` (with the original's branch serial shown alongside for reference), so either document finds the other instantly.
- Internally every document also keeps a system ID that never changes and is never printed; the two printed numbers are for people, vouchers and audit.
- The same dual pattern is used for non-transaction documents (job cards, payrolls, advances) so staff learn one system.

| Document | Prefix | | Document | Prefix |
|---|---|---|---|---|
| Gold Cast | GC | | Gold/Cash Receive | GR |
| Gold Cast Return | GCR | | Gold/Cash Receive Return | GRR |
| Gold Cast Jewellery | GCJ | | Gold/Cash Payment | GP |
| Gold Cast Jewellery Return | GCJR | | Gold/Cash Payment Return | GPR |
| Jewellery Order | JO | | Expense | EXP |
| Jewellery Order Return | JOR | | Expense Return | EXPR |
| Jewellery Receive | JR | | Workshop Job Card | WJ |
| Jewellery Receive Return | JRR | | Workshop Return | WR |
| Gold Conversion | CV | | Salary Advance | ADV |
| Stock Conversion | SC | | Monthly Payroll | PAY |
| Gold Expense | GE | | Counter Transfer | CT |
| Old Gold Purchase | OP | | Party Receive (gold/cash from a party) | PR |
| Old Gold Purchase Return | OPR | | Party Receive Return | PRR |
| Ready-made Sale | SL | | Party Payment (gold/cash to a party) | PP |
| Ready-made Sale Return | SLR | | Party Payment Return | PPR |
| Inter-Branch Transfer | TR | | Melting & Refining Job | ML |
| Inter-Branch Transfer Return | TRR | | Melting Receive Return | MLR |
| Repair Job | RP | | Repair Job Return (cancellation) | RPR |
| Opening Stock | OS | | Opening Balance | OB |

## 9. Additional first-build modules (v1.5)

The following nine modules are part of the **first build**, specified at the same level as HR (§6) and the Workshop (§7). The universal rules apply to all of them without exception: tenant/branch scoping (§3), header-level settlement fields (§3 rule 6), a paired Return that inverts the original (§5A), dual document numbers (§8A), counter stamping (§8), and per-customer voucher templates (§10).

### 9.1 Old Gold Purchase
Buying old/scrap gold from walk-in sellers — a daily transaction the desktop software has no flow for.
- **Document**: seller (an existing customer, or a quick walk-in record capturing name, CNIC and phone — CNIC is mandatory above a company-set amount threshold), branch, counter, date. Lines: item description, gross weight, tested purity (karat or machine reading), deduction for impurity/stones (weight or percentage, per company setting), **net weight**, and **pure weight = net weight × purity / 96**.
- **Pricing**: amount = pure weight × the current gold rate (rate is per pure gram, as everywhere in this system). The header holds the total amount and the amount actually paid from the counter; any unpaid remainder becomes a **cash balance the company owes the seller** on his customer account, settled later through Gold/Cash Payment.
- **Stock effect**: purchased gold enters branch stock under an "Old Gold / Scrap" product at its gross weight with its purity recorded, so it can flow onward to Melting & Refining (§9.6) or Stock Conversion.
- **Return**: Old Gold Purchase Return inverts the purchase exactly (payment recovered, stock removed, balance reversed) — used when a deal is undone.

### 9.2 Ready-made Sales (tag-based POS)
Selling finished jewellery off the shelf by its printed tag.
- **Flow**: scan the jewellery tag (or search stock) → the item comes from branch stock with its weight, purity, labour/making charges and stone charges as recorded when the tag was created → the screen shows **sale price = (net pure weight × current rate) + labour + stones − discount** (discount editable within the seller's rights; above-limit discounts need the approval right, §1) → customer (named or walk-in) → payment received at the counter; any shortfall becomes a **cash receivable** on the customer's balance.
- **Stock effect**: the item leaves stock at sale; its tag is marked sold and can never be sold twice.
- **Return**: Ready-made Sale Return inverts the sale — the item returns to stock under its **same tag**, payment and balance effects reverse.

### 9.3 Inter-Branch Stock Transfer
Moving stock between branches of the same company.
- **Flow**: the sending branch creates a Transfer (lines: product, quantity, weight) → stock leaves the sending branch and the goods are **In-Transit** (visible to both branches and head office, owned by neither branch's sellable stock) → the receiving branch confirms receipt line by line; any **shortage/difference** found at receipt is recorded on the document and needs the manager approval right to accept → confirmed quantities enter the receiving branch's stock.
- **Rules**: a transfer can only be created between branches of the same company; both branches' stock reports and the company consolidated report show in-transit goods separately; a Transfer Return inverts a transfer (goods sent back), linked to the original.

### 9.4 Supplier / Sarafa Party Accounts — one unified Party master (interchangeable roles, v1.9)
In real business the same person is often **both**: a man sells old gold to the shop in the morning (he is acting as a vendor) and buys a ring in the evening (he is a customer); a sarafa dealer both supplies gold and buys scrap. The system therefore keeps **ONE Party master** — there are no separate customer and vendor lists to fall out of sync.
- **Party master**: one record per person/business per company: name, contact, CNIC/NTN (optional), address, photo/CNIC attachments (§9.8), and **role flags** — Customer, Vendor/Supplier, Refiner, Bullion Dealer — any combination of which can be switched on for the same party, at creation or later. The desktop software's Customers become parties with the Customer flag on; nothing else about them changes.
- **One balance per party**: each party carries exactly **one gold balance and one cash balance**, whatever hat they are wearing. A party who is owed for old gold sold and who owes for a purchase made sees — and the shop sees — **one net position**, never two contradictory ledgers. The party ledger can be viewed combined (the true position) or filtered by transaction kind, and every statement shows the party's role tags.
- **Pickers follow the transaction, not a wall**: each screen's party picker defaults to parties flagged for that screen's role (Sales → Customer-flagged, Old Gold Purchase → Vendor-flagged) but can search **all** parties, and selecting a party who lacks the flag offers a one-click "also enable as Customer/Vendor" — the role is added to the same record, never a duplicate record.
- **Reports**: the Customer Balance Report and Party Balance Report are one report over the unified master, filterable by role flag; opening balances for every party are entered under §9.11.
- **Balances**: every party carries a gold balance (grams) and a cash balance (rupees), posted by the same balance machinery as customers. Old Gold Purchase from a party, Melting & Refining (§9.6), and party vouchers all post here.
- **Party vouchers**: Party Receive (gold and/or cash received from a party) and Party Payment (gold and/or cash paid to a party), built exactly like the customer GR/GP vouchers — header settlement, counter stamp, latest-transaction edit rule — each with its paired Return (§5A).
- **Reports**: Party Balance Report and Party Ledger (gold + cash, opening/closing for any period), alongside the customer equivalents.

### 9.5 Cash/Gold Transfer Between Counters (within a branch)
Confirmed as a first-build module (the counter framework is §8; this is its transfer document).
- **Document**: from-counter, to-counter, cash amount and/or gold weight, note. Both counters must belong to the same branch; cross-branch movement of goods is a stock transfer (§9.3), never a counter transfer.
- **Effect**: the from-counter's expected position decreases and the to-counter's increases by the same amounts, in the day's sessions of both counters — so neither counter's closing can be unexplained. A mistaken transfer is corrected by a new transfer back referencing the original (a movement is never edited or deleted once a counter session is closed).

### 9.6 Melting & Refining
Scrap and old gold sent to a refiner, returned as pure gold — the workshop job pattern (§7) applied to a party (§9.4).
- **Job**: material issued to a refiner (product/scrap lines with gross weight and purity → **issued pure content**), expected return, refining charges agreed (per tola/gram or fixed; payable in cash or deductible in gold, per job).
- **Returns**: refined gold can come back **in parts, over multiple receipts**, like workshop returns. Each receipt records pure weight received and charges; **loss = issued pure content − total pure returned − charges taken in gold**, shown per receipt and per job, and posted to the Workshop/Refining Loss account per branch.
- **Balances**: the refiner carries the material as a party gold balance until returned; the received pure gold enters branch stock as pure gold product. Charging the refiner for excess loss follows the same optional-decision pattern as §7.4 (waive / leave as gold owed / settle in cash), decided by an authorised employee, never automatic.

### 9.7 Repair Jobs (customer-facing)
A customer's own item taken in for repair — distinct from the workshop module behind it.
- **Job slip**: customer, item description, **photo of the item at intake (§9.8 — prompted by default)**, gross weight, reported problem, estimated charges, promised date. The slip prints for the customer (per-customer template) with the job number (§8A) as the claim reference.
- **Lifecycle**: Received → In Workshop (optionally linked to an internal workshop job card, §7, when the work is done in-house) → Ready (customer notified, §9.9) → Delivered. Delivery records final charges and payment at the counter; unpaid charges post to the customer's cash balance. Weight at delivery is recorded and any difference from intake weight is shown on the delivery screen.
- **Return**: a Repair Job Return cancels a job and inverts any charges/payments posted; the item's return to the customer without repair is recorded as a cancelled delivery so the item is never shown as still in the shop.

### 9.8 Photos & Attachments
- Photos and files can be attached to: **stock items, Jewellery Order designs, Repair Job items (intake and delivery), Workshop job cards, customers (CNIC front/back), parties, and Old Gold Purchase lines**.
- Each attachment stores: the file, a caption, attached-by employee, date/time, and the record it belongs to. Lists show thumbnails; documents can optionally print the photo (repair slips and order vouchers by default).
- Files are stored per company (a company's attachments are never visible to another company), with a per-file size limit and image compression on upload, and are included in the company data export (§11).

### 9.9 CRM Reminders
Follow-ups and notifications generated from data the system already holds — no separate marketing database.
- **Balance follow-ups**: a worklist of customers with a cash or gold balance older than a company-set number of days, with one-click WhatsApp/SMS using a company template (name, balance and shop details filled automatically). Every message sent is logged on the customer's record (date, channel, sent-by, status).
- **Status notifications**: when a Jewellery Order or Repair Job becomes Ready, the customer is notified (WhatsApp/SMS) — automatic if the company switches it on, otherwise one click from the job screen.
- **Internal reminders**: overdue workshop jobs, overdue repair promises and overdue melting jobs appear on the branch manager's dashboard (§7.5/§9 reports feed the same lists).
- **Occasions**: birthday/anniversary fields on the customer record feed a daily occasions list with a greeting template.
- **Owner summary (optional)**: a daily WhatsApp/email summary to the owner — sales, purchases, receipts, payments, cash and gold in hand per branch.
- Sending is always from the company's own number/account through a provider-independent interface; message templates are per company and editable; no message is ever sent to another company's customers.

### 9.10 Product Picture Sharing (between branches and between companies)
Jewellers constantly exchange design pictures. The system makes that a controlled feature instead of WhatsApp forwards — a shared design library inside the platform.
- **What is shared**: product pictures with their design details (product name, category from the shared taxonomy §14, karat/purity, weight range, labour/making basis) — a "design card". Prices and stock quantities are never shared; a design card is a design, not an offer to sell.
- **Sharing within a company**: a company admin setting decides whether the company's branches share design cards with each other (default: on within the company). A branch's design becomes visible to the company's other branches when the item is flagged "share" by a user holding the share right.
- **Sharing between companies**: possible **only under a SaaS (platform) admin grant**. The platform admin grants each company two independent permissions — **may share outward** and **may receive inward** — and can suspend either at any time (for abuse, non-payment, or policy). Without both companies' relevant grants in force (one sharing out, the other receiving in), nothing crosses a company boundary. The platform admin manages grants from the platform area (§1) and sees only grant status and sharing counts, not the companies' business data.
- **Company control stays absolute**: a grant only *allows* sharing; it never forces it. Even with a grant, a design card crosses only if the owning company has cross-company sharing switched on and the item is flagged "share". A company can unflag or withdraw a design at any time, which stops all further imports of it.
- **Receiving and importing**: a company with the receive grant can browse/search the shared library (by category, karat, weight range) and **import** a design card — importing creates the company's **own copy** of the picture and design details in its own catalogue (tenant isolation §3 is preserved; the copy is independent, and later edits on either side do not affect the other). Each design card shows its source ("Shared by — company name") and the import keeps that attribution on the copy.
- **Audit**: every share, unshare, import and grant change is written to the audit log (§11.2) — who shared/imported, which design, from/to which company, when, and from which system. The platform admin can view platform-level sharing activity (counts and parties) for abuse handling.
- **Optional protection**: a company may switch on a **watermark** (its name) applied to its pictures when displayed in other companies' libraries; imported copies keep the attribution line regardless.
- This library is also deliberate groundwork for the marketplace (§14): shared, taxonomy-mapped, photographed designs are the same assets a public catalogue is built from — under the same opt-in principle.

### 9.11 Opening Stock and Opening Balances (mandatory, v1.9)
No company starts empty: a shop joining the platform — or a migrated desktop customer — begins mid-business, with stock on shelves, customers mid-balance, and vendors owed or owing. **Opening entries are therefore a first-class, mandatory feature**, not a migration afterthought.
- **Opening Stock** (per branch): product-wise quantity and weight, with ready-made items entered/tagged individually so they can be sold by tag (§9.2). Entered as an Opening Stock document (dual-numbered, §8A) as of the company's start date on the system; it is the opening figure every stock report builds on.
- **Opening Balances — customers and vendors/parties**: for each party (§9.4), the **gold balance (grams) and cash balance (rupees)** they start with, entered as an Opening Balance document as of the start date. These are the opening figures of the party ledger: every ledger and balance report from the start date onward is opening + movements, exactly like the dated reports of the desktop system. Because parties are unified, one opening entry per party covers both their customer and vendor positions.
- **The same mechanism covers the other opening positions**: karigar material lying with workers (§7), employees' outstanding advances (§6.3), refining material lying with refiners (§9.6), and each counter's opening cash/gold (§8) — a shop's full position on day one is reproducible in the system.
- **Controls**: opening entries are entered once, at onboarding, by a user holding the **opening-entry right**; after a branch's start date is "opened" (confirmed by a manager action), openings can no longer be edited directly — corrections are made only through a dated **Opening Adjustment** entry with a reason, and every opening entry and adjustment is in the audit log (§11.2) like any other transaction. Opening documents carry their own prefixes (§8A: OS / OB).
- **Migration**: the migration tool (§11) writes exactly these documents — verified desktop balances become Opening Balances and counted stock becomes Opening Stock when the opening-balance strategy is used — so a migrated shop and a manually-onboarded shop are indistinguishable in the system.

## 10. Reports and printing (all modules)

Data and design are kept separate (owner's reporting decision, Nov 2026): every report and voucher is produced from a fixed data definition (the same views/procedure logic as the current software), and its **layout is a per-customer template** (HTML/CSS rendered to PDF). Each company can therefore have its own voucher design, logo, header/footer, language mix and paper size without any code change; templates inherit from a standard base design with per-company overrides.

Report list (in addition to HR §6.6, Workshop §7.5, Counters §8):
- Vouchers: Gold Cast, Gold Cast Return, Gold Cast Jewellery, Jewellery Order, Jewellery Receive, Gold/Cash Payment, Gold/Cash Receive, Workshop Job Card, Workshop Return, Payslip.
- Customer Balance Report (current gold + cash balances); Customer Ledger (detail and summary, opening/closing for any period); Daily Report; Cash/Gold In Hand (per counter and per branch); Product Balance / Stock Report with opening/closing; Expense Report (detail and summary); Jewellery Tags and Product Labels printing, with tag scanning.
- For the §9 modules: Old Gold Purchase register; Ready-made Sales register; Inter-Branch Transfer report (sent / in-transit / received, with shortage differences); Party Balance Report and Party Ledger (gold + cash); Melting & Refining report (issued pure content, returned, charges, loss per refiner); Repair Job status report (pending, in workshop, ready, delivered, overdue).

## 11. Non-functional requirements

### 11.1 Soft deletion (owner's ruling, v1.6)
- **No record is ever physically deleted** — not transactions, not masters (customers, products, employees, parties), not HR or workshop records. "Delete" always means a **soft delete**: the record is flagged deleted, stamped with deleted-by (employee), deleted-at (date/time), the system it was deleted from (§11.2), and a mandatory **deletion reason** typed by the user.
- A soft-deleted transaction's balance, stock and counter effects are **reversed** exactly as if returned (§5A machinery), so reports and balances behave as if it never happened — while the record itself remains fully stored and printable from the audit view.
- Soft-deleted records disappear from normal lists, searches and dropdowns. Users holding the **"view deleted records" right** get a Deleted Records view per module (filter by date, employee, branch) showing the record, its reason, and who/when/system deleted it.
- **Restore (undelete)** is available under its own right: restoring re-posts the transaction's effects and writes a restore entry in the audit log. A record deleted and restored any number of times keeps its full history.
- Masters follow the same rule: a deleted customer/product/party is hidden everywhere but its history, balances and documents remain intact and it can be restored; a master with existing transactions can never be hard-removed by any means, including by platform staff.

### 11.2 Complete audit log — every change, field by field (owner's ruling, v1.6)
Every create, edit/update, soft delete and restore of **every transaction and master record in every module** writes an audit entry capturing, for that change:
- **What changed** — a field-by-field record: for an edit, each changed field's name with its **old value → new value** (header fields and detail lines alike; an added line, a removed line, and a changed line each appear as their own entries with the line's values before and after). For a create, the full initial values; for a delete, the record's full final values plus the deletion reason.
- **Who** — the employee's name and ID, their role, branch, and the counter they were working at (where applicable).
- **When** — the server date and time of the change (never the device clock).
- **Which system** — the device/system the change came from: IP address, device name or system identifier where the browser provides it, browser and operating system (user agent), and the login session. Two changes by the same employee from two different systems are distinguishable in the log.
- **Action type** — Create / Edit / Delete / Restore, plus the special actions that are not edits: approvals given, workshop/melting loss charged or waived (§7.4/§9.6), payroll finalised or unfinalised, counter session opened/closed with its difference, gold rate changed (old rate → new rate always logged), and login/logout events.

Access and integrity rules:
- The audit log is **append-only**: no user of any role — including company owners and platform staff — can edit or delete a log entry. Corrections happen only by making a new, logged change.
- Every transaction screen carries a **History** view showing that document's complete timeline (created → each edit with its field changes → deleted/restored), readable in plain language ("Quantity: 2 → 3", "Discount: 500 → 1,000").
- A global **Audit Log screen** (under its own view right) filters by date range, employee, branch, module/document, action type and system, and can export to Excel.
- The log is retained for the life of the company account and is part of the company data export (§11).


- **Security**: hashed passwords; login lockout after repeated failures; every create/edit/delete of accounting data in an audit log (who, when, before/after for edits); session timeout; tenant isolation tested per release.
- **Backup (binding regime, §15)**: nightly base backup plus continuous WAL archiving to off-platform object storage, giving **point-in-time recovery to any minute within the last 30 days**; a test restore is performed and verified monthly (an untested backup is treated as no backup); plus a per-company data export (Excel) available to the company owner.
- **Performance**: transaction screens must save and reprint within normal broadband latency; lists paginate.
- **Devices**: works in a standard browser on desktop and tablet; voucher/tag printing to common printers including label printers.
- **Migration (PostgreSQL path)**: existing desktop customers are migrated by a **conversion tool**, never by direct restore: the customer's SQL Server backup is restored into a temporary SQL Server, audited (balances recomputed from transactions and compared with the stored balances), then extracted, transformed and loaded into PostgreSQL — customers/parties, products, stock and transaction history — and **reconciled to the gram and the rupee** against the desktop system's Customer Balance Report and stock report before cut-over. Where any table's history fails reconciliation, that customer migrates on the §9.11 opening-balance method (verified Opening Balances + Opening Stock) instead. The desktop system remains available read-only as an archive.

## 12. Confirmed decisions log (30 Nov 2026)

1. Workshop: charging the karigar for excess loss is **optional and decided per return/job by an authorised employee** — never automatic.
2. Workshop: jobs **can be returned partially, in pieces**, over multiple returns.
3. HR: attendance is **manual entry, with machine/biometric import supported** as an import into the same records.
4. HR: advance deduction at payroll is **manual each month** (operator types the amount; no fixed instalment schedule).
5. Counters: **employees may work at multiple counters**; counter rights are assigned per employee.
6. Reports: per-customer designs via data/design separation and per-customer HTML templates.
7. Constants: **1 tola = 11.664 g** everywhere; **labour is per gram** everywhere.
8. **Jewellery Order's calculations are different by design** and stay exactly as analysed — they are not unified with the other forms.
9. **All returns invert the original transaction** exactly (§5A), and the SQL tables/fields of a return are named after the original they invert.
10. **Every transaction type has a paired Return transaction** (§5A).
11. **Jewellery Receive + Jewellery Receive Return** and **Gold Cast Jewellery + Gold Cast Jewellery Return** are all required modules (the two Returns are new).
12. **Settlement fields move to the header** (§3 rule 6): any Gold/Amount received or paid that the desktop schema kept in a detail table is stored once, in the header.
13. **Document numbering is dual** (§8A): every document carries a **company-unique number** (company-wide sequence per type and year) AND a **gapless per-branch serial** (branch sequence per type and year) — both requirements together, per the owner's ruling.
20. **SaaS operation is part of the product** (§16): the SaaS admin manages all companies, their enabled modules, subscription plans (1 / 2 / 6 / 12-month durations), branch limits per plan, company admin accounts, and access grant/revoke; a payments module records subscription payments and invoices; plan module access and employee rights intersect (a user can only use a module their company has AND their role allows).
19. **Technology stack LOCKED (owner's decision, 1 Dec 2026)**: **PostgreSQL** database, **NestJS (TypeScript)** backend, **Next.js (React + TypeScript)** frontend — chosen for growth, backup portability and security (§15). Consequences accepted with the decision: the desktop trigger system is replaced by an application-level posting engine that must pass calculation-parity tests (§15); desktop migration is by conversion tool with a reconciliation gate (§11); SQL Server is used only as a temporary staging step inside that tool.
17. **Opening stock and opening balances are mandatory features** (§9.11): every onboarded or migrated company starts with Opening Stock per branch and per-party opening gold/cash balances as proper dual-numbered documents; the same mechanism covers karigar material, employee advances, refiner material and counter openings; after a branch is "opened", corrections only via dated Opening Adjustment entries, fully audit-logged.
18. **Customer and vendor are interchangeable roles on ONE unified Party master** (§9.4): one record, role flags in any combination, **one gold and one cash balance per party** (a single net position), pickers filter by role but can select and upgrade any party without duplicates.
16. **Product picture sharing** (§9.10): branches can share product/design pictures within their company, and companies can share with other companies **only under a SaaS admin grant** (separate share-out and receive-in permissions, suspendable at any time); sharing is always opt-in per item by the owning company, imports create independent copies with source attribution, and every share/import/grant change is audit-logged.
15. **Soft deletion with a complete audit log** (§11.1–11.2): nothing is ever hard-deleted; every create/edit/delete/restore of every record is logged field-by-field (old → new value) with who changed it, when, and from which system (IP, device, browser/OS, session).
14. **First-build module set** (§9): in addition to the core, HR, workshop and counters, the first build includes Old Gold Purchase, Ready-made Sales (tag-based POS), Inter-Branch Stock Transfer, Supplier/Sarafa Party Accounts, Cash/Gold Counter Transfer, Melting & Refining, Repair Jobs, Photos & Attachments, and CRM Reminders. Deferred beyond the first build: Stock Audit & Valuation, Gold Loan/Girvi, Bachat/Savings Scheme, Rate Board Display.
21. **Gold conversion only in Gold/Cash documents** (§3 rule 7, owner's ruling 1 Dec 2026): the `Gold_Convert` / `Gold_Price` fields are removed from Gold Cast, Gold Cast Jewellery, Jewellery Receive and their Returns in the web build; conversion between a party's gold and cash balances happens only in Gold/Cash Receive / Gold/Cash Payment documents (and the standalone Gold Conversion utility); migration is unaffected (conversions are already inside the stored balances) and the desktop database and application are not changed.
22. **Migration starts from opening balances (Gate 0 decision, 1 Dec 2026)**: party masters and product masters migrate in full; every party's stored gold/cash balance and every branch's stored stock become Opening Balance / Opening Stock documents (§9.11) at cutover; transaction history is not migrated (the desktop database is kept as the archive); unfulfilled Jewellery Orders load as reference documents without re-posting their balance effect (§15 rule 7).
23. **Gold Cast Jewellery net-weight rounding (owner ruling, 1 Dec 2026)**: the desktop form's custom rounding helper (roundedDecimalUp) truncated the net weight to 2 decimal places and then added 0.01 whenever the third decimal digit was greater than 1. That +0.01 bump is NOT carried into the web build: the Gold Cast Jewellery net weight is truncated to 2 decimal places with no addition. This is a deliberate, owner-directed deviation from desktop parity for this one value; every other calculation remains at parity.
24. **Stock Conversion generalized (owner request, 2 Dec 2026)**: a Stock Conversion document may take stock out of one or more products and put stock into one or more products in the same branch (one-to-one, one-to-many, many-to-one, many-to-many), with OUT and IN line sets carrying quantity and weight per product; the paired Return inverts the aggregated movements exactly. This supersedes the desktop's single-target shape, which remains accepted for compatibility.
25. **Gold rate on the header only (owner ruling, 3 Dec 2026)**: in every one-to-many transaction (Gold Cast, Gold Cast Jewellery, Jewellery Order, Jewellery Receive, Old Gold Purchase, Ready-made Sales), the gold rate is stored once on the parent (header) table and removed from the detail (line) tables; all line calculations read the header rate (§3 rule 8). Existing documents take their header rate from their first line at migration. Per-line values that are genuine line facts (weight, purity, waste, labour) are unaffected.
26. **Gold Cast charges no labour (owner ruling, 4 Dec 2026)**: Gold Cast no longer charges labour — Labour per gram, the per-line Description and the header Labour received are removed from the Gold Cast form, API, formula, print templates and reports, and the four database columns are dropped after their existing values are archived (migration 0033, table gold_cast_removed_fields_archive). From this change on, a Gold Cast document moves the party's GOLD balance only and its posted amount delta is always 0. This is a deliberate deviation from the desktop parity chain (the desktop GoldCast charged labour per gram and its trigger moved the amount balance by labour minus labour received). Products keep their per-gram labour values (products.per_gram_lab is untouched — Gold Cast Jewellery still uses them). Returns still invert the original document's stored posted deltas exactly, so returning a pre-change document reverses its labour-era amount delta. In the same change, Gold Cast's Amount received converts to gold at the document's gold rate (converted = Round(Amount ÷ Gold rate, 3), half-even); the converted portion is stored separately (gold_cast_documents.converted_gold), receive_gold remains the total credited gold, and the counter movement at posting is physical gold only plus the full cash amount.

## 13. Open items before build sign-off

1. The six database verification items from the deep analysis (§9 of DEEP_ANALYSIS.md) — to be closed by one restore of the current backup into SQL Server, including exact table definitions and the Gold Expense table question.
2. Expected-wastage method for the workshop (per-10 g vs percentage) — §7.3 allows either; each company will choose at setup, default per-10 g to match Gold Cast.
3. Biometric file formats: the import will launch with the documented CSV/Excel format; specific device exports are added per customer device as needed.
4. Whether companies may set branch-level gold rates (§3 rule 5) — default is company-level.
5. WhatsApp/SMS provider for CRM Reminders (§9.9) — to be chosen at build time; the module is built against a provider-independent sending interface with a full send log.

— End of specification —

## 14. Long-term vision — from SaaS to marketplace (owner's stated ultimate goal)

The SaaS product in this specification is phase one of a larger plan: **the platform ultimately becomes a jewellery marketplace.** Nothing in this section is first-build scope, but the first build must not close any of these doors.

**What the marketplace means here:** the jewellers running their shops on this SaaS become the sellers. Their ready-made stock (§9.2 items, already photographed under §9.8 and tagged) is published to a shared public marketplace where customers browse and buy across many jewellers; each marketplace order lands inside the selling shop's existing Sales/Order pipeline, and settlement, delivery and ratings are handled by the platform. A later extension is B2B exchange between tenants (surplus stock, gold and refining capacity traded shop-to-shop, building on Party Accounts §9.4).

**Roadmap:**
- **Phase 1 — SaaS POS** (this specification): shops run their business on the platform; their stock, photos, tags and customer base accumulate in it.
- **Phase 2 — Single-shop storefronts**: each company gets its own public shop page (its own link/brand) showing the stock it chooses to publish, with enquiries/orders flowing into its POS. This validates online selling with zero multi-vendor complexity.
- **Phase 3 — Multi-vendor marketplace**: one public marketplace across all opted-in companies — unified search, platform customer accounts, a cart that splits into one order per seller, platform payments with escrow until delivery, delivery handling, ratings/reviews, and a commission engine.
- **Phase 4 (optional) — B2B exchange** between tenants on the Party Accounts foundation.

**Design-for-it-now rules (binding on the first build):**
1. **Publishing is opt-in, per company and per item.** Stock carries a "publish" flag (default off); a company chooses which items ever become public. Tenant isolation (§3) is never weakened by the marketplace — public data is a copy published outward, never direct access to a tenant's tables.
2. **A shared catalogue taxonomy exists from day one** — standard categories, karat/purity and product attributes maintained at platform level, which company products map onto. A marketplace search is impossible if every shop names the same thing differently; mapping at product-creation time is cheap, retrofitting it is not.
3. **Stock items are storefront-ready**: the photo requirement (§9.8), tag identity (§9.2) and complete price components (weight, purity, labour, stones) are already the data a product page needs.
4. **Customer identity is linkable**: company customer records keep a verified mobile number as the natural key, so a future platform customer account can link a person's records across shops with their consent — without merging tenants' data.
5. **Money flows stay reconcilable**: counter/company accounting in phase 1 is kept clean enough that platform commissions and escrow settlements can be layered on as additional ledger entries later, not rebuilt.
6. **Platform administration (§1) already separates the provider from tenant data** — the same boundary the marketplace operator will need for commissions, disputes and payouts.

## 15. Technology stack & platform rules (locked, v2.0)

**Stack**: PostgreSQL (database) · NestJS / TypeScript (backend API) · Next.js / React / TypeScript (frontend — one framework serving the POS app now and the storefront/marketplace phases later) · Redis + BullMQ (background jobs: CRM reminders, nightly balance verification, suggested rate) · S3-compatible object storage (photos/attachments and backup target) · HTML/CSS templates rendered via headless Chromium (all printing, §10) · Docker everywhere (the local dev stack, the VPS and any future cloud run identical containers).

**Platform rules that follow from the stack (binding on the build):**
1. **Balance posting engine**: with no SQL triggers to inherit, every balance/stock effect in this specification is posted by **one central posting service** in the backend, called by every transaction and every Return, always inside the same database transaction as the document save — no module may update a balance or stock table directly. The engine implements the trigger mathematics documented in the deep analysis, and a **calculation-parity test suite** (built from the desktop analysis's formulas and worked numbers, covering every transaction type, its Return, edits and deletes) must pass in full before any release — this suite is the contract that the rewrite is faithful.
2. **Tenant isolation in the database**: PostgreSQL **Row-Level Security** is enabled on every tenant table with policies keyed to the signed-in company, underneath the application-level scoping of §3 — a missed filter in code must still be unable to leak another company's rows.
3. **Precision**: all gold weights and money use PostgreSQL `NUMERIC` (exact decimal) end-to-end and decimal arithmetic in TypeScript (no binary floating point anywhere in a calculation path); rounding follows the desktop helpers exactly (§3 rule 3).
4. **Backup regime**: nightly base backup + continuous WAL archiving to off-platform object storage (point-in-time recovery to any minute, 30 days retained), monthly verified test restore, per-company Excel export (§11). At launch this runs on the VPS; the same backups restore unchanged onto any managed PostgreSQL later.
5. **Security baseline**: encryption in transit (TLS) everywhere and at rest (disk/storage level); hashed passwords (§2) with TOTP two-factor for owner/manager roles; secrets held in environment/secret storage, never in the repository; the append-only audit log (§11.2) is additionally backed by database-level audit logging (pgaudit or equivalent) on balance and audit tables.
6. **SQL Server's only remaining role** is as a temporary staging database inside the migration conversion tool (§11) — it is not part of the running product.
7. **Migration strategy (Gate 0, owner's decision, 1 Dec 2026)**: the conversion tool loads company, branch, party and product masters in full, then starts every company from **Opening Balance and Opening Stock documents (§9.11)** carrying the desktop system's stored party balances and branch stock as of the cutover date. Desktop transaction history is NOT migrated; it remains available in the archived desktop database for reference. Unfulfilled Jewellery Orders are loaded as reference documents with their balance effect suppressed (that effect is already inside the opening balances), so Jewellery Receives can be posted against them. Stored balances are adopted as-is: the Phase 0 replay residue on 15 high-activity accounts is settlement and edit history, not data error (audit addendum §3).

## 16. SaaS administration, subscription plans & payments (v2.1)

The platform is operated as a business, not just used as software. This section specifies the operator (SaaS admin) side. Design standards for the whole application, applying to every screen in every portal: **professional** (consistent design system, no placeholder content, clear states for loading/empty/error), **light** (fast on ordinary connections and hardware — paginated lists, no heavy payloads, the POS screens usable on a shop's basic PC and internet), and **secure** (this section plus §11/§15: server-side enforcement of everything, nothing protected by hiding alone).

### 16.1 Access levels (the full hierarchy)
1. **SaaS Admin (platform operator)** — manages all companies, plans, modules, payments and platform settings. Separate login area, **mandatory TOTP two-factor authentication before any admin screen**, break-glass recovery account with offline-stored credentials, and every SaaS-admin action written to a platform audit log (who, what company, what changed, when, from which system — the §11.2 standard applied to the operator too).
2. **Company Admin (owner)** — created by the SaaS admin (or approved by him); manages his own company's branches, employees, roles, counters, settings and his subscription view (current plan, expiry, invoices, payments). Cannot see or touch any other company.
3. **Branch Manager** — manages his branch's daily operations within the rights granted.
4. **Employee roles** — cashier, karigar/workshop, accountant, custom roles (§1) — rights intersect with the company's enabled modules (§16.3): a screen exists for a user only if the company has the module AND the role grants it, enforced on the server for every request.

### 16.2 Subscription plans
- A **plan** is defined by the SaaS admin: name, **duration — 1 month, 2 months, 6 months or 1 year**, price, **maximum branches**, maximum employees/users, and the **set of modules included** (checklist over the module registry — core, HR, workshop, melting, repairs, CRM, picture sharing, marketplace-later, etc.).
- Plans are templates: assigning a plan to a company snapshots its terms into that company's subscription; editing a plan later changes only future assignments/renewals, never a running subscription's terms mid-period (the company keeps what it paid for until renewal).
- **Per-company overrides**: the SaaS admin can adjust an individual company's deal — extra modules, extra branches, custom price, extended dates — each override recorded with a reason in the platform audit log.
- **Branch limit is enforced by the system**: a company at its branch limit cannot create another branch (the button is disabled with the reason shown); the SaaS admin raising the limit (plan change or override) unlocks it immediately. The same pattern applies to the employee limit.

### 16.3 Company lifecycle & access control (SaaS admin powers)
- **Onboarding**: SaaS admin creates the company → creates its **Company Admin account** (login issued, password set by the admin on first login) → assigns a plan → the subscription clock starts on the start date set by the SaaS admin.
- **Grant / revoke access**: the SaaS admin can **suspend a company** (all its logins stop working immediately, data untouched and exportable), **reactivate** it, suspend/activate an individual company admin or employee login, force a password reset, and revoke all active sessions of a company or user. Suspension reasons are recorded and shown to the company admin on their next login attempt in plain language (e.g. "Subscription expired", "Suspended by administrator").
- **Expiry behaviour**: before expiry, the company admin sees renewal reminders (in-app, and WhatsApp/email where configured) at 15, 7 and 1 days. On expiry the company enters a **grace period** set by the SaaS admin (default 7 days: full use, persistent warning). After grace, operations are **blocked** — users can log in only to see the renewal screen and their data remains fully intact and exportable; the SaaS admin's renewal or extension unblocks instantly. No data is ever deleted for non-payment.
- **Renewals & changes**: renewal extends from the current expiry date (never punishing early payment); plan upgrades apply immediately with the price difference invoiced pro-rata by the SaaS admin's setting; downgrades apply from the next period.

### 16.4 Payments module (subscription billing)
- Every subscription period generates an **invoice**: company, plan, period (from–to), branches/users terms, amount, any override adjustments, due date. Invoice numbers follow the platform's own numbering (sequential, gapless).
- **Recording payments**: the SaaS admin records payments against invoices — cash, bank transfer, JazzCash/EasyPaisa, or card — with date, method, reference/transaction ID, amount (part-payments allowed; the invoice shows paid vs outstanding), and an optional receipt upload (§9.8 pattern). A payment receipt (PDF, platform template) is generated for the company.
- **Online payment gateway** is a plug-in point: the module is built against a payment-provider interface (the same provider-independent pattern as §9.9 messaging) so a gateway (e.g. a local bank/PayFast-class provider or Stripe) can be connected without changing invoice logic; until a gateway is connected, the manual recording above is the complete flow.
- **Views**: the SaaS admin sees a payments ledger (all companies: invoiced, received, outstanding, overdue), per-company payment history, and upcoming-expiry/revenue reports. The company admin sees only his own invoices and payments, and can download receipts.
- All payment records are append-only financial records under the §11 rules (soft delete with reason, full audit trail) — a recorded payment is corrected by a reversal entry, never edited away.

### 16.5 SaaS admin dashboard
One screen for the operator: companies by status (active / grace / expired / suspended), subscriptions expiring in the next 30 days, branches and users used vs granted per company, revenue invoiced vs received this month, recent platform audit events, and quick actions (create company, record payment, extend, suspend/reactivate). Platform settings held here: grace-period default, reminder schedule, invoice template, sharing grants (§9.10), and the module registry itself (the single list of modules that plans, company overrides and employee rights all reference — one registry, so a module can never be grantable in one place and unknown in another).


27. (Owner, 4 Dec 2026, REQ-136) Branch gold rate register: an append-only, effective-dated rate history per branch (branch_gold_rates; entries never edited or deleted by any role; seeded per branch from its latest rate-bearing document). A branch's current rate is its latest entry effective at or before now and carries forward indefinitely; the Gold Cast form prefills the rate effective for the order date (pristine field only) and editing/saving an order never writes the register — rates change only via the Branches page "Update rate" or the form's explicit "Set as branch rate" action (right gold_rate.set; viewing needs gold_rate.view). Gold Cast takes its branch from the signed-in account everywhere (form, list, sessions, stock); documents keep their own header rates.

## Addendum — Decisions log (owner-confirmed, continued)

**Decision 28 — Sample print templates seeded per branch (owner, 5 Dec 2026; REQ-138):** print templates gain a branch dimension (print_templates.branch_id, NULL = company-wide). Print resolution: the document branch's own copy, then the company-wide template, then the platform default; branchless paths unchanged. A generic sample registry (keyed by doc_type; gold_cast only in this batch — the approved compact A5 receipt) is seeded for every branch on every branch-creation path and backfilled by migration 0035, never overwriting a branch's own template. Seeded rows (created_by NULL = system) are fully editable/deletable/restorable, with a confirmation-gated, audit-logged Restore sample design action. Gold Cast print data gains line totals and the updated gold balance.

**Decision 29 — One shortcut scheme on all transaction and master pages (owner, 5 Dec 2026; REQ-139):** Gold Cast's keys and one-line strip live in one shared hook and one shared strip component used by all 15 transaction pages and the 6 master pages. The strip prints only keys active in the current view. The shell's data-hotkey confirm-panel scheme is preserved (page F2 gates off while a confirm panel is open). Web only.

**Decision 30 — Three-part application structure (owner, 5 Dec 2026; REQ-140):** the application is organised as (1) SaaS Admin — platform dashboard and reports, company/branch creation, Company Admin account options, subscription packages (create/edit, active/inactive) with module access per package, subscription alerts/invoicing/payments, SaaS Admin accounts + MFA, platform theme options; (2) Company Admin — dashboard, branch creation capped by the active package, roles + employee accounts, page access to roles only from purchased-package modules, per-operation rights (create/edit/delete/view), custom per-employee access, own subscription alerts/invoicing/payments, employee MFA + active/inactive, deletion/editing logs per branch; (3) Employee Account — dashboard only if assigned (dashboard.view), all operations within rights. Access flows downward: package → roles → employee. New rights: dashboard.view (employee dashboard assignment) and audit.view (company Audit Log screen over the append-only audit log).

**Decision 31 — Packages: Basic in two options; plan flags canonical set (owner, 5 Dec 2026; REQ-147 + REQ-148):** Basic (Rs 2,500/month, Rs 25,000/year) is sold as two plan records — "Basic — Option 1" (Gold/Cash Receive & Payment + Gold Cast) and "Basic — Option 2" (Gold/Cash Receive & Payment + Gold Cast Jewellery + Jewellery Order) — sharing limits of 1 branch / 5 staff / 2 counters; Medium Rs 4,000/40,000 (3/20/4) and Enterprise Rs 6,000/60,000 (10/unlimited/unlimited) carry the full module registry. Gold/Cash Receive & Payment is in BOTH options (owner restatement, 5 Dec 2026); the two options differ only in Gold Cast (Option 1) vs Gold Cast Jewellery + Jewellery Order (Option 2); Products, categories and tagged stock are included in ALL four plans (owner correction, 5 Dec 2026); switching between them is an ordinary plan change (access changes from the switch, nothing is deleted). Plan feature flags are the canonical set {biometric_import, cross_company_sharing, custom_print_templates, branding}: Basic all false, Medium adds custom_print_templates + branding, Enterprise all true; biometric import and cross-company sharing are Enterprise-only. Gold Cast keeps its own product field regardless (the set's default, now moot for Option 1 since Products is included there too). Expenses and Counter Transfer ride with the counter baseline in all plans (no rows in the owner's matrix). Enforcement is layered: requireRight intersects role rights with company grants (even for Owner '*'), the SubscriptionGuard refuses ungranted modules at route level for subscribed companies, and the flag-gated features check the subscription snapshot — legacy companies without module rows or snapshots stay ungated.

**Decision 32 — Company Admin opens on the Dashboard; no Modules page (owner, 6 Dec 2026; REQ-151):** a Company Admin account (holds '*' or any company_admin.* right) lands on the Company Dashboard at sign-in; the Modules page is removed from its menu and /home bounces it to the Dashboard. SaaS Admin lands on /admin; employee accounts keep the Modules page as their home.

**Decision 33 — Opening balance captured at party creation (owner, 6 Dec 2026; REQ-152):** the party create form captures the party's opening gold and amount on the same page, with one direction option — the party owes us, or we owe the party — signing both figures (positive = the party owes the shop). The opening posts with the party in one transaction as a regular dual-numbered OB document through the central posting path; on an already-opened branch it is an Opening Adjustment carrying the system reason. Later corrections follow the standing Opening Adjustment rule (section 9.11).

**Decision 34 — The package cut applies to the Owner's menu too (owner, 6 Dec 2026; REQ-153):** access flows downward package → roles → employee with no exception for the Owner: the sidebar shows a module page only when the module is in the company's package, for the Company Admin / Owner account exactly as for staff. This matches the API, which has refused an Owner's out-of-package saves since REQ-147. Companies with no module rows (platform / legacy) remain uncut.

**Decision 35 — The company Admin is not an employee (owner, 6 Dec 2026; REQ-154):** the Owner (Company Admin) account never appears in the Staff/employee lists and does not count against the plan's staff limit. Staff lists and limits cover employee accounts only; the Admin's own account is managed from his profile and security settings.
