# GoldVault Landing Page — Unslop Audit

Date: 8 Dec 2026
Scope: public landing page only — `apps/web/src/app/(shell)/page.tsx` (909 lines), landing classes in `apps/web/src/app/globals.css`, `apps/web/src/components/reveal.tsx`. No signed-in screens, no API.
Method: full code audit against the unslop signs list, plus the live page's published content (goldvault-web-production.up.railway.app). Screenshot-based visual inspection was NOT run — there is no Chromium/Playwright in this environment — so three findings are marked "verify visually" and the baseline screenshots are still owed.
Direction applied (owner-approved, as revised 8 Dec 2026): Product = exact gold and cash accounting for the full jeweller distribution chain, starting at Gold Casting → wholesale → jeweller-to-jeweller → jeweller-to-retailer → retailer-to-client. Character = exact, calm, a little warm. World = the sarafa counter in all its forms — casting desk, wholesale desk, inter-jeweller dealing, retail counter; ledger book and assay balance. Moments = (1) hero product view, (2) live market-rates card. Signature = the mono ledger figure. Owner directive applied: the "1 tola = 11.664 g" text is removed (finding CO-1).

## Verdict

Light slop overall, moderate in Layout and Visuals only. The foundations are unusually clean for a vibecoded page: no gradients, no glows, no colour blobs, no emoji anywhere, one line-icon set, tabular mono figures, warm tinted tokens that already match the direction's world. This is a polish-plus run, not a rebuild. Heavy intervention is justified in exactly two places: the hero layout and the product visuals. Everything else is small, exact fixes.

Severity key: A = fix in the passes. B = fix if cheap, otherwise note. D = decision for the owner, not an automatic change.

## Surfaces and colour

- CL-1 (A) — One card carries four emphasis treatments at once. The Medium plan card has an accent ring (`box-shadow: 0 0 0 0.125rem var(--gv-accent)`), a drop shadow, a `translateY(-0.25rem)` lift on wide screens, an accent-soft header band (via negative margins in page.tsx), and the pill badge. Unslop rule: one accent, used rarely, one bright element. Fix in Colour/Details passes: keep one treatment (the ring or the band), remove the rest. Location: globals.css `.gv-plan-card.popular`, `.gv-plan-badge`; page.tsx PlansSection popular header div.
- CL-2 (A) — The accent is spent in a second large area: the comparison table tints the entire Medium column `var(--gv-accent-soft)` (`.gv-medium-col`), on top of CL-1. One of the two should go; the table tint is the better keeper because it helps scanning, which argues for removing the card ring/lift instead.
- CL-3 (B) — Tile icons are coloured `var(--gv-accent-strong)` on every tile (page.tsx `Tile`), so the accent appears dozens of times per screen. Icons should take their text-role colour (muted/secondary); the accent then means something when it appears.
- CL-4 (B) — The floating back-to-top button is a filled accent circle with a strong shadow (`0 0.35rem 1rem rgba(31,36,48,0.28)`) — another competing accent moment on every scroll position.
- Clean: no hue gradients, gradient text, glows, coloured shadows, radial washes or glass cards anywhere in the landing code (verified by search). The neutral ramp is already warm-tinted (`--gv-bg #f8f7f4`, `--gv-surface-2 #f1eee6`) toward the ledger world, with three text roles (ink / muted / accent-strong). No change needed to the ramp itself.

## Spacing

- SP-1 (A) — Off-rhythm values throughout page.tsx. Values not on the 0.25rem rhythm include gaps of 0.15 / 0.3 / 0.35 / 0.45 / 0.6 / 0.9rem, paddings of 0.55 / 0.7 / 0.85 / 1.05 / 1.4rem, and margins of 0.15 / 0.2 / 0.3 / 0.8rem. Each is small; together they are why the page feels slightly uneven. Fix in Spacing pass: snap to the rhythm scale, keeping exact-centring exceptions.
- SP-2 (A) — Every section uses the identical `sectionPad` (2.5rem top, 0.5rem bottom), so 13 modules read as one undifferentiated column; space does not show grouping. Fix: vary by group — tighter inside the hero/trust group, wider before Plans and Trial.
- SP-3 (B) — Plan-card spacing is hand-tuned per variant: desktop card `paddingTop: 1.4rem`, mobile comparison card `1.3rem`, popular card header pulled up with `-1.4rem -1rem` negative margins. Same thing should have the same size; the popular header band (if kept after CL-1) needs a structural solution, not a negative-margin pull.

## Icons

