# CRUD-Completeness Audit — 2 Dec 2026

Owner rule (build-standards rule 9): every entity must be listable/explorable, viewable, editable and deletable with ease; no create-only surfaces. Audit of every controller + service under `apps/api/src` (read-only review). Legend: L=list, V=view-one (with lines), C=create, E=edit, D=delete, R=restore.

Shared document pattern (verified in code): all transaction families have L (header rows, LIMIT 100) + C (draft) + post. Posted documents are "deleted" only via a paired Return document — by design (spec §5A), not a gap. **No document family except Payroll has a V endpoint, and none except Payroll has draft-E or draft-D** — a mistaken draft can neither be fixed nor removed. Only attachments, counters, parties, products and categories have any @Delete route at all.

## Blocking gaps (in priority order)

1. **Employees / roles / rights — no management API at all.** Employees exist only as IDs in HR salary endpoints; staff are created solely inside company creation/bootstrap. No roles/rights endpoints (role_rights written only at company creation). A company cannot add a staff login or manage permissions. → Admin batch (Company Admin portal).
2. **Branches — no management API.** Read-only list inside GET company/profile only; branches can only ever be created as a company's first branch. → Admin batch.
3. **Companies — no lifecycle.** L, C (atomic + first branch + Owner), module grants V/E exist; V-one, E (name/status), D/suspend, R missing. → Admin batch.
4. **Draft dead-end in every transaction family** (gold-cash, gold-cast, GCJ, order, receive, expenses, conversions, old-gold, sales, transfers, melting, workshop): no draft edit (except Payroll lines) and no draft delete; Returns accept posted documents only. → Document-completeness batch (systematic: the families share one generated pattern).
5. **No view-one with lines** for any document family except Payroll. Worst: **Openings OB/OS lines are not retrievable anywhere** before or after posting — blocks migration cutover review. The print-voucher endpoint partially substitutes for V. → Document-completeness batch + Openings screens batch.

## Nice-to-have gaps

- Parties / Products: V-one missing (list rows carry balances/stock; acceptable).
- Product categories: R and deleted-list missing (parties/products have them).
- Counters: R for deleted counters; V-one.
- Expense types: E (rename), D, R missing (L, C exist).
- Stock items (tags): E, D missing — a mistyped tag is permanent (tag_no unique) and cannot be retired.
- Counter Transfers: V missing (no Return by design — correction = reverse transfer).
- Repair Jobs: V-one, draft E missing (lifecycle status-E and deliver exist; Return = cancel by design).
- HR bonuses: no L/V/E/D after creation. HR advances: full L, draft E/D missing (no Return for ADV by spec). Attendance per-entry D absent (upsert corrects — acceptable).
- Payroll: D of a never-finalised draft missing (otherwise the most complete family: L, V, lines-E, finalise/unfinalise).
- Print templates: D, R missing (L, C, true E via save exist).
- Attachments: E (caption), R missing (upload-C, L, download-V, soft-D exist).
- CRM templates: D/deactivate missing (save inserts a new version; latest active wins). Message log correctly immutable.
- Reports + branch dashboard: complete (read-only by nature). Sharing: complete enough (revoke-via-set covers grant D).

## Compliant today

Parties, Products, Product categories (except R), Counters (except R) — the masters built most recently — are the only fully rule-9-compliant entities.
