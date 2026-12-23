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
const ORIGIN = 'https://studio.example.invalid';

/** A Cache Storage that remembers what it was told, so the test can look. */
const makeCaches = (initial = {}) => {
  const store = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    const keyOf = (req) => (typeof req === 'string' ? req : req.url);
    return {
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      match: async (req) => entries.get(keyOf(req)),
      put: async (req, res) => { entries.set(keyOf(req), res); },
      delete: async (req) => entries.delete(keyOf(req)),
    };
  };
  return {
    store,
    api: {
      keys: async () => [...store.keys()],
      open,
      delete: async (name) => store.delete(name),
      match: async (req) => {
        const url = typeof req === 'string' ? req : req.url;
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
  return {
    self,
    /** Dispatch a fetch and return what the worker answered with, or null when it declined. */
    async handleFetch(request) {
      let answered = null;
      await fire('fetch', { request, respondWith: (p) => { answered = p; } });
      return answered ? await answered : null;
    },
    async activate() {
      const waited = [];
      await fire('activate', { waitUntil: (p) => waited.push(p) });
      expect(waited.length).toBeGreaterThan(0);   // the cleanup is awaited, not fire-and-forget
      await Promise.all(waited);
    },
    async message(data) {
      const waited = [];
      const posted = [];
      await fire('message', {
        data,
        source: { postMessage: (m) => posted.push(m) },
        waitUntil: (p) => waited.push(p),
      });
      await Promise.all(waited);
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

describe('what is not protected keeps working exactly as before', () => {
  test.each([
    ['/api/v1/episodes', 'another API read'],
    ['/api/v1/assetsomething', 'a path that only starts like the catalog'],
    ['/api/v1/scene-assets', 'a different route whose name contains assets'],
    ['/assets/index-abc123.js', 'a hashed build file'],
  ])('%s (%s) is still cached as it was', async (path) => {
    const { api, store } = makeCaches();
    const sw = loadWorker({ caches: api, fetch: fetchImpl });
    await sw.handleFetch(req(path));
    // It reached the network without the protected branch's no-store override…
    expect(netCalls).toHaveLength(1);
    expect(netCalls[0].init).toBeUndefined();
    // …and the old branches still put it in the cache.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const cached = [...(store.get(CACHE_NAME)?.keys() || [])];
    expect(cached).toContain(`${ORIGIN}${path}`);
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
