# HIG & Design Review

Run a complete design review of the given file or the named UI area. If no file is named, review `frontend/index.html`.

## Task

Read the relevant parts of `frontend/index.html` (and `frontend/sw.js`, `frontend/db.js` if needed) as well as `DESIGN_CONVENTIONS.md` and `CLAUDE.md`. Then check each of the following points systematically. Report **every finding** with:

- **Location:** line or CSS class / JS function
- **Problem:** what breaks the rule
- **Fix:** concrete correction (code snippet where useful)

Group the findings by category. End with a short summary: how many findings per category, what is critical and what is optional/nice to have.

## Result file

**Always** write the report to a new file `docs/DESIGN_REVIEW_<YYYY-MM-DD>.md` (date of today). For the format, follow `docs/FEATURE_REVIEW_neue-buchung-tags_2026-08-23.md`.

Required structure of the file:

- Header with date, scope (reviewed files + line counts), basis (`DESIGN_CONVENTIONS.md`, Apple HIG, WCAG 2.2, `CLAUDE.md`)
- Note: "Checkboxes to tick off while working through this. Order follows priority (critical → polish)."
- Findings sorted by priority (critical → high → medium → low), numbered
- Each item with `### [ ] N. Title`, location, short problem description and a concrete fix snippet
- Summary table at the end with the count per priority + recommended order of work
- Acceptance criterion per item (code changed + browser test light/dark/tab navigation)

The file only records the findings — no fixes in the code on your own initiative. Then commit and push to the branch (see the branch rules in the session context); the user ticks off the items while working through them.

---

## 1 · Design tokens

- [ ] No hex/RGBA literals as `color`, `background`, `border-color` – only `var(--…)` from `:root`
- [ ] All margins/paddings from the `--space-*` scale (2, 4, 8, 10, 12, 14, 16, 20, 24, 56) – no free `px` values
- [ ] Font sizes only via `var(--fs-*)` – no fixed `rem`/`px` inline
- [ ] Radii via `var(--r-*)`, shadows via `var(--shadow-*)`, z layers via `var(--z-*)`, animation durations via `var(--dur-*)`
- [ ] `color-mix(in oklab, var(--accent) X%, transparent)` instead of `rgba(…)` for accent transparency

## 2 · Light/dark mode

- [ ] No hardcoded black/white – always `var(--bg-canvas)` / `var(--text)`
- [ ] New colours have an entry in both `:root` blocks (`prefers-color-scheme: dark`)
- [ ] Material fallback for `prefers-reduced-transparency: reduce` present (opaque surface instead of blur)

## 3 · Typography

- [ ] Only **DM Serif Display** + **DM Sans** – no Inter, Roboto, Arial, system stack
- [ ] No `text-transform: uppercase` in labels
- [ ] `font-variant-numeric: tabular-nums` on amount columns/cells
- [ ] No `px` for font sizes – use `rem` or `var(--fs-*)`
- [ ] `line-height: 1.25` for DM Serif Display, `1.4` for DM Sans body

## 4 · Touch targets & layout

- [ ] All interactive elements at least `44 × 44 px` – enlarged via `padding`, not via fixed dimensions
- [ ] `max-width: 430px`, centred, horizontal inner margins `16px`
- [ ] Fixed bottom elements: `padding-bottom: max(16px, env(safe-area-inset-bottom))`
- [ ] Top bar: `height: 56px` + `padding-top: env(safe-area-inset-top)`
- [ ] No horizontal scrolling (except on purpose in charts/tag rows)
- [ ] Reading width for running text ≤ `60ch`

## 5 · Liquid Glass & materials

- [ ] Liquid Glass only on: bottom bar, modal header, floating elements – not on cards in the list
- [ ] CSS recipe correct: `backdrop-filter: blur(20px) saturate(140%)`, border `color-mix(in oklab, var(--text) 8%, transparent)`, radius `22px`
- [ ] At most 3 layers: canvas → card → material overlay – no stacked blur effects
- [ ] `@supports not (backdrop-filter: blur(1px))` fallback present
- [ ] `prefers-reduced-transparency: reduce` → opaque surface
- [ ] Performance: no `backdrop-filter` on scrolling lists

## 6 · Icons & SVG

- [ ] New UI glyphs added to the sprite as a `<symbol>`, no ad-hoc Unicode or external SVG
- [ ] `stroke="currentColor"` / `fill="currentColor"` so icons inherit the text colour
- [ ] Stroke width `1.5–2 px` at `24×24px`; outline style throughout (no mix with filled)
- [ ] Icon-only buttons have an `aria-label` stating the **purpose** (not the appearance)
- [ ] Category icons: exactly one emoji, no ZWJ sequences

## 7 · Toolbars & navigation

- [ ] Top bar: navigation on the left, title in the middle, at most 1 secondary action on the right
- [ ] Bottom bar: at most 5 entries, every tab with icon **and** label (except the central FAB)
- [ ] Primary action (add booking) never hidden in an overflow menu
- [ ] Toolbar style (height, material, position) identical on all screens
- [ ] Active tab: colour + indicator – not colour alone

## 8 · Animation & motion

- [ ] `@media (prefers-reduced-motion: reduce)` → all transitions at `0.01ms`, no animations
- [ ] Animation durations only `var(--dur-fast/base/medium/slow)` – no free `s`/`ms`
- [ ] No spring effects without a concrete reason
- [ ] Liquid Glass movement: `transition: transform var(--dur-base) ease-out`

## 9 · Accessibility

- [ ] Semantic HTML: `<button>` instead of `<div onclick>`, `<nav>`, `<main>`, `<section>`, `<h1…h3>` in the correct hierarchy
- [ ] `aria-live="polite"` on sync status, loading indicator, toast
- [ ] Visible focus ring via `--focus-ring` on all interactive elements; no `outline: none` without a replacement
- [ ] Modals: focus trap active + focus restored after closing
- [ ] Layout intact up to 200 % browser zoom – no fixed `px` heights that cut off text
- [ ] WCAG AA: `4.5:1` text, `3:1` graphics – check in light **and** dark
- [ ] Colour never the only signal (add a sign, icon or text)
- [ ] Charts have a text summary for screen readers
- [ ] `<html lang="de">` set

## 10 · Copy & writing style (Apple Style Guide, German UI)

- [ ] Sentence case in German – no title case for buttons/labels
- [ ] Verb-first buttons: "Speichern", "Löschen" – not "OK", "Ja"
- [ ] Destructive actions always with an "Abbrechen" alternative
- [ ] Ellipsis `…` (U+2026) – not `...`; en dash `–` (U+2013) – not `--`
- [ ] "Tippen", not "Klicken", in a touch context
- [ ] Error messages: `[What happened.] [How to fix it.]`; no technical codes
- [ ] Follow the terminology table: "Buchung" instead of "Transaktion" in the UI
- [ ] App name always "PocketLog" – never "Pocketlog" or "pocket log"

## 11 · Offline & PWA

- [ ] Offline state visible (toast / status indicator)
- [ ] Sync status text correct: "Wird synchronisiert…" / "Gespeichert" / "Offline – Änderungen werden gespeichert" / "Synchronisation fehlgeschlagen – Verbindung prüfen"
- [ ] New API calls go through the `api()` helper (same origin or the `API` variable)
- [ ] POST/PUT/DELETE: outbox-capable, or documented explicitly why that isn't needed
- [ ] New static assets added to the precache list in `sw.js`
