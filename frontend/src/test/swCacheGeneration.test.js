/**
 * Cache-generation isolation for the asset-catalog service worker
 * (Evoni, 2026-12-23; D7-7E).
 *
 * WHAT THIS IS FOR. frontend/public/sw.js names one cache generation. Bumping
 * that name stops a worker of an EARLIER generation from inheriting a cache
 * written while the catalog protections were live. That is all it does, and
 * these tests are written to say so precisely.
 *
 * WHAT IT IS NOT. It is not emergency containment, and it does not make a
 * frontend rollback safe. The earlier worker has no concept of a protected
 * path: it caches every /api/ answer, so once it is active again it starts
 * writing protected answers afresh into its own generation. T6 asserts exactly
 * that, so the limitation is pinned here rather than assumed away.
 *
 * SIMULATION, NOT A BROWSER. These load the real worker sources into a sandbox
 * with a fake Cache Storage and a fake network and dispatch their listeners by
 * hand. A real install/waiting/active lifecycle, a real clients.claim() across
 * real tabs, and real eviction under storage pressure are NOT exercised here
 * and remain browser evidence. Requests and responses are synthetic throughout;
 * nothing here reaches a network, a bucket or a production material.
 *
 * The earlier worker is read from a checked-in fixture, never from public/, so
 * demonstrating its behaviour neither restores it nor weakens the current one.
 * There is no git dependency and no conditional skip: where the fixture is
 * missing or altered, these tests FAIL.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { vi, describe, test, expect, beforeEach } from 'vitest';

const ORIGIN = 'https://studio.example.invalid';

/** The worker in the tree, and its generation. */
const CURRENT_SOURCE = readFileSync('public/sw.js', 'utf8');
const CURRENT_CACHE = CURRENT_SOURCE.match(/^const CACHE_NAME = '([^']+)';$/m)[1];

/**
 * The worker as production last had it.
 *
 * PROVENANCE, recorded here rather than in the fixture, which is preserved
 * byte for byte and must not be annotated:
 *   commit  b12526fe8586c3cb6b75dad9de7aacca133a0803  (2026-12-05)
 *   path    frontend/public/sw.js  at that commit
 *   blob    d5d7d460a8878a5ef19a637aa12088609a69184e
 *   size    5341 bytes
 *   sha256  1196cc207b3ac878bfe81d49acbbd319249ece71d7aa2ec27626a9dc89f774cf
 *
 * It is checked in rather than read with `git show`, because CI checks out with
 * actions/checkout@v4 at its default depth of one commit, where that commit
 * does not exist. The integrity check below is what stands in for git: a
 * fixture that drifts by one byte fails it, so the tests cannot quietly start
 * describing some other worker.
 *
 * It is held under src/test/fixtures with a .txt extension so that it can never
 * be bundled, served from public/, imported as a module, collected as a test, or
 * registered as a service worker. THIS FIXTURE CONTAINS HISTORICAL INSECURE
 * BEHAVIOUR ON PURPOSE: it exists only to show what cache-generation isolation
 * does not fix. It is never loaded by the application.
 */
const PREVIOUS_FIXTURE = 'src/test/fixtures/sw-2026-12-05-b12526fe8.js.txt';
const PREVIOUS_BLOB = 'd5d7d460a8878a5ef19a637aa12088609a69184e';
const PREVIOUS_SHA256 = '1196cc207b3ac878bfe81d49acbbd319249ece71d7aa2ec27626a9dc89f774cf';
const PREVIOUS_BYTES = 5341;

const PREVIOUS_BUFFER = readFileSync(PREVIOUS_FIXTURE);
const PREVIOUS_SOURCE = PREVIOUS_BUFFER.toString('utf8');
const PREVIOUS_CACHE = PREVIOUS_SOURCE.match(/^const CACHE_NAME = '([^']+)';$/m)[1];

const STORY_CACHE = 'lalaverse-stories-v1';

