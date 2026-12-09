# GoldVault — Landing Page Day/Night Mode with Timezone-Auto Default (owner instruction, 9 Dec 2026)

Complete and self-contained. Goal: the PUBLIC landing page gets a Day/Night mode. By default the mode is chosen automatically from the VISITOR's own local time (their device clock and timezone); a toggle in the header lets the visitor switch manually. Work from this file alone. Run this AFTER the parallax batch (docs/parallax-landing-instructions-2026-12-09.md) has landed — both touch the landing page files, and this set assumes the parallax state as its starting point.

## 1. Scope

- Landing page only (the public route `/` and its sections, header and footer). Signed-in screens are NOT touched: the app's five company colour themes and the shell keep working exactly as they do now, and no company theme gains a night variant in this batch.
- Everything settled by the unslop run and the parallax batch stays settled: section order, all copy (including the locked hero headline and chain subhead), plan facts and prices, the 39-row comparison matrix, the trial form, live rates, both promo videos, parallax behaviour and its reduced-motion/mobile rules. This batch changes only the landing page's colour mode system plus the toggle control.

## 2. The auto rule (default) — based on sunrise and sunset

- On load, if the visitor has NO saved manual preference, the mode follows the sun for the visitor's location and date: **Day from local sunrise to local sunset; Night from sunset to the next sunrise.**
- Location WITHOUT any permission prompt and without any network call: derive approximate coordinates from the visitor's IANA timezone (`Intl.DateTimeFormat().resolvedOptions().timeZone`) using a small built-in timezone → representative-city coordinates table shipped with the page. Pakistan first: `Asia/Karachi` maps to Karachi (24.8608, 67.0011). Cover the common world zones in the table; precision to the representative city is enough for a colour mode (expected accuracy: within a few minutes of the published sunrise/sunset for that city).
- Compute sunrise/sunset for the visitor's local date with the standard solar-position algorithm (the well-known SunCalc mathematics) implemented inline in the pre-paint script — no new dependency, no geolocation API, no IP lookup.
- Fallbacks: if the timezone is missing or unmapped, or the date/location has no sunrise or sunset (polar day/night), fall back to the fixed rule — Day 06:00–18:59, Night 19:00–05:59 local.
- The computation runs on every fresh load while no manual preference exists. Additionally, while the page stays OPEN in auto mode, set a timer for the next switch moment (sunrise or sunset) and flip the mode when it passes, then recompute for the following boundary — a visitor who leaves the live-rates page open across sunset sees it go Night without reloading.
- Server-side rendering must not bake in a mode: the page renders mode-neutral on the server and the correct mode is applied before first paint on the client (see §4) so there is no flash of the wrong mode and no hydration mismatch.

## 3. The toggle (manual override)

- One control in the landing header: a single, simple, animated Day/Night toggle SWITCH (sun/moon affordance), placed with the existing header actions and present in the mobile header as well (inside the header bar, not buried in the hamburger menu).
- The switch always reflects the mode currently shown. Flipping it switches the mode immediately (a short, calm transition on background/text colours only — and even that transition is disabled under `prefers-reduced-motion`).
- Flipping the switch SAVES the visitor's choice (localStorage, landing-scoped key) and that saved choice wins on every later load, over the auto rule. While a saved manual choice is in force, nothing re-evaluates the clock.
- While the mode is the AUTO one (no saved preference), the switch carries a small **'AUTO'** caption next to it; the caption disappears the moment the visitor flips the switch manually. No other explanatory text is added anywhere (clean-forms rule: labels and values only).
- Keyboard and touch: the switch is a real button/switch element with an accessible label ("Switch to night mode" / "Switch to day mode" as appropriate), visible focus ring, and a hit area of at least 2.75rem square.

## 4. No-flash implementation requirement

