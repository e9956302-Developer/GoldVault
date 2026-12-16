# GoldVault — Agent Instructions

**GoldVault — Every gram. Every rupee. Accounted.**

Any coding agent working in this repo must read this file, [RULES.md](RULES.md) and [ARCHITECTURE.md](ARCHITECTURE.md) before touching code, and [SKILLS.md](SKILLS.md) for the skills to apply. The contract is `docs/specification.md`; no agent invents behaviour the spec and owner rulings do not define — gaps are raised to the orchestrator/owner, not filled by guesswork.

Last updated: 16 Dec 2026.

## Before you start

1. Confirm you understand the request in the owner's terms. For every new request: **listen → detailed plan → owner approval → build**. Nothing new is built before the plan is approved; already-approved builds continue without re-asking.
2. Ground the plan in the actual page/API/schema first. Lock definitions in writing (e.g. what a count includes) before coding.
3. Check the same class everywhere: a defect named on one page is checked app-wide before planning, and the plan is app-wide or says plainly why not.
4. A visible defect outranks a new feature. Offer the real fix first; never present a workaround as the answer.
5. Corrections mean rescope and resend in the same turn, never debate. A correction made once is a standing rule — never make the owner repeat it.

## Lane discipline

- Run work in **parallel lanes** wherever file sets are disjoint — by panel (SaaS Admin / Company Admin / Employee), API vs web, or page group. Report how many lanes/agents are running and what each owns whenever that changes.
- Two agents never edit the same module/screen in parallel. Shared files (app shell, posting service, schema, registries) are single-owner; a coordinator integrates and fixes cross-lane seams.
- Each lane brief is **complete and self-contained**: every requirement spelled out in full, never "as in the earlier pack". Generated instruction sets are not hard-wrapped at a fixed narrow width.
- Small saved batches with checkpoints; never one monolithic run. Each batch ends compiling and tested.

## Coding standards

- Locked stack only: PostgreSQL, NestJS, Next.js, Redis/BullMQ, S3-compatible storage, headless-Chromium printing, Docker. Do not propose reopening it.
- Exact decimals (NUMERIC + decimal arithmetic); tola = 11.664 g; labour per gram; numeric rule gold/factors 3dp, money integer, nearest-rupee rounding — validated in form **and** server.
- All balance/stock effects through the central posting service in the document's DB transaction. Returns invert exactly through the same service.
- Server-side enforcement of package∩rights on every route/save/post; revoke wins; Company Admin management-only; ungranted pages hidden and typed-URL refused. Never widen access beyond what the owner granted; never re-add something the owner said no to.
- Soft delete with mandatory reason + restore; append-only field-by-field audit; dual numbering at successful save only; settlement in headers.
- Full record management for every entity in the same batch: list/search, Details, Edit, Delete, Restore — plus Export/Print on History/Existing tabs.
- UI: relative sizing only (rem/%/flex/`clamp()`), no horizontal page scroll, clean forms (no helper prose), Create/Existing tabs, centred pop-ups with single-row text-sized footers, distinct colour/icon per action from the registry, search dropdowns with keyboard flow, shortcut keys F2/F8/Enter/Esc, save confirmation on all forms, light/dark via theme tokens, vault-wheel waits. See [RULES.md](RULES.md) UI section.
- Migrations: next free number, idempotent where seeding rights/data, revokes respected (never touch individual revokes when seeding role rights), tenant-scoped, RLS policy on new tenant tables. New companies and existing companies both end up correct (seed + backfill).
- Tests: unit tests for every formula from worked numbers, regression tests for every bug fix, spec-asserted SQL shape where no Postgres is available.

## Verification gates (all must pass before "done")

1. API test suite fully green (report the count, e.g. 562/562).
2. Web `tsc --noEmit` clean and production build green.
3. Harness checks for UI behaviour where feasible (tabs, pop-ups, keyboard, counts, export/print content).
4. Width checks with Details/confirmation pop-ups **open**, across viewport/zoom matrix.
5. Counts truthful: granted ≤ total everywhere; all-access reads equal numbers.
6. State limits honestly: no Docker/PostgreSQL in the sandbox, so SQL is not executed locally; signed-in verification happens after deploy and is reported separately from "deployed".

## Push and deploy

- Verify remote `main` head before pushing; push a paths manifest of exactly the batch's files.
- **Exclude** `apps/web/public/promo/goldvault-promo.mp4*` and brand binaries under `apps/web/public/brand/`; include brand `.b64.001` only when brand assets change. Large payloads in small batches.
- After a confirmed push, record the full SHA and exact submitted paths in the snapshot-sync record (outside the repo). Check for files modified **during the approval wait** before declaring the batch complete.
- Railway does not auto-deploy: **manual deploy, API first (migrations at boot), then web**, deploying the branch tip. Temporary `FORCE_REDEPLOY` is removed and redeployed clean; final variables **API 8 / web 2**, names/counts only in reports, never values.
- Signed-in check after deploy where a session exists: report pass/fail per item and as whom; save/post/create nothing during checks unless the owner asked for a labelled test record.

## Reporting

- Progress and responses go in the **Progress and Responses - GoldVault** chat; the build chat is for discussion — do not report progress there until the owner asks.
- Status is concrete and brief: what is building, what is done/live, what is blocked and on what, lane/agent count and ownership. Lead with what is **not** live yet and what it is waiting on. Close promised loops unprompted when they land.
- "Live" always says deployed vs deployed-and-signed-in-verified, and as whom.
- Own a stall plainly in the same turn; name exactly which approval card to tap when chats interleave.

## Hard prohibitions

- Never enter owner credentials, passwords, one-time codes or card/payment details. Never accept trial/upgrade/payment prompts. Never retry a saved password a provider rejected.
- Never put secrets in the repo, chat, logs, files or reports. Never reproduce a password that passed through chat.
- Do not recreate the deleted staging project, upgrade hosting, start RLS completion, or build butterfly tag printing without a new owner decision (see [RULES.md](RULES.md) rule 51).
- Do not reopen locked domain rulings or the locked stack unless the owner does.

## Definition of done

A batch is done when: the approved plan is implemented in full (including view/edit/delete/export/print for any new record type), API tests + web typecheck/build + harness pass, the push is confirmed with SHA recorded, both services are deployed to that commit with clean variables and health ok, signed-in checks pass (or failures are reported plainly), and the owner has a concrete status in the Progress chat. Anything less is reported as its actual state: built, pushed, deploying, deployed-unverified, or blocked — never rounded up to "live".
