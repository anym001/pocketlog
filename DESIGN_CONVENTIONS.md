# PocketLog – Design Conventions

Applies to all UI work in the frontend (`frontend/index.html`, `frontend/styles.css`,
`frontend/app.js`, `frontend/icons/`). All visible text strings are managed through
i18n; code and comments are English (see "Language" convention in [`CLAUDE.md`](CLAUDE.md)).


## Core Principles

- **One system:** every change fits the whole app — the same components,
  tokens and patterns as everywhere else, no one-off styling. A change that
  needs a new pattern documents it here in the same PR and applies it
  everywhere it belongs. Every UI change is verified with screenshots (see
  "Verifying UI Changes" below).
- **Clarity:** function before decoration, no visual noise.
- **Restraint:** the UI frames the data — transactions and amounts in the foreground.
- **Depth:** hierarchy through surfaces and spacing. Cards are flat (canvas
  colour plus hairline); only what floats above the page casts a shadow. No
  gradients, glows, bevels or inset highlights.
- **Mobile-first:** max-width `430px`, single-column, touch targets ≥ 44×44 px.
- **Content first:** DM Serif Display dominant for amounts, DM Sans recedes.
- **Platform look on iOS:** `standalone` mode, `theme-color` = `--bg-grouped`, `apple-touch-icon` set.

## Verifying UI Changes

Every UI change is checked visually before it goes into a PR. Passing tests
are not enough: they don't see spacing, wrapping, contrast, clipped amounts or
a colour that no longer matches its neighbour.

- **Before / after** against `dev`, with the same data.
- **Widths:** phone (390 px) always; 768 and 1280 px when the tablet/desktop
  layout is affected; 320 / 360 px for anything with amounts or long labels.
- **Light and dark mode.**
- **Every state the change touches:** empty, loading, error, long text, many
  items, keyboard focus.
- **The neighbours, not just the changed element:** the same component in
  other views (rows, cards, badges, buttons, pickers) must still match — that
  is where "fits the overall concept" is decided.
- **How:** serve the frontend locally (symlink `backend/static` →
  `../frontend`, gitignored, then run uvicorn from `backend/`), capture with
  Playwright's Chromium (already set up in `frontend/e2e`) or the browser's
  device mode. Compare before/after side by side, fix what doesn't fit, and
  show the pairs to the reviewer / reference them in the PR description.

## Layout & Safe Areas

Reference: [HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout).

- **Container:** centred, `max-width: 430px`, horizontal padding `16px`.
- **Vertical spacing grid:** multiples of 4 (`4 / 8 / 12 / 16 / 20 / 24`)
  plus the two common iOS in-between steps `10` and `14`. Avoid spacing values
  outside this scale. The source of truth is the CSS variables `--space-N`
  in `frontend/styles.css` `:root`, where `N` equals the px value
  (`--space-8` = 8 px). Special values `--space-2` and `--space-56` are
  reserved for isolated edge cases (tag pill inner padding, empty-state padding).
- **Safe area:** `env(safe-area-inset-*)` for the top status bar, notch /
  Dynamic Island, and home indicator. Fixed-bottom elements get
  `padding-bottom: max(16px, env(safe-area-inset-bottom))`.
- **Touch targets:** minimum `44 × 44 px` for all interactive surfaces, even
  when the visual icon is smaller — enlarge via `padding`, not by setting
  `width/height` on transparent hit boxes.
- **User-entered names can be long and unbroken.** The flexible text column gets
  `min-width: 0` plus `hyphens: auto` and `overflow-wrap: anywhere` (cards,
  settings lists, report rows) or an ellipsis (ledger rows, tag chips), so the
  amount and the controls beside it always stay in the card.
- **Labels:** every `<label>` names its control with `for`; a heading for a group
  of buttons is a `.form-label` referenced by `aria-labelledby`
  (`unit/assets.test.js` checks the labels).
- **Grouping:** bundle related elements in a card with `border-radius` and
  consistent padding. At least `16px` gap between card groups.
- **Hierarchy through size & weight, not colour.** Primary action visually
  prominent, secondary in `--text2`, tertiary in `--text3`.
- **List card:** rows of one group share one card (`.list-card`) with hairlines
  between them, indented to the text: a day in the ledger, all categories in the
  category view. No separate bordered card per row. Separate cards stay for
  items with their own content block (goals, budgets, recurring rules).
- **Reading width:** body text (descriptions, hints) no wider than `60ch`.
- **Scroll behaviour:** vertical scrolling only; avoid horizontal scrolling
  (except intentionally for charts / tag rows). `overscroll-behavior-y: contain`
  on modal content.

## Visibility & the `[hidden]` Attribute

The HTML `hidden` attribute relies on the user-agent default `[hidden] { display: none }` — without `!important`. Any more specific CSS rule overrides it. Two hard rules follow:

- **When the class sets `display`** (e.g. `.auth-view { display: flex }`),
  ALWAYS add `.foo[hidden] { display: none }` as an override — otherwise
  the element remains visible despite `hidden`. Other classes such as
  `.sync-badge`, `.range-custom`, `.range-stepper`, `.trend-active-row`
  already follow this pattern.
- **When the class does NOT set `display`** and the element is shown/hidden
  via `data-state` / `class.open`, the **element must not carry a `hidden`
  attribute** — otherwise the browser default `display: none` fires, and
  transform/opacity transitions are never visible. Visibility then belongs
  entirely in the state class.
- **Rule of thumb:** per element, use either `[hidden]` AND a matching CSS
  override, OR a state class — never mix both.

