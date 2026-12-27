/**
 * Phase 3 — the service worker and the private asset catalog
 * (Evoni, 2026-12-19).
 *
 * The real public/sw.js is loaded into a sandbox with a fake Cache Storage and
 * a fake network, and its own listeners are dispatched. Nothing here runs a
 * browser; what a browser must still confirm is listed in the Playwright plan.
 *
 * What must hold:
 *   - /api/v1/assets and everything under it is network only, with the
 *     browser's own cache bypassed; nothing is written to a cache and nothing
 *     is read back from one;
 *   - that check happens BEFORE the navigation branch, so typing the path into
 *     the address bar is not cached and is never answered with the application
 *     shell;
 *   - the match follows what the server accepts: any casing, a trailing slash,
 *     any query string, any descendant;
 *   - activation and an identity transition remove protected answers that were
 *     already kept, and await that work;
 *   - nothing else in any cache is touched: the build files, the offline
 *     stories, the creative drafts all stay.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { vi, describe, test, expect, beforeEach } from 'vitest';

const SW_SOURCE = readFileSync('public/sw.js', 'utf8');

/** The worker's own cache generation, read from the worker itself so these
 *  tests follow the implementation instead of a literal that must be edited
 *  on every bump. A generation change is a deployment concern, not a test
 *  concern: what must stay true is the behaviour, not the name. */
const CACHE_NAME = SW_SOURCE.match(/^const CACHE_NAME = '([^']+)';$/m)[1];
/** Read from the implementation for the same reason as the generation name. */
const STORY_CACHE_NAME = SW_SOURCE.match(/^const STORY_CACHE = '([^']+)';$/m)[1];
const ORIGIN = 'https://studio.example.invalid';

/** A Cache Storage that remembers what it was told, so the test can look. */
const makeCaches = (initial = {}) => {
  const store = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  // Every Cache Storage operation the worker performs, in order. This is how a
  // test proves a cache path was never ENTERED, rather than only that the
  // cache ended up empty -- the two are different claims.
  const ops = [];
  // Every write and removal, so completion can be awaited instead of timed.
  const pending = [];
  const track = (promise) => { pending.push(promise); return promise; };
  // The open is tracked too: a branch that does open().then(put) queues its
  // put only once the open has resolved, so draining must start with the open.
  const open = (name) => track((async () => {
    ops.push({ op: 'caches.open', name });
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    const keyOf = (req) => (typeof req === 'string' ? req : req.url);
    return {
      keys: async () => { ops.push({ op: 'cache.keys', name }); return [...entries.keys()].map((url) => ({ url })); },
      match: async (req) => { ops.push({ op: 'cache.match', name, url: keyOf(req) }); return entries.get(keyOf(req)); },
      put: (req, res) => track((async () => { ops.push({ op: 'cache.put', name, url: keyOf(req) }); entries.set(keyOf(req), res); })()),
      delete: (req) => track((async () => { ops.push({ op: 'cache.delete', name, url: keyOf(req) }); return entries.delete(keyOf(req)); })()),
    };
  })());
  return {
    store,
    ops,
    /** Operations that touched a cache ENTRY, ignoring bookkeeping like keys(). */
    entryOps: () => ops.filter((o) => o.op === 'cache.match' || o.op === 'cache.put' || o.op === 'cache.delete' || o.op === 'caches.match'),
    /** Drain every queued cache operation, including ones queued by an earlier
     *  one resolving. Deterministic: it waits on the operations themselves. */
    async settleOps() {
      for (let pass = 0; pending.length && pass < 20; pass += 1) {
        await Promise.allSettled(pending.splice(0));
      }
    },
    api: {
      keys: async () => { ops.push({ op: 'caches.keys' }); return [...store.keys()]; },
      open,
      delete: async (name) => { ops.push({ op: 'caches.delete', name }); return store.delete(name); },
      match: async (req) => {
        const url = typeof req === 'string' ? req : req.url;
        ops.push({ op: 'caches.match', url });
        for (const entries of store.values()) if (entries.has(url)) return entries.get(url);
        return undefined;
      },
    },
  };
};

