# GoldVault — Binding Rules

**GoldVault — Every gram. Every rupee. Accounted.**

These rules are owner rulings. They are not reopened, weakened or worked around without the owner. Companion files: [ARCHITECTURE.md](ARCHITECTURE.md) · [AGENTS.md](AGENTS.md) · [SKILLS.md](SKILLS.md) · `docs/specification.md`.

Last updated: 16 Dec 2026.

## Domain rules

1. Tola = **11.664 g** everywhere. Labour is **per gram** everywhere. Jewellery Order's ItemWt/12 polish/labour chain is different by design and stays exactly as analysed.
2. GCJ net weight truncates to 2dp; the desktop +0.01 bump is **not** carried over (7.4433 → 7.44).
2a. **Gold Cast net weight (owner, 16 Dec 2026):** Waste = Round(Cast/10 × WastePerTen, 3); Total = Round(Cast + Waste, 3); **Net = Round(Total × (96 − Impurity factor) / 96, 3)**; Impurity weight = Total − Net. Gold Cast chain rounds **half-up** at 3dp (10.0625 → 10.063). The Impurity factor is **true impurity out of 96**, a whole number 0–96 (0 = pure, net = total; 96 = fully impure, net = 0), on the product and editable per line. Migration `0069` converted stored product values from the old purity-out-of-96 meaning (new = 96 − old; NULL stays NULL; values outside 0–96 left unchanged for manual correction). Historical Gold Cast lines keep their stored factor/net exactly; Returns invert stored figures.
3. Gold conversion exists only in Gold/Cash Receive & Payment, web only.
4. Exact decimals only: NUMERIC in the database, decimal arithmetic in TypeScript, no binary floating point in any calculation path.
5. **Numeric rule:** weights/gold and calculation factors max **3 decimal places**; money **integers only, no paisa**; calculated money rounds to the **nearest rupee**. Every numeric field is validated in the form and on the server by field class; all errors are shown together; nothing is partially saved.
6. Every transaction type has a paired **Return** that inverts the original exactly (balances, stock, counters), named after the original with `Original_Order_No` / `Original_PK` links.
7. **Dual numbering** on every document: company-unique Company Document No. plus gapless Branch Serial No., both assigned atomically at successful save. Drafts are numberless; failed saves consume neither number. Both numbers are printed and searchable.
8. Settlement gold/amount lives **once in the document header**, never in detail lines.
9. All balance/stock effects go through the **one central posting service** inside the same DB transaction as the document save. No module writes balance or stock tables directly.
10. **One unified Party master** per company: Customer / Vendor-Supplier / Refiner / Bullion Dealer are types on a single record with one gold + one cash balance. Never create a duplicate party record; pickers may one-click enable a missing type.
11. **Party Types is a separate page**: standard 4 seeded for every company, custom types addable; standard 4 cannot be deleted; a custom type in use cannot be deleted (block naming the party count); unused custom types soft-delete with reason and can be restored. Party form tick boxes come from Party Types; one party may hold multiple types.
12. Opening Stock/Balances are proper dual-numbered OS/OB documents. Masters migrate in full; stored balances/stock become OB/OS at cutover; desktop history is not migrated.
13. **Soft deletion everywhere:** delete reverses effects, keeps the record with a mandatory reason; restore re-posts. Nothing is hard-deleted.
14. **Complete append-only audit log:** every create/edit/delete/restore field-by-field (old → new) with who, when, and which system; retained for the life of the company account; no role can edit or delete entries.
15. **Customer Visits:** entries in one sitting/shift stay separate documents grouped under a Visit with combined running balances and summary print; a single transaction auto-creates a visit silently; visits auto-close at shift/day end; linking never changes posted figures.
16. **Gold/Cash Receive and Gold/Cash Payment are separate pages** with separate menu links and separate permission grants.
17. Posting a draft whose party, branch or product was soft-deleted is **blocked everywhere**, with the message naming the deleted record. Posting anyway is not allowed.
18. Excessive workshop loss is charged to the karigar only by an authorised person's decision, never automatically. Workshop jobs can return partially over multiple returns. Attendance is manual entry plus biometric import. Salary advances deduct manually each month. Branch employees can work at multiple counters.
19. Full record management: whatever is added — company, admin, product, party type, any record — ships with view/explore, edit and delete in the same batch. No create-only screens.

## Access rules

20. Three parts: **SaaS Admin** (platform), **Company Admin** (management-only), **Employee** (operations). Access flows **package → roles → employee**; module/page access is granted only through Plans.
21. **Company Admin is management-only** — dashboard, branch details + gold rate, Staff, Roles/rights, Subscription, Sessions, Branding, Audit Log, HR salary setup, Reports view/export; no operations. Enforced in menu, typed URL and API. Owner `*` is management-only even alongside Manager or explicit operation rights; a working owner uses a separate employee account.
22. Effective rights = role + individual grants − individual revokes. **Revoke wins** over everything; the package is the ceiling; the package∩rights gate is enforced at the API on every save/post, even for an Owner.
23. Rights are **action-based per page** (view/add/edit/delete/print/post/return/restore/export ticked separately), enforced server-side. Hiding a button is not security.
24. Ungranted pages are **hidden** in menus (never shown disabled), empty sections show no heading, and a typed URL to an ungranted page **refuses to render**.
25. SaaS Admin creates companies and branches; Company Admin edits existing branch details only.
26. Counts must be truthful: a granted/total count derives both numbers from the same list; granted can never exceed total (all-access reads e.g. 25 of 25).

