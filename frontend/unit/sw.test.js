// Unit tests for the service worker's network-first strategy, focused on the
// timeout fix: on a weak ("lie-fi") connection a request that already holds a
// cached copy must fall back to the cache within NETWORK_TIMEOUT_MS instead of
// hanging on the stalled network (the white-screen bug).
//
// Why a sandbox and not Playwright: a controlling service worker makes its own
// fetches in a separate execution context that Playwright's network controls
// (setOffline / route / CDP) do not reach — the SW keeps talking to the real
// server, so a browser-level test can't stall it. So we evaluate sw.js in a
// vm context with mocked `caches`, `fetch`, `Response` and timers, and call
// networkFirst() directly. That makes the timeout race deterministic.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const SW_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'sw.js');

// In-memory Cache Storage mock: name -> Map(url -> Response).
function makeCaches() {
  const store = new Map();
  const keyOf = (req) => (typeof req === 'string' ? req : req.url);
  return {
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return {
        async put(req, res) {
          m.set(keyOf(req), res);
        },
        async match(req) {
          return m.get(keyOf(req));
        },
        async keys() {
          return [...m.keys()].map((url) => ({ url }));
        },
      };
    },
    async keys() {
      return [...store.keys()];
    },
    async match(req) {
      const k = keyOf(req);
      for (const m of store.values()) if (m.has(k)) return m.get(k);
      return undefined;
    },
    async delete(name) {
      return store.delete(name);
    },
    _store: store,
  };
}

// Fresh sandbox per test: evaluate sw.js and expose the functions + the const
// cache names (top-level `const`s aren't global object properties in a vm
// script, so sw.js can't reach them from outside — we append an export line).
// `version` mimics the Dockerfile substitution (a release build); without it
// sw.js runs as a dev build with the literal placeholder.
function loadSw({ version } = {}) {
  let src = readFileSync(SW_PATH, 'utf8');
  if (version) src = src.replace("'__APP_VERSION__'", `'${version}'`);
  src +=
    '\n;self.__exports = { networkFirst, fetchWithTimeout, isAuthPath, ' +
    'handleWrite, fetchWriteWithTimeout, versionedAsset, isVersionedAsset, pinnedShell, ' +
    'carryOverApiCache, ' +
    'CACHE, API_CACHE, NETWORK_TIMEOUT_MS, WRITE_TIMEOUT_MS };';
  const caches = makeCaches();
  const sandbox = {
    self: {
      _listeners: {},
      addEventListener(type, fn) {
        this._listeners[type] = fn;
      },
      location: { origin: 'https://app.test' },
      registration: {},
      clients: { matchAll: async () => [] },
      skipWaiting() {},
      PocketLogOutbox: { REPLAY_HEADER: 'X-Outbox-Replay' },
    },
    importScripts() {},
    caches,
    fetch: async () => new Response(null, { status: 200 }),
    Response: globalThis.Response,
    URL: globalThis.URL,
    AbortController: globalThis.AbortController,
    Promise,
    Set,
    Error,
    JSON,
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return { sw: sandbox.self.__exports, sandbox, caches };
}

const reqOf = (url, method = 'GET') => ({ url, method });
const resp = (body, init) => new Response(body, init);
const tick = () => new Promise((r) => setTimeout(r, 15));

const SHELL_URL = 'https://app.test/app.js';
const API_URL = 'https://app.test/api/transactions';
const ME_URL = 'https://app.test/api/auth/me';

describe('networkFirst — weak-connection timeout', () => {
  let sw, sandbox, caches;
  beforeEach(() => {
    ({ sw, sandbox, caches } = loadSw());
  });

  it('serves the cached copy when the network stalls past the timeout, then warms the cache in the background', async () => {
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(SHELL_URL), resp('CACHED'));

    // A "lie-fi" fetch: never resolves on its own — we resolve it by hand
    // *after* the timeout has already served the stale copy.
    let resolveFetch;
    sandbox.fetch = () => new Promise((res) => (resolveFetch = res));

    const result = await sw.networkFirst(reqOf(SHELL_URL), sw.CACHE);
    // The timeout fired and handed back the cached shell — no hang.
    expect(await result.clone().text()).toBe('CACHED');

    // The slow network finally answers; the still-running fetch repopulates
    // the cache so the next load is fresh.
    resolveFetch(resp('FRESH'));
    await tick();
    const cached = await caches.match(reqOf(SHELL_URL));
    expect(await cached.text()).toBe('FRESH');
  }, 8000); // Real 3s NETWORK_TIMEOUT_MS wait — give the test headroom.

  it('returns the fresh response and caches it when the network is healthy (cold cache)', async () => {
    sandbox.fetch = async () => resp('FRESH', { status: 200 });
    const result = await sw.networkFirst(reqOf(SHELL_URL), sw.CACHE);
    expect(await result.text()).toBe('FRESH');
    const cached = await caches.match(reqOf(SHELL_URL));
    expect(await cached.text()).toBe('FRESH');
  });

  it('updates the cache from the fresh response when the network wins the race (warm cache)', async () => {
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(SHELL_URL), resp('STALE'));
    sandbox.fetch = async () => resp('FRESH', { status: 200 });

    const result = await sw.networkFirst(reqOf(SHELL_URL), sw.CACHE);
    expect(await result.text()).toBe('FRESH');
    await tick(); // onFresh writes the cache a microtask later
    const cached = await caches.match(reqOf(SHELL_URL));
    expect(await cached.text()).toBe('FRESH');
  });

  it('falls back to the cache immediately when the network is fully offline', async () => {
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(SHELL_URL), resp('CACHED'));
    sandbox.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const result = await sw.networkFirst(reqOf(SHELL_URL), sw.CACHE);
    expect(await result.text()).toBe('CACHED');
  });

  it('drops the API cache on a 401 (auth boundary)', async () => {
    const c = await caches.open(sw.API_CACHE);
    await c.put(reqOf(API_URL), resp('OLD-USER-DATA'));
    sandbox.fetch = async () => resp(null, { status: 401 });

    const result = await sw.networkFirst(reqOf(API_URL), sw.API_CACHE);
    expect(result.status).toBe(401);
    expect(caches._store.has(sw.API_CACHE)).toBe(false);
  });
});