/** Load the real worker with the fakes it should use. */
const loadWorker = ({ caches: cachesApi, fetch: fetchImpl }) => {
  const listeners = {};
  const self = {
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}) },
    location: { origin: ORIGIN },
  };
  const sandbox = { self, caches: cachesApi, fetch: fetchImpl, Response, Request, URL, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SW_SOURCE, sandbox);

  const fire = (type, event) => Promise.all((listeners[type] || []).map((fn) => fn(event)));
  /** Promises the worker asked the browser to keep it alive for. */
  const extended = [];
  return {
    self,
    extended,
    /** Wait for everything the worker extended the event's life for. */
    async settle() { await Promise.all(extended.splice(0)); },
    /** Dispatch a fetch and return what the worker answered with, or null when it declined. */
    async handleFetch(request) {
      let answered = null;
      await fire('fetch', {
        request,
        respondWith: (pr) => { answered = pr; },
        waitUntil: (pr) => extended.push(pr),
      });
      return answered ? await answered : null;
    },
    async activate() {
      const waited = [];
      await fire('activate', { waitUntil: (p) => waited.push(p) });
      expect(waited.length).toBeGreaterThan(0);   // the cleanup is awaited, not fire-and-forget
      await Promise.all(waited);
    },
    /**
     * Dispatch a message and return whatever the worker posted back.
     *
     * With `awaitReply`, this waits for the worker's ACTUAL postMessage call
     * rather than for a delay: the promise below is resolved by the worker
     * itself, from inside its own handler. A branch that never replies makes
     * this time out, which is the correct failure, not a silent pass.
     *
     * It is needed because the story-list branch is fire-and-forget: it does
     * its work inside caches.open(...).then(...) without waitUntil, so the
     * handler returns before the reply exists. That is a property of the
     * production worker, recorded as a lifecycle limitation rather than
     * papered over here -- NOT changed in this round.
     */
    async message(data, { awaitReply = false } = {}) {
      const waited = [];
      const posted = [];
      let sawReply;
      const replied = new Promise((resolve) => { sawReply = resolve; });
      await fire('message', {
        data,
        source: { postMessage: (m) => { posted.push(m); sawReply(m); } },
        waitUntil: (p) => waited.push(p),
      });
      await Promise.all(waited);
      if (awaitReply) await replied;
      return posted;
    },
  };
};

const req = (path, { mode = 'cors', method = 'GET' } = {}) => ({ url: `${ORIGIN}${path}`, mode, method });

const okJson = (body = { status: 'SUCCESS', data: [] }) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

let netCalls;
let fetchImpl;
beforeEach(() => {
  netCalls = [];
  fetchImpl = vi.fn(async (request, init) => {
    netCalls.push({ url: typeof request === 'string' ? request : request.url, init });
    return okJson();
  });
});

/** Every path the server would route to the asset catalog. */
const PROTECTED_PATHS = [
  '/api/v1/assets',
  '/api/v1/assets/',
  '/api/v1/assets?limit=50&offset=0',
  '/api/v1/assets/?show_id=show-1',
  '/API/V1/ASSETS',
  '/Api/V1/Assets/',
  '/api/v1/assets/eligible?role=BG.MAIN',
  '/api/v1/assets/by-folder?folders=LALA',
  '/api/v1/assets/approved/PROMO_LALA',
  '/api/v1/assets/pending',
  '/api/v1/assets/labels',
  '/api/v1/assets/11111111-1111-4111-8111-111111111111',
  '/api/v1/assets/11111111-1111-4111-8111-111111111111/usage',
  '/api/v1/assets/11111111-1111-4111-8111-111111111111/download/raw',
  '/api/v1/assets/11111111-1111-4111-8111-111111111111/download/processed?inline=1',
  '/api/v1/assets/config/check',
];

describe('protected paths are network only', () => {
  test.each(PROTECTED_PATHS)('%s goes to the network with the browser cache bypassed', async (path) => {
    const { api, store } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const res = await sw.handleFetch(req(path));

    expect(res.status).toBe(200);
    expect(netCalls).toHaveLength(1);
    expect(netCalls[0].init).toMatchObject({ cache: 'no-store' });
    // Nothing was written anywhere.
    for (const entries of store.values()) expect([...entries.keys()]).toEqual([]);
  });

  test.each(PROTECTED_PATHS)('%s is not answered from a cache, even when one holds it', async (path) => {
    const url = `${ORIGIN}${path}`;
    const { api } = makeCaches({ [CACHE_NAME]: { [url]: okJson({ leaked: true }) } });
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const res = await sw.handleFetch(req(path));
    expect(netCalls).toHaveLength(1);
    expect(await res.json()).toEqual({ status: 'SUCCESS', data: [] });
  });

  test('an unreachable network answers as an API, never with the application shell', async () => {
    const shell = new Response('<!doctype html><title>LalaVerse</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    const { api } = makeCaches({ [CACHE_NAME]: { [`${ORIGIN}/index.html`]: shell } });
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const sw = loadWorker({ caches: api, fetch: offline });

    const res = await sw.handleFetch(req('/api/v1/assets'));
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ error: 'offline', code: 'OFFLINE_PROTECTED' });
    expect(body).not.toContain('doctype');   // the shell was in the cache and was not used
  });

  test('a direct navigation to a protected path is protected too, before the navigation branch', async () => {
    const shell = new Response('<!doctype html><title>LalaVerse</title>', { status: 200 });
    const { api, store } = makeCaches({ [CACHE_NAME]: { [`${ORIGIN}/index.html`]: shell } });
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req('/api/v1/assets/11111111-1111-4111-8111-111111111111/download/raw', { mode: 'navigate' }));
    expect(res.status).toBe(200);
    expect(netCalls[0].init).toMatchObject({ cache: 'no-store' });
    // The navigation branch would have cached the page; nothing was cached.
    expect([...store.get(CACHE_NAME).keys()]).toEqual([`${ORIGIN}/index.html`]);
  });

  test('a navigation to a protected path offline is a 503 JSON, not index.html', async () => {
    const shell = new Response('<!doctype html><title>LalaVerse</title>', { status: 200 });
    const { api } = makeCaches({ [CACHE_NAME]: { [`${ORIGIN}/index.html`]: shell } });
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const sw = loadWorker({ caches: api, fetch: offline });

    const res = await sw.handleFetch(req('/api/v1/assets', { mode: 'navigate' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'offline', code: 'OFFLINE_PROTECTED' });
  });
});

