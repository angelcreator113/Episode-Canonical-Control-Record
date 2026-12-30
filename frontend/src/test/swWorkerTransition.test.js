/**
 * Two workers at once.
 *
 * A browser does not swap service workers atomically. The worker that was
 * registered before an update keeps controlling the pages it already controls,
 * keeps answering their requests and keeps writing to Cache Storage, until the
 * new one activates and claims them. `skipWaiting()` only skips the waiting
 * phase for this registration once the browser has fetched the new worker; it
 * is NOT a guarantee of immediate activation, and it reaches no browser that
 * has not come back to fetch the new worker at all.
 *
 * These tests run TWO worker instances over ONE Cache Storage and assert what
 * survives. They are the behavioural evidence for the cache-generation move,
 * which exists for exactly one ordering: an older worker's cache write
 * completing AFTER the new worker's activation cleanup.
 *
 * THE OLDER WORKER IS THE REAL ONE. It is loaded byte for byte from a fixture
 * of frontend/public/sw.js as the approved Basis had it -- the v6 worker, with
 * its own asset-only protected branch, its fire-and-forget cache writes and its
 * global caches.match fallback. Its integrity is checked below, so a fixture
 * that drifts by one byte fails these tests rather than quietly describing
 * some other worker.
 *
 * ONE test still uses a counterfactual: the v6 worker with nothing changed but
 * its generation NAME, to show what a shared generation would have meant. That
 * substitution is a single line and is marked where it is used.
 *
 * All of this is a simulation of the Cache Storage API, not a browser: real
 * activation timing, real claiming, real page control and a browser that never
 * comes back for the update are acceptance concerns. Nothing here is security
 * containment; it is characterization of the mechanism.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { vi, describe, test, expect } from 'vitest';

const ORIGIN = 'https://studio.example.invalid';

const CURRENT_SOURCE = readFileSync('public/sw.js', 'utf8');
const CURRENT_CACHE = CURRENT_SOURCE.match(/^const CACHE_NAME = '([^']+)';$/m)[1];

/**
 * The worker as the approved Basis had it.
 *
 * PROVENANCE, recorded here rather than in the fixture, which is preserved
 * byte for byte and must not be annotated:
 *   commit  c43e523ab3f73a8be0d275251304bf115bcc96d8
 *   path    frontend/public/sw.js  at that commit
 *   blob    f6294c5a8c1ea050ff70a1dffc98d46a9011b28f
 *   size    9616 bytes
 *   sha256  4730e9bb24940dc7600d16d6f3cecf99dee3dc3acfa6449a123429dc8a2fbb9d
 *
 * It is checked in rather than read with `git show`, because CI checks out at
 * depth one, where the file at that commit has already been replaced by the
 * correction under test. It is held under src/test/fixtures with a .txt
 * extension so that it can never be bundled, served from public/, imported as
 * a module, collected as a test, or registered as a service worker. IT
 * CONTAINS PRE-CORRECTION BEHAVIOUR ON PURPOSE. It is never loaded by the
 * application.
 */
const OLDER_FIXTURE = 'src/test/fixtures/sw-2026-12-23-c43e523ab.js.txt';
const OLDER_BLOB = 'f6294c5a8c1ea050ff70a1dffc98d46a9011b28f';
const OLDER_SHA256 = '4730e9bb24940dc7600d16d6f3cecf99dee3dc3acfa6449a123429dc8a2fbb9d';
const OLDER_BYTES = 9616;

const OLDER_BUFFER = readFileSync(OLDER_FIXTURE);
const OLDER_SOURCE = OLDER_BUFFER.toString('utf8');
const OLD_CACHE = OLDER_SOURCE.match(/^const CACHE_NAME = '([^']+)';$/m)[1];

/** git's blob id for the fixture's exact bytes, computed without git. */
const blobIdOf = (buffer) => createHash('sha1')
  .update(Buffer.concat([Buffer.from(`blob ${buffer.length}\0`), buffer]))
  .digest('hex');

