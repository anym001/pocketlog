<h1>
  <img src="https://raw.githubusercontent.com/anym001/pocketlog/HEAD/frontend/icons/icon-192.png" alt="" width="42" height="42" align="top">
  PocketLog
</h1>

[![Tests](https://img.shields.io/github/actions/workflow/status/anym001/pocketlog/test.yml?label=Tests)](https://github.com/anym001/pocketlog/actions/workflows/test.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](https://github.com/anym001/pocketlog/blob/HEAD/LICENSE)
[![Release](https://img.shields.io/github/v/release/anym001/pocketlog?label=Release)](https://github.com/anym001/pocketlog/releases)
[![GHCR](https://img.shields.io/badge/GHCR-pocketlog-2496ED?logo=docker&logoColor=white)](https://github.com/anym001/pocketlog/pkgs/container/pocketlog)
[![Docker Hub](https://img.shields.io/badge/Docker%20Hub-pocketlog-2496ED?logo=docker&logoColor=white)](https://hub.docker.com/r/anym001/pocketlog)

**Keep your household budget on your own server.** PocketLog is a fast web app for
every device that also works offline, with an API for automation. No cloud, no
third-party accounts, no telemetry.

<p align="center">
  <img src="https://raw.githubusercontent.com/anym001/pocketlog/HEAD/docs/screenshots/ledger.png" alt="Transaction ledger" width="32%">
  <img src="https://raw.githubusercontent.com/anym001/pocketlog/HEAD/docs/screenshots/reports.png" alt="Category analysis report" width="32%">
  <img src="https://raw.githubusercontent.com/anym001/pocketlog/HEAD/docs/screenshots/budgets.png" alt="Per-category budgets" width="32%">
</p>

Runs in the browser on iOS, Android, macOS, Windows and Linux, and installs to the
home screen like a native app. Your data stays on your own server, in an embedded
SQLite file or your own MariaDB, and the app makes no external connections at all.

## Features

- **Transactions** with categories, tags, search and bulk actions
- **Budgets** per category: monthly, quarterly or yearly
- **Goals:** savings targets and debts, tracked automatically from your transactions
- **Recurring transactions:** rent, subscriptions and salaries book themselves
- **Reports & charts:** monthly and yearly overview, trends, category and tag
  analysis, forecast
- **Works offline:** changes sync once you are back online
- **CSV import & export**, plus an API with scoped keys for automation
- **Multi-user:** every user has their own separate data
- **English and German**, five display currencies, light and dark theme

More details and screenshots: [Features](https://github.com/anym001/pocketlog/blob/HEAD/docs/features.md)

<p align="center">
  <img src="https://raw.githubusercontent.com/anym001/pocketlog/HEAD/docs/screenshots/desktop.png" alt="PocketLog on desktop, dark theme" width="96%">
</p>

## Requirements

- A machine that runs Docker or Podman, such as a NAS or a home server. No separate
  database is needed.
- A reverse proxy with TLS if you want to use it outside your home network
  ([example](https://github.com/anym001/pocketlog/blob/HEAD/docs/installation.md#reverse-proxy))

## Quick start

```bash
docker run -d \
  --name pocketlog \
  -p 8000:8000 \
  -e PUID=1000 -e PGID=1000 \
  -e TZ=Europe/Berlin \
  -v /path/to/appdata/pocketlog:/config \
  ghcr.io/anym001/pocketlog:latest
```

Open `http://<host>:8000` and create the first admin account. All data lives under
`/config`.

The image is also on Docker Hub as `anym001/pocketlog`. For production, pin a fixed
version instead of `:latest` — see [Image](https://github.com/anym001/pocketlog/blob/HEAD/docs/installation.md#image).

## Documentation

| Guide | What it covers |
|---|---|
| [Features](https://github.com/anym001/pocketlog/blob/HEAD/docs/features.md) | Everything PocketLog can do, with all screenshots |
| [Installation](https://github.com/anym001/pocketlog/blob/HEAD/docs/installation.md) | Setup, MariaDB, reverse proxy, image tags |
| [Configuration](https://github.com/anym001/pocketlog/blob/HEAD/docs/configuration.md) | Environment variables, login and security |
| [API access](https://github.com/anym001/pocketlog/blob/HEAD/docs/api.md) | API keys, scopes, automated CSV import |
| [Operations](https://github.com/anym001/pocketlog/blob/HEAD/docs/operations.md) | Logging, backup and restore, password recovery |

Importing bank exports automatically?
[PocketLog Importer](https://github.com/anym001/pocketlog-importer) converts CSV files
from easybank and dadat and uploads them on a schedule.

## Contributing

Bug reports and pull requests are welcome, pull requests always against `dev`. Start
with [CONTRIBUTING.md](https://github.com/anym001/pocketlog/blob/HEAD/CONTRIBUTING.md).
Please report security issues privately, as described in
[SECURITY.md](https://github.com/anym001/pocketlog/blob/HEAD/SECURITY.md).

## License

[AGPL-3.0](https://github.com/anym001/pocketlog/blob/HEAD/LICENSE). You may use, change
and share PocketLog. If you offer a modified version as a network service, you must
publish its source code.

Copyright (C) 2026 anym001

---

Built with [Claude Code](https://claude.com/claude-code)
