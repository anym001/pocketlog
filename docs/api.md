# API Access

Beyond the browser, PocketLog exposes its API for programmatic access via
**API keys** (bearer tokens). The primary use case is **automated CSV import** —
for example a bridge tool that converts your bank's export and uploads it on a
schedule — without needing an interactive browser session.

## Creating a key

Open _Settings → API keys_, enter a name, choose a scope, and create the key.
The key (format `plk_…`) is **shown only once** — copy it right away; PocketLog
stores only its hash and cannot recover the original. You can revoke a key at any
time from the same screen.

Each key carries a single scope, in a hierarchy where the higher tier includes
the lower ones:

| Scope | Grants |
|---|---|
| `read` | all read endpoints (transactions, categories, tags, CSV export, JSON backup export) |
| `import` | CSV import only (`POST /api/import/csv`) |
| `write` | full data access — every create / update / delete plus `import` and `read` |

`write` is the top data tier; there is intentionally no `admin` API scope.
**User management, the bulk-delete endpoints, and API-key management stay
session-only** — they are never reachable with a bearer token, so a leaked key
can never take over the instance or wipe all data. Keys are bound to the user
who created them and respect the same per-user data isolation as the web UI.

## Importing a CSV via the API

Send the file as multipart form data with the key in the `Authorization` header:

```bash
curl -X POST https://pocketlog.example.com/api/import/csv \
  -H "Authorization: Bearer plk_your_key_here" \
  -F "file=@transactions.csv"
```

Response:

```json
{ "imported": 12, "skipped": 0, "deduped": 0, "errors": [] }
```

The CSV uses a header row with the columns `date`, `amount`, `type`,
`description`, `category`, and `tags`; the delimiter (`;`, `,`, tab, or `|`) is
auto-detected. A ready-made example is available under _Settings → CSV import_.

**Deduplication:** every imported row gets a fingerprint derived from its date,
amount, description, and type. Re-importing an overlapping export skips rows that
are already present instead of booking them twice — those are counted under
`deduped`:

```json
{ "imported": 0, "skipped": 0, "deduped": 12, "errors": [] }
```

Unlike browser requests, bearer-token calls do **not** require the CSRF header
(a browser never sends the token automatically, so CSRF does not apply). All
other security — per-user isolation, the 5 MB / row limits, and formula-injection
guards — applies identically.