## UI rules

27. **Clean forms (owner, 20 Dec 2026):** info/helper messages are **hidden by default app-wide** — no explanatory/helper prose on screens. Only labels, values, errors, confirmations with real figures, empty/access states, and mistake-preventing warnings show. A locked/auto-filled field carries no standing explanation; its warning appears **only when the user tries to override it**. Sole standing exception: the shortcut-key guide line where it applies (not on Dashboard). Functional format/placeholder legends needed to complete an import/template stay.
28. **Shortcut keys app-wide, all panels:** **F2** = Existing tab → Create tab + first field, on a form Save; **F8** = Search focus; **Enter** = Next field; **Esc** = Close pop-up / Clear. **Edit focus:** clicking Edit of any record, wherever it opens (tab, page or pop-up), lands focus on the first editable field after the record loads — read-only/disabled/hidden fields skipped, existing text selected; pop-up close/cancel returns focus to the Edit button.
28b. **Success pop-up (owner, 20 Dec 2026):** successful save/post/draft/delete/restore/complete shows a centred success pop-up (OK focused; Enter/Esc/backdrop closes, record stays saved). Closing a create/save flow returns to a fresh Create/New form, first field focused; update/delete/restore returns to Existing, Search focused; settings stay. No duplicate inline success message.
28a. **Auto-focus first error (owner, 20 Dec 2026):** on a failed save/validation anywhere — every panel, form, pop-up and search selector — focus lands on the **first invalid field** in entry order, its text selected, scrolled into view; **all errors still show together**, nothing is partially saved. A successful save never steals focus this way.
29. Every record page has **Create New \<thing\> / Existing \<things\> (count)** tabs (masters open on Existing, transactions on Create; view-only pages get no tabs). Lists share one tabular layout: pager bar (search + 10/20/50/100) over a table in a wrap, actions in the last cell, SVG icons + text, never emoji.
30. Action buttons: 2 per row by default (single row where the owner directed, e.g. Product Categories, Products, Party Types), wrapping only on narrow screens. Each distinct action has its own colour + icon from one registry; same action = same colour everywhere.
31. **Confirmations and Details are centred pop-ups** in all portals; Details footer carries the record's actions; pop-up footers are one right-aligned row of text-sized buttons, never stretched or truncated. **Save confirmation pop-up on all forms.**
32. **Search dropdowns everywhere:** typing filters, arrow keys browse, Enter selects, further Enter moves to the next field; category entries display code–name (e.g. `RG1 - Ring`). Code fields arrive pre-filled with a name-derived suggested code that stops updating once the user edits it.
33. **Page fits available width:** every page/panel adjusts within the available width; controls, buttons and fields must never sit outside their panel or be cut off. Only when content genuinely cannot fit (e.g. wide tables) is a horizontal scroll allowed, and then only inside that panel/wrap — never whole-page horizontal scrolling at any viewport/zoom. UI sizing is relative (rem, %, flex, `clamp()` with min/max guardrails) — never hard-fixed absolute px layouts; acceptance across a viewport/zoom/scaling matrix.
34. Side menu: Dashboard first as its own grantable page, no Modules page, no Overview heading, groups open click-only (hover never expands), Favourites pinning under Dashboard (max 8, per account), chevron icon toggle instead of the word "Collapse", vault-door header block at menu width, company icon+name at menu top, person name/designation at menu bottom. SaaS Admin sidebar is flat with plain names (no "(Admin)").
35. Compact top bars: dashboard dates/period left and branches right in one compact row; top-right user block compact (small avatar initials, tight name/designation, Light/Dark toggle and bell at the same compact height, one row, long names truncate).
36. Dashboard figures always in **both Gold and Amount separately**, never merged. Dashboard has 3 boxes: Net Position, Assets, Liabilities.
37. **Light/Dark whole website:** Light = standard design, Dark = vault-navy + gold; saved per account, default Light; toggle always visible in the top bar (and on login); company theme colour remains the accent; printing stays white.
38. **Vault-wheel wait animation** everywhere wait happens: page loading, login submission, save/post, search loading, print/export preparation; animated favicon while busy, static when idle.
39. **Export to Excel + Print on every History/Existing tab:** entered criteria exports/prints only matching records; no criteria exports/prints **all** records, not just the visible page; clean output with professional header/footer (company, GoldVault icon/name/tagline, title, date, criteria, record count, page numbers), no dashboard/menus/buttons. Rights and company/branch scope match the list; no access is widened by export.
40. Tagline everywhere it belongs (portal, login, landing, print/export): **"Every gram. Every rupee. Accounted."**