describe('the historical worker fixture is the exact one it claims to be', () => {
  test('its bytes, digest and blob id match the approved Basis', () => {
    expect(OLDER_BUFFER.length).toBe(OLDER_BYTES);
    expect(createHash('sha256').update(OLDER_BUFFER).digest('hex')).toBe(OLDER_SHA256);
    expect(blobIdOf(OLDER_BUFFER)).toBe(OLDER_BLOB);
  });

  test('it is the v6 worker, and the tree has moved past it', () => {
    expect(OLD_CACHE).toBe('lalaverse-v6');
    expect(CURRENT_CACHE).toBe('lalaverse-v7');
    expect(OLDER_SOURCE).not.toBe(CURRENT_SOURCE);
  });

  test('it protects the asset catalog and NOTHING else -- which is the point', () => {
    expect(OLDER_SOURCE).toContain("const PROTECTED_API_PREFIX = '/api/v1/assets';");
    expect(OLDER_SOURCE).not.toContain('PROTECTED_API_PREFIXES');
    expect(OLDER_SOURCE).not.toContain('declaresNoStorage');
    expect(OLDER_SOURCE).not.toContain('servableGenericResponse');
    // …and it caches every other /api/ answer it sees, globally.
    expect(OLDER_SOURCE).toContain("caches.open(CACHE_NAME).then((c) => c.put(request, clone))");
    expect(OLDER_SOURCE).toContain('caches.match(request)');
  });
});

/**
 * The v6 worker with ONE line changed: its generation name. Used for the single
 * counterfactual below -- what a shared generation would have meant -- and
 * nowhere else.
 */
const olderWorkerRenamedTo = (generation) => {
  const renamed = OLDER_SOURCE.replace(
    `const CACHE_NAME = '${OLD_CACHE}';`,
    `const CACHE_NAME = '${generation}';`,
  );
  if (renamed === OLDER_SOURCE) throw new Error('generation line not found in the fixture');
  return renamed;
};

/**
 * One Cache Storage shared by both workers, with a put that can be held open.
 * `holdPut` is how a delayed write is expressed: the put does not complete
 * until the test releases it.
 */
const makeSharedCaches = (initial = {}) => {
  const store = new Map(Object.entries(initial).map(([n, e]) => [n, new Map(Object.entries(e))]));
  const keyOf = (req) => (typeof req === 'string' ? req : req.url);
  let gate = null;
  /** Every cache object handed out, so a DETACHED one can still be inspected. */
  const handles = [];
  /** Every write and removal, so completion can be awaited instead of timed. */
  const operations = [];
  const open = async (name) => {
    // A worker that opens a name Cache Storage no longer has RECREATES it --
    // which is a different thing from holding on to an object it opened
    // earlier. Both happen below, and the tests keep them apart.
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    const handle = {
      name,
      entries,                                 // the object itself, detached or not
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      match: async (req) => entries.get(keyOf(req)),
      put: (req, res) => {
        const done = (async () => {
          if (gate) await gate.promise;
          entries.set(keyOf(req), res);
        })();
        operations.push(done);
        return done;
      },
      delete: (req) => {
        const done = (async () => entries.delete(keyOf(req)))();
        operations.push(done);
        return done;
      },
    };
    handles.push(handle);
    return handle;
  };
  return {
    store,
    handles,
    /** Is this name a live Cache Storage entry, as opposed to a detached object? */
    hasNamedCache: (name) => store.has(name),
    /** Await every write and removal issued so far. Never a timer. */
    async settleOperations() { await Promise.allSettled(operations.splice(0)); },
    holdPut() {
      let release;
      const promise = new Promise((resolve) => { release = resolve; });
      gate = { promise };
      return () => { gate = null; release(); };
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
    /** Start a fetch without waiting for it, so a write can be held open. */
    startFetch(request) {
      let answered = null;
      const fired = fire('fetch', {
        request,
        respondWith: (p) => { answered = p; },
        waitUntil: (p) => extended.push(p),
      });
      return fired.then(() => answered);
    },
    async activate() {
      const waited = [];
      await fire('activate', { waitUntil: (p) => waited.push(p) });
      expect(waited.length).toBeGreaterThan(0);
      await Promise.all(waited);
    },
  };
};

const req = (path) => ({ url: `${ORIGIN}${path}`, mode: 'cors', method: 'GET' });
const okJson = (body) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});
const offline = () => vi.fn(async () => { throw new TypeError('Failed to fetch'); });