describe('what is not protected is network only too, and the shell still is not', () => {
  // CHANGED BY OPTION C, and this is the change. Every /api/ path was cached
  // here before; none is now. A build file is NOT an API path and keeps its
  // own cache-first behaviour untouched -- that distinction is the test.
  test.each([
    ['/api/v1/episodes', 'another API read'],
    ['/api/v1/assetsomething', 'a path that only starts like the catalog'],
    ['/api/v1/scene-assets', 'a different route whose name contains assets'],
  ])('%s (%s) is answered from the network and never stored', async (path) => {
    const { api, store, entryOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    await sw.handleFetch(req(path));
    await sw.settle();

    expect(netCalls).toHaveLength(1);
    expect(netCalls[0].init).toEqual({ cache: 'no-store' });
    expect(entryOps()).toEqual([]);                        // no cache path entered
    expect(store.has(CACHE_NAME)).toBe(false);
  });

  test('/assets/index-abc123.js (a hashed build file) is still cached as it was', async () => {
    const path = '/assets/index-abc123.js';
    const { api, store, settleOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    await sw.handleFetch(req(path));
    await settleOps();

    expect(netCalls[0].init).toBeUndefined();              // not the API gate
    expect([...store.get(CACHE_NAME).keys()]).toContain(`${ORIGIN}${path}`);
  });

  test('a POST to a protected path is left to the page, as every non-GET is', async () => {
    const { api } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const answered = await sw.handleFetch(req('/api/v1/assets', { method: 'POST' }));
    expect(answered).toBeNull();
    expect(netCalls).toHaveLength(0);
  });
});

describe('answers already kept are removed, and nothing else is', () => {
  const populated = () => makeCaches({
    [CACHE_NAME]: {
      [`${ORIGIN}/api/v1/assets`]: okJson({ leaked: 'list' }),
      [`${ORIGIN}/api/v1/assets?limit=50`]: okJson({ leaked: 'list with a query' }),
      [`${ORIGIN}/api/v1/assets/abc/download/raw`]: okJson({ leaked: 'a signed link' }),
      [`${ORIGIN}/API/V1/Assets/pending`]: okJson({ leaked: 'odd casing' }),
      [`${ORIGIN}/api/v1/episodes`]: okJson({ kept: 'episodes' }),
      [`${ORIGIN}/index.html`]: new Response('<!doctype html>', { status: 200 }),
      [`${ORIGIN}/assets/index-abc123.js`]: new Response('console.log(1)', { status: 200 }),
    },
    'lalaverse-stories-v1': {
      '/offline-stories/story-1': okJson({ title: 'Before Lala, chapter 1' }),
    },
    'lalaverse-drafts': {
      '/drafts/scene-7': okJson({ draft: 'a scene in progress' }),
    },
  });

  test('activation drops every protected answer and keeps the rest', async () => {
    const { api, store } = populated();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    await sw.activate();

    expect([...store.get(CACHE_NAME).keys()].sort()).toEqual([
      `${ORIGIN}/api/v1/episodes`,
      `${ORIGIN}/assets/index-abc123.js`,
      `${ORIGIN}/index.html`,
    ].sort());
    // The stories cache is untouched…
    expect([...store.get('lalaverse-stories-v1').keys()]).toEqual(['/offline-stories/story-1']);
    // …and the drafts cache, which activation's old rule would delete whole,
    // is where the worker's own name list decides — but either way no protected
    // answer survives anywhere.
    for (const entries of store.values()) {
      for (const url of entries.keys()) expect(url.toLowerCase()).not.toContain('/api/v1/assets');
    }
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });

  test('an identity transition drops them too, and says how many', async () => {
    const { api, store } = populated();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const posted = await sw.message({ type: 'IDENTITY_CHANGED' });

    expect(posted).toEqual([{ type: 'PROTECTED_PURGED', removed: 4 }]);
    for (const entries of store.values()) {
      for (const url of entries.keys()) expect(url.toLowerCase()).not.toContain('/api/v1/assets');
    }
    // Everything else is still there, in every cache.
    expect([...store.get('lalaverse-stories-v1').keys()]).toEqual(['/offline-stories/story-1']);
    expect([...store.get('lalaverse-drafts').keys()]).toEqual(['/drafts/scene-7']);
    expect([...store.get(CACHE_NAME).keys()]).toContain(`${ORIGIN}/index.html`);
  });

  test('the purge is awaited, so the app can wait for it before showing the new account anything', async () => {
    const { api } = populated();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const posted = await sw.message({ type: 'PURGE_PROTECTED' });
    expect(posted[0].type).toBe('PROTECTED_PURGED');
  });

  test('no cache is ever deleted whole by the purge', async () => {
    const { api, store } = populated();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    await sw.message({ type: 'IDENTITY_CHANGED' });
    expect([...store.keys()].sort()).toEqual(['lalaverse-drafts', 'lalaverse-stories-v1', CACHE_NAME]);
  });

  test('the story messages still work and are not disturbed', async () => {
    const { api, store } = populated();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    await sw.message({ type: 'CACHE_STORY', payload: { id: 'story-2', title: 'Chapter 2' } });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect([...store.get('lalaverse-stories-v1').keys()]).toContain('/offline-stories/story-2');
  });
});

// ──────────────────────────────────────────────────────────────────────────
// P1/P2: the other protected production families, and the generic API branch.
// ──────────────────────────────────────────────────────────────────────────

const EP = '22222222-2222-4222-8222-222222222222';

/** One path per newly protected family, in the shapes the server would route. */
const NEWLY_PROTECTED_PATHS = [
  `/api/v1/episode-clips/${EP}`,
  `/api/v1/episode-clips/${EP}?since=12`,
  '/api/v1/voice-studio/status',
  `/api/v1/voice-studio/${EP}/studio`,
  `/api/v1/voice-studio/${EP}/playable`,
  `/api/v1/voice-studio/${EP}/takes`,
  `/api/v1/voice-studio/${EP}/approvals/history`,
  `/api/v1/voice-footage/${EP}/status`,
  `/api/v1/script-voice-clips/${EP}`,
  `/api/v1/episodes/${EP}/edit`,
  `/api/v1/episodes/${EP}/edit/`,
  `/api/v1/episodes/${EP}/edit/mix`,
  `/api/v1/episodes/${EP}/edit/versions/33333333-3333-4333-8333-333333333333/manifest?purpose=final`,
  `/API/V1/EPISODES/${EP}/EDIT/MIX`,
  '/api/v1/export/status/job-1',
  '/api/v1/exports',
  '/api/v1/export/download/job-1',
  '/api/v1/export/file/job-1?preview=true',
  '/api/v1/export/book/44444444-4444-4444-8444-444444444444/meta',
  '/api/v1/export/book/44444444-4444-4444-8444-444444444444/docx',
  '/api/v1/export/book/44444444-4444-4444-8444-444444444444/pdf',
];

/** Paths that must NOT be treated as protected: ordinary reads next door. */
const NEIGHBOURING_PATHS = [
  '/api/v1/episodes',
  `/api/v1/episodes/${EP}`,
  `/api/v1/episodes/${EP}/edited`,
  `/api/v1/episodes/${EP}/editor`,
  '/api/v1/assetsomething',
  '/api/v1/exported-things',
  '/api/v1/voice-studios',
  '/api/v1/shows',
  '/api/v1/health',
];

describe('P1/P2 — every protected production family is network only', () => {
  test.each(NEWLY_PROTECTED_PATHS)('%s is answered from the network and never stored', async (path) => {
    const { api, store } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req(path));

    expect(res.status).toBe(200);
    expect(netCalls).toHaveLength(1);
    expect(netCalls[0].init).toEqual({ cache: 'no-store' });
    // Nothing anywhere in Cache Storage.
    expect([...store.values()].flatMap((entries) => [...entries.keys()])).toEqual([]);
  });

  test.each(NEWLY_PROTECTED_PATHS)('%s is answered as an API when the network is away, never with the shell', async (path) => {
    const shell = new Response('<!doctype html><title>LalaVerse</title>', { headers: { 'Content-Type': 'text/html' } });
    const { api } = makeCaches({ [CACHE_NAME]: { [`${ORIGIN}/index.html`]: shell } });
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const sw = loadWorker({ caches: api, fetch: offline });

    const res = await sw.handleFetch(req(path));

    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual({ error: 'offline', code: 'OFFLINE_PROTECTED' });
  });

  test.each(NEWLY_PROTECTED_PATHS)('%s already kept by an older worker is purged on activation', async (path) => {
    const url = `${ORIGIN}${path}`;
    const { api, store } = makeCaches({
      'lalaverse-v5': { [url]: okJson({ leaked: true }) },
      [CACHE_NAME]: { [url]: okJson({ leaked: true }), [`${ORIGIN}/index.html`]: okJson() },
      'lalaverse-stories-v1': { '/offline-stories/story-1': okJson({ id: 'story-1' }) },
    });
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    await sw.activate();

    expect([...store.get(CACHE_NAME).keys()]).toEqual([`${ORIGIN}/index.html`]);
    expect([...store.get('lalaverse-stories-v1').keys()]).toEqual(['/offline-stories/story-1']);
  });

  test.each(NEWLY_PROTECTED_PATHS)('%s already kept is purged when the identity changes', async (path) => {
    const url = `${ORIGIN}${path}`;
    const { api, store } = makeCaches({ [CACHE_NAME]: { [url]: okJson({ leaked: true }) } });
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const posted = await sw.message({ type: 'IDENTITY_CHANGED' });

    expect(posted).toEqual([{ type: 'PROTECTED_PURGED', removed: 1 }]);
    expect([...store.get(CACHE_NAME).keys()]).toEqual([]);
  });

  test.each(NEIGHBOURING_PATHS)('%s is NOT protected, but is still network only', async (path) => {
    // The protected/unprotected distinction now decides only WHICH offline
    // answer a path gets, not whether it may be stored. Nothing API-shaped is.
    const { api, store, entryOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req(path));
    await sw.settle();

    expect(res.status).toBe(200);
    expect(netCalls[0].init).toEqual({ cache: 'no-store' });
    expect(entryOps()).toEqual([]);
    expect(store.has(CACHE_NAME)).toBe(false);
  });
});

/** Cache Storage whose put and delete can each be held open, or made to fail. */
const makeGatedCaches = (initial = {}) => {
  const store = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  const keyOf = (r) => (typeof r === 'string' ? r : r.url);
  const gates = { put: null, delete: null };
  const failing = { put: false, delete: false };
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    return {
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      match: async (r) => entries.get(keyOf(r)),
      put: async (r, res) => {
        if (gates.put) await gates.put.promise;
        if (failing.put) throw new Error('cache put failed');
        entries.set(keyOf(r), res);
      },
      delete: async (r) => {
        if (gates.delete) await gates.delete.promise;
        if (failing.delete) throw new Error('cache delete failed');
        return entries.delete(keyOf(r));
      },
    };
  };
  return {
    store,
    failing,
    /** Hold an operation open; the returned function lets it through. */
    openGate(which) {
      let release;
      const promise = new Promise((resolve) => { release = resolve; });
      gates[which] = { promise };
      return () => { gates[which] = null; release(); };
    },
    api: {
      keys: async () => [...store.keys()],
      open,
      delete: async (name) => store.delete(name),
      match: async (r) => {
        for (const entries of store.values()) if (entries.has(keyOf(r))) return entries.get(keyOf(r));
        return undefined;
      },
    },
  };
};

