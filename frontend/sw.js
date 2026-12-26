// PocketLog Service Worker
// Strategy:
//   - HTML shell (/, /index.html) → cache-first from this release's precache
//                          (pinnedShell); updates arrive with a new worker.
//   - App files requested as <path>?v=<VERSION> → cache-first (versionedAsset).
//   - Unversioned shell files (/manifest.webmanifest; everything in a dev
//                          build) → network-first, the cache only serves as
//                          the offline fallback.
//   - Static shell assets (icons, fonts, Chart.js vendor bundle) → cache-first.
//   - GET /api/...   → network-first, falling back to the cache.
//   - Network-first requests with a cached copy race the network against
//     a short timeout (NETWORK_TIMEOUT_MS) so a weak signal can't hang the
//     shell on a white screen — the cache is served the moment the network
//     is too slow, while the fetch keeps warming the cache in the
//     background. Auth-state endpoints are exempt (always live).
//   - Write /api/... → pass through directly while online; offline, store in
//                       the outbox (frontend/db.js) and return 202.
//   - Background sync → flush the outbox once the network is back.
//
// __APP_VERSION__ is substituted in the Dockerfile from the APP_VERSION env.
// Every release thereby gets new cache keys; the activate hook clears old
// caches. index.html carries the same version: every app file is requested
// as <path>?v=<VERSION> and precached under exactly that URL. Those URLs are
// immutable by design, so they are served cache-first (versionedAsset) and
// a page never mixes releases — fresh HTML can't meet an older cached
// script, and an update needs no visible reload. The cached HTML shell stays
// exactly as install wrote it (never overwritten at runtime), so offline it
// always points at files this cache holds, and it is served cache-first
// (pinnedShell): the page appears without waiting on the network. HTML, the
// manifest, fonts and app icons stay unversioned. Unsubstituted (local dev, no Docker build)
// the version never changes, so ?v= gets no special treatment there.

const VERSION = '__APP_VERSION__';
// Split literal: the Dockerfile sed rewrites the quoted placeholder on every
// line — a plain comparison would turn into VERSION === '<release>'.
const DEV_BUILD = VERSION === '__APP_' + 'VERSION__';

// The versioned URL index.html / assetUrl() (theme-boot.js) request.
const v = (path) => `${path}?v=${VERSION}`;

importScripts(v('/db.js'));

const CACHE = `pocketlog-shell-${VERSION}`;
const API_CACHE = `pocketlog-api-${VERSION}`;

// Boot-critical shell: HTML, CSS, the full classic-script chain (a single
// missing module aborts init() with a ReferenceError offline), the offline
// outbox, Chart.js and both i18n bundles. A precache miss here must fail
// the install so the browser retries — a partially cached shell is worse
// than no new shell at all.
const SHELL_CRITICAL = [
  '/',
  '/index.html',
  v('/styles.css'),
  v('/theme-boot.js'),
  v('/app.js'),
  v('/core.js'),
  v('/ledger.js'),
  v('/reports.js'),
  v('/booking.js'),
  v('/categories.js'),
  v('/goals.js'),
  v('/budgets.js'),
  v('/recurring.js'),
  v('/settings.js'),
  v('/utils.js'),
  v('/reportsData.js'),
  v('/state.js'),
  v('/i18n.js'),
  '/manifest.webmanifest',
  v('/db.js'),
  v('/vendor/chart.umd.min.js'),
  // Both language bundles are precached so switching language works
  // offline, not just the one that happened to be active first.
  v('/i18n/de.json'),
  v('/i18n/en.json'),
];

// Cosmetic assets: best-effort precache, a miss only degrades visuals or a
// download nicety — never the boot.
const SHELL_OPTIONAL = [
  // Per-language CSV import samples.
  v('/example-import-de.csv'),
  v('/example-import-en.csv'),
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  v('/icons/categories/sprite.svg'),
  '/fonts/dm-sans-latin.woff2',
  '/fonts/dm-sans-latin-ext.woff2',
  '/fonts/dm-serif-display-latin.woff2',
  '/fonts/dm-serif-display-latin-ext.woff2',
  '/fonts/dm-serif-display-tabular.woff2',
  '/fonts/dm-sans-tabular.woff2',
];

