# HIG & Design Review

Run a complete design review of the given file or the named UI area. If nothing is named, review the whole frontend: `frontend/index.html`, `frontend/styles.css` and the feature modules.

## Task

Read `DESIGN_CONVENTIONS.md` and `CLAUDE.md` first, then the relevant parts of `frontend/index.html`, `frontend/styles.css`, the feature module of the area (`core.js`, `ledger.js`, `reports.js`, `booking.js`, `categories.js`, `goals.js`, `budgets.js`, `recurring.js`, `settings.js`) and, for section 11, `frontend/sw.js` and `frontend/db.js`.

`DESIGN_CONVENTIONS.md` is the source of truth. The checklist below only says where to look; if the two disagree, the conventions win, and the outdated line here is a finding too.

Also look at the running app, not just at the code: screenshots as described in `DESIGN_CONVENTIONS.md` → "Verifying UI Changes" (390 px, plus 768 / 1280 px for the wide layout, light and dark).

Then check each of the following points systematically. Report **every finding** with:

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

- [ ] No hex/RGBA literals in component rules – only `var(--…)`; literals belong in the token blocks of `styles.css`
- [ ] Margins/paddings from the `--space-*` scale (2, 4, 8, 10, 12, 14, 16, 20, 24, 56) – no free `px` values
- [ ] Font sizes only via `var(--fs-*)`
- [ ] Radii via `var(--r-*)`, shadows via `var(--shadow-*)`, z layers via `var(--z-*)`, durations via `var(--dur-*)`, easing via `var(--ease-*)`
- [ ] `color-mix(in oklab, var(--accent) X%, transparent)` instead of `rgba(…)` for tints
- [ ] Category colours only via `var(--cat-color)`

## 2 · Colour, light/dark mode

- [ ] Page canvas `--bg-grouped`, cards `--bg-canvas`, text `--text` / `--text2` / `--text3` – no hardcoded black/white
- [ ] New colours have a value in `:root` **and** in `html[data-dark='true']` – no `@media (prefers-color-scheme: dark)` in component rules
- [ ] Coloured **text** uses `--accent-text` / `--green-text`; `--accent` / `--green` are for bars, lines and icons
- [ ] Labels on a coloured fill: `--on-fill` on `--accent-fill` / `--green-fill`
- [ ] `--red` only for destructive actions, errors and a budget over its limit – never for expenses
- [ ] At most one primary action per screen in the accent fill; others `.is-secondary`, destructive ones `.btn-destructive`

## 3 · Typography

- [ ] Only **DM Serif Display** + **DM Sans** – no Inter, Roboto, Arial, system stack
- [ ] DM Serif Display always `font-weight: 400`
- [ ] No all-caps labels
- [ ] Row-end amounts: `--font-amount` at `--fs-headline`; table cells and counts: `--font-table`; standalone amounts: `--font-display`. `tabular-nums` has no effect in these fonts
- [ ] No `px` for font sizes
- [ ] `line-height: 1.25` for DM Serif Display, `1.4` for DM Sans body

## 4 · Touch targets & layout

- [ ] All interactive elements at least `44 × 44 px` – enlarged via `padding`
- [ ] Phone (< 768 px): single column, `max-width: 430px`
- [ ] From 768 px: sidebar (`--app-sidebar-width`), modals as centred cards (560 px), settings as a split view; lists fill the content pane, no width cap
- [ ] From 1024 px: goals, budgets and recurring rules as a card grid (`--card-min`)
- [ ] Safe areas respected at the top bar, bottom bar, drawer and modals (`env(safe-area-inset-*)`)
- [ ] Scrollable content keeps `--bottom-bar-clearance` free
- [ ] No horizontal scrolling (except on purpose in charts/tag rows), also with long names and large amounts at 320 / 360 px
- [ ] Rows of one group share one `.list-card` with hairlines – no bordered card per row
- [ ] `[hidden]` and state classes not mixed; a class that sets `display` has a `[hidden]` override

## 5 · Materials & depth

- [ ] Blur only on the chrome listed in `DESIGN_CONVENTIONS.md` → "Materials": top bar, bottom bar elements, toast and the scrims behind overlays – new elements get none
- [ ] Panels are opaque: modal, drawer, their sticky heads and the month picker on `--bg-grouped`
- [ ] Only via the `--glass-*` and `--blur-*` tokens, no own blur recipe
- [ ] Both fallback blocks cover the glass tokens: `@supports not (backdrop-filter …)` and `prefers-reduced-transparency: reduce`
- [ ] No `backdrop-filter` on scrolling lists
- [ ] Shadows only on what floats above the page; cards and buttons have none. No gradients, glows, bevels