Background: both variants triggered a visible bug in v0.3.x each — the
auth force-change view permanently visible (`.auth-view` had `display:flex`
without a `[hidden]` override) and the user-management drawer panel
permanently hidden (`.drawer-panel` had no `display`; JS toggled only
`data-state`, and the `hidden` attribute caused the browser to apply
`display:none`).

## Event Wiring (CSP)

The backend sends `Content-Security-Policy: script-src 'self'` — **inline
scripts and inline handler attributes do not execute**. Hard rules:

- **Never** write `onclick="…"`, `onchange="…"`, `onsubmit="…"` etc. — not in
  `index.html` and not in JS template strings. The browser silently drops
  them under the CSP.
- Declare handlers with the data attributes dispatched by the delegation
  engine in `core.js`: `data-action` (click), `data-action-change`,
  `data-action-input`, `data-action-submit` (auto-`preventDefault`),
  `data-action-blur`, `data-action-keydown`. The value is a **global
  function name**; arguments go into `data-args` as a JSON array. Tokens:
  `"@event"` (DOM event), `"@el"` (declaring element), `"@value"`
  (`el.value`), `"@value#"` (`Number(el.value)`). `data-stop` stops
  propagation for actions nested inside clickable rows.
- Elements with `role="button"` + `data-action` get Enter/Space keyboard
  activation from the engine automatically — no separate `onkeydown`.
- Listeners attached from JS (`addEventListener`, `el.onclick = …`) remain
  fine; the CSP only blocks *markup* handlers.
- No inline `<script>` blocks in `index.html`. Early-boot code (theme,
  sidebar state) belongs in `theme-boot.js` (blocking, in `<head>`).

## Adaptive Layout (Tablet & Desktop)

Mobile-first remains doctrine. iPad and Mac are progressive enhancements
via two breakpoints — the breakpoint value lives literally in `@media`
(CSS limitation) and is documented in the `:root` comment.

- **Breakpoints:** `768px` (iPad portrait — sidebar appears), `1024px`
  (iPad landscape / Mac — only larger chart heights, **no** content-width
  changes). The iPhone path < 768 px remains unchanged.
- **Layout token:** `--app-sidebar-width` (268 px, sidebar width). There is
  intentionally **no** `--app-max-content` token — lists / tables / panels
  fill the content pane fully (see "Content Width" below).
- **App shell:** `<main class="app-shell">` wraps header, summary,
  panels, bottom bar **and** the drawer. On mobile `display: contents`
  (no visual effect). From 768 px it becomes `display: block` with
  `padding-left: var(--app-sidebar-width)`, which reserves space for the
  fixed sidebar.
- **Sidebar:** the drawer is `position: fixed; top: 0; left: 0;
  width: var(--app-sidebar-width); height: 100dvh` from 768 px, with a
  `min-height: 100vh` fallback for iPad Safari. Hamburger, drawer overlay,
  and the drawer-head close button are hidden — the "PocketLog" title in
  the drawer head stays visible as the sidebar brand. Sub-panel navigation
  (`drawerNav` / `drawerBack`) remains functional. Sub-panel state
  **persists** between open/close of the mobile drawer (the user lands in
  the last-opened sub-panel on the next hamburger tap, not at the top level).
- **Sidebar toggle (Apple Mail pattern):** A dedicated `.sidebar-toggle-btn`
  in the top-left of the header (tablet+ only). State lives as
  `html.sidebar-collapsed` and is restored from `localStorage` via an inline
  boot script in `<head>` before first paint (no flash). Two state-dependent
  icons: `arrows-out` when the sidebar is visible (click expands content),
  `arrows-in` when collapsed (click restores sidebar).
  `aria-pressed` mirrors the state.
- **Modals:** From 768 px modals switch from bottom sheet to centred card
  (`max-width: 560px`, `border-radius: var(--r-xl)` all around,
  `fadeScaleIn` keyframe). Mobile stays bottom sheet.
- **Bottom bar:** Stays floating, with a 16-px inset from both visual edges —
  left to the sidebar right edge, right to the viewport. In collapsed state
  to the viewport left. Mirrors iPhone behaviour.
- **Bottom bar clearance:** `var(--bottom-bar-clearance)` (66 px) is a layout
  constant reserved for all panels and scrollable content so nothing is obscured
  by the floating bottom bar. Apply as `padding-bottom` on scrollable containers.
- **Settings split view:** from 768 px a settings sub-panel (Allgemein,
  Kategorien, Tags, Import/Export, API-Schlüssel, Konto, Benutzer,
  Verwaltung, Info) opens in the content pane, as in the iPad Settings app.
  The sidebar keeps the settings list with the open entry marked.
  `_openSettingsDetail` (`core.js`) moves the panel node into
  `#settingsHost` and back, so ids, handlers and loaders stay the same.
  Closing paths: Esc, the sidebar back button, any main destination, and
  crossing the breakpoint (the panel returns to the drawer). Forms there
  cap at 640 px.
- **Phone drawer:** below 768 px the drawer is a full-screen menu at
  every level — main menu, Auswertungen, Einstellungen and every settings
  page share the whole width, so navigating inside it never changes its
  size and long names have room. It closes with the X in the drawer head
  (top level) or by picking a destination; sub-pages lead back there with
  their back button.