// HTML shell + app code (styles.css, every app script from core.js to
// app.js, db.js): fetched fresh on every online request, cache only when
// offline. In a release build the app code arrives as versioned URLs and
// takes the versionedAsset path instead; this list then only governs the
// HTML, the manifest and dev builds. Icons, fonts and the Chart.js bundle
// under /vendor/ practically never change and stay cache-first.
function isNetworkFirstShell(url) {
  if (url.origin !== self.location.origin) return false;
  return (
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    url.pathname === '/styles.css' ||
    url.pathname === '/theme-boot.js' ||
    url.pathname === '/app.js' ||
    url.pathname === '/core.js' ||
    url.pathname === '/ledger.js' ||
    url.pathname === '/reports.js' ||
    url.pathname === '/booking.js' ||
    url.pathname === '/categories.js' ||
    url.pathname === '/goals.js' ||
    url.pathname === '/budgets.js' ||
    url.pathname === '/recurring.js' ||
    url.pathname === '/settings.js' ||
    url.pathname === '/utils.js' ||
    url.pathname === '/reportsData.js' ||
    url.pathname === '/state.js' ||
    url.pathname === '/i18n.js' ||
    url.pathname === '/db.js' ||
    url.pathname === '/manifest.webmanifest' ||
    // Translation bundles are tightly coupled to app.js's key usage: a
    // cache-first bundle would lag behind a fresh app.js between version
    // bumps and render raw keys for any newly added string. Network-first
    // keeps them in lockstep; they stay in the SHELL precache so offline
    // language switching still works (network-first falls back to cache).
    url.pathname === '/i18n/de.json' ||
    url.pathname === '/i18n/en.json'
  );
}

self.addEventListener('install', (event) => {
  // skipWaiting must run AFTER precaching settles. Calling it outside
  // waitUntil() races: the new SW could activate and start serving
  // requests while the precache promises are still in flight, and
  // a cache-first lookup that hits a not-yet-cached URL would 404.
  event.waitUntil(
    caches
      .open(CACHE)
      .then(async (c) => {
        // Critical first and without a catch: a miss rejects the install,
        // the browser retries later and the previous SW keeps serving.
        await c.addAll(SHELL_CRITICAL);
        await Promise.all(
          SHELL_OPTIONAL.map(
            (url) => c.add(url).catch(() => undefined), // ignore missing optional resources
          ),
        );
      })
      .then(() => self.skipWaiting()),
  );
});

// The previous release's API responses move into this release's API cache
// before the old caches go: the instant start (app.js) reads them, and the
// first open after an update is exactly when it should not miss. Entries the
// new cache already holds are fresher and stay.
async function carryOverApiCache(keys) {
  const epoch = apiCacheEpoch;
  const target = await caches.open(API_CACHE);
  for (const k of keys) {
    if (k === API_CACHE || !k.startsWith('pocketlog-api-')) continue;
    const old = await caches.open(k);
    for (const req of await old.keys()) {
      if (epoch !== apiCacheEpoch || (await target.match(req))) continue;
      const res = await old.match(req);
      if (res) await target.put(req, res).catch(() => {});
    }
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      await carryOverApiCache(keys).catch(() => {});
      await Promise.all(
        keys.filter((k) => k !== CACHE && k !== API_CACHE).map((k) => caches.delete(k)),
      );
    }),
  );
  self.clients.claim();
});

function isApi(url) {
  return url.pathname.startsWith('/api/');
}

// Auth and health endpoints must NEVER come from the cache. Their
// responses determine the frontend's auth state (login, setup or
// force-change view) — a stale cached response would pin the user in a
// view their real session state no longer matches. Health is the online
// probe.
const NEVER_CACHE_PATHS = new Set([
  '/api/health',
  '/api/auth/me',
  '/api/auth/setup-status',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/setup',
  '/api/auth/change-password',
]);

function isAuthPath(url) {
  return url.pathname.startsWith('/api/auth/');
}

// How long a network-first request may block on a slow ("lie-fi")
// connection before we serve the cached copy instead. On a fully dead
// link `fetch` rejects almost instantly and we fall back right away;
// the timeout exists for the in-between case — a weak signal (Edge/2G)
// where `fetch` neither resolves nor rejects for tens of seconds. Without
// it the whole shell (HTML + the classic-script chain that unhides every
// view) hangs on the network and the user stares at a white screen until
// the OS-level TCP timeout finally fires. Only armed when a cached copy
// exists to fall back to — otherwise we must wait for the network anyway.
const NETWORK_TIMEOUT_MS = 3000;