const PROTECTED_PATH = '/api/v1/voice-studio/22222222-2222-4222-8222-222222222222/playable';
const ORDINARY_PATH = '/api/v1/shows';

describe('an older worker writing while the new one takes over', () => {
  test('the older worker keeps serving and caching for as long as it is in control', async () => {
    // This is the limitation, asserted rather than described in a comment: the
    // correction does not reach a page the older worker still controls.
    const shared = makeSharedCaches();
    const older = loadWorker(OLDER_SOURCE, {
      caches: shared.api,
      fetch: vi.fn(async () => okJson({ signedUrl: 'https://example.invalid/clip.m4a?sig=x' })),
    });

    const res = await older.handleFetch(req(PROTECTED_PATH));
    await shared.settleOperations();

    expect(res.status).toBe(200);
    // It stored a protected answer, because that worker has no such concept.
    expect([...shared.store.get(OLD_CACHE).keys()]).toEqual([`${ORIGIN}${PROTECTED_PATH}`]);
  });

  // F3, corrected and split. The D8-2F run showed these are NOT the same
  // thing, and the earlier single test conflated them. Which one happens turns
  // entirely on whether the historical worker opened its cache before or after
  // the corrected worker's cleanup.

  test('CASE A — a handle opened BEFORE the cleanup is retained, and the late write is detached', async () => {
    const shared = makeSharedCaches();
    const older = loadWorker(OLDER_SOURCE, {
      caches: shared.api,
      fetch: vi.fn(async () => okJson({ leaked: 'a signed clip link' })),
    });
    const release = shared.holdPut();

    // The historical worker answers and opens v6, then its write is held open.
    await older.startFetch(req(PROTECTED_PATH));
    const v6Handle = shared.handles.find((h) => h.name === OLD_CACHE);
    expect(v6Handle).toBeDefined();
    expect(shared.hasNamedCache(OLD_CACHE)).toBe(true);

    // The corrected worker activates and deletes the NAMED v6 cache while that
    // write is still in flight.
    const newer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: vi.fn(async () => okJson({ fromNetwork: true })) });
    await newer.activate();
    expect(shared.hasNamedCache(OLD_CACHE)).toBe(false);

    // The held write now completes -- against the object the historical worker
    // is still holding, not against Cache Storage.
    release();
    await shared.settleOperations();

    // THE DISTINCTION, asserted both ways: the body is in the detached object…
    expect([...v6Handle.entries.keys()]).toEqual([`${ORIGIN}${PROTECTED_PATH}`]);
    // …and there is no named v6 cache for anything to find it under.
    expect(shared.hasNamedCache(OLD_CACHE)).toBe(false);
    expect([...shared.store.keys()]).not.toContain(OLD_CACHE);
    expect(await shared.api.match(`${ORIGIN}${PROTECTED_PATH}`)).toBeUndefined();

    // And the corrected worker cannot retrieve the historical protected body:
    // a protected path never consults a cache at all.
    const fromNetwork = await newer.handleFetch(req(PROTECTED_PATH));
    expect(fromNetwork.status).toBe(200);
    expect(await fromNetwork.json()).toEqual({ fromNetwork: true });

    const offlineNewer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: offline() });
    const refused = await offlineNewer.handleFetch(req(PROTECTED_PATH));
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ error: 'offline', code: 'OFFLINE_PROTECTED' });
  });

  test('CASE B — a cache opened AFTER the cleanup is recreated, and still cannot be read', async () => {
    const shared = makeSharedCaches();

    // The corrected worker cleans up FIRST, and completes.
    const newer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: vi.fn(async () => okJson({ fromNetwork: true })) });
    await newer.activate();
    expect(shared.hasNamedCache(OLD_CACHE)).toBe(false);

    // Only then does the historical worker run. It opens v6 -- which no longer
    // exists -- and so RECREATES the named generation, and writes into it.
    const older = loadWorker(OLDER_SOURCE, {
      caches: shared.api,
      fetch: vi.fn(async () => okJson({ leaked: 'a signed clip link' })),
    });
    await older.handleFetch(req(PROTECTED_PATH));
    await older.handleFetch(req(ORDINARY_PATH));
    await shared.settleOperations();

    // The named cache is back, with the historical bodies really in it.
    expect(shared.hasNamedCache(OLD_CACHE)).toBe(true);
    expect([...shared.store.get(OLD_CACHE).keys()].sort())
      .toEqual([`${ORIGIN}${ORDINARY_PATH}`, `${ORIGIN}${PROTECTED_PATH}`].sort());

    // The corrected worker still cannot retrieve either of them, by two
    // different mechanisms. Protected path: no cache is consulted at all.
    const offlineNewer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: offline() });
    const protectedAnswer = await offlineNewer.handleFetch(req(PROTECTED_PATH));
    expect(protectedAnswer.status).toBe(503);
    expect(await protectedAnswer.json()).toEqual({ error: 'offline', code: 'OFFLINE_PROTECTED' });

    // Ordinary path: the generic fallback looks in the CURRENT generation only.
    const genericAnswer = await offlineNewer.handleFetch(req(ORDINARY_PATH));
    expect(genericAnswer.status).toBe(503);
    expect(await genericAnswer.json()).toEqual({ error: 'offline' });
    // The body is demonstrably still there -- just not reachable from here.
    expect(await shared.api.match(`${ORIGIN}${ORDINARY_PATH}`)).toBeDefined();
  });

  test('an offline generic read never reaches a recreated older generation', async () => {
    const url = `${ORIGIN}${ORDINARY_PATH}`;
    const shared = makeSharedCaches({ [OLD_CACHE]: { [url]: okJson({ fromOlderGeneration: true }) } });
    const newer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: offline() });

    const res = await newer.handleFetch(req(ORDINARY_PATH));

    // A global caches.match() WOULD have found that body. The current-generation
    // lookup does not.
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'offline' });
    expect(await shared.api.match(url)).toBeDefined();   // it is still there, just unreachable
  });

  test('even in the SAME generation the corrected worker refuses to read it', async () => {
    // REASSESSED UNDER OPTION C, and the outcome has reversed -- into the
    // stronger one.
    //
    // Under Option A this test was a counterfactual: the real v6 worker with
    // nothing changed but its generation name wrote where the corrected worker
    // READ, and the corrected worker served the body back. That was the whole
    // argument for moving the generation, and the assertion recorded the leak.
    //
    // Under Option C the corrected worker reads no API cache in any
    // generation, so the same ordering no longer discloses anything. The
    // generation move is still worth having -- it clears the older bodies --
    // but it is no longer what stands between an older worker's write and this
    // worker's answer. Refusing to read is.
    const shared = makeSharedCaches();
    const sameGeneration = loadWorker(olderWorkerRenamedTo(CURRENT_CACHE), {
      caches: shared.api,
      fetch: vi.fn(async () => okJson({ leaked: true })),
    });
    const release = shared.holdPut();

    await sameGeneration.startFetch(req(ORDINARY_PATH));

    const newer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: offline() });
    await newer.activate();

    release();
    await shared.settleOperations();

    // It survived the purge and sits in the corrected worker's OWN generation…
    expect(await shared.api.match(`${ORIGIN}${ORDINARY_PATH}`)).toBeDefined();
    expect([...shared.store.get(CURRENT_CACHE).keys()]).toEqual([`${ORIGIN}${ORDINARY_PATH}`]);

    // …and is still not served. Offline it is the truthful 503, not the body.
    const res = await newer.handleFetch(req(ORDINARY_PATH));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'offline' });
  });

  test('the new worker`s own cleanup keeps the current generation and the stories', async () => {
    const shared = makeSharedCaches({
      'lalaverse-v4': { [`${ORIGIN}/old.js`]: okJson({}) },
      [OLD_CACHE]: { [`${ORIGIN}/older.js`]: okJson({}) },
      [CURRENT_CACHE]: { [`${ORIGIN}/index.html`]: okJson({}) },
      'lalaverse-stories-v1': { '/offline-stories/story-1': okJson({ id: 'story-1' }) },
    });
    const newer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: vi.fn(async () => okJson({})) });

    await newer.activate();

    expect([...shared.store.keys()].sort()).toEqual([CURRENT_CACHE, 'lalaverse-stories-v1'].sort());
    expect([...shared.store.get('lalaverse-stories-v1').keys()]).toEqual(['/offline-stories/story-1']);
  });
});