- Apply the mode via a `data-landing-mode="day" | "night"` attribute on the page's root element (or `<html>` scoped to the landing route), set by a tiny inline script that runs before the landing content paints: it reads the saved preference first, else computes from local time, else defaults to Day.
- All landing colours must come from CSS custom properties (tokens) that switch on that attribute — extend the existing landing token scope in globals.css with a complete night token set (backgrounds, surfaces, text, muted text, borders, the gold accent, the comparison table's Medium column tint, card surfaces, the rates panel, form fields and the footer). No per-element hardcoded colour overrides and no `!important` patching: if an element does not follow the tokens today, bring it onto the tokens as part of this batch.
- Night palette direction: keep the same warm identity in the dark — deep warm charcoal-brown grounds (not pure black, not blue-grey), the same gold as the accent, warm off-white text. Contrast: body text and muted text must meet WCAG AA against their night backgrounds (check muted text and the comparison table's tick/cross cells specifically — meaning must never rest on colour alone, ticks and crosses remain glyphs).
- Parallax and Reveal behaviour are mode-independent and must work identically in both modes.

## 5. Test scenarios (report each by id)

- T-1 Auto Day: fresh visitor (storage cleared), timezone Asia/Karachi, local time simulated at midday (safely between that day's sunrise and sunset) → page loads in Day, switch shows Day with the AUTO caption, no flash of Night on load.
- T-2 Auto Night: fresh visitor, local time simulated at 22:00 → Night on load, AUTO caption present, no flash of Day.
- T-3 Sunrise/sunset boundaries: for the test location and date, take the PUBLISHED sunrise and sunset (e.g. timeanddate for the representative city). Simulated local time one minute before sunrise → Night; at sunrise → Day; one minute before sunset → Day; at sunset → Night. The page's own computed switch times must land within ±3 minutes of the published times — report both the published and the computed values.
- T-4 Manual override + persistence: in Day (auto), flip to Night → mode changes immediately, AUTO caption gone; reload → still Night even when the simulated clock says morning. Flip back to Day → saved; reload → still Day at a simulated night hour.
- T-5 Location honesty: with the browser timezone changed to a zone whose representative city has materially different sunrise/sunset on the test date (e.g. Europe/London vs Asia/Karachi), a fresh visitor's switch times follow THAT location's sun — proving the mode is computed from the client's location, not the server's and not PKT. Also cover the fallback: an unmapped timezone (or a mocked missing timezone) falls back to Day 06:00–18:59 / Night 19:00–05:59.
- T-6 Night-mode visual pass: every landing section in Night — hero (with parallax), modules, rates panel and chart, plans cards, the full 39-row comparison (Medium tint still the one emphasis), security section, FAQ, trial form (fields legible, focus visible), footer — no white boxes, no unreadable muted text, no leftover light-only element.
- T-7 Regression: copy, prices, matrix, trial-form submit, live rates with toggles and static dot, both promo videos with the language toggle, parallax T-rules from the previous batch (desktop drift, 390px behaviour, reduced-motion stillness) — all verified in BOTH modes; 390px mobile checked in both modes with no horizontal overflow.
- T-8 Isolation: signed-in screens show no day/night toggle and no mode change; the five company themes behave exactly as before.
- T-9 Build green; no new dependency is added for this batch (the mode logic, including the solar calculation, is a small inline script + tokens; if a library is proposed instead, stop and report before adding it).
- T-10 Open-page switch: page loaded in auto Day and left open across a simulated sunset flips to Night without a reload, and a page left open across a simulated sunrise flips back to Day; a saved manual preference never flips on its own.

## 6. Delivery

One batched GitHub push for the finished batch, EXCLUDING `apps/web/public/promo/*` as always. Manual Railway deploy of the WEB service only through the owner's signed-in Chrome (plain Redeploy reuses the old image — deploy the branch tip / force a fresh build). API is not touched. Report the delivery test by test (T-1 to T-10), including the published vs computed sunrise/sunset values used in T-3.