// Race a fetch against the timeout. Resolves with the response if the
// network wins; rejects with a sentinel if the timer wins, so the caller
// can serve the cache. The in-flight fetch is left running — its `.put`
// still lands, so the cache is warmed for next time even on a slow link.
function fetchWithTimeout(request, onFresh) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('network-timeout'));
    }, NETWORK_TIMEOUT_MS);
    fetch(request).then(
      (res) => {
        // Always let the caller cache the fresh response, even if the
        // timeout already won the race and served the stale copy.
        if (onFresh) {
          try {
            onFresh(res);
          } catch (_) {}
        }
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

// Bumped whenever the API cache is dropped (CLEAR_API_CACHE, a 401). A
// response fetched before that must not be written back after it: it would
// bring a signed-out account's data back into the cache.
let apiCacheEpoch = 0;

// Whether a network response may become this cache's copy. Never a redirect
// or, under /api/, anything but JSON (an auth proxy's login page is not the
// API's content), and never an API response that outlived a purge.
function cacheable(res, cacheName, epoch) {
  if (!res || !res.ok || res.redirected) return false;
  if (cacheName !== API_CACHE) return true;
  if (epoch !== apiCacheEpoch) return false;
  return (res.headers.get('content-type') || '').includes('application/json');
}

async function networkFirst(request, cacheName) {
  const url = new URL(request.url);
  const epoch = apiCacheEpoch;
  // If we already hold a cached copy, don't let a slow network block the
  // page: race the fetch against NETWORK_TIMEOUT_MS and serve the cache
  // the moment the network is too slow. The fetch keeps running in the
  // background and repopulates the cache via the onFresh callback.
  // Auth-state endpoints are exempt — they must always come live from the
  // server (a timed-out stale `me` would pin the user in the wrong view),
  // so they stay on a plain unbounded fetch and never serve from cache.
  const cachedFallback = isAuthPath(url) ? null : await caches.match(request);
  const writeBack = !isPinnedShellHtml(url);
  try {
    const fresh = cachedFallback
      ? await fetchWithTimeout(request, (res) => {
          // Clone synchronously, before the page consumes the body — the
          // cache write below runs a microtask later and res.clone() would
          // otherwise throw "body already used".
          if (writeBack && cacheable(res, cacheName, epoch)) {
            const copy = res.clone();
            // Fire-and-forget by design (the response must not wait on
            // this), but still caught: an uncaught QuotaExceededError here
            // would surface as an unhandled rejection instead of just
            // leaving the offline cache one response staler than it could
            // be — a harmless outcome that doesn't deserve a console error.
            caches
              .open(cacheName)
              .then((c) => cacheable(copy, cacheName, epoch) && c.put(request, copy))
              .catch(() => {});
          }
        })
      : await fetch(request);
    // Auth boundary: a 401 on /api/* means the session expired or a
    // different Authentik identity is signed in. Drop the API cache so
    // the next online request repopulates it from scratch — never serve
    // a previous identity's data from cache. Threat model is one user
    // per device, so we don't keep per-user buckets. The instant start
    // (app.js) reads this cache only while the session cookie exists and
    // drops it when the confirmed account differs from the cached one.
    if (cacheName === API_CACHE && fresh.status === 401) {
      apiCacheEpoch++;
      await caches.delete(API_CACHE);
    } else if (fresh.status === 304) {
      // The backend started emitting validators (ETag/Last-Modified).
      // 304 has no body — we must serve the cached entry, or the page
      // would receive an empty response and break.
      const cached = await caches.match(request);
      if (cached) return cached;
      // No cache hit: rare race (deploy mid-flight). Force the page to
      // retry by reporting it as a transient 503.
      return new Response(JSON.stringify({ offline: true }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    } else if (writeBack && !cachedFallback && cacheable(fresh, cacheName, epoch)) {
      // Only cache successful responses. Caching 4xx/5xx would let a
      // transient error linger as the offline fallback (see cacheable). On the warm-cache
      // (timeout) path the onFresh callback already wrote the cache, so we
      // skip the redundant put here.
      const cache = await caches.open(cacheName);
      // Awaited so a QuotaExceededError is caught here rather than
      // escaping as an unhandled rejection after the response already
      // returned; caching is best-effort, so a failure here doesn't fail
      // the request.
      await cache.put(request, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (e) {
    // Auth-state-dependent endpoints must never serve stale responses
    // from the cache-fallback branch. If the network is down, return a
    // 503 so the page sees the failure and stays on whatever view it
    // is — instead of being redirected based on a yesterday-old me.
    if (isAuthPath(url)) {
      return new Response(JSON.stringify({ offline: true }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Reached either because the network erred outright or because it was
    // too slow and the timeout fired (network-timeout sentinel). Either
    // way, serve the cached copy we already looked up above.
    const cached = cachedFallback || (await caches.match(request));
    if (cached) return cached;
    return new Response(JSON.stringify({ offline: true }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// A release's own app file: <path>?v=<release> (see the header). Same
// origin only, never the HTML shell, never in a dev build.
function isVersionedAsset(url) {
  return (
    !DEV_BUILD &&
    url.origin === self.location.origin &&
    url.searchParams.has('v') &&
    url.pathname !== '/' &&
    url.pathname !== '/index.html'
  );
}

// The HTML shell is pinned in a release build: the precached copy references
// exactly the ?v= files of this cache, and a runtime write could replace it
// with a newer release's HTML whose files no cache holds — a white screen on
// the next offline open. A new release's HTML only arrives with the new
// service worker's install, together with its files.
function isPinnedShellHtml(url) {
  return !DEV_BUILD && (url.pathname === '/' || url.pathname === '/index.html');
}

// The pinned HTML shell, straight from this release's cache: the page shows
// immediately instead of waiting on the network, which after a long pause in
// the background (a dead connection on iOS) took seconds of white screen. It
// is always consistent with this cache's ?v= files; a new release's shell
// arrives with the new worker's install, and the page switches to it unseen
// (app.js). Falls back to the network only when the precache lacks it.
// `?reauth=` (app.js _reauthenticateAtGate) goes to the network first: an
// auth proxy in front of PocketLog wants to answer that navigation with its
// own login page, which the cached shell would hide.
async function pinnedShell(request) {
  const fromCache = () => caches.open(CACHE).then((c) => c.match(request, { ignoreSearch: true }));
  if (new URL(request.url).searchParams.has('reauth')) {
    try {
      return await fetch(request);
    } catch (e) {
      const cached = await fromCache();
      if (cached) return cached;
      throw e;
    }
  }
  const cached = await fromCache();
  if (cached) return cached;
  return networkFirst(request, CACHE);
}

// Versioned files never change under their URL, so the cache wins without a
// network round trip. A miss (an optional precache entry that failed, or a
// page of another release) goes to the network; only this release's files
// are written back — the server ignores ?v= and would return its current
// file under any version.
async function versionedAsset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res.ok && new URL(request.url).searchParams.get('v') === VERSION) {
      const cache = await caches.open(CACHE);
      await cache.put(request, res.clone()).catch(() => {});
    }
    return res;
  } catch (e) {
    return new Response('', { status: 503, statusText: 'Offline' });
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  // Offline and not in cache: the fetch will throw. Surface that as a
  // proper 503 instead of leaking an unhandled rejection — keeps
  // browser devtools quiet and matches the network-first error shape.
  try {
    const res = await fetch(request);
    const cache = await caches.open(CACHE);
    // Best-effort: a full quota shouldn't fail the response, just skip
    // refreshing this shell asset in the cache.
    await cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return new Response('', { status: 503, statusText: 'Offline' });
  }
}

// Endpoints that must NEVER enter the outbox. Auth operations make no
// sense offline — a login attempt replayed on the next reconnect with
// queued credentials would be a capital security hole, and a logout
// replay would immediately tear down the user's fresh session. Admin
// actions (/api/admin/*: user management with passwords, bulk deletes) are
// never queued either — they must not replay later under another session.
const NEVER_QUEUE_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/setup',
  '/api/auth/change-password',
]);

// How long a write may block on the network before we abort it and queue it
// in the outbox. Without this, a request in iOS airplane mode / "lie-fi"
// never rejects — it stalls until the OS TCP timeout, the save modal hangs,
// and the late request later surfaces as an error instead of a queued write.
// Kept SHORTER than the page's own WRITE_TIMEOUT_MS (core.js) so this SW path
// wins the race and returns its 202 "queued" before the page-side abort fires.
const WRITE_TIMEOUT_MS = 8000;

// fetch() a write with an abort timeout so a stalled network can't hang it
// forever. Aborting may still leave a request the server already received —
// that's why creates carry a client_op_id for server-side dedup on replay.
function fetchWriteWithTimeout(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WRITE_TIMEOUT_MS);
  return fetch(request.clone(), { signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function handleWrite(request) {
  // An outbox replay is queued already and keeps its place until it went
  // through, so its failure is passed on instead of queueing a second copy.
  if (request.headers.get(self.PocketLogOutbox.REPLAY_HEADER)) {
    return fetchWriteWithTimeout(request);
  }
  try {
    return await fetchWriteWithTimeout(request);
  } catch (e) {
    const url = new URL(request.url);
    if (NEVER_QUEUE_PATHS.has(url.pathname) || url.pathname.startsWith('/api/admin/')) {
      return new Response(JSON.stringify({ offline: true }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Outbox replays writes as JSON. Anything else — multipart file
    // uploads (CSV-Import), urlencoded forms — can't round-trip through
    // IndexedDB, so we must NOT silently queue them with an empty body.
    // Surface a 503 so the caller sees the failure and can retry online.
    const contentType = request.headers.get('Content-Type') || '';
    const isQueueable = request.method === 'DELETE' || contentType.includes('application/json');
    if (!isQueueable) {
      return new Response(JSON.stringify({ offline: true }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const body =
      request.method === 'DELETE'
        ? null
        : await request
            .clone()
            .json()
            .catch(() => null);
    await self.PocketLogOutbox.enqueue({
      method: request.method,
      path: url.pathname.replace(/^\/api/, '') + url.search,
      body,
    });
    if ('sync' in self.registration) {
      try {
        await self.registration.sync.register('pocketlog-outbox');
      } catch (_) {}
    }
    return new Response(JSON.stringify({ queued: true }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (isApi(url)) {
    // Auth and health endpoints: never from the cache — the state must
    // come live from the server, otherwise the user lands in a view that
    // doesn't match their real session.
    if (req.method === 'GET' && NEVER_CACHE_PATHS.has(url.pathname)) {
      event.respondWith(fetch(req));
      return;
    }
    if (req.method === 'GET') {
      event.respondWith(networkFirst(req, API_CACHE));
    } else {
      event.respondWith(handleWrite(req));
    }
    return;
  }

  if (req.method === 'GET') {
    if (isVersionedAsset(url)) {
      event.respondWith(versionedAsset(req));
    } else if (isPinnedShellHtml(url)) {
      event.respondWith(pinnedShell(req));
    } else if (isNetworkFirstShell(url)) {
      event.respondWith(networkFirst(req, CACHE));
    } else {
      event.respondWith(cacheFirst(req));
    }
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'pocketlog-outbox') {
    event.waitUntil(
      self.PocketLogOutbox.drain('/api').then(({ ok, failed, interrupted, busy }) => {
        if (ok > 0 || failed > 0) {
          self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((clients) => {
            clients.forEach((c) => c.postMessage({ type: 'SYNC_DONE', ok, failed }));
          });
        }
        // A rejected sync makes the browser try again later by itself — also
        // while a page is replaying (busy), in case that one breaks off.
        if (interrupted || busy) throw new Error('outbox replay interrupted');
      }),
    );
  }
});

// Incoming messages from the frontend.
// - SET_CSRF: the current CSRF token the outbox must send along on
//             replay. Set on every login and in init().
// - CLEAR_API_CACHE: after logout or a 401 reload — the API cache and
//             the CSRF token held by the SW must go, so the next login
//             doesn't leak old data or a stale token into outbox
//             replays.
self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'SET_CSRF' && self.PocketLogOutbox?.setCsrfToken) {
    self.PocketLogOutbox.setCsrfToken(msg.token || '');
  } else if (msg.type === 'CLEAR_API_CACHE') {
    if (self.PocketLogOutbox?.setCsrfToken) {
      self.PocketLogOutbox.setCsrfToken('');
    }
    apiCacheEpoch++;
    // Answered once the cache is gone (core.js _clearSwApiCache awaits it).
    const reply = event.ports && event.ports[0];
    event.waitUntil(
      caches
        .delete(API_CACHE)
        .catch(() => {})
        .then(() => reply && reply.postMessage('cleared')),
    );
  }
});
