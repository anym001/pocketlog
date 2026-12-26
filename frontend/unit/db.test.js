// Unit tests for the offline outbox replay (db.js → drain). Pins the
// regression where an offline edit appeared to save but reverted on
// reconnect: the page-side outbox drained without a CSRF token, the server
// rejected the replay with 403, and drain dead-lettered the user's change.
//
// fake-indexeddb gives db.js a real IndexedDB to talk to; fetch is stubbed so
// we can assert exactly what the replay sends and how each status is handled.
import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import '../db.js';

const OB = globalThis.PocketLogOutbox;

// Minimal fetch Response stub: drain only reads .ok, .status and .text().
function reply(status) {
  return { ok: status >= 200 && status < 300, status, text: async () => '' };
}

let realFetch;
beforeEach(async () => {
  realFetch = globalThis.fetch;
  await OB.clear();
  await OB.failedClear();
  OB.setCsrfToken('');
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('PocketLogOutbox.drain', () => {
  it('replays with the CSRF header and removes the entry on success', async () => {
    OB.setCsrfToken('tok123');
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    const fetchMock = vi.fn(async () => reply(200));
    globalThis.fetch = fetchMock;

    const r = await OB.drain('/api');

    expect(r.ok).toBe(1);
    expect(r.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/transactions/1');
    expect(opts.method).toBe('PUT');
    expect(opts.headers['X-CSRF-Token']).toBe('tok123');
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(opts.body).toBe(JSON.stringify({ amount: 27 }));
    expect(await OB.count()).toBe(0);
  });

  // The actual bug: on iOS the drain runs in the page context (online event),
  // where the CSRF token used to never be set. Sending the replay anyway got a
  // 403 and the change was dead-lettered. drain must defer, not discard.
  it('defers without dead-lettering when no CSRF token is set', async () => {
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;

    const r = await OB.drain('/api');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.ok).toBe(0);
    expect(r.failed).toBe(0);
    expect(r.deferred).toBe(1);
    expect(await OB.count()).toBe(1); // still queued for the next attempt
    expect(await OB.failedCount()).toBe(0); // and NOT dead-lettered
  });

  it('sends the CSRF header but no body/Content-Type for a DELETE', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'DELETE', path: '/transactions/9', body: null });
    const fetchMock = vi.fn(async () => reply(204));
    globalThis.fetch = fetchMock;

    await OB.drain('/api');

    const [, opts] = fetchMock.mock.calls[0];
    expect(opts.headers['X-CSRF-Token']).toBe('tok');
    expect(opts.headers['Content-Type']).toBeUndefined();
    expect(opts.body).toBeUndefined();
  });

  it('dead-letters a 4xx rejection so it does not silently retry forever', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    globalThis.fetch = vi.fn(async () => reply(400));

    const r = await OB.drain('/api');

    expect(r.ok).toBe(0);
    expect(r.failed).toBe(1);
    expect(await OB.count()).toBe(0);
    expect(await OB.failedCount()).toBe(1);
  });

  it('keeps the entry on a 5xx for a later retry', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    globalThis.fetch = vi.fn(async () => reply(503));

    const r = await OB.drain('/api');

    expect(r.ok).toBe(0);
    expect(r.failed).toBe(0);
    expect(await OB.count()).toBe(1);
    expect(await OB.failedCount()).toBe(0);
  });

  it('keeps the entry and aborts on a 401 (re-login required)', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    await OB.enqueue({ method: 'PUT', path: '/transactions/2', body: { amount: 5 } });
    const fetchMock = vi.fn(async () => reply(401));
    globalThis.fetch = fetchMock;

    const r = await OB.drain('/api');

    expect(r.ok).toBe(0);
    expect(r.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1); // aborts, doesn't burn the rest
    expect(await OB.count()).toBe(2);
    expect(await OB.failedCount()).toBe(0);
  });

  it('requeueFailed moves dead-lettered entries back into the outbox', async () => {
    OB.setCsrfToken('tok');
    // Dead-letter one entry via a 4xx, then requeue it.
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    globalThis.fetch = vi.fn(async () => reply(403));
    await OB.drain('/api');
    expect(await OB.failedCount()).toBe(1);
    expect(await OB.count()).toBe(0);

    const n = await OB.requeueFailed();

    expect(n).toBe(1);
    expect(await OB.failedCount()).toBe(0);
    expect(await OB.count()).toBe(1); // back in the outbox for the next drain
    // and the requeued entry replays cleanly once the cause is gone
    globalThis.fetch = vi.fn(async () => reply(200));
    const r = await OB.drain('/api');
    expect(r.ok).toBe(1);
    expect(await OB.count()).toBe(0);
  });

  it('stops on a network error, keeping the entry queued', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'PUT', path: '/transactions/1', body: { amount: 27 } });
    globalThis.fetch = vi.fn(async () => {
      throw new Error('offline');
    });

    const r = await OB.drain('/api');

    expect(r.ok).toBe(0);
    expect(r.failed).toBe(0);
    expect(r.interrupted).toBe(true);
    expect(await OB.count()).toBe(1);
    expect(await OB.failedCount()).toBe(0);
  });

  it('marks every replay, so the service worker does not queue it again', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'DELETE', path: '/transactions/9', body: null });
    const fetchMock = vi.fn(async () => reply(204));
    globalThis.fetch = fetchMock;

    const r = await OB.drain('/api');

    expect(fetchMock.mock.calls[0][1].headers[OB.REPLAY_HEADER]).toBe('1');
    expect(r.interrupted).toBe(false);
  });

  it('keeps the order when the network drops during the replay', async () => {
    OB.setCsrfToken('tok');
    for (const n of [1, 2, 3]) {
      await OB.enqueue({ method: 'PUT', path: `/transactions/${n}`, body: { n } });
    }
    globalThis.fetch = vi.fn(async (url) => {
      if (url.endsWith('/2')) throw new Error('offline');
      return reply(200);
    });

    expect(await OB.drain('/api')).toEqual({ ok: 1, failed: 0, interrupted: true });
    expect((await OB.all()).map((e) => e.path)).toEqual(['/transactions/2', '/transactions/3']);
  });
});