/** A Cache Storage that remembers what it was told, so a test can look. */
const makeCaches = (initial = {}) => {
  const store = new Map(Object.entries(initial).map(([n, e]) => [n, new Map(Object.entries(e))]));
  const keyOf = (req) => (typeof req === 'string' ? req : req.url);
  // Every write and removal, so a fire-and-forget branch can be awaited for
  // completion rather than timed.
  const pending = [];
  const track = (promise) => { pending.push(promise); return promise; };
  // The open is tracked as well: a branch that does open().then(put) queues
  // its put only once the open has resolved, so draining must start with it.
  const open = (name) => track((async () => {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    return {
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      match: async (req) => entries.get(keyOf(req)),
      put: (req, res) => track((async () => { entries.set(keyOf(req), res); })()),
      delete: (req) => track((async () => entries.delete(keyOf(req)))()),
    };
  })());
  return {
    store,
    /** Drain every queued cache operation, including ones queued by an
     *  earlier one resolving. Deterministic: it waits on the operations
     *  themselves, never on a timer. */
    async settleOps() {
      for (let pass = 0; pending.length && pass < 20; pass += 1) {
        await Promise.allSettled(pending.splice(0));
      }
    },
    api: {
      keys: async () => [...store.keys()],
      open,
      delete: async (name) => store.delete(name),
      match: async (req) => {
        for (const entries of store.values()) if (entries.has(keyOf(req))) return entries.get(keyOf(req));
        return undefined;
      },
    },
  };
};

/** Load a worker SOURCE with the fakes it should use. */
const loadWorker = (source, { caches: cachesApi, fetch: fetchImpl }) => {
  const listeners = {};
  const self = {
    addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}) },
    location: { origin: ORIGIN },
  };
  const sandbox = { self, caches: cachesApi, fetch: fetchImpl, Response, Request, URL, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const fire = (type, event) => Promise.all((listeners[type] || []).map((fn) => fn(event)));
  /** Promises the worker asked the browser to keep it alive for. */
  const extended = [];
  return {
    self,
    extended,
    /** Wait for everything the worker extended an event's life for. */
    async settle() { await Promise.all(extended.splice(0)); },
    async handleFetch(request) {
      let answered = null;
      await fire('fetch', {
        request,
        respondWith: (p) => { answered = p; },
        waitUntil: (p) => extended.push(p),
      });
      return answered ? await answered : null;
    },
    async install() { await fire('install', {}); },
    async activate() {
      const waited = [];
      await fire('activate', { waitUntil: (p) => waited.push(p) });
      await Promise.all(waited);
      return waited.length;
    },
    async message(data) {
      const waited = []; const posted = [];
      await fire('message', { data, source: { postMessage: (m) => posted.push(m) }, waitUntil: (p) => waited.push(p) });
      await Promise.all(waited);
      return posted;
    },
  };
};

const req = (path, { mode = 'cors', method = 'GET' } = {}) => ({ url: `${ORIGIN}${path}`, mode, method });
const okJson = (body = { status: 'SUCCESS', data: [] }) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});
const PROTECTED = `${ORIGIN}/api/v1/assets`;
const PROTECTED_LINK = `${ORIGIN}/api/v1/assets/abc/download/raw`;
const HASHED = `${ORIGIN}/assets/index-abc123.js`;
const SHELL = `${ORIGIN}/index.html`;

/** A browser that has been using the EARLIER generation, with real content in it. */
const afterPreviousGeneration = () => makeCaches({
  [PREVIOUS_CACHE]: {
    [PROTECTED]: okJson({ leaked: 'catalog list' }),
    [PROTECTED_LINK]: okJson({ leaked: 'a signed link' }),
    [`${ORIGIN}/api/v1/episodes`]: okJson({ kept: 'episodes' }),
    [HASHED]: new Response('console.log(1)', { status: 200 }),
    [SHELL]: new Response('<!doctype html>', { status: 200 }),
  },
  [STORY_CACHE]: { '/offline-stories/story-1': okJson({ title: 'Before Lala, chapter 1' }) },
  'lalaverse-drafts': { '/drafts/scene-7': okJson({ draft: 'a scene in progress' }) },
});

let netCalls; let fetchImpl;
beforeEach(() => {
  netCalls = [];
  fetchImpl = vi.fn(async (request, init) => {
    netCalls.push({ url: typeof request === 'string' ? request : request.url, init });
    return okJson();
  });
});

describe('the historical fixture is the December 5 worker, byte for byte', () => {
  test('its size and SHA256 are exactly the recorded ones', () => {
    expect(PREVIOUS_BUFFER.length).toBe(PREVIOUS_BYTES);
    expect(createHash('sha256').update(PREVIOUS_BUFFER).digest('hex')).toBe(PREVIOUS_SHA256);
  });

  test('git would hash it as the historical blob, so it is that exact file', () => {
    // Git's object id over the stored bytes: this is what proves the fixture is
    // the commit's file and not a copy that was reformatted on the way in.
    const header = Buffer.from(`blob ${PREVIOUS_BUFFER.length}\0`, 'utf8');
    const oid = createHash('sha1').update(Buffer.concat([header, PREVIOUS_BUFFER])).digest('hex');
    expect(oid).toBe(PREVIOUS_BLOB);
  });

  test('it is not the current worker', () => {
    expect(PREVIOUS_SOURCE).not.toBe(CURRENT_SOURCE);
  });
});