const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const NO_STORE_RES = () => new Response('{"fresh":true}', { status: 200, headers: { 'Cache-Control': 'no-store' } });


// ══════════════════════════════════════════════════════════════════════════
// OPTION C — outcome-based coverage.
//
// The Option A machinery these replace is gone from the worker: there is no
// prohibition set, no Cache-Control storage parser, no generic write, removal
// or read helper. Their security intent is not dropped but strengthened --
// "an answer declaring no-store is not written down" becomes "no API answer is
// ever written down", which is a wider claim and a simpler one to prove.
//
// SIMULATION, NOT A BROWSER. Cache Storage, activation timing, page control
// and worker termination are all modelled here. Real-browser behaviour is a
// separate acceptance requirement.
// ══════════════════════════════════════════════════════════════════════════

const ADMIN_BODY = { profiles: [{ id: 1, private_reality: 'REDACTED-CATEGORY', followers: ['REDACTED-CATEGORY'] }] };
const PROFILES = '/api/v1/social-profiles';

describe('Option C — every API request is network only, whatever it looks like', () => {
  test.each([
    ['/api', 'the bare prefix'],
    ['/api/', 'the bare prefix with a slash'],
    ['/api/v1/shows', 'an ordinary read'],
    ['/api/v1/shows/', 'a trailing slash'],
    ['/api/v1/shows?page=2&q=lala', 'a query variant'],
    ['/API/V1/SHOWS', 'upper case'],
    ['/Api/V1/Shows/', 'mixed case with a slash'],
    ['/api/v1/assets', 'a protected family'],
    ['/api/v1/voice-studio/ep/playable', 'another protected family'],
    [PROFILES, 'the account-dependent profile list'],
  ])('%s (%s) reaches the network with no-store and touches no cache', async (path) => {
    const { api, store, entryOps, ops } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req(path));
    await sw.settle();

    expect(res.status).toBe(200);
    expect(netCalls).toHaveLength(1);
    expect(netCalls[0].init).toEqual({ cache: 'no-store' });
    expect(entryOps()).toEqual([]);
    expect(ops).toEqual([]);                      // not even caches.open
    expect(store.size).toBe(0);
  });

  test('a NAVIGATION to an API URL is gated too — the reason the gate is hoisted', async () => {
    // Below the navigation branch this would be cached there, and read back
    // offline through a global caches.match across every generation.
    const { api, store, entryOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req(PROFILES, { mode: 'navigate' }));
    await sw.settle();

    expect(res.status).toBe(200);
    expect(netCalls[0].init).toEqual({ cache: 'no-store' });
    expect(entryOps()).toEqual([]);
    expect(store.size).toBe(0);
  });

  test('concurrent requests for the same API path create no entry between them', async () => {
    const { api, store, entryOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    await Promise.all([
      sw.handleFetch(req('/api/v1/shows')),
      sw.handleFetch(req('/api/v1/shows')),
      sw.handleFetch(req('/api/v1/shows?page=2')),
    ]);
    await sw.settle();

    expect(netCalls).toHaveLength(3);
    expect(entryOps()).toEqual([]);
    expect(store.size).toBe(0);
  });

  test('nothing is cloned or buffered: the body the page receives is the one the network gave', async () => {
    const { api } = makeCaches();
    const body = JSON.stringify({ rows: [1, 2, 3] });
    const original = new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    const sw = loadWorker({ caches: api, fetch: vi.fn(async () => original) });

    const res = await sw.handleFetch(req('/api/v1/shows'));

    expect(res).toBe(original);                   // the same object, not a clone
    expect(res.bodyUsed).toBe(false);             // and nothing read it on the way
    expect(await res.text()).toBe(body);
  });
});