- IC-1 (B) — One icon set, one stroke (1.8), drawn in code — good. But the default tile icon size is 1.35rem while unslop's scale is 16–18px equivalent at one size everywhere; check the screenshots/modules sections use the same size (they pass `size` inconsistently via the `Icon` component default).
- IC-2 — Colour is the only real icon finding; see CL-3.
- Clean: zero emoji in the interface, zero sparkle icons.

## Copy

- CO-1 (A, owner directive 8 Dec 2026) — Remove the "1 tola = 11.664 g, exact decimals." line (page.tsx:674, "Exact gold accounting" tile) and any related displayed text. The internal 11.664 calculation constants in Jewellery Receive / Order and the market-rates converter are code, not text, and stay.
- CO-2 (A) — The hero does not tell the chain story. H1: "The complete jewellers' business system — gold, cash, stock and staff, in one place." Subhead: "Counter sales, orders, workshop, payroll and party ledgers — for one shop or many branches." Nothing in the hero mentions casting as the origin, wholesale, or jeweller-to-jeweller / jeweller-to-retailer trade; "in one place" could fit any product. Fix in Copy pass: headline and subhead rewritten around the chain (Gold Casting → wholesale → jeweller-to-jeweller → jeweller-to-retailer → retailer-to-client), using only modules the product actually has.
- CO-3 (B) — "2 months free" on the Yearly toggle was checked against the real prices (Rs 25,000/year vs Rs 2,500 × 12) and is accurate; "14 days free on every plan. No card required to start." matches the trial system. Both stay.
- Clean: no exclamation marks in interface copy, no greeting headline, no hype words (supercharge / seamless / unlock / magic), no unverified social proof ("trusted by", star rows) anywhere. Trailing periods on short lines are mostly absent; tile lines keep theirs as one-sentence lines — acceptable, but the Copy pass will normalise.

## Type

- TY-1 (A) — Weight 700 is used in at least five landing places: brand wordmark, plan badge, "2 months free" toggle label, comparison-table caption, and table group rows. Unslop caps at 600, hierarchy from size and colour. Fix in Type pass: 700 → 600 across the landing classes.
- TY-2 (A) — Uppercase tracked labels in three places: mobile comparison group headings (page.tsx:451, uppercase, 0.05em tracking), the hero Party-position table headers (inherited from `.gv-table th`, uppercase, 0.04em), and the "Sample figures" badge (inherited from `.gv-badge` usage at 0.78rem). Fix: sentence case, normal tracking, on the landing page only — `.gv-table` and `.gv-badge` are shared with signed-in screens, so the fix must be scoped under `.gv-lp` or a landing variant, not a global change.
- TY-3 (B) — Too many type sizes: at least 11 distinct sizes across the landing CSS and inline styles (0.78, 0.82, 0.85, 0.88, 0.92, 0.95, 0.98, 1.0, 1.05, 1.08, 1.15rem, plus three clamps). Fix: settle on a small scale (e.g. 0.85 / 0.95 / 1.0 / 1.08 + H2/H1/price clamps) and snap the rest.
- Clean: numbers are tabular mono throughout (`--gv-font-mono`, `tabular-nums`), one format per figure, no italic emphasis, no negative tracking on small text, H1/H2 already use clamp() with relative sizing.

## Layout

