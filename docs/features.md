# Features

- **Transactions** — income & expenses with date, amount, category, and tags
- **Categories** — freely definable (name, icon, color); a default set is created on
  first use
- **Tags** — free-form labels per transaction; rename or delete centrally
- **Goals** — savings targets and debt tracker in one: link a goal to a category and
  PocketLog calculates your progress automatically from that category's transactions.
  For savings you choose what counts: the category's income (money moved in) or its
  expenses (a transfer to the savings account booked as an expense).
  Goals are tracked separately and do not affect your balance
- **Budgets** — per-category spending caps: set a limit per category over a monthly,
  quarterly, or yearly period and PocketLog shows how much of it you've used in the
  current period. Budgets over their limit and those above 80 % move to the top; each
  card links to the bookings behind it. Calculated automatically
  from that category's expenses; budgets do not affect your balance, and a category
  can have both a goal and a budget
- **Recurring transactions** — define rules for transactions that repeat (rent,
  subscriptions, salaries) and PocketLog books them automatically at the next due
  date. Frequencies daily / weekly / monthly / quarterly / yearly with a configurable
  interval, anchored to a weekday or day of the month.
  Optional end date or maximum number of occurrences; individual upcoming
  occurrences can be skipped. Rules can be paused and resumed at any time, and
  tags can be assigned to a rule so every auto-booked transaction inherits them.
  A small icon marks auto-booked transactions in the list; a notification reports
  how many were added since the last visit
- **Reports & Charts** — monthly/yearly overview, category and tag reports, trend view,
  a detail analysis of one category or tag over any period, and a forecast that adds
  what the past twelve months usually brought on the remaining days
- **Bulk actions** — select multiple transactions at once to reassign a category, add or
  remove tags, or delete them in one step
- **Search** — full-text, amount, category, and tag filtering in the transaction list,
  with the number of hits and their total
- **CSV Import / Export** — UTF-8 or CP1252, max. 5 MB; export all transactions as
  semicolon-delimited CSV. Import is also available over the API for automated
  workflows (see [API Access](api.md)), with duplicate rows skipped on
  re-import so overlapping bank exports don't double-book
- **API access** — per-user **API keys** (bearer tokens) with scoped permissions
  (read, import, write) for programmatic access; lets external tools drive the
  CSV import — or full read/write sync — without a browser session
  (see [API Access](api.md))
- **Offline capability** — app works without a connection; changes sync automatically
  when back online
- **Themes** — Light, Dark, System (saved in settings)
- **Language & Currency** — German/English with regional variants (de-DE, de-AT,
  de-CH, en-GB, en-US) control both translation *and* date/number formatting;
  display currency (EUR, USD, GBP, CHF, JPY) freely selectable. Configurable per
  user; instance default via `DEFAULT_LOCALE` / `DEFAULT_CURRENCY` (see
  [Configuration](configuration.md))
- **Multi-user** — each identity has its own data; admin creates additional users
- **Built-in login** — username/password with admin role, setup flow, and
  brute-force protection

## Screenshots

<p align="center">
  <img src="screenshots/ledger.png" alt="Transaction ledger" width="32%">
  <img src="screenshots/reports.png" alt="Category analysis report" width="32%">
  <img src="screenshots/budgets.png" alt="Per-category budgets" width="32%">
  <img src="screenshots/categories.png" alt="Category management" width="32%">
  <img src="screenshots/recurring.png" alt="Recurring rules" width="32%">
  <img src="screenshots/goals.png" alt="Savings goals" width="32%">
</p>

<p align="center">
  <img src="screenshots/desktop.png" alt="PocketLog on desktop, dark theme" width="96%">
</p>
