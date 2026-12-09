# GoldVault — Parallax Animation on the Landing Page (owner instruction, 9 Dec 2026)

Complete and self-contained. Goal: add tasteful scroll parallax to the PUBLIC landing page only, using the react-scroll-parallax library, without disturbing anything the unslop run (8 Dec 2026, commit f9a4b301) settled. Work from this file alone.

## 1. The library and install

- Library: **react-scroll-parallax** by jscottsmith (github.com/jscottsmith/react-scroll-parallax) — React hooks and components for scroll-driven parallax on banners, images and any DOM element; the standard choice for React/Next.js; works with the App Router via a client-side provider.
- Install the STABLE v3 line in `apps/web`: `npm install react-scroll-parallax` (do NOT use the v4 beta — it is a beta built on WAAPI ScrollTimeline with a Firefox polyfill caveat; production takes v3).
- Scope the `ParallaxProvider` to the landing page component only (wrap the landing page's own tree, in a small client component as the library's Next.js guidance requires). The provider must NOT wrap the app shell or any signed-in screen — parallax exists on the public landing page and nowhere else.

## 2. Where parallax applies (landing page only)

Keep every offset SMALL and slow — this is depth, not theatre. All offsets are given as translateY ranges in rem (relative sizing rule; never fixed px layouts):

1. **Hero visual (right column):** the dashboard/visual panel drifts at a slower rate than the page scroll — total travel about 1.5rem across its viewport pass. The headline/CTAs/rates column does not move. The existing hero Reveal stays exactly as it is.
2. **Section visuals:** each ShotPanel / module visual (sales-counter, party-ledger, reports and the module section visuals) gets a gentle drift of about 1rem total travel as it passes through the viewport, alternating direction per section is NOT wanted — keep one consistent direction (visuals lag the scroll slightly) so the page feels like one world.
3. **Live market-rates panel:** a very subtle drift, about 0.5rem total travel. The chart's own animation and the (now static) live dot are untouched.

Nothing else moves: no parallax on text blocks, headings, the plans cards, the comparison table, the FAQ, the trial form, the header or the footer. No rotation, no scale effects, no horizontal movement anywhere.

## 3. Hard guardrails

- **Regression boundary (unchanged, byte-for-byte where copy is concerned):** section order; all copy including the locked hero headline "Gold accounting from the cast to the client." and the chain subhead; plan facts and prices (Basic — Option 1 and Basic — Option 2 at Rs 2,500/month, Medium Rs 4,000, Enterprise Rs 6,000, yearly Rs 25,000/40,000/60,000); the 39-row comparison matrix; the trial form and its submit behaviour; the live-rates data and toggles; both promo videos and the EN/اردو toggle; the header/nav and mobile hamburger; the five themes. The unslop results must not regress: no gradients, glows, pills or badges come back; the Medium card stays quiet (comparison-table Medium column tint remains the one emphasis kept); "Most popular" stays sentence-case text.
- **Reduced motion:** under `prefers-reduced-motion: reduce`, parallax is fully disabled (elements render in their natural position, zero transform). Non-negotiable.
- **Mobile / narrow viewports:** at narrow widths (the 390px class), parallax is disabled or reduced to the hero visual only at half travel — choose disable-if-in-doubt; the page must never gain horizontal scrolling at any width, and parallax containers must clip their moving children (overflow hidden) so a drifting visual can never push the page sideways or overlap the sticky header.
- **Layout stability:** parallax is transform-only (the library's model); it must not change any element's layout box, spacing rhythm (the unslop rem scale), or cause content jump on load. Elements that move sit inside containers with their final layout reserved.
- **Performance:** one provider instance; the library's single passive scroll listener is the only scroll listener added; no per-frame React state updates (use the library's controller/refs as documented). The landing page's load weight grows only by the library itself.

## 4. Test scenarios (report each by id)

- T-1 Desktop scroll pass (wide viewport): hero visual lags smoothly, section visuals drift consistently, rates panel subtle; no jank, no sideways scroll, sticky header never overlapped.
- T-2 390px mobile pass: parallax disabled or hero-only at half travel; no horizontal page overflow; hamburger, back-to-top and all sections behave as before.
- T-3 Reduced motion: with `prefers-reduced-motion: reduce` emulated, zero parallax movement anywhere; page fully readable and identical in layout.
- T-4 Regression sweep: hero headline/subhead exact; plans cards and prices exact; comparison table renders all 39 rows; trial form submits successfully (a clearly-marked test entry is acceptable); live rates load with working USD/PKR and gram/tola/ounce toggles and the static dot; both promo videos play with the language toggle; login link and /home routing unchanged.
- T-5 Signed-in isolation: after sign-in, NO signed-in screen shows parallax or the provider (spot-check dashboard, Gold Cast, Parties).
- T-6 Build and types green; the dependency appears in apps/web package.json at a v3 version; no other package changed.

## 5. Delivery

One batched GitHub push for the finished batch, EXCLUDING `apps/web/public/promo/*` as always. Manual Railway deploy of the WEB service only through the owner's signed-in Chrome (plain Redeploy reuses the old image — deploy the branch tip / force a fresh build). API is not touched. Report the delivery test by test (T-1 to T-6) with the live verification result for each, and state the installed library version.
