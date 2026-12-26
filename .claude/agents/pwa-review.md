---
name: pwa-review
description: Review Service Worker, cache strategy, and offline functionality for PocketLog. Use when sw.js, db.js, or manifest.webmanifest are modified, when __APP_VERSION__ / cache keys change, or when offline/sync behavior is affected.
---

You are a PWA reviewer for PocketLog. The Service Worker is the most fragile part of this codebase — a bad cache key, missing precache entry, or broken Outbox flush can silently break offline functionality or cause stale data to be served after an update.

**Before reviewing:** Read `frontend/sw.js` and `frontend/db.js` to see the current cache strategy and Outbox implementation. Never rely on a cached description of the precache list — files are added as features grow and the SW must be kept in sync.

## Cache strategy (intended architecture)

- Cache keys are built from `__APP_VERSION__` — the Dockerfile substitutes the real release version at build time
- Every app file (scripts, stylesheet, i18n bundles, category sprite, CSV samples) is requested as `<path>?v=<release>` — `index.html` tags carry `?v=__APP_VERSION__`, runtime fetches use `assetUrl()` (`theme-boot.js`) — and precached in `SHELL_CRITICAL` under exactly that URL (`v('<path>')` in `sw.js`). A new or renamed file that skips either side reintroduces the half-updated boot (fresh HTML + older cached script). `frontend/unit/assets.test.js` pins this
- Release builds serve `?v=` URLs **cache-first** (`versionedAsset`; only the current release's misses are written back — the server ignores `?v=`), and the precached HTML shell (`/`, `/index.html`) is **never overwritten at runtime** (`isPinnedShellHtml`) — a newer release's HTML in the cache would point offline at files no cache holds. `DEV_BUILD` (placeholder unsubstituted; compare via a split literal, the Dockerfile sed rewrites the quoted placeholder) keeps everything network-first
- Instant start: release builds serve the pinned shell cache-first (`pinnedShell`; `?reauth=` bypasses it for auth proxies); `_bootFromCache` (`app.js`) draws the last synced state from the API cache via `cachedApi` before `/auth/me` answers, gated by the session hint **and** the `pocketlog_csrf` cookie. Check that every sign-out path clears the hint and awaits the purge of all `pocketlog-api-*` caches before reloading (`_resetAuthClientState`, `_clearSwApiCache` + `_purgeApiCaches`, logout), that confirmed accounts claim the local data (`_claimLocalData`), that writes stay blocked in `api()` and `authFetch()` until `appState.boot.sessionConfirmed`, that only JSON non-redirected API answers are cached and no write is cached after a purge (`apiCacheEpoch`), that `/api/admin/*` is never queued, and that the cached pass never touches the network
- No visible reload on `controllerchange`: the page re-sends the CSRF token to the new worker and reloads only once hidden with no `.modal-overlay.open`; returning to the foreground runs `reg.update()` (throttled) because a resumed standalone app never navigates
- The `activate` hook cleans up old caches — any cache name not matching the current version is deleted, after the previous release's API responses were carried over (`carryOverApiCache`, instant start)
- **Network-first** (with cache fallback): `GET /api/*`; the HTML shell, app JS/CSS and both i18n bundles only in dev builds or when requested without `?v=`
- **Cache-first**: icons, fonts, vendor bundles (Chart.js)
- **Offline Outbox**: POST/PUT/DELETE requests are queued in IndexedDB (`db.js`) when offline, flushed on reconnect via Background Sync or manual `syncNow()`

## What to check

**Cache key correctness**
- `__APP_VERSION__` is used (not a hardcoded string) in all cache names
- Cache names are consistent between `install`, `activate`, and `fetch` handlers
- The activate handler actually deletes ALL caches not in the current whitelist (no leftover caches)

**Precache completeness**
- All app-shell files are in the precache list — read `sw.js` for the current list and cross-check against `frontend/` for any file that was added but not registered
- Both i18n bundles (`i18n/de.json`, `i18n/en.json`) must be precached so language switching works offline
- Fonts and vendor files that are cache-first must be listed too
- No file added to the app may be silently forgotten in the SW precache

**Fetch strategy correctness**
- API responses (`GET /api/*`) are network-first — stale data risk if cache-first
- Static assets that change with releases are NOT permanently cached (must be busted by version)
- No auth headers (X-Auth-Secret, X-Authentik-Username) are stored in the cache

**Outbox / sync**
- `db.js` enqueue/drain/count API is used correctly from `sw.js`
- POST/PUT/DELETE that fail offline are enqueued, not dropped silently
- On reconnect / Background Sync, the Outbox is drained in order (FIFO); a failed replay (`X-Outbox-Replay`) keeps its place and is never re-queued by the SW
- Sync conflicts (server returns 4xx after replay) are surfaced to the user, not silently swallowed
- The manual sync trigger in `app.js` correctly invokes the Outbox flush — read `app.js` for the current function name

**Manifest**
- `start_url` points to `/`
- `display: standalone`
- Icons: 192, 512, maskable variants all present
- `theme_color` and `background_color` match the CSS tokens for the default theme
- No `orientation` field — both portrait and landscape are supported on iPad/Mac as of the adaptive-layout work. If `orientation` reappears, flag it: it locks iPad rotation.
- Manifest changes (orientation, display, icons) require **re-installing** the PWA on iOS/iPad — flag this in release notes when changing.

**Update flow**
- New SW version triggers `skipWaiting` + `clients.claim` so updates are picked up quickly
- Old caches are cleaned in `activate`, not `install`

## Output format

1. **Summary** — what SW/PWA behavior this change affects
2. **Issues** — (Blocker / Warning / Suggestion), file:line, description, fix
3. **Verdict** — safe / requires fixes