describe('Option C — a real server answer is the server`s, not the worker`s', () => {
  test.each([[401, 'Unauthorized'], [403, 'Forbidden'], [404, 'Not Found'], [422, 'Unprocessable'], [500, 'Server Error']])(
    'a %i passes through untouched and is never stored',
    async (status) => {
      const { api, store, entryOps } = makeCaches();
      const serverBody = JSON.stringify({ error: 'from the server', status });
      const sw = loadWorker({
        caches: api,
        fetch: vi.fn(async () => new Response(serverBody, { status, headers: { 'Content-Type': 'application/json' } })),
      });

      const res = await sw.handleFetch(req('/api/v1/episodes/ep-1/edit/mix'));
      await sw.settle();

      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: 'from the server', status });
      expect(entryOps()).toEqual([]);
      expect(store.size).toBe(0);
    },
  );

  test('a server error is NOT converted into an offline answer', async () => {
    const { api } = makeCaches();
    const sw = loadWorker({
      caches: api,
      fetch: vi.fn(async () => new Response('{"error":"boom"}', { status: 500 })),
    });

    const res = await sw.handleFetch(req('/api/v1/shows'));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'boom' });   // not {error:'offline'}
  });

  test('a network rejection is truthful, and tells protected from generic', async () => {
    const { api } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) });

    const generic = await sw.handleFetch(req('/api/v1/shows'));
    expect(generic.status).toBe(503);
    expect(await generic.json()).toEqual({ error: 'offline' });

    const protectedAnswer = await sw.handleFetch(req('/api/v1/assets'));
    expect(protectedAnswer.status).toBe(503);
    expect(await protectedAnswer.json()).toEqual({ error: 'offline', code: 'OFFLINE_PROTECTED' });
    expect(protectedAnswer.headers.get('Cache-Control')).toBe('private, no-store');
  });
});