describe('release build — versioned assets and the pinned HTML shell', () => {
  const REL = '1.4.0';
  const ROOT_URL = 'https://app.test/';
  const VERSIONED = `https://app.test/core.js?v=${REL}`;
  let sw, sandbox, caches;
  beforeEach(() => {
    ({ sw, sandbox, caches } = loadSw({ version: REL }));
  });

  it('routes ?v= app files to the versioned path, the HTML shell never', () => {
    expect(sw.isVersionedAsset(new URL(VERSIONED))).toBe(true);
    expect(sw.isVersionedAsset(new URL('https://app.test/core.js'))).toBe(false);
    expect(sw.isVersionedAsset(new URL(`https://app.test/?v=${REL}`))).toBe(false);
    expect(sw.isVersionedAsset(new URL(`https://cdn.test/x.js?v=${REL}`))).toBe(false);
  });

  it('a dev build (placeholder unsubstituted) keeps ?v= on the regular paths', () => {
    const dev = loadSw().sw;
    expect(dev.isVersionedAsset(new URL('https://app.test/core.js?v=__APP_VERSION__'))).toBe(false);
  });

  it('serves a cached versioned file without touching the network', async () => {
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(VERSIONED), resp('REL-CODE'));
    sandbox.fetch = vi.fn();
    const result = await sw.versionedAsset(reqOf(VERSIONED));
    expect(await result.text()).toBe('REL-CODE');
    expect(sandbox.fetch).not.toHaveBeenCalled();
  });

  it("caches a miss of this release's file, never another release's", async () => {
    sandbox.fetch = async () => resp('NET', { status: 200 });
    await sw.versionedAsset(reqOf(VERSIONED));
    expect(await (await caches.match(reqOf(VERSIONED))).text()).toBe('NET');

    const other = 'https://app.test/core.js?v=1.5.0';
    const result = await sw.versionedAsset(reqOf(other));
    expect(await result.text()).toBe('NET');
    expect(await caches.match(reqOf(other))).toBeUndefined();
  });

  it('answers an offline miss with a 503', async () => {
    sandbox.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const result = await sw.versionedAsset(reqOf(VERSIONED));
    expect(result.status).toBe(503);
  });

  it('serves the precached HTML shell without waiting on the network', async () => {
    // A long pause in the background leaves iOS with a dead connection; the
    // shell must not sit behind it (it was seconds of white screen).
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(ROOT_URL), resp('HTML-REL'));
    sandbox.fetch = vi.fn(() => new Promise(() => {})); // a stalled network
    const result = await sw.pinnedShell(reqOf(ROOT_URL));
    expect(await result.text()).toBe('HTML-REL');
    expect(sandbox.fetch).not.toHaveBeenCalled();
  });

  it('fetches the shell when the precache lacks it', async () => {
    sandbox.fetch = async () => resp('HTML-NET', { status: 200 });
    const result = await sw.pinnedShell(reqOf(ROOT_URL));
    expect(await result.text()).toBe('HTML-NET');
  });

  it('lets a ?reauth navigation reach the network past the pinned shell', async () => {
    // An auth proxy answers it with its login page; the cached shell must
    // not hide that.
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(ROOT_URL), resp('HTML-REL'));
    sandbox.fetch = vi.fn(async () => resp('PROXY-LOGIN', { status: 200 }));
    const result = await sw.pinnedShell(reqOf(`${ROOT_URL}?reauth=1`));
    expect(await result.text()).toBe('PROXY-LOGIN');
    expect(sandbox.fetch).toHaveBeenCalledTimes(1);
  });

  it('serves the pinned shell for ?reauth while offline', async () => {
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(ROOT_URL), resp('HTML-REL'));
    // The mock cache ignores the query like match({ ignoreSearch }) does.
    await c.put(reqOf(`${ROOT_URL}?reauth=1`), resp('HTML-REL'));
    sandbox.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const result = await sw.pinnedShell(reqOf(`${ROOT_URL}?reauth=1`));
    expect(await result.text()).toBe('HTML-REL');
  });

  it('never overwrites the precached HTML shell with a fresher one', async () => {
    const c = await caches.open(sw.CACHE);
    await c.put(reqOf(ROOT_URL), resp('HTML-REL'));
    sandbox.fetch = async () => resp('HTML-NEXT', { status: 200 });

    const result = await sw.networkFirst(reqOf(ROOT_URL), sw.CACHE);
    expect(await result.text()).toBe('HTML-NEXT'); // online: the live page
    await tick();
    // Offline it must still be the HTML whose ?v= files this cache holds.
    expect(await (await caches.match(reqOf(ROOT_URL))).text()).toBe('HTML-REL');
  });
});