- **Settings rows (one component):** every settings panel uses the grouped
  `.drawer-nav` card.
  - Navigation rows end in a chevron.
  - Management rows (categories, tags) show how often the item was ever
    used (all bookings, no time window, so 0 means "never used"), then a
    chevron.
  - Actions are `.action-list` rows tinted `--accent-text` (`.is-action`)
    or `--red` (`.is-destructive`). A row that opens a dialog asking for
    more input ends in "…" ("Passwort ändern…"); one that only asks to
    confirm does not ("Abmelden").
  - Records (API keys, signed-in devices, users) are `.record-list` rows:
    name, caption lines in `--text3`, actions as text buttons — trailing
    for one, on their own line for several. No outlined buttons, no chips.
  - A group's explanation is a `.settings-footnote` below the group (iOS
    group footer), never inline-styled text above it.
  - Create rows come first, above the list they add to.
  - No full-width card buttons inside settings.
  - Split view (≥ 768 px): the pane has no back button of its own — the
    sidebar shows and switches the selection, Esc closes the pane.
  - Support diagnostics (device, display, environment) sit collapsed under
    "Diagnose".
- **JS guards:** `openDrawer()` / `closeDrawer()` are no-ops from 768 px.
  `body.style.overflow = 'hidden'` may still be set in modals
  (background lock is useful on desktop too). The source of truth for the
  breakpoint in JS is `window.matchMedia('(min-width: 768px)')` —
  must be updated alongside any CSS breakpoint change.
- **Hover actions:** mouse/trackpad-specific affordances appear **only**
  under `@media (hover: hover) and (pointer: fine)`. Touch devices never
  see them — swipe-to-delete remains the sole delete gesture on iPhone/iPad.
- **`:active` on list rows:** avoid for touch-relevant rows
  (`.transaction`, `.cat-view-row`). The browser triggers `:active`
  immediately on `touchstart`, causing rows to flash while scrolling.
  Visual feedback for keyboard activation goes through `.is-key-active`,
  set by `handleRowActivate()`.
- **Orientation:** the manifest no longer forces orientation. Landscape is
  permitted on iPad. Manifest changes take effect only after reinstalling the PWA.
- **Keyboard shortcuts:** `Cmd/Ctrl+N` (new transaction), `Cmd/Ctrl+F`
  (focus search), `←` / `→` (navigate months, only when no input is focused
  and no modal/drawer is open), `Esc` (close). On iPad Safari `Cmd+N` /
  `Cmd+F` only work in standalone PWA mode — the browser intercepts them
  otherwise.

### Content Width (Apple HIG Research)