describe('Option C — a historical API body is never returned, wherever it sits', () => {
  const seeded = (generation) => makeCaches({
    [generation]: {
      [`${ORIGIN}${PROFILES}`]: okJson(ADMIN_BODY),
      [`${ORIGIN}/api/v1/assets`]: okJson({ leaked: 'catalog' }),
    },
  });

  test.each([
    [CACHE_NAME, 'the CURRENT generation'],
    ['lalaverse-v6', 'a PREVIOUS generation'],
    ['lalaverse-v5', 'an older generation still'],
  ])('a body seeded in %s (%s) is not served online', async (generation) => {
    const { api, store, entryOps } = seeded(generation);
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req(PROFILES));
    await sw.settle();

    expect(await res.json()).toEqual({ status: 'SUCCESS', data: [] });   // the network's
    expect(entryOps()).toEqual([]);                                      // never looked
    // The body is demonstrably still physically there. Not reachable is not
    // the same claim as not present, and only the first is established here.
    expect(store.get(generation).has(`${ORIGIN}${PROFILES}`)).toBe(true);
  });

  test.each([
    [CACHE_NAME, 'the CURRENT generation'],
    ['lalaverse-v6', 'a PREVIOUS generation'],
    ['lalaverse-v5', 'an older generation still'],
  ])('a body seeded in %s (%s) is not served OFFLINE either', async (generation) => {
    const { api, store, entryOps } = seeded(generation);
    const sw = loadWorker({ caches: api, fetch: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) });

    const generic = await sw.handleFetch(req(PROFILES));
    const prot = await sw.handleFetch(req('/api/v1/assets'));

    expect(generic.status).toBe(503);
    expect(await generic.json()).toEqual({ error: 'offline' });
    expect(prot.status).toBe(503);
    expect(entryOps()).toEqual([]);
    expect(store.get(generation).size).toBe(2);
  });

  test('a RECREATED historical named cache is not read either', async () => {
    const { api, store, entryOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) });

    // The corrected worker cleans up, then something recreates v6 and puts a
    // body in it -- the Case B ordering, in one generation's terms.
    await sw.activate();
    const recreated = await api.open('lalaverse-v6');
    await recreated.put(`${ORIGIN}${PROFILES}`, okJson(ADMIN_BODY));
    const opsBefore = entryOps().length;

    const res = await sw.handleFetch(req(PROFILES));

    expect(res.status).toBe(503);
    expect(entryOps()).toHaveLength(opsBefore);          // the worker added none
    expect(store.get('lalaverse-v6').has(`${ORIGIN}${PROFILES}`)).toBe(true);
  });
});

