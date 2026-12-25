# Configuration

All settings are environment variables. With the default SQLite database, none is
required.

| Variable | Default | Description |
|---|---|---|
| `PUID` | `1000` | Host user ID that owns files under `/config` (Unraid: `99`) |
| `PGID` | `1000` | Host group ID for `/config` (Unraid: `100`) |
| `SQLITE_PATH` | `/config/db/pocketlog.db` | Path to the SQLite file (only without `DB_*`) |
| `DB_HOST` | `mariadb` | **MariaDB option only:** hostname or IP. Setting any `DB_*` variable switches from SQLite to MariaDB. |
| `DB_PORT` | `3306` | MariaDB option only: port |
| `DB_NAME` | `pocketlog` | MariaDB option only: database name |
| `DB_USER` | `pocketlog` | MariaDB option only: database user |
| `DB_PASSWORD` | – | MariaDB option only: password (required once MariaDB is active) |
| `DATABASE_URL` | – | Advanced: full database connection URL; overrides `DB_*`/SQLite (e.g. for SSL, socket, custom driver) |
| `TZ` | `UTC` | Container timezone |
| `LOG_LEVEL` | `INFO` | Log level (`DEBUG`, `INFO`, `WARNING`, `ERROR`). Audit events (logins, lockouts, admin actions) are at `INFO`/`WARNING`. |
| `LOG_FORMAT` | `text` | Log format: `text` (human-readable line) or `json` (one structured JSON object per line, for aggregators like Loki/ELK). Applies to both `docker logs` and `LOG_FILE`. |
| `LOG_FILE` | – | Writes logs **in addition** to `docker logs` into this file (rotating). Recommended: `/config/logs/audit.log` with a mounted `/config` directory, to retain logs across container updates (see [Logging & Audit Trail](operations.md#logging--audit-trail)). |
| `LOG_FILE_MAX_BYTES` | `10485760` | Log file rotation size in bytes (default 10 MB). |
| `LOG_FILE_BACKUPS` | `5` | Number of rotated log files to retain. |
| `DEFAULT_LOCALE` | `de-DE` | Starting locale for new accounts (BCP-47: `de-DE`, `de-AT`, `de-CH`, `en-GB`, `en-US`). Each user can override it. |
| `DEFAULT_CURRENCY` | `EUR` | Starting currency for new accounts (ISO 4217: `EUR`, `USD`, `GBP`, `CHF`, `JPY`). Display only, overridable per user. |
| `SESSION_COOKIE_SECURE` | `auto` | Controls the `Secure` flag on session cookies. `auto` (default): set when the browser-facing transport is HTTPS, detected via `X-Forwarded-Proto` (honoured only from a trusted proxy, see `TRUSTED_PROXIES`) or the raw request scheme — works for direct HTTP (LAN / first-run) and HTTPS-proxy setups without any change. `1`: always set (use when your proxy does not forward `X-Forwarded-Proto`). `0`: never set. |
| `TRUSTED_PROXIES` | *(private ranges)* | Comma-separated IPs or CIDR ranges of trusted reverse proxies (e.g. `172.16.0.0/12,192.168.1.1`), or `*` to trust all peers. Decides which sources may set `X-Real-IP`/`X-Forwarded-For` (audit log) and `X-Forwarded-Proto` (Secure-cookie detection). Empty (default) trusts the standard private/loopback ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `::1/128`, `fe80::/10`), so a container on a private network behind a proxy works out of the box; an explicit list replaces those defaults. |
| `LOGIN_IP_LOCKOUT_THRESHOLD` | `20` | Failed logins/setup attempts from one source IP before the per-IP backoff starts. Deliberately above the per-user threshold — a household behind one NAT/proxy IP shares this budget. |
| `LOGIN_IP_LOCKOUT_MAX_SECONDS` | `600` | Cap for the per-IP backoff (doubles per failure beyond the threshold). |
| `LOGIN_IP_FAILURE_WINDOW_SECONDS` | `900` | Failures older than this no longer count toward the per-IP threshold. |
| `SESSION_LIFETIME_HOURS` | `24` | Session duration without "Stay logged in" |
| `SESSION_REMEMBER_DAYS` | `30` | Session duration with "Stay logged in" |
| `SESSION_ABSOLUTE_DAYS` | `7` | Maximum session duration (standard) |
| `SESSION_REMEMBER_ABSOLUTE_DAYS` | `90` | Maximum session duration (remember-me) |

## Login & Security

- **Password policy**: minimum 12 characters with upper/lowercase letters, a number,
  and a special character
- **Brute-force protection**: after several failed attempts an automatic lockout period
  kicks in; admins can lift it via _Reset Password_
- **Per-IP throttle**: failed logins (and setup probes) are additionally counted per
  source IP with an exponential backoff, so distributing guesses across many usernames
  doesn't dodge the lockout and a third party can't hammer a known account into a
  permanent lockout for free (tunable via `LOGIN_IP_*`, see [the table above](#configuration))
- **Session**: active for 24 hours by default, 30 days with "Stay logged in";
  after an absolute maximum of 7 or 90 days a new login is required
