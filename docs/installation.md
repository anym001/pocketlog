# Installation

## Requirements

- Docker (or Podman)
- **Optional:** MariaDB 10.6+ (external instance) — only if you do not want to use
  the built-in SQLite database

By default, PocketLog uses an embedded **SQLite database** at
`/config/db/pocketlog.db` — no separate database, no DB variables required.
Mount `/config` to the host so that data survives container updates.

## 1. Start the container

```bash
docker run -d \
  --name pocketlog \
  -p 8000:8000 \
  -e PUID=1000 -e PGID=1000 \
  -e TZ=Europe/Berlin \
  -v /path/to/appdata/pocketlog:/config \
  ghcr.io/anym001/pocketlog:latest
```

`PUID`/`PGID` determine which host user owns the files under `/config`
(see [Configuration](configuration.md)).

## 2. Initial setup

On first access (`http://<host>:8000`) a setup screen appears. Create the first admin
account (username + password, minimum 12 characters with upper/lowercase letters, a
number, and a special character). Additional users are created by the admin under
_Settings → User Management_.

## External MariaDB (optional)

If you prefer to run an external MariaDB, create a database there …

```sql
CREATE DATABASE pocketlog CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'pocketlog'@'%' IDENTIFIED BY 'your-password';
GRANT ALL ON pocketlog.* TO 'pocketlog'@'%';
FLUSH PRIVILEGES;
```

… and set the `DB_*` variables at startup. **As soon as any `DB_*` variable is set,
PocketLog switches to MariaDB** (instead of SQLite); `DB_PASSWORD` is then required:

```bash
docker run -d \
  --name pocketlog \
  -p 8000:8000 \
  -e DB_HOST=mariadb \
  -e DB_NAME=pocketlog \
  -e DB_USER=pocketlog \
  -e DB_PASSWORD=your-password \
  -e TZ=Europe/Berlin \
  ghcr.io/anym001/pocketlog:latest
```

> **MariaDB 11.6+ (`innodb_snapshot_isolation`):** From MariaDB 11.6 the
> `innodb_snapshot_isolation` setting can be **ON** by default. Under it, two
> requests writing the *same* row at once (e.g. the offline outbox reconnecting
> and replaying queued writes, plus the per-request session refresh) get a
> transient `ERROR 1020 … try restarting transaction`. PocketLog **retries these
> automatically**, so no action is required. If you'd rather remove the errors at
> the source, set `innodb_snapshot_isolation = OFF` in your MariaDB config —
> PocketLog does not rely on snapshot isolation. Standalone InnoDB before 11.6
> and the default SQLite backend are unaffected.

## Reverse Proxy

PocketLog runs on port 8000 and ships with its own login — no upstream identity
provider required. Any reverse proxy can sit in front of it (nginx, Caddy, Traefik …).
Nginx example:

```nginx
server {
    listen 443 ssl;
    server_name pocketlog.example.com;

    location / {
        proxy_pass         http://localhost:8000;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-Proto $scheme;
    }
}
```

With this setup PocketLog detects HTTPS automatically via `X-Forwarded-Proto` and
sets the `Secure` cookie flag accordingly — no extra configuration needed, as
long as the proxy sits on a private network (trusted by default).

`X-Forwarded-Proto` and `X-Real-IP`/`X-Forwarded-For` are only honoured when the
proxy's IP is trusted (`TRUSTED_PROXIES`). The default already trusts the
standard private/loopback ranges, so a proxy on a Docker bridge or LAN works out
of the box. Override `TRUSTED_PROXIES` only to narrow it down to a specific proxy
(e.g. `-e TRUSTED_PROXIES=172.17.0.5`), or set `-e TRUSTED_PROXIES=*` for a
single-proxy setup where the container port is not directly reachable from
untrusted networks.

## Image

Published to **GHCR** and **Docker Hub** — use whichever you prefer:

```
docker pull ghcr.io/anym001/pocketlog:<tag>
docker pull anym001/pocketlog:<tag>      # Docker Hub
```

| Tag | Source | Purpose |
|---|---|---|
| `:X.Y.Z` | Release tag on `main` | **Production** — fixed version, update when ready |
| `:latest` | Latest release tag | Moves with every release |
| `:dev` | Latest `dev` state | **Maintainers only** — pre-production/staging for testing |

**Recommendation:** Pin production to a fixed `:X.Y.Z` tag (not `:latest`),
so a new release does not silently update your instance. A **staging** instance
can track `:dev` (or `:latest`) to review changes before production. The
branching and release workflow is described in
[`CONTRIBUTING.md`](../CONTRIBUTING.md).

**Back up the database before every update.** Database migrations run on the
first start of the new version, and an older version does not start on a
migrated database. Going back then takes the old tag **and** the backup — see
[Updating and rolling back](operations.md#updating-and-rolling-back).