describe('Option C — refusal does not depend on a deletion, or on staying alive', () => {
  test('a Cache Storage whose delete always fails changes nothing', async () => {
    const url = `${ORIGIN}${PROFILES}`;
    const gated = makeGatedCaches({ [CACHE_NAME]: { [url]: okJson(ADMIN_BODY) } });
    gated.failing.delete = true;
    const sw = loadWorker({ caches: gated.api, fetch: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) });

    const res = await sw.handleFetch(req(PROFILES));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'offline' });
    // Still physically present, and still never served. Under Option A this
    // was the unresolved case; here there is nothing for it to resolve.
    expect(gated.store.get(CACHE_NAME).has(url)).toBe(true);
  });

  test('a FRESH worker over the same store still refuses — restart carries no state', async () => {
    const url = `${ORIGIN}${PROFILES}`;
    const gated = makeGatedCaches({ [CACHE_NAME]: { [url]: okJson(ADMIN_BODY) } });
    gated.failing.delete = true;

    const first = loadWorker({ caches: gated.api, fetch: vi.fn(async () => { throw new TypeError('x'); }) });
    expect((await first.handleFetch(req(PROFILES))).status).toBe(503);

    // A new worker instance over the same Cache Storage: the Option A failure
    // mode was that memory held the refusal and a restart lost it.
    const restarted = loadWorker({ caches: gated.api, fetch: vi.fn(async () => { throw new TypeError('x'); }) });
    const res = await restarted.handleFetch(req(PROFILES));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'offline' });
    expect(gated.store.get(CACHE_NAME).has(url)).toBe(true);
  });
});

describe('Option C — an account change cannot reach the previous account`s answer', () => {
  test('a richer ADMIN answer left in the cache is unreachable after the switch', async () => {
    const url = `${ORIGIN}${PROFILES}`;
    const { api, store, entryOps } = makeCaches({ [CACHE_NAME]: { [url]: okJson(ADMIN_BODY) } });
    const sw = loadWorker({ caches: api, fetch: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) });

    const posted = await sw.message({ type: 'IDENTITY_CHANGED' });
    expect(posted[0].type).toBe('PROTECTED_PURGED');

    const res = await sw.handleFetch(req(PROFILES));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'offline' });

    // RECORDED, NOT HIDDEN: the purge removes PROTECTED paths only, and this
    // path is not one, so the entry survives the switch. It is unreachable
    // because the worker reads no API cache at all -- not because it is gone.
    expect(store.get(CACHE_NAME).has(url)).toBe(true);
    expect(entryOps().some((o) => o.op === 'cache.match' && o.url === url)).toBe(false);
  });

  test('this is the worker only, and says nothing about state held elsewhere', async () => {
    // localStorage, IndexedDB and in-page state are outside this worker and
    // outside this test. Consumer-state isolation is a separate requirement.
    const { api } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const posted = await sw.message({ type: 'PURGE_PROTECTED' });
    expect(posted[0]).toMatchObject({ type: 'PROTECTED_PURGED' });
  });
});