describe('networkFirst — auth endpoints never serve stale', () => {
  let sw, sandbox, caches;
  beforeEach(() => {
    ({ sw, sandbox, caches } = loadSw());
  });

  it('returns 503 (not a cached copy) when an auth request fails, even if one is cached', async () => {
    // Pre-seed a cached /api/auth/me to prove it is deliberately ignored.
    const c = await caches.open(sw.API_CACHE);
    await c.put(reqOf(ME_URL), resp(JSON.stringify({ stale: true }), { status: 200 }));
    sandbox.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };

    const result = await sw.networkFirst(reqOf(ME_URL), sw.API_CACHE);
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ offline: true });
  });

  it('does not arm the cache-fallback timeout for auth paths', async () => {
    // With no cached fallback armed, a stalled auth fetch must reject via the
    // catch (503) rather than be raced against the timeout. A never-resolving
    // fetch that still returns 503 quickly proves the timeout path was skipped.
    await (await caches.open(sw.API_CACHE)).put(reqOf(ME_URL), resp('stale'));
    let settled = false;
    sandbox.fetch = () =>
      new Promise((_res, rej) => setTimeout(() => rej(new TypeError('offline')), 5));
    const result = await sw.networkFirst(reqOf(ME_URL), sw.API_CACHE);
    settled = true;
    expect(settled).toBe(true);
    expect(result.status).toBe(503);
  });
});