// The page, a second tab and the worker's Background Sync can all start a
// replay; sharing one lock keeps an entry from being sent twice.
describe('PocketLogOutbox.drain — one replay at a time', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('leaves the entries to a replay already under way', async () => {
    let held = false;
    vi.stubGlobal('navigator', {
      locks: {
        async request(_name, opts, cb) {
          expect(opts.ifAvailable).toBe(true);
          if (held) return cb(null);
          held = true;
          try {
            return await cb({});
          } finally {
            held = false;
          }
        },
      },
    });
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'DELETE', path: '/goals/1', body: null });
    globalThis.fetch = vi.fn(async () => reply(204));

    const [first, second] = await Promise.all([OB.drain('/api'), OB.drain('/api')]);

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ ok: 1 });
    expect(second).toEqual({ ok: 0, failed: 0, interrupted: false, busy: true });
    expect(await OB.count()).toBe(0);
  });
});

describe('PocketLogOutbox.failedRemove', () => {
  it('removes exactly one dead-lettered entry, leaving the rest', async () => {
    OB.setCsrfToken('tok');
    await OB.enqueue({ method: 'POST', path: '/transactions', body: { a: 1 } });
    await OB.enqueue({ method: 'DELETE', path: '/transactions/7', body: null });
    globalThis.fetch = vi.fn(async () => reply(422));
    await OB.drain('/api');

    const before = await OB.failedAll();
    expect(before.length).toBe(2);

    await OB.failedRemove(before[0].id);
    const after = await OB.failedAll();
    expect(after.length).toBe(1);
    expect(after[0].id).toBe(before[1].id);
  });
});