describe('Option C — everything that was meant to persist still does', () => {
  test('a navigation still caches the shell and still falls back to it', async () => {
    const { api, store, settleOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    await sw.handleFetch(req('/world-admin', { mode: 'navigate' }));
    await settleOps();
    expect([...store.get(CACHE_NAME).keys()]).toEqual([`${ORIGIN}/world-admin`]);

    const offlineSw = loadWorker({ caches: api, fetch: vi.fn(async () => { throw new TypeError('x'); }) });
    const res = await offlineSw.handleFetch(req('/world-admin', { mode: 'navigate' }));
    expect(res.status).toBe(200);
  });

  test('a hashed asset is still served from the cache first', async () => {
    const asset = `${ORIGIN}/assets/index-abc123.js`;
    const { api } = makeCaches({ [CACHE_NAME]: { [asset]: new Response('cached build', { status: 200 }) } });
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req('/assets/index-abc123.js'));

    expect(await res.text()).toBe('cached build');
    expect(netCalls).toHaveLength(0);
  });

  test('saved stories are stored, listed and deleted as before', async () => {
    const { api, store, settleOps } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    const STORY = { id: 's1', title: 'A Scene', text: 'words', metadata: { tone: 'warm' } };

    // Stored through the real CACHE_STORY branch, drained to completion.
    await sw.message({ type: 'CACHE_STORY', payload: STORY });
    await settleOps();
    expect([...store.get(STORY_CACHE_NAME).keys()]).toEqual(['/offline-stories/s1']);

    // Listed through the real GET_CACHED_STORIES branch. The reply is awaited
    // because the worker posts it, not because a timer elapsed.
    const listed = await sw.message({ type: 'GET_CACHED_STORIES' }, { awaitReply: true });
    expect(listed).toHaveLength(1);
    expect(listed[0].type).toBe('CACHED_STORIES');
    expect(listed[0].stories.map((s) => s.id)).toEqual(['s1']);
    expect(listed[0].stories[0]).toMatchObject({ title: 'A Scene', text: 'words' });

    // Deleted through the real DELETE_CACHED_STORY branch.
    await sw.message({ type: 'DELETE_CACHED_STORY', payload: { id: 's1' } });
    await settleOps();
    expect([...store.get(STORY_CACHE_NAME).keys()]).toEqual([]);

    // And the list is then genuinely empty, read back the same way.
    const afterDelete = await sw.message({ type: 'GET_CACHED_STORIES' }, { awaitReply: true });
    expect(afterDelete[0]).toEqual({ type: 'CACHED_STORIES', stories: [] });
  });

  test('LIMITATION — the story-list branch has no waitUntil of its own', async () => {
    // RECORDED, NOT FIXED (D8-2L §3). The worker answers GET_CACHED_STORIES
    // from inside caches.open(...).then(...) with no waitUntil, so the browser
    // is not asked to keep it alive until the reply is posted. The harness
    // above waits for that reply; a real browser is under no obligation to let
    // it happen if the worker is terminated first. This asserts the shape of
    // the implementation so the limitation is not lost, and it is a browser
    // acceptance item, not a simulation one.
    expect(SW_SOURCE).toContain("if (type === 'GET_CACHED_STORIES')");
    const branch = SW_SOURCE.slice(SW_SOURCE.indexOf("if (type === 'GET_CACHED_STORIES')"));
    const body = branch.slice(0, branch.indexOf("if (type === 'DELETE_CACHED_STORY')"));
    expect(body).toContain('caches.open(STORY_CACHE)');
    expect(body).not.toContain('waitUntil');
  });

  test('activation still deletes old generations and keeps the stories', async () => {
    const { api, store } = makeCaches({
      'lalaverse-v5': { [`${ORIGIN}/api/v1/assets`]: okJson({ leaked: true }) },
      'lalaverse-v6': { [`${ORIGIN}${PROFILES}`]: okJson(ADMIN_BODY) },
      [STORY_CACHE_NAME]: { '/offline-stories/s1': okJson({ id: 's1' }) },
    });
    const sw = loadWorker({ caches: api, fetch: fetchImpl });

    await sw.activate();

    expect([...store.keys()]).toEqual([STORY_CACHE_NAME]);
    expect([...store.get(STORY_CACHE_NAME).keys()]).toEqual(['/offline-stories/s1']);
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });
});