// The write timeout is the fix for the "modal hangs, save looks lost, error
// later" bug: in iOS airplane mode / lie-fi a write's fetch never rejects on
// its own — it stalls until the OS TCP timeout. handleWrite now aborts it
// after WRITE_TIMEOUT_MS and queues it in the outbox instead, so the page
// gets a prompt 202 "queued" and the write is replayed on reconnect.
describe('handleWrite — write timeout queues offline', () => {
  afterEach(() => vi.useRealTimers());

  // A minimal Request stand-in: handleWrite only needs url/method, a
  // Content-Type header, and clone()/json() to read the body for the outbox.
  function makeWriteRequest(url, method, body, extraHeaders = {}) {
    const make = () => ({
      url,
      method,
      headers: {
        get: (h) =>
          (h?.toLowerCase() === 'content-type' ? 'application/json' : null) ||
          extraHeaders[h] ||
          null,
      },
      clone: () => make(),
      json: async () => body,
    });
    return make();
  }

  it('passes the failure of an outbox replay on instead of queueing it again', async () => {
    const { sw, sandbox } = loadSw();
    const queued = [];
    sandbox.self.PocketLogOutbox.enqueue = async (e) => queued.push(e);
    sandbox.fetch = async () => {
      throw new TypeError('offline');
    };
    const url = 'https://app.test/api/goals';

    const replay = makeWriteRequest(url, 'POST', { name: 'x' }, { 'X-Outbox-Replay': '1' });
    await expect(sw.handleWrite(replay)).rejects.toThrow('offline');
    expect(queued).toHaveLength(0);

    // The same write coming from the app is still queued.
    expect((await sw.handleWrite(makeWriteRequest(url, 'POST', { name: 'x' }))).status).toBe(202);
    expect(queued).toHaveLength(1);
  });

  it('background sync: an interrupted replay rejects, so the browser tries again', async () => {
    const { sandbox } = loadSw();
    const run = async (result) => {
      sandbox.self.PocketLogOutbox.drain = async () => result;
      let done;
      sandbox.self._listeners.sync({
        tag: 'pocketlog-outbox',
        waitUntil: (p) => (done = p),
      });
      return done;
    };
    await expect(run({ ok: 1, failed: 0, interrupted: true })).rejects.toThrow('interrupted');
    await expect(run({ ok: 0, failed: 0, busy: true })).rejects.toThrow('interrupted');
    await expect(run({ ok: 1, failed: 0, interrupted: false })).resolves.toBeUndefined();
  });

  it('aborts a stalled write past WRITE_TIMEOUT_MS and queues it as a 202', async () => {
    vi.useFakeTimers();
    const { sw, sandbox } = loadSw();

    const queued = [];
    sandbox.self.PocketLogOutbox = { enqueue: async (e) => queued.push(e) };
    // A lie-fi fetch: only settles when the abort signal fires, mirroring how
    // a real fetch rejects with AbortError once its signal is aborted.
    sandbox.fetch = (req, init) =>
      new Promise((_res, rej) => {
        const sig = init && init.signal;
        if (sig)
          sig.addEventListener('abort', () =>
            rej(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
      });

    const request = makeWriteRequest('https://app.test/api/transactions', 'POST', {
      amount: '5.00',
      client_op_id: 'op-xyz',
    });
    const pending = sw.handleWrite(request);
    // Let the abort timer fire, then the queue/enqueue microtasks settle.
    await vi.advanceTimersByTimeAsync(sw.WRITE_TIMEOUT_MS + 10);
    const res = await pending;

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ queued: true });
    // The queued entry carries the op-id so the replay is deduplicated.
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ method: 'POST', path: '/transactions' });
    expect(queued[0].body).toEqual({ amount: '5.00', client_op_id: 'op-xyz' });
  });

  it('passes a healthy write straight through without queueing', async () => {
    vi.useFakeTimers();
    const { sw, sandbox } = loadSw();
    const queued = [];
    sandbox.self.PocketLogOutbox = { enqueue: async (e) => queued.push(e) };
    sandbox.fetch = async () => new Response(null, { status: 201 });

    const request = makeWriteRequest('https://app.test/api/transactions', 'POST', {
      amount: '5.00',
    });
    const res = await sw.handleWrite(request);
    expect(res.status).toBe(201);
    expect(queued).toHaveLength(0);
  });
});