describe('the two generations are actually different', () => {
  test('the tree names a later generation than the deployed worker', () => {
    // The fixture is the worker production last had (v5). The tree has moved
    // on twice since: to v6 with the asset protections, and to v7 with the
    // protected production families (P1/P2). The historical evidence below is
    // unchanged -- v5 is still what this fixture is, and still shows what
    // generation isolation does NOT fix.
    expect(PREVIOUS_CACHE).toBe('lalaverse-v5');
    expect(CURRENT_CACHE).toBe('lalaverse-v7');
    expect(CURRENT_CACHE).not.toBe(PREVIOUS_CACHE);
  });

  test('v6 is a PREVIOUS generation now, and is cleaned up like any other', async () => {
    // F2, corrected: activation DELETES. It does not create its own generation
    // merely by running -- v7 appears only when something is first stored in
    // it. The earlier expectation assumed otherwise and was wrong about the
    // implementation, not the other way round.
    expect(CURRENT_CACHE).not.toBe('lalaverse-v6');

    const { api, store, settleOps } = makeCaches({
      'lalaverse-v6': { [PROTECTED]: okJson({ leaked: 'catalog list' }), [SHELL]: okJson() },
      [STORY_CACHE]: { '/offline-stories/story-1': okJson({ id: 'story-1' }) },
    });
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: vi.fn(async () => okJson()) });

    await sw.activate();

    // The whole v6 generation is gone: nothing an older worker kept under it
    // can be read by this one, protected or not. The story cache is all that
    // is left, and its content is untouched.
    expect([...store.keys()]).toEqual([STORY_CACHE]);
    expect(store.has('lalaverse-v6')).toBe(false);
    expect(store.has(CURRENT_CACHE)).toBe(false);
    expect([...store.get(STORY_CACHE).keys()]).toEqual(['/offline-stories/story-1']);

    // And the current generation is created by the first eligible operation.
    // UNDER OPTION C THAT IS NO LONGER AN API READ: an API request writes
    // nothing at all, so a navigation is what brings the generation into
    // being. Awaited for completion rather than timed.
    await sw.handleFetch(req('/api/v1/shows'));
    await sw.settle();
    expect(store.has(CURRENT_CACHE)).toBe(false);          // the API wrote nothing

    await sw.handleFetch(req('/world-admin', { mode: 'navigate' }));
    await sw.settle();
    await settleOps();

    expect(store.has(CURRENT_CACHE)).toBe(true);
    expect([...store.get(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/world-admin`]);
    expect([...store.get(STORY_CACHE).keys()]).toEqual(['/offline-stories/story-1']);
  });

  test('the earlier worker has no protected-path concept at all', () => {
    expect(PREVIOUS_SOURCE).not.toContain('PROTECTED_API_PREFIX');
    expect(PREVIOUS_SOURCE).not.toContain('purgeProtectedResponses');
    expect(PREVIOUS_SOURCE).not.toContain('no-store');
    // …and it caches every /api/ answer it sees.
    expect(PREVIOUS_SOURCE).toContain("url.pathname.startsWith('/api/')");
  });
});

describe('T1 — forward activation, earlier generation to current', () => {
  test('activation deletes the earlier generation and does not invent the new one', async () => {
    const { api, store } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    const waits = await sw.activate();

    expect(waits).toBeGreaterThan(0);                  // the work is awaited
    expect(store.has(PREVIOUS_CACHE)).toBe(false);     // the old generation is gone, whole
    // The implementation does not open the new cache during activation, so it
    // must NOT be asserted into existence. It appears when a fetch fills it.
    expect(store.has(CURRENT_CACHE)).toBe(false);
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });

  // F2, corrected. This test used to drive an API read and expect the
  // generation to appear. Under Option C an API read writes nothing at all, so
  // the old assertion named a mechanism that no longer exists. The negative
  // half is KEPT and made explicit rather than dropped: it is now the point.
  test('an API request creates NO generation, and still answers from the network', async () => {
    const { api, store, settleOps } = makeCaches();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req('/api/v1/episodes'));
    await sw.settle();
    await settleOps();

    // The answer is the server's, intact…
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'SUCCESS', data: [] });   // the fetch mock's own body
    // …and nothing was created to hold it. Not the current generation, not
    // any other: Cache Storage is still completely empty.
    expect(store.has(CURRENT_CACHE)).toBe(false);
    expect([...store.keys()]).toEqual([]);
  });

  test('a NAVIGATION is what brings the current generation into being', async () => {
    const { api, store, settleOps } = makeCaches();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });

    const res = await sw.handleFetch(req('/world-admin', { mode: 'navigate' }));
    await sw.settle();
    await settleOps();

    expect(res.status).toBe(200);
    expect(store.has(CURRENT_CACHE)).toBe(true);
    expect([...store.get(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/world-admin`]);
  });

  test('both at once: activation clears, an API read adds nothing, a navigation fills', async () => {
    const { api, store, settleOps } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });

    // 1. Activation removes the previous generation and keeps the stories.
    await sw.activate();
    expect(store.has(PREVIOUS_CACHE)).toBe(false);
    expect(store.has(CURRENT_CACHE)).toBe(false);
    expect([...store.get(STORY_CACHE).keys()].length).toBeGreaterThan(0);
    const storiesAfterActivation = [...store.get(STORY_CACHE).keys()];

    // 2 and 3. An API read answers from the network and creates nothing.
    const apiRes = await sw.handleFetch(req('/api/v1/episodes'));
    await sw.settle();
    await settleOps();
    expect(apiRes.status).toBe(200);
    expect(store.has(CURRENT_CACHE)).toBe(false);

    // 4 and 5. A navigation creates the generation and is stored in it.
    const navRes = await sw.handleFetch(req('/world-admin', { mode: 'navigate' }));
    await sw.settle();
    await settleOps();
    expect(navRes.status).toBe(200);
    expect([...store.get(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/world-admin`]);

    // And the stories were never touched by any of it.
    expect([...store.get(STORY_CACHE).keys()]).toEqual(storiesAfterActivation);
  });
});

describe('T2 — deletion and purge are distinct mechanisms', () => {
  test('deletion alone removes the earlier generation\u2019s protected answers', async () => {
    const { api, store } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    await sw.activate();
    for (const entries of store.values()) {
      for (const url of entries.keys()) expect(url.toLowerCase()).not.toContain('/api/v1/assets');
    }
  });

  test('the purge is what clears protected answers inside the CURRENT generation', async () => {
    // Nothing of the earlier generation is present: deletion has nothing to do,
    // so anything removed here was removed by the purge.
    const { api, store } = makeCaches({
      [CURRENT_CACHE]: {
        [PROTECTED]: okJson({ leaked: 'list' }),
        [PROTECTED_LINK]: okJson({ leaked: 'a signed link' }),
        [`${ORIGIN}/api/v1/episodes`]: okJson({ kept: 'episodes' }),
      },
    });
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    await sw.activate();
    expect(store.has(CURRENT_CACHE)).toBe(true);                       // not deleted
    expect([...store.get(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}/api/v1/episodes`]);
  });
});