## 6 · Icons & SVG

- [ ] New UI glyphs as `<symbol id="icon-…">` in the sprite in `index.html`, no ad-hoc Unicode or external SVG
- [ ] Category icons: `cat-…` symbols from the category sprite, Phosphor Regular only, no emoji
- [ ] A category looks the same everywhere: tinted tile in `--cat-color`; a coloured tile always means "category"
- [ ] Icons inherit the text colour via `currentColor`; outline style throughout
- [ ] Icon-only buttons have an `aria-label` stating the **purpose** (not the appearance)

## 7 · Toolbars & navigation

- [ ] Every main view registers in `PANELS` (`core.js`) and shows its large title in `#viewTitle`; reports use `.report-head`
- [ ] One create action per view: the FAB, always in the same spot, configured via `PANELS[id].fab` – no "Create …" button inside a view
- [ ] The search field appears only where it filters (ledger, categories)
- [ ] The month switcher appears only in month-scoped views
- [ ] A row tap runs the row's primary action; a trailing button has its own glyph; ⋮ only for real menus
- [ ] A gesture is never the only way in (exception: swipe-to-delete, which has the delete button in the editor)
- [ ] Every `<select>` without native appearance has the trailing `chevron-down`
- [ ] The active destination is marked by more than colour

## 8 · Animation & motion

- [ ] `prefers-reduced-motion: reduce` → transitions and animations at `0.01ms`
- [ ] Durations and easing only from the `--dur-*` and `--ease-*` tokens
- [ ] `--ease-bounce` only for the FAB and buttons
- [ ] No `:active` flash on list rows – keyboard feedback via `.is-key-active`

## 9 · Accessibility

- [ ] Semantic HTML: `<button>` instead of `<div data-action>`, `<nav>`, `<main>`, `<section>`, `<h1…h3>` in the correct hierarchy
- [ ] Handlers via `data-action`, never inline (`onclick` is dropped by the CSP)
- [ ] `aria-live="polite"` on sync status, loading indicator, toast
- [ ] Visible focus ring via `--focus-ring` / `--focus-ring-inset`; no `outline: none` without a replacement
- [ ] Modals: focus trap active + focus restored after closing; off-screen panels are `inert`
- [ ] Every `<label>` names its control with `for`; group headings via `aria-labelledby`
- [ ] Layout intact up to 200 % browser zoom – no fixed `px` heights that cut off text
- [ ] WCAG AA: `4.5:1` text, `3:1` graphics – check in light **and** dark
- [ ] Colour never the only signal: amounts carry `+` / `−`, income in charts is dashed or outlined, the sync dot has a glyph
- [ ] Charts have a text summary for screen readers
- [ ] `<html lang>` follows the chosen language (`i18n.js`)

## 10 · Forms, copy & writing style (Apple Style Guide)

- [ ] Invalid input is reported at the field (`showFieldErrors`), all fields at once
- [ ] Closing an edited form asks first (`guardForm`); a refused write goes through `toastWriteError`
- [ ] No hardcoded text: `data-i18n` or `tr('key')`, with the key in **both** catalogs
- [ ] Amounts via `fmtCurrency` / `fmtSignedCurrency`, dates via `fmtDate`
- [ ] Sentence case in both languages – no title case for buttons/labels
- [ ] Verb-first buttons: "Speichern", "Löschen" – not "OK", "Ja"
- [ ] Destructive actions always with an "Abbrechen" alternative; the question names the record
- [ ] Ellipsis `…` (U+2026) – not `...`; en dash `–` (U+2013) – not `--`
- [ ] "Tippen", not "Klicken"; informal address (du); no "Bitte" or apologies
- [ ] Error messages: `[What happened.] [How to fix it.]`; no technical codes
- [ ] "Buchung", not "Transaktion", in the German UI
- [ ] App name always "PocketLog"

## 11 · Offline & PWA

- [ ] Offline state and waiting writes visible (sync dot and badge); ✓ only when everything is on the server
- [ ] Sync outcome is told (`toastSyncResult`): how many changes were synced, how many refused
- [ ] New API calls go through the `api()` helper
- [ ] POST/PUT/DELETE: outbox-capable, or documented why not
- [ ] New scripts and assets added as `CLAUDE.md` describes: `?v=` in `index.html`, precache list in `sw.js`, `Dockerfile`