> Verified via [HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout)
> and [HIG: Split Views](https://developer.apple.com/design/human-interface-guidelines/split-views),
> as well as Apple's own apps (Mail, Notes, Files) as reference implementation.

- **Apple HIG dictates no pixel cap for lists or tables.** The general
  layout guidance is "restrict the width of text for optimal readability"
  — deliberately without a concrete pixel figure. It instead recommends
  **adaptive layout** (Auto Layout, Size Classes) that grows with available space.
- **Split Views (sidebar + content):** HIG says "secondary pane takes
  ⅔ of the screen", **no** reading-width cap. Mail, Notes, and Files let
  list rows use the full width of the secondary pane.
- **The 66-characters-per-line rule is web typography** (Bringhurst etc.)
  and applies to flowing body text — list rows with icon + short description +
  amount are not body text.
- **In PocketLog:** lists, summary cards, header top, and bottom bar use
  the full content-pane width (viewport minus sidebar, or viewport in
  collapsed state, each minus the 16-px inset for the bottom bar). The
  header top is a 3-column grid (`chrome 1fr chrome`) so the month
  navigator stays visually centred regardless of pane width.
- **Card views are the one exception:** from 1024 px the goal, budget and
  recurring lists become a grid (`repeat(auto-fill, minmax(var(--card-min), 1fr))`).
  Full-width cards with 1500-px progress bars could not be compared side by
  side. Rows stay full-width.
- **Body-text caps** (modal body, empty states) remain useful — the HIG
  rationale "restrict text for readability" applies there. Currently
  PocketLog has only the centred modal (`max-width: 560px`).

## Colour & Theming

Reference: [HIG: Color](https://developer.apple.com/design/human-interface-guidelines/color).

- **CSS variables are mandatory.** No inline hex codes — every colour goes
  through `var(--…)` from `:root` / `html[data-dark='true']`.
- **Semantic rather than raw colours.** Code references meaning
  (`--accent` for expenses, `--green` for income), not the concrete shade.
- **Light/dark via the `data-dark` attribute.** The inline boot script in
  `<head>` reads the system preference and manual override from `localStorage`
  and sets `html[data-dark='true|false']` before first paint. All dark token
  overrides live in `html[data-dark='true'] { … }` — no
  `@media (prefers-color-scheme: dark)` in component rules. JS toggle via
  `saveTheme()` in `app.js`.
- **Colour palette** (based on [html-effectiveness](https://thariqs.github.io/html-effectiveness/)
  by Thariq Shihipar):

  | Variable | Light | Dark | Meaning |
  |---|---|---|---|
  | `--bg-grouped` | `#F2F2F7` | `#0f0e0c` | Page canvas (flat, Apple grouped style) |
  | `--bg-canvas` | `#FFFFFF` | `#221e19` | Card/surface colour (sits lighter on `--bg-grouped`) |
  | `--accent` | `#D97757` (clay) | `#E8926E` | Expenses, primary action |
  | `--green` | `#788C5D` (olive) | `#9AB07A` | Income, success |
  | `--accent-text` / `--green-text` | `#A85232` / `#5E7046` | = `--accent` / `--green` | The same hues as **text** (amounts, links, action rows): ≥ 4.5 : 1 on both backgrounds. `--accent` / `--green` stay the fills (bars, lines, icons, buttons). |
  | `--red` | `#C0392B` | `#F56A74` | Destructive actions and their text |
  | `--red-fill` | `#C0392B` | unchanged | Red behind white text (swipe-to-delete) |
  | `--text` | `#141413` (slate) | `#F0EEE6` | Primary text |
  | `--text2` | `#3D3D3A` | `#B0ADA6` | Secondary text |
  | `--text3` | `#6B6A64` | `#87867F` | Tertiary text, hints |
  | `--accent-fill` / `--green-fill` | = `-text` variants | = `--accent` / `--green` | Flat fill behind a text label (primary button, active type toggle, selected month) |
  | `--on-fill` | `#FFFFFF` | `#141413` | Label on those fills: ≥ 4.5 : 1 in both themes |
  | `--segment-active` | = `--bg-canvas` | canvas + 20 % text | Selected segment of a segmented control |

- **Contrast:** minimum WCAG AA — `4.5 : 1` for body text, `3 : 1` for
  large text (≥ 18 pt regular or ≥ 14 pt bold) and for graphical elements.
  Check every new colour combination in both light *and* dark mode.
- **Per-category colour (`--cat-color`):** Category-linked cards (goals,
  recurring rules) receive `style="--cat-color: <hex>"` as an inline custom
  property set from the category's stored colour. Child elements (icon
  background, progress fill, amount badge) inherit this value. Never hardcode
  a category colour in CSS — always reference `var(--cat-color)`.
- **Colour is never the only signal.** Income/expenses additionally carry
  a `+` or `−` (U+2212). Error states carry text, not just a red border.
  Row-end amounts (ledger, category view, recurring cards, report booking
  lists, balance) go through `fmtSignedCurrency(n, 'in' | 'out')`
  (`core.js`; net values via `_netDirection(net)`). Only amounts whose label
  already names the direction (summary cards "Expenses"/"Income", "Top
  expenses" sections, the breakdown with its in/out toggle) stay unsigned
  via `fmtCurrency`, which also renders negatives with U+2212.
- **A booking row is never blank.** Its title falls back description →
  source recurring rule name → category name (`_txTitle` in `utils.js`); the
  category name shows as the caption line unless it already is the title.
- **No hard black/white backgrounds.** Page canvas always `--bg-grouped`,
  cards/surfaces `--bg-canvas`, text `--text` — so light/dark look consistent.
- **Use accent colour sparingly:** at most one primary action per screen
  in `--accent` fill; all further actions as outline or plain.
- **Second action in the same view:** `.submit-btn.is-secondary` (outline, label
  in `--accent-text`), e.g. "Nächste Buchung überspringen" above "Speichern".
  Destructive actions use `.btn-destructive` (outline in `--red`).

## Typography

- **Typefaces:** **DM Serif Display** (amounts, large headings)
  and **DM Sans** (everything else). **Never** Inter, Roboto, Helvetica,
  Arial, or system font stacks.
- **Scale (rem-based, 1 rem = 16 px). Source of truth: the CSS custom
  properties in `frontend/styles.css` `:root`:**

  | Token      | CSS variable      | Usage                                | Size |
  |---|---|---|---|
  | `display`  | `--fs-display`    | Balance display                      | `2.25rem` (36 px), DM Serif Display |
  | `title`    | `--fs-title`      | View and modal title                 | `1.5rem` (24 px), DM Serif Display |
  | `title-sm` | `--fs-title-sm`   | Compact title, stat number (DM Sans 600) | `1.25rem` (20 px) |
  | `headline` | `--fs-headline`   | Card heading                         | `1.125rem` (18 px), DM Sans 600 |
  | `body`     | `--fs-body`       | Body text, form inputs               | `1rem` (16 px), DM Sans 400 |
  | `callout`  | `--fs-callout`    | Secondary buttons, labels            | `0.9375rem` (15 px), DM Sans 500 |
  | `footnote` | `--fs-footnote`   | Secondary body, small headings       | `0.875rem` (14 px), DM Sans 400 |
  | `caption`  | `--fs-caption`    | Metadata, hints                      | `0.8125rem` (13 px), DM Sans 400 |
  | `micro`    | `--fs-micro`      | Tag pills, smallest markers          | `0.75rem` (12 px), DM Sans 500 |
  | `icon-sm`  | `--fs-icon-sm`    | List glyph (cat-icon)                | `1.0625rem` (17 px) |
  | `icon-md`  | `--fs-icon-md`    | Section glyph (cat-view-icon, fab.search-exit) | `1.375rem` (22 px) |
  | `icon-lg`  | `--fs-icon-lg`    | FAB plus                             | `1.625rem` (26 px) |
  | `icon-xl`  | `--fs-icon-xl`    | Empty-state hero                     | `3.25rem` (52 px) |

- **Button tokens** (`frontend/styles.css` `:root`):

  | Variable            | Usage                                                  | Value     |
  |---|---|---|
  | `--btn-chrome-size` | Hamburger, modal back, drawer close, sync, colour swatch| `44px`    |
  | `--btn-fab-size`    | FAB, search bar height                                 | `50px`    |
  | `--btn-icon-size`   | Glyph in chrome buttons (`‹ ✕ ⌕ …`)                    | `1.25rem` |
  | `--nav-icon-size`   | Icon container in drawer navigation rows               | `30px`    |
  | `--settings-pane-max` | Settings detail width in the split view (≥ 768 px)   | `640px`   |
  | `--card-min`        | Narrowest card in the wide-screen card grid (≥ 1024 px) | `320px`   |

- **Adjusting a single instance:** override the token call in the CSS block
  of the relevant class, e.g. `font-size: 1rem` locally instead of
  `var(--fs-callout)`. Global change: update only the value of the CSS
  variable in `:root`, and it applies everywhere.

- **Further central tokens** (`frontend/styles.css` `:root`):

  | Area           | Variable                       | Value / Usage |
  |---|---|---|
  | Z-layer        | `--z-toolbar`                  | `100` (sticky header) |
  |                | `--z-floating`                 | `200` (bottom bar) |
  |                | `--z-drawer-backdrop`          | `400` (drawer dimmer) |
  |                | `--z-drawer`                   | `401` (drawer panel) |
  |                | `--z-modal`                    | `500` (sheet/modal) |
  |                | `--z-picker`                   | `600` (tag picker, sits above open modals) |
  |                | `--z-toast`                    | `800` (toast / system) |
  | Animation      | `--dur-fast`                   | `0.15s` (tap feedback) |
  |                | `--dur-base`                   | `0.2s` (default) |
  |                | `--dur-medium`                 | `0.25s` (chrome buttons) |
  |                | `--dur-slow`                   | `0.3s` (panel / overlay) |
  |                | `--dur-progress`               | `0.7s` (goal/category bar width fill) |
  |                | `--dur-pulse`                  | `1.2s` (sync-dot syncing animation) |
  | Easing         | `--ease-spring`                | `cubic-bezier(0.32, 0.72, 0, 1)` — default transitions |
  |                | `--ease-bounce`                | `cubic-bezier(0.34, 1.56, 0.64, 1)` — FAB + buttons |
  |                | `--ease-soft`                  | `cubic-bezier(0.4, 0, 0.2, 1)` — fades + overlays |
  | Focus          | `--focus-ring`                 | `0 0 0 2px var(--bg-canvas), 0 0 0 4px var(--accent)` (gap + solid ring, ≥ 3 : 1) |
  |                | `--focus-ring-inset`           | `inset 0 0 0 2px var(--accent)` — rows that fill a clipped card edge to edge |
  | Border         | `--border-hairline`            | `0.5px solid var(--hairline-soft)` |
  |                | `--border-hairline-strong`     | `0.5px solid var(--hairline)` |

- **Line height:** `1.25` for DM Serif Display, `1.4` for DM Sans body.
- **Letter spacing:** leave at default; do not artificially widen.
- **Amounts — one rule:** a standalone amount at the end of a list row
  (ledger, category view, recurring cards, report booking rows) is DM Serif Display at
  `--fs-headline` (shared selector with `.t-amount` in `styles.css`). Amounts
  inside a sentence ("2.376,64 € von 3.000,00 €") or a table cell stay DM Sans.
  Report bar rows (`.cat-amount`, Aufteilung/Übersicht) stay at `--fs-body`:
  the bar carries the comparison, the number is secondary. A budget over its
  limit shows its amount in `--red` — a status, always with the over-limit
  label and bar, the one exception to "red = destructive".
  Expense colour is always `--accent-text`, income `--green-text` (the text
  variants of `--accent` / `--green`); `--red` is for destructive actions
  only.
- **Summary cards (one layout):** the ledger's Ausgaben/Einnahmen cards and
  the report KPI cards share `.summary-card`: label (`--fs-micro`, `--text3`)
  on top, amount below. Report KPIs sit in a wrapping flex row (equal widths
  while they fit; the last card takes a full second line when an amount
  would not fit). No side-by-side label/amount and no shrinking type.
  **Order everywhere:** Ausgaben → Einnahmen → Bilanz (then any extra stat
  such as the detail's average) — spending is what a household ledger is
  about. Four cards sit in a 2 × 2 grid on phones (`.report-kpis.is-quad`),
  in one row from 768 px.
- **DM Serif Display is weight 400 only.** Every heading in it sets
  `font-weight: 400`; otherwise the browser smears a fake bold. Its `+` and
  `−` are hairlines, so `--font-display` takes both signs from DM Sans.
- **Amounts in a column:** neither family has tabular figures, so
  `font-variant-numeric: tabular-nums` does nothing here. Use the font stacks
  with derived equal-width digits instead: `--font-amount` for row-end amounts
  (DM Serif Display), `--font-table` for table cells and counts (DM Sans, weight
  400). Standalone amounts (KPI cards, donut centre) keep `--font-display`.
- **Form controls** inherit the font through one global rule (`button, input,
  select, textarea`), so none falls back to the browser's face.
- **Chart axes:** `fmtAxisCurrency`, which drops the decimals when every tick is
  a whole amount.
- **Dynamic type (web equivalent):** no fixed `px` values for text — use `rem`
  or `em` so system zoom and browser font-size settings work correctly.
- **No ALL-CAPS labels.** When emphasis is needed: weight or colour.

## Materials (Blur, Vibrancy, Glass)

Reference: [HIG: Materials](https://developer.apple.com/design/human-interface-guidelines/materials).

PocketLog is **Apple Inset-Grouped**: a flat grey canvas (`--bg-grouped`) with
white cards (`--bg-canvas`). Blur is reserved for chrome that content scrolls
under and for the scrims behind overlays:

| Elements | Token |
|----------|-------|
| `.header` (sticky) | `--glass-header` + `--blur-regular` |
| `.search-wrap`, `.fab`, selection bar (bottom bar) | `--glass-thin` + `--blur-regular`, `--shadow-floating-strip` |
| `.toast` | `--glass-chrome` + `--blur-thick` |
| `.drawer-overlay`, `.modal-overlay` (scrims) | `--overlay-bg`, `--blur-overlay` / `--blur-dim` |

- **Panels are opaque:** modal, drawer, their sticky heads and the month picker
  are `--bg-grouped`, nav cards `--bg-canvas`. A translucent panel over the dark
  scrim turned a dirty grey.
- **Shadows:** `--shadow-floating` / `--shadow-elevated` for overlays,
  `--shadow-floating-strip` for the bottom bar, `--shadow-thumb` for a part that
  moves on a track (selected segment, switch). Cards and buttons have none.
- **When NOT to use:**
  - Simple list rows (transactions, reports), form inputs, settings rows — always `--bg-canvas` or `--bg-grouped`, no `backdrop-filter`.
  - New elements get **no** glass by default — only the chrome listed above.
- **Tokens and fallback:** `--glass-thin`, `--glass-header`, `--glass-chrome`.
  Maintain both blocks in `styles.css`, `@supports not (backdrop-filter:
  blur(1px))` and `@media (prefers-reduced-transparency: reduce)`, which set
  them to (nearly) opaque values.
- **Performance:** `backdrop-filter` only on static surfaces — never on scrolling lists or animated elements with many DOM neighbours.
- **Reduced transparency:** `@media (prefers-reduced-transparency: reduce)` → reset all glass tokens to opaque surfaces (already in the fallback block).

## App Icons

Reference: [HIG: App Icons](https://developer.apple.com/design/human-interface-guidelines/app-icons).

- **Location:** `frontend/icons/` — referenced in the manifest and via
  `apple-touch-icon`.
- **Required variants:**
  - `icon-192.png` (PWA, Android)
  - `icon-512.png` (PWA, splash screen)
  - `icon-maskable-512.png` (Android adaptive icon, safe zone ~ 80 %)
  - `apple-touch-icon.png` (180 × 180, iOS home screen, no transparency)
- **Design rules:**
  - **Simple:** one central shape, no fine details. Recognisable from a distance.
  - **Full-bleed:** background covers the entire square. iOS crops to squircle itself.
  - **No transparency** in `apple-touch-icon` (iOS fills transparent areas with black).
  - **No text** in the icon — unless it is an essential logo element.
  - **No photos**, no screenshots, no UI elements in the icon.
  - **Colour palette** matches the app: `--bg-canvas` surface, `--accent` as accent. Max. 3 colours.
  - **Safe zone for maskable:** central 80 % — the logo must not extend beyond this area.
- **Dark / Tinted (iOS 18+):** optionally provide a separate dark variant;
  otherwise the standard icon must also work on a dark home screen (sufficiently
  dark or neutral background).
- **Build hygiene:** PNG, sRGB, no alpha in the Apple touch icon.
  Keep the source as SVG in the repo; export PNGs from SVG.

## Icons in the UI

Reference: [HIG: Icons](https://developer.apple.com/design/human-interface-guidelines/icons).

Two icon systems, strictly separated:

- **Category icons (Phosphor Regular SVG sprite):**
  - Sprites in `frontend/icons/categories/sprite.svg` as `<symbol id="cat-…">`.
  - New icons from `github.com/phosphor-icons/core/assets/regular/` — **never**
    mix other icon sets (breaks the consistent stroke character, stroke width 1.75 px).
  - ID is stored in `categories.icon` (`VARCHAR(64)`); injected into the DOM
    on boot via `loadCategoryIconSprite()`.
  - New glyph → `<symbol>` in the sprite + entry in `CAT_ICON_GROUPS` in `app.js`.
- **UI chrome glyphs (inline SVG sprite in `index.html`):**
  - `<use href="#icon-menu|chevron-left|chevron-right|close|search|plus">`.
  - 24×24 viewport, `stroke="currentColor"` — icons inherit text colour.
  - New chrome glyph → as `<symbol id="icon-…">` in the sprite block in `index.html`.
- **A category looks the same everywhere:** tinted tile (`--cat-color` at
  13 %, glyph in `--cat-color`, `--text` in dark mode) in the ledger, the
  category view, choosers and the settings list (`.drawer-nav-icon-wrap.cat-tile`).
  A coloured tile always means "category".
- **Drawer navigation icons:** one glyph per destination (no duplicates), plain
  in `--text2` without a tile; the active entry takes `--accent-text`. The label
  is also the view's large title. The two ledger views are named
  "Buchungsübersicht" / "Kategorienübersicht" so they never collide with the "Kategorien" / "Tags" entries
  one level down in Settings.
- **Semantics:** icon without label only when universally understood (plus = new, bin = delete).
- **Accessibility:** `aria-label` with purpose, not appearance.
- **Stroke style:** outline only — no mixing.

## Toolbars / Tab Bar / Navigation Bar

Reference: [HIG: Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars).

PocketLog has **one top bar** (app title + secondary action) and **one
bottom bar** (primary actions). A single-page PWA needs nothing more.

- **Top bar:**
  - Title centred or left — apply consistently.
  - Maximum 1 secondary action on the right (e.g. settings). More go into
    an overflow menu ("…").
  - Height: `56px` + safe-area top.
  - Background: opaque `--bg-canvas` or Liquid Glass (see above) — not
    transparent without a material.
- **Bottom bar (tab bar):**
  - Maximum 5 tabs / actions, each with icon **and** label. Icon alone
    only for the central primary action ("+").
  - Active tab visually distinct (colour + indicator), not colour alone.
  - Fixed with `position: fixed; bottom: 0`; content below needs
    `padding-bottom` so nothing is obscured.
- **Order:**
  - Top bar: left navigation/back, centre title, right action.
  - Bottom bar: most frequent action in the centre, navigation tabs outside.
- **Action density:** primary action (e.g. "Add transaction") never hidden
  in a menu. Infrequent actions (export, settings) may go in a "…" menu.
- **Consistency:** same toolbar style on all screens — position, height,
  material identical.
- **View scaffold (every main view):**
  - **Large title** below the top bar: `#viewTitle` (`.view-title`, DM Serif
    Display, `--fs-title`), set by `showPanel()` from `PANELS[id].titleKey`
    (`core.js`). Reports render the same look in their own `.report-head`.
  - **One create action, always the FAB** at the same bottom-right spot. Its
    target and `aria-label` come from `PANELS[id].fab` (default: new
    booking); `syncFab()` derives icon/label/target from state — never patch
    the FAB per mode. No full-width "Create …" buttons inside views.
  - The search field appears only where it filters (ledger, categories);
    elsewhere the bottom bar shrinks to the FAB alone. Scope bottom-bar rules
    with `.bottom-bar …` — editors reuse `.search-wrap` for their choosers.
  - A **text action beside the title** (`.text-btn` in `.view-head`, e.g.
    "Select" on the ledger) is for a mode or filter of the list below, never
    for creating. A gesture is never the only way in: multi-select opens with
    a long press *and* with that button.
  - A list row's tap runs the row's primary action (usually open/drill-in;
    the category view is a quick-entry launcher, so its row books into the
    category). A trailing button is a distinct secondary action with a glyph
    that names it (category view and budget cards: receipt = "show
    bookings"). Never use a ⋮
    glyph for anything but a menu.
- **Pickers:** every `<select>` styled with `appearance: none` gets a trailing
  `chevron-down` (`.select-wrap` + `.select-chevron`), the same glyph as the month and
  range pickers, so it never reads as a static card.
- **Month-scoped views** (`PANELS[id].monthScoped`): Buchungsübersicht,
  Kategorienübersicht and Budgets show the header month switcher, re-render
  on a month change, and are the only views where ←/→ change the month.
  A budget's period (month, quarter or year) follows the viewed month, so
  past periods are one step back. What needs attention comes first: budgets
  over their limit, then those from 80 % while their period still runs, the
  rest by name. The warning is worded ("only … left"), not colour alone.
- **Report range control:** six reports share the Monat/Quartal/Jahr/Eigen
  control plus stepper. Trend is the deliberate exception, with a Von/Bis year
  pair: it compares several years month by month, which a single-period
  control cannot express.
- **Report drill-downs:** a category or tag row in a report (Übersicht,
  Aufteilung, Prognose) or a month in the Trend opens the **Detailanalyse**
  for that entity over the period. It shows a back link to the origin
  report above the title (`#reportBack`, only after a drill-down) — like
  the back button above an iOS large title, so the title moving down by
  that row is accepted. The ledger
  search with its bulk actions is the detail's closing link
  ("In der Buchungsübersicht zeigen"), not the first stop. Trend and
  Detailanalyse share one category/tag picker (`_entityPickerMarkup`).
- **Content scrolls under the bar.** Do not hide/show the bar on scroll
  — it disorients more than it saves space.

## Forms: Field Errors, Unsaved Changes & Failed Writes

- **Invalid input is reported at the field:** label → input → message
  (`.field-error`), all invalid fields at once, focus on the first, its
  message scrolled into view, cleared once the field is corrected. Use
  `showFieldErrors(overlayId, [[fieldId, message], …])` from `core.js`; it
  creates the message element and the ARIA links. For a category chooser pass
  the id of its search input (on touch it is not focused: the keyboard would
  cover the chips). A known server answer about one field (duplicate
  name, category taken) goes there too; toasts are for everything else.
- **No guessed category where it is saved unseen:** a new booking (FAB), a new
  rule and the bulk change open without a chosen category; the most used ones
  are one tap away. Booking from the category view brings its category along.
  Goals and budgets keep a suggestion (`CAT_CHOOSERS[ctx].preselect`).
- **Rules are shown before they are broken:** a new password names its
  requirements under the field (`.form-hint`, `pwd.rules`).
- **A delete question names the record** — for a booking title, amount and
  date (`confirmDeleteTx`).
- **A dialog holding something shown only once** (a new API key) closes by its
  buttons alone, not by the backdrop or Esc.
- **Closing an edited form asks first.** The ✕, the backdrop and Esc all run
  the editor's one close function, which asks "Discard your changes?" when
  the form differs from how it opened. Untouched (or restored) forms close
  without a question. Applies to every form in a modal: booking, goal,
  budget, recurring rule, category, tag, password, user and API key. Pattern
  and code shape: `guardForm` in `core.js` (`openModalShell` calls it).
  Callers that close after persisting pass `force: true`.
- **An amount that may be zero is optional.** The placeholder reads 0,00, so
  leaving the field empty means zero ("already saved" of a savings goal,
  "target remaining" of a debt). Only the amount that defines the record is
  required.
- **A refused write says what failed and what helps** — "Goal could not be
  saved. Try again later." Always through `toastWriteError(e, key)`; never
  append `e.message`. Known causes keep their own message, at the field. Every editor names its own object: no "booking could
  not be saved" for a goal.
- **A write queued offline is confirmed** by `_handleQueuedWrite`: the change
  shows in the list, a toast says it is saved offline, the sync dot turns
  grey.
- **Waiting writes are sent without asking** when the app opens or comes back
  to the foreground. A sync nobody asked for stays quiet about a missing
  connection: only the dot moves, no toast. Its outcome is always told
  (`toastSyncResult`): how many changes were synced, how many the server
  refused. "Change", not "transaction" — goals, budgets and rules wait too.

## Search Fields

Reference: [HIG: Search Fields](https://developer.apple.com/design/human-interface-guidelines/search-fields).

PocketLog has a search field in the bottom bar (`#searchInput`, left of the
FAB). Rules:

- **Placement:** deliberately at the bottom in the bottom bar, deviating
  from Apple's standard recommendation "top under the navigation bar".
  Rationale: thumb reach on large smartphones, spatial proximity to the
  primary action (FAB in the same floating strip), and consistent with the
  trend of Safari 15+ (URL bar at the bottom). In active search focus
  (`body.searching`), month nav and summary cards are hidden so the results
  list gets maximum space.
- **Markup:** `<input type="search">` so iOS Safari automatically renders
  the magnifier, clear button, and the correct keyboard.
- **Placeholder:** sentence case, descriptive and specific —
  use the i18n key for "Search transactions", not a vague "Search…".
- **Behaviour:** live filter from the first character, `debounce` 150 ms.
  No submit required, no explicit search button.
- **Cancel / Clear:** exactly one ✕. While a search or drill-down is
  active, the FAB turns into the ✕ that clears the field and leaves the
  search (`syncFab`). The native `type="search"` clear button is hidden in
  the bottom bar (`.bottom-bar .search-input::-webkit-search-cancel-button`),
  because it duplicated that ✕ in system blue. Choosers inside modals keep
  their native clear.
- **Amounts count as text:** "50" finds every 50,xx, "12,5" every 12,5x
  (`_amountMatcher`).
- **The head above the results** (`.search-head`) states how many bookings the
  list holds and what they add up to. A drill-down also names the period it
  covers and offers "All months"; it always covers the period of the number it
  was opened from (`openDrillDown`, `appState.nav.searchScope`).
- **Scope / Filter:** when a category filter is needed, render it as a chip
  row **below** the field; no dropdowns inside the field itself.
- **Recent searches / suggestions:** optional as a list below the field,
  with a trash icon to delete individual entries. Store locally in
  `localStorage`, not in the backend (privacy).
- **Empty state:** when the search finds nothing, a clear message with a
  suggestion — use the i18n key for "No transactions match 'xyz'. Try a
  different spelling."
- **Accessibility:** `<label>` (visually hidden) with `for=` plus
  `aria-label` if there is no visible label. `role="search"` on the
  surrounding `<form>`.
- **Keyboard:** `enterkeyhint="search"`, `inputmode="search"`,
  `autocapitalize="off"`, `autocorrect="off"`, `spellcheck="false"`.

## Accessibility

Reference: [HIG: Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility).

Required — no exceptions "because PWA":

- **Semantic HTML first.** `<button>` instead of `<div data-action>`,
  `<nav>`, `<main>`, `<section>`, `<h1…h3>` in correct hierarchy.
- **Icon-only buttons:** `aria-label` with purpose, not appearance.
- **Live regions:** `aria-live="polite"` for sync status,
  loading indicator, toast messages. Nothing important conveyed visually only.
- **Focus:** visible focus ring on all interactive elements
  (`:focus-visible`). Never `outline: none` without a replacement.
- **Keyboard operability:** tab order follows reading order, all
  actions reachable by keyboard, modals trap focus and restore it on close.
  What is moved off screen (drawer panels, collapsed sidebar) is `inert` —
  opacity and transform alone leave it in the tab order. Panels change state
  only through `_setPanelState` (`core.js`).
- **Dynamic type / zoom:** layout must not break up to `200 %` browser zoom.
  No fixed `px` heights that clip text.
- **Contrast:** `4.5 : 1` text, `3 : 1` graphics — in both light *and*
  dark mode.
- **Touch targets:** at least `44 × 44 px` — full stop.
- **Motion:** `@media (prefers-reduced-motion: reduce)` →
  transitions to `0.01ms`, no animations, no parallax.
- **Transparency:** `@media (prefers-reduced-transparency: reduce)` →
  replace material with opaque surface.
- **Colour never the only signal:** sign, icon, text supplement it. The
  header sync dot carries a glyph per state (✓ synced, ⟳ syncing,
  cloud-slash offline on grey, ! failed; CSS masks on `.sync-dot` — a mask
  cannot reference the inline sprite, so these four stay data URIs).
  The pending-writes badge beside it is the dot's height and wears the
  dot's state colour (accent saving/syncing, grey offline, red failed), so
  the pair never shows two statuses. ✓ means "everything is on the server":
  without a connection, or while writes wait, the dot is offline; digits white in light mode on the
  darker text variants, dark in dark mode — the same rule as the glyph.
- **Charts with both directions:** expenses are solid, income is dashed
  (`borderDash`); in bar charts expenses are filled, income outlined.
  Checked with the dataviz palette validator, `--accent` and `--green` are
  nearly identical for protan readers (ΔE 0.7, target ≥ 8), so hue alone
  never carries which line is which. Dashes mean "income" only — a helper
  line such as the trend's smoothing is a translucent solid line.
- **Screen-reader text:** no directional references (no "button top right"),
  no "image of…", no "click here".
- **Images / charts:** charts have a text summary below them
  (total income, total expenses) that screen readers can read aloud.
- **Language:** `<html lang="de">` set correctly.

## Writing Style & Copy (Apple Style Guide)

Quick rules:
- **Sentence case:** buttons, titles, labels lowercased except proper nouns.
- **Verb-first** for action buttons: use i18n keys for "Save", "Delete" — not "OK".
- **Direct and active:** use the i18n key for "Amount invalid." — not "Invalid input."
- **No "Please" / no "Sorry"** — phrase directly.
- **Amounts** via `fmtCurrency(n)` — locale and currency come from user settings (`I18N.getLocale()` / `I18N.getCurrency()`), never hardcoded. Dates internally ISO 8601, displayed only via `fmtDate(value, style)` (`core.js`) in one of two styles: `'day'` for list day headers ("Samstag, 10. Oktober", year only when not the current one) and `'medium'` everywhere else ("10. Okt. 2026"). No ad-hoc `toLocaleDateString` / `split('-')` formatting.
- Destructive actions always paired with a "Cancel" option; dialog openers end with `…`.
- **No hardcoded inline text strings:** static text gets `data-i18n` / `data-i18n-attr`, dynamic text goes through `tr('key')`. New strings go into **both** catalogs (`i18n/de.json`, `i18n/en.json`) with matching keys.