- LA-1 (A) — Hero grid puts the live-rates card in the leading column. Desktop areas are `"rates head visual" / "rates cta visual"`: the first thing on the left, where reading starts, is the rates card, and the headline sits in a middle column roughly 1fr wide (about 20rem at full width) between a fixed 17.5rem rates column and a 1.15fr visual column — a narrow, tall headline block. DOM order (head, cta, rates, visual) also differs from visual order, which matters for keyboard/screen-reader sequence. Fix in Layout pass: asymmetric split — headline and CTAs lead on the left at a comfortable measure, product visual given at least half the width, rates card moves under the headline or into the visual column.
- LA-2 (A) — Template rhythm below the hero: Why (4 tiles), Inside GoldVault (panels), Modules (groups), How it works (steps) and Security all render through the same `.gv-grid` auto-fill of equal cards. Nothing leads; every section has the same weight. Fix: give one section a leading element (the screenshots/visual section is the natural one, per the direction's Moments) and let the others stay quiet grids.
- LA-3 (B) — The Plans section is the longest on the page: 4 cards, then the full 38-row comparison table, then (on mobile) a complete per-plan duplicate of the same matrix. Content is correct and owner-locked; the finding is rhythm, not content — the section needs its spacing and emphasis calmed (with CL-1/CL-2) rather than restructuring.
- LA-4 (B, code health) — The 4-across plans layout is set by an inline `<style>` block inside PlansSection (`.gv-plans-grid4`) overriding the globals.css 3-column cap. It works, but layout rules for one section should live in globals.css with the rest of the landing classes.
- Verify visually (3): (1) first-screen composition — whether the hero fills the first viewport without a dead band at common laptop heights; (2) hero balance at 64–80rem widths, where the 3-column grid is tightest; (3) the 390px mobile rendering (still owed from the Dec 4 landing rebuild).

## Details

- DE-1 (B) — Nested radius does not add up: `--gv-radius` is 0.375rem and is used for both outer cards and the inner shot rows inside shot panels (`.gv-lp-shot-row` inside `.gv-lp-shot`), so inner and outer corners are identical despite 0.9rem of padding between them. Inner radius should be smaller than outer.
- DE-2 (B) — Pill radius (999px) is used for the plans toggle, the EN/اردو video toggle, the plan badge and all `.gv-badge`s, while buttons and cards use `--gv-radius`. Segmented toggles as pills are defensible; the badge is the one to quieten (with CL-1, it can become plain text or go).
- DE-3 — Stat/figure presentation is already unslop-clean: the Party-position table and shot rows are label + mono figure, no sparklines, no mini-charts, no decorative tallies.

## Visuals

- VI-1 (A) — Every product visual on the page is a coded fallback panel, not the product. `ShotPanel` (page.tsx, introduced as "Screenshot fallback visual… used where a live screenshot could not be captured in the build environment") renders the hero visual and all "Inside GoldVault" panels as bar-and-rows sketches. They are honest (no fake stock imagery) but they are placeholders, and unslop's first visuals rule is: show the product. Fix in Visuals pass: replace with the four real screenshots (hero-dashboard, sales-counter, party-ledger, reports) that have been owed since 3 Dec 2026. This is the single highest-value change in the audit.
- VI-2 (B) — Inconsistent sample disclosure: the Party-position card carries a "Sample figures" badge; the hero ShotPanel above it shows the same kind of sample figures ("Sales today Rs 86,500", "Gold received 42.750 g") with no sample label. Once VI-1 lands with real screenshots this mostly resolves; until then the hero panel needs the same label or neither should have one.
- VI-3 — The promo video (EN/اردو with captions) is a genuine product visual and the page's richest moment after the hero — keep, and the direction's Moments should be rechecked once real screenshots land, because the hero may then carry the colour and the video can stay quieter.
- Clean: no glossy blobs, orbs, robots, glowing brains or stock filler anywhere.

## Motion

- MO-1 (A) — Reveal-on-scroll is applied to nearly every section (11 `<Reveal>` wrappers in page.tsx, several wrapping whole sections, with per-tile stagger delays of `(i % 4) * 60`ms and hero delays up to 240ms). Unslop allows at most one entrance sequence. Fix in Motion pass: keep one short fade-and-rise for the hero only; remove Reveal from below-fold sections (content simply present on scroll).
- MO-2 (D) — The live-rates dot pulses infinitely (1.6s ease-in-out, opacity 1 → 0.35). Unslop bans pulsing on things that are not live; this data IS live, so this is an owner decision: keep as the one justified pulse, or calm it to a static dot with the "Live" label doing the work. Recommendation: calm it — the rates card already says it is live, and a calm page is the direction.
- Clean: no `transition-all`, no hover scale, no parallax or floating loops; transitions name their properties (background, border-color, opacity, transform) at 150–350ms; `prefers-reduced-motion` disables animation globally and Reveal never arms under reduced motion or without JS — content is visible by default. Module-card hover (border colour + small soft shadow) is within the palette.

## What is NOT slop (do not touch)

- Section order, plan facts and prices, the 38-row comparison content, the trial form and its validation, the live-rates data and toggles (USD/PKR, gram/tola/ounce), the EN/اردو video toggle, the sticky header with mobile panel, the skip link and focus-visible rings, the warm token ramp, Fira Sans / Fira Code pairing.
- The internal tola = 11.664 g calculation constants in the signed-in modules and the market-rates converter (code, not displayed text).

## Recommended shape of the run

Polish-plus: Spacing, Colour, Icons, Copy, Type, Details and Motion passes are small exact fixes (about 20 line-level findings above, most in globals.css). Layout and Visuals carry the real work: hero re-split (LA-1) and real screenshots (VI-1). Sequencing per unslop: passes in order 1–9, direction already approved, report at the end, story video only if asked.