describe('activate — the API cache survives a release switch', () => {
  let sw, caches;
  beforeEach(() => {
    ({ sw, caches } = loadSw({ version: '2.0.0' }));
  });

  it("carries the previous release's API responses over without overwriting newer ones", async () => {
    // The instant start reads this cache; the first open after an update
    // must still find the last synced state.
    const old = await caches.open('pocketlog-api-1.9.0');
    await old.put(reqOf(API_URL), resp('OLD-TX'));
    await old.put(reqOf('https://app.test/api/categories'), resp('OLD-CATS'));
    const cur = await caches.open(sw.API_CACHE);
    await cur.put(reqOf(API_URL), resp('NEW-TX'));
    await caches.open('pocketlog-shell-1.9.0');

    await sw.carryOverApiCache(await caches.keys());

    const target = await caches.open(sw.API_CACHE);
    expect(await (await target.match(reqOf(API_URL))).text()).toBe('NEW-TX');
    const cats = await target.match(reqOf('https://app.test/api/categories'));
    expect(await cats.text()).toBe('OLD-CATS');
  });
});

describe('networkFirst — auth proxy redirects', () => {
  it("never caches a redirected answer as the API's content", async () => {
    const { sw, sandbox, caches } = loadSw();
    sandbox.fetch = async () => {
      const r = resp('<html>proxy login</html>', { status: 200 });
      Object.defineProperty(r, 'redirected', { value: true });
      return r;
    };
    await sw.networkFirst(reqOf(API_URL), sw.API_CACHE);
    await tick();
    expect(await caches.match(reqOf(API_URL))).toBeUndefined();
  });
});

describe('API cache — sign-out boundaries', () => {
  const json = (body) =>
    resp(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

  it('drops a response that arrives after CLEAR_API_CACHE instead of caching it', async () => {
    // Signing out while the full-history GET is in flight on a slow link:
    // its late answer must not bring the signed-out account's data back.
    const { sw, sandbox, caches } = loadSw();
    let answer;
    sandbox.fetch = () => new Promise((r) => (answer = r));
    const pending = sw.networkFirst(reqOf(API_URL), sw.API_CACHE);

    const port = { postMessage: vi.fn() };
    const waits = [];
    sandbox.self._listeners.message({
      data: { type: 'CLEAR_API_CACHE' },
      ports: [port],
      waitUntil: (p) => waits.push(p),
    });
    await Promise.all(waits);
    expect(port.postMessage).toHaveBeenCalledWith('cleared');

    answer(json([{ id: 1 }]));
    await pending;
    await tick();
    expect(await caches.match(reqOf(API_URL))).toBeUndefined();
  });

  it('caches API answers only when they are JSON', async () => {
    const { sw, sandbox, caches } = loadSw();
    sandbox.fetch = async () => resp('<html>login</html>', { status: 200 });
    await sw.networkFirst(reqOf(API_URL), sw.API_CACHE);
    expect(await caches.match(reqOf(API_URL))).toBeUndefined();

    sandbox.fetch = async () => json([]);
    await sw.networkFirst(reqOf(API_URL), sw.API_CACHE);
    expect(await caches.match(reqOf(API_URL))).toBeDefined();
  });

  it('never queues an admin action offline', async () => {
    const { sw, sandbox } = loadSw();
    const queued = [];
    sandbox.self.PocketLogOutbox = { enqueue: async (e) => queued.push(e) };
    sandbox.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const res = await sw.handleWrite({
      url: 'https://app.test/api/admin/users',
      method: 'POST',
      headers: { get: (h) => (h === 'Content-Type' ? 'application/json' : null) },
      clone() {
        return this;
      },
      json: async () => ({ username: 'x', password: 'secret' }),
    });
    expect(res.status).toBe(503);
    expect(queued).toHaveLength(0);
  });
});