describe('T3 — tabs that were open on the earlier generation', () => {
  test('the new worker takes over immediately rather than waiting for them to close', async () => {
    const { api } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    await sw.install();
    expect(sw.self.skipWaiting).toHaveBeenCalled();
    await sw.activate();
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });

  test('an old tab\u2019s protected request is answered by the new worker, from the network', async () => {
    const { api, store } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    await sw.activate();
    await sw.handleFetch(req('/api/v1/assets'));
    expect(netCalls).toHaveLength(1);
    expect(netCalls[0].init).toEqual({ cache: 'no-store' });
    for (const entries of store.values()) {
      for (const url of entries.keys()) expect(url.toLowerCase()).not.toContain('/api/v1/assets');
    }
  });
});

describe('T4 — before the new worker has activated', () => {
  test('the earlier worker is still answering, and it is NOT safe: it caches a protected answer', async () => {
    // This is the window between a deploy and activation. It is recorded, not
    // defended: the bump does nothing here, because the old worker is in charge.
    const { api, store } = makeCaches();
    const old = loadWorker(PREVIOUS_SOURCE, { caches: api, fetch: fetchImpl });
    await old.handleFetch(req('/api/v1/assets'));
    await new Promise((r) => { setTimeout(r, 0); });
    expect([...store.get(PREVIOUS_CACHE).keys()]).toContain(PROTECTED);
    expect(netCalls[0].init).toBeUndefined();   // no cache bypass: it has no such branch
  });
});