describe('the cases the generation change does NOT reach', () => {
  test('a browser that never receives the corrected worker is unchanged in every respect', async () => {
    // No new worker is loaded at all here. This is the browser that has not
    // come back: nothing about the repository's state reaches it.
    const shared = makeSharedCaches();
    const older = loadWorker(OLDER_SOURCE, {
      caches: shared.api,
      fetch: vi.fn(async () => okJson({ signedUrl: 'https://example.invalid/x?sig=y' })),
    });

    await older.handleFetch(req(PROTECTED_PATH));
    await older.settle();
    await shared.settleOperations();

    expect([...shared.store.get(OLD_CACHE).keys()]).toEqual([`${ORIGIN}${PROTECTED_PATH}`]);
    // And it will serve that back offline, because it has no protected branch.
    const offlineOlder = loadWorker(OLDER_SOURCE, {
      caches: shared.api,
      fetch: offline(),
    });
    const res = await offlineOlder.handleFetch(req(PROTECTED_PATH));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ signedUrl: 'https://example.invalid/x?sig=y' });
  });

  test('the reverse transition: an older worker running again after the new one activated', async () => {
    // A previous registration can be in control of a tab again. It writes to
    // its own generation, which the corrected worker neither reads nor keeps.
    const shared = makeSharedCaches();
    const newer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: vi.fn(async () => okJson({})) });
    await newer.activate();

    const olderAgain = loadWorker(OLDER_SOURCE, {
      caches: shared.api,
      fetch: vi.fn(async () => okJson({ leaked: true })),
    });
    await olderAgain.handleFetch(req(PROTECTED_PATH));
    await olderAgain.settle();
    await shared.settleOperations();

    // It recreated its generation and wrote a protected answer into it.
    expect([...shared.store.get(OLD_CACHE).keys()]).toEqual([`${ORIGIN}${PROTECTED_PATH}`]);

    // The corrected worker cannot read it even with the network away, because
    // its lookup is in its own generation…
    const offlineNewer = loadWorker(CURRENT_SOURCE, { caches: shared.api, fetch: offline() });
    const refused = await offlineNewer.handleFetch(req(ORDINARY_PATH));
    expect(refused.status).toBe(503);

    // …and the recreated generation goes again at its NEXT activation, not
    // before. Until then it sits there, owned by a worker this one does not
    // control.
    expect([...shared.store.keys()]).toContain(OLD_CACHE);
    await newer.activate();
    expect([...shared.store.keys()]).not.toContain(OLD_CACHE);
  });
});
