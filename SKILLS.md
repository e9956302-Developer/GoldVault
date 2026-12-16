# GoldVault — Skills Index

**GoldVault — Every gram. Every rupee. Accounted.**

Skills used for GoldVault work and when to apply each. Skills never override [RULES.md](RULES.md), [AGENTS.md](AGENTS.md) or [ARCHITECTURE.md](ARCHITECTURE.md) — locked owner rules win over any skill's generic advice.

Last updated: 16 Dec 2026.

## GoldVault-specific skills

| Skill | Use when |
|---|---|
| **GoldVault Build Standards** (`goldvault_build_standards`) | **Every** GoldVault development task: module builds, fixes, reviews, QA, migrations. Carries the locked stack, binding platform rules, design standards, lane discipline and commit rules. Read first, always. |
| **Coding Agent Instruction Sets** (`coding_agent_instruction_sets`) | Turning an owner request into work: understand → detailed plan → owner approval → complete, self-contained, paste-ready instruction sets for developer lanes; report lane count and live state. |

## Owner-directed design skills

| Skill | Use when |
|---|---|
| **UI UX Pro Max** (`ui-ux-pro-max`) | Design generation: style, colour, typography and UX-pattern searches for new screens or redesigns. Owner-approved for install 3 Dec 2026. |
| **Unslop** (`unslop`) | Post-build anti-slop pass over finished UI/copy: redline generic AI-looking design and text. Complements UI UX Pro Max; does not override clean-forms, relative-sizing or shortcut-key rules. |
| **Better Accessibility** (`better-accessibility`) | Keyboard/focus quality: keyboard-only walk, visible `:focus-visible` rings, focus trap/restore in pop-ups, no positive tabindex, labelled controls, announced errors. The POS key scheme itself (F2/F8/Enter/Esc) is GoldVault's own pattern in [RULES.md](RULES.md). |

## General skills used around the project

| Skill | Use when |
|---|---|
| **Documents** | Reading/writing specs, plans and reports (PDF/Word/Excel/PowerPoint) with findings tied to source. |
| **File hosting** | Putting a file where the owner/others can open it, with a safe link. |
| **Live page checks** | Checking a vendor/hosting price or availability figure live before stating it in a decision. |
| **Image search** | Finding reference imagery for design/landing work. |
| **Knowledge organization** | Finding/organizing notes and documents in Drive/Docs/Notion when the owner asks. |

## How skills combine on a typical batch

1. **Coding Agent Instruction Sets** — understand, plan, get approval, write lane briefs.
2. **GoldVault Build Standards** — the binding contract every lane codes against.
3. **UI UX Pro Max** — design direction for anything visual, inside the locked UI rules.
4. **Better Accessibility** — keyboard/focus pass on forms, pop-ups and menus.
5. **Unslop** — final polish pass before push.
6. Verification, push and deploy per [AGENTS.md](AGENTS.md) — no skill replaces the test/build/signed-in gates.

## Adding a skill

New skills are installed only with owner approval after a security check (source, scripts, network/credential access). Record the approval date and purpose here when one is added; remove the row when one is retired.