describe('T5 and T6 — the earlier worker becomes active again (a frontend rollback)', () => {
  test('T5: it deletes the current generation, so answers cached under it are gone', async () => {
    const { api, store } = makeCaches({
      [CURRENT_CACHE]: { [PROTECTED]: okJson({ leaked: 'list' }), [SHELL]: new Response('x', { status: 200 }) },
      [STORY_CACHE]: { '/offline-stories/story-1': okJson({ title: 'ch 1' }) },
    });
    const old = loadWorker(PREVIOUS_SOURCE, { caches: api, fetch: fetchImpl });
    await old.activate();
    expect(store.has(CURRENT_CACHE)).toBe(false);
    expect(store.has(STORY_CACHE)).toBe(true);     // the story cache is on its keep-list too
  });

  test('T6: and then it caches protected answers AFRESH — the bump does not prevent this', async () => {
    const { api, store } = makeCaches();
    const old = loadWorker(PREVIOUS_SOURCE, { caches: api, fetch: fetchImpl });
    await old.activate();
    await old.handleFetch(req('/api/v1/assets'));
    await old.handleFetch(req('/api/v1/assets/abc/download/raw'));
    await new Promise((r) => { setTimeout(r, 0); });
    const kept = [...store.get(PREVIOUS_CACHE).keys()];
    // ASSERTED, not lamented: a rollback reintroduces protected-response caching.
    expect(kept).toContain(PROTECTED);
    expect(kept).toContain(PROTECTED_LINK);
  });
});

describe('T7 — offline protected requests under the current generation', () => {
  test('an unreachable network answers as an API, never the application shell', async () => {
    const { api } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: vi.fn(async () => { throw new Error('offline'); }) });
    await sw.activate();
    const res = await sw.handleFetch(req('/api/v1/assets', { mode: 'navigate' }));
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.text()).not.toContain('<!doctype');
  });
});

describe('T8 — a cross-account session change still clears protected answers', () => {
  test('an identity transition purges them from the current generation and says how many', async () => {
    const { api, store } = makeCaches({
      [CURRENT_CACHE]: {
        [PROTECTED]: okJson({ leaked: 'list' }),
        [PROTECTED_LINK]: okJson({ leaked: 'a signed link' }),
        [SHELL]: new Response('<!doctype html>', { status: 200 }),
      },
      [STORY_CACHE]: { '/offline-stories/story-1': okJson({ title: 'ch 1' }) },
    });
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    const posted = await sw.message({ type: 'IDENTITY_CHANGED' });
    expect(posted).toEqual([{ type: 'PROTECTED_PURGED', removed: 2 }]);
    expect([...store.get(CURRENT_CACHE).keys()]).toEqual([SHELL]);
    expect(store.has(STORY_CACHE)).toBe(true);
  });
});

describe('T9 and T10 — what must survive, and what must not be claimed to', () => {
  test('T9: the story cache survives the generation change, with its content intact', async () => {
    const { api, store } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    await sw.activate();
    expect([...store.get(STORY_CACHE).keys()]).toEqual(['/offline-stories/story-1']);
  });

  test('T10: hashed build files cached under the earlier generation do NOT survive, and are re-fetched', async () => {
    const { api, store } = afterPreviousGeneration();
    const sw = loadWorker(CURRENT_SOURCE, { caches: api, fetch: fetchImpl });
    await sw.activate();
    // Stated plainly: the generation change costs the old build cache.
    expect(store.has(PREVIOUS_CACHE)).toBe(false);
    // The next request for one goes to the network and refills the new generation.
    await sw.handleFetch(req('/assets/index-abc123.js'));
    await new Promise((r) => { setTimeout(r, 0); });
    expect(netCalls.map((c) => c.url)).toContain(HASHED);
    expect([...store.get(CURRENT_CACHE).keys()]).toContain(HASHED);
  });

  test('T10: the keep-list is exactly two caches, so any OTHER cache is deleted on activation', async () => {
    // MEASURED, and it corrects an assumption worth recording: the worker keeps
    // its own generation and the story cache, and deletes every other cache
    // whole. A cache such as 'lalaverse-drafts' therefore does NOT survive an
    // activation. This is not caused by the generation change — the earlier
    // worker has the same rule, as the next assertion shows — so no cache is
    // durable storage for saved production work. Work that must survive lives
    // on the server.
    const { api: api1, store: s1 } = afterPreviousGeneration();
    await loadWorker(CURRENT_SOURCE, { caches: api1, fetch: fetchImpl }).activate();
    expect(s1.has('lalaverse-drafts')).toBe(false);
    expect(s1.has(STORY_CACHE)).toBe(true);

    // The earlier worker does exactly the same thing, so this is pre-existing.
    const { api: api2, store: s2 } = afterPreviousGeneration();
    await loadWorker(PREVIOUS_SOURCE, { caches: api2, fetch: fetchImpl }).activate();
    expect(s2.has('lalaverse-drafts')).toBe(false);
    expect(s2.has(STORY_CACHE)).toBe(true);
  });
});
