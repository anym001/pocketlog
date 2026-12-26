# Operations

## Logging & Audit Trail

PocketLog logs security-relevant events (logins including failed attempts, lockouts,
password changes, admin user actions, deletion of all own data, and create / update /
delete / catch-up events for recurring rules). **Passwords, hashes, security tokens,
or user-supplied free-text (rule names, descriptions, amounts) are never logged.**

By default output goes to `stdout`/`stderr`, i.e. into `docker logs`.
This survives container restarts, but **not** an update with `docker rm`.
There are two approaches for a persistent audit trail:

**Option A — Log file in the app directory (in-app, simple):**

PocketLog follows the common self-hosting convention: a single app directory at
`/config` inside the container, mounted to the host. It holds the SQLite database
(`/config/db/`, unless an external MariaDB is used) and the audit trail
(`/config/logs/`) — one mount covers the entire persistent app state.

```bash
docker run -d \
  --name pocketlog \
  -p 8000:8000 \
  -e DB_HOST=mariadb -e DB_NAME=pocketlog \
  -e DB_USER=pocketlog -e DB_PASSWORD=your-password \
  -e LOG_FILE=/config/logs/audit.log \
  -v /path/to/appdata/pocketlog:/config \
  ghcr.io/anym001/pocketlog:latest
```

Writes **in addition** to `docker logs` into the file (rotating; size/count via
`LOG_FILE_MAX_BYTES` / `LOG_FILE_BACKUPS`). The missing directory is created
automatically. If the file is not writable, the app continues and logs only to
`stderr` (with a warning). The mounted `/config` folder persists across container
updates.

> With `LOG_FILE=/config/logs/audit.log`, the entire app state lives under the
> single host path you mount to `/config`.

**Option B — Docker log driver (platform-side, "12-Factor"):**

Let the app log to `stderr` unchanged and leave persistence to the host,
e.g. via journald:

```bash
docker run -d --name pocketlog \
  --log-driver=journald \
  … (remaining options) …
```

Logs then land in the systemd journal (`journalctl CONTAINER_NAME=pocketlog`) and
survive container updates without the app needing to manage files.

> Option A is most convenient for single instances; Option B is cleaner when a
> centralised logging infrastructure (journald, syslog, Loki …) is already in place.
> Both can be combined.

## Backup & Restore

Two complementary layers:

### Per-account backup (in-app, JSON)

Every user can download a full backup of their own account under
**Settings → Import/Export → Backup**: transactions, categories, tags, goals,
budgets, recurring bookings, and settings in one versioned JSON file
(`GET /api/export/json`, also available to `read`-scoped API keys for
scheduled off-site pulls).

Restoring (`POST /api/import/json`) is a migration/recovery path, not a merge:
it only runs against an account **without ledger data**. On a fresh instance —
or after *Delete all data* — upload the file and the account comes back
exactly as exported, including recurring-rule state, so no booking is created
twice. Restore is session-only and never reachable with an API key.

### Whole-database snapshot (operator, SQLite)

The SQLite database runs in WAL mode — **a plain file copy of a running
instance is not a valid backup**. Use the CLI, which snapshots via SQLite's
`VACUUM INTO` and is safe while the app keeps running:

```bash
docker exec pocketlog pocketlog backup
# → /config/db/backups/pocketlog-YYYYMMDD-HHMMSS.db
```

(The first `pocketlog` is the container name, the second the CLI launcher
inside the image; `python -m app.cli backup` remains equivalent.)

`--output <file-or-directory>` picks a different target. A cron line on the
host makes it nightly:

```cron
15 3 * * * docker exec pocketlog pocketlog backup
```

Restore by stopping the container and replacing `/config/db/pocketlog.db`
with the snapshot (remove any leftover `-wal`/`-shm` files next to it).

With the **MariaDB option**, back up on the database side instead:
`mariadb-dump --single-transaction pocketlog`.

### Updating and rolling back

A new version migrates the database on its first start. An older version does
not start on a migrated database (`Can't locate revision …` in the log), so
pointing back to the old tag is only enough if the update brought no migration.

1. **Before the update:** take a whole-database snapshot (see above).
2. **Update:** switch to the new tag and recreate the container.
3. **To roll back:** stop the container, restore the snapshot, switch back to
   the old tag and start it. Bookings made after the snapshot are lost; export
   them as CSV first if you need them.

## Emergency Recovery

Forgot the admin password:

```bash
docker exec -it pocketlog pocketlog reset-admin-password
```

Resets the password and any lockout; a new password must be set on the next login.
`--username <name>` resets a specific account instead of the default admin.