## Build and process rules

41. **Locked stack:** PostgreSQL + NestJS + Next.js, Redis/BullMQ, S3-compatible storage, headless-Chromium printing, Docker. Do not reopen unless the owner does.
42. **Workflow:** listen and confirm understanding → detailed plan → owner approves → only then send to developer lanes. Nothing new is built before approval; already-approved builds continue. When the owner asks for an opinion, give a real judgement first, then the plan.
43. Progress and responses go in the **Progress and Responses - GoldVault** chat; the build chat is for discussion and is not spammed with progress until the owner asks. Status is concrete and brief: building / done-live / blocked-on-what, and how many agents/lanes are running and what each owns. "Live" states whether it means deployed, or deployed **and** signed-in verified, and as whom.
44. Run work in **parallel lanes** wherever file sets are disjoint (panel, API vs web, page group). Two agents never edit the same module/screen in parallel; shared files are single-owner.
45. Instruction sets for external/developer agents are **complete and self-contained every time** — every requirement spelled out in full, never shorthand references to earlier packs or build numbers. Generated prompts are not hard-wrapped at a fixed narrow width; each bullet/paragraph is one full-width line.
46. A visible defect outranks a new feature. When a defect is named on one page, check the same class everywhere before planning.
47. **Push exclusions:** routine pushes exclude `apps/web/public/promo/goldvault-promo.mp4*` (binary and `.b64` chunks — already remote, reassembled at build) and brand binary `.png`/`.webp` files under `apps/web/public/brand/`; include brand `.b64.001` files only when brand assets change (plus `Dockerfile.web` when it changes). Brand SVG text files are pushed as text. Large text payloads go in small batches.
48. Check for files modified **during a push approval wait** before declaring a batch complete — they can miss both that batch and the next.
49. **Railway deploy is manual:** API first (migrations at boot), then web, deploying the branch tip. Temporary `FORCE_REDEPLOY` must be removed and redeployed clean; final variables **API 8 / web 2**. Report variable names/counts only, never values.
50. **Never** enter owner credentials, passwords, one-time codes or card/payment details; never accept trial/upgrade/payment prompts for the owner; never retry a saved password a provider has rejected. Secrets never go in the repo, chat, logs or reports.
51. **Pending, owner-gated:** two-company staging (paused), RLS completion (non-owner DB role + FORCE row security, staging first), permanent hosting before real customer data, butterfly jewellery-tag printing (printer/label choice open). Do not start these without an owner decision.

52. **Authenticator temporarily suspended (owner, 22 Dec 2026):** password-only login for SaaS Admin + company admin/owner/manager during testing/production phase; no setup/code prompt; existing TOTP secrets/recovery codes retained; setup/reset blocked while suspended; re-enable with API env `TOTP_SUSPENDED=false` + redeploy (default suspended until then).

53. **Opening signed figures (owner, 24 Dec 2026):** Party/Opening Balances gold and amount each accept independent +/− entered figures: negative = advance, positive = we owe the client. Stored party balances keep the opposite convention (+ party owes shop / − shop owes party); opening API negates on store and again on read so documents/reports/counter balances reconcile.

54. **No sale beyond counter stock (owner, 24 Dec 2026):** Sales, Wholesale and Jewellery Order posting is refused server-side when qty or weight exceeds that counter's own stock, even if another counter/branch total has enough; transfer stock first through approved counter stock transfer. Error names product, counter, available and needed qty/weight; whole document rolls back.

55. **Party ID (owner, 24 Dec 2026):** every party carries a company-unique human ID `P-0001`, `P-0002`, … assigned atomically at creation, never reused (soft-deleted parties keep theirs), immutable. Every party/customer search dropdown shows `P-0001 - Name - Mobile` and matches typing the ID (full, `p-1`, or bare number), name, or mobile. Parties list/Details/export and Party Balances show the ID.
56. **Filtered totals (owner, 24 Dec 2026):** in reports, after searching/filtering records, every total amount / net weight / count presented for the listed records sums only the filtered records (all pager pages, not only the visible page); no criteria = all records. Click-to-filter subset cards keep both subset totals over the search-filtered set. Whole-set indicators explicitly labelled as such (Today / This month / Drafts pending) are not filtered-list totals.

57. **Counters SaaS Admin only (owner, 24 Dec 2026):** counter creation, rename, deletion and restore are managed only by SaaS Admin (Admin → Counters, per company/branch, package counter cap still applies). Company Owner/Manager/employees may view counters, assign employees, open/close/verify sessions and approve transfers, but cannot create/delete a counter; Open Counter never creates one.

58. **SaaS count navigation (owner, 24 Dec 2026):** Counters carries a counter-desk/register SVG icon in SaaS Admin (and company) menu. In SaaS Admin Companies, clicking a company's Branches count opens Branches filtered to that company; in Branches, clicking a branch's Counters count opens Counters filtered to that company+branch (create form preselected). Filters are clearable, reflected in URL/export/print criteria, and an unknown company/branch shows an empty list with a clear-filter message.
