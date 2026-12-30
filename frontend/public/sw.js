/**
 * Service Worker — Offline story caching for LalaVerse
 *
 * Strategy:
 *   - The private asset catalog (/api/v1/assets and everything under it)
 *     → network only, never stored, never replayed (see below)
 *   - Navigation (HTML) → network-first (always get fresh index.html)
 *   - Hashed assets (/assets/*) → cache-first (content-hashed by Vite)
 *   - Other API calls → network-first (fall through to cache if offline)
 *   - Story content saved explicitly via postMessage from the app
 */

const CACHE_NAME = 'lalaverse-v7';
const STORY_CACHE = 'lalaverse-stories-v1';

// ── Protected production answers ─────────────────────────────────────────
//
// These reads answer with production material: someone's private asset
// catalog and the stored storage addresses in it, a signed download address,
// an episode's footage and voice takes, an edit's mix and manifest, a job's
// own record, an export, a manuscript. Most are ADMIN-only; the manuscript
// reads are the book owner's. None of it may be written into Cache Storage or
// the browser's own cache, and none of it may be replayed to a later visitor
// of this browser — a different account, or the same person after their
// groups changed.
//
// This check runs FIRST, before the navigation branch below, because a
// navigation carries request.mode === 'navigate': typing /api/v1/assets into
// the address bar used to land in that branch, be cached under CACHE_NAME,
// and — when the network was away — be answered with the application shell
// (index.html) in place of the API. A page pretending to be an API answer is
// its own fault, on top of the caching.
const PROTECTED_API_PREFIXES = Object.freeze([
  '/api/v1/assets',
  '/api/v1/episode-clips',
  '/api/v1/voice-studio',
  '/api/v1/voice-footage',
  '/api/v1/script-voice-clips',
  // routes/export.js is mounted at /api/v1, so its own paths are /export/...
  // and /exports — siblings, not parent and child. Both are listed, because
  // the boundary rule below deliberately refuses /api/v1/exports for the
  // /api/v1/export entry, exactly as it refuses /api/v1/exported-anything.
  '/api/v1/export',
  '/api/v1/exports',
]);

// The episode edit carries an id in the middle of the path, so it is matched by
// shape rather than by prefix: /api/v1/episodes itself is an ordinary read and
// must NOT be protected wholesale.
const PROTECTED_EPISODE_EDIT = /^\/api\/v1\/episodes\/[^/]+\/edit(\/.*)?$/;

// Normalisation follows the server's two real relaxations and no more: Express
// is configured with neither `case sensitive routing` nor `strict routing`, so
// /API/V1/Assets and /api/v1/assets/ reach the same handler and are protected
// here as well. The query string is not part of the path and so never changes
// the verdict.
//
// The path is NOT percent-decoded. `new URL(...).pathname` keeps percent
// sequences as they were written (/%61ssets stays /%61ssets), and Express
// matches routes against that same encoded path, so an encoded letter does not
// reach a handler either. Decoding here would protect paths the server answers
// with 404 and could be made to disagree with its routing. An intermediary
// (nginx, a load balancer) may normalise a path before the server sees it; that
// behaviour is NOT established, so an encoded or doubled-separator path that an
// intermediary rewrites into a protected one would be classified by its
// pre-rewrite form. The directive handling in the generic branch is a second
// line for that case, not a substitute for classifying the path correctly.
const isProtectedPath = (pathname) => {
  const path = String(pathname || '').toLowerCase().replace(/\/+$/, '');
  if (PROTECTED_EPISODE_EDIT.test(path)) return true;
  return PROTECTED_API_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
};
const isProtectedUrl = (href) => {
  try {
    return isProtectedPath(new URL(href).pathname);
  } catch (err) {
    return false;
  }
};

/**
 * Remove every protected answer from every cache, whatever wrote it — this
 * worker, or a version of it from before the rule existed. Each entry is
 * matched by its own path, so a query string makes no difference, and
 * everything else in those caches is left exactly where it is: the build
 * files, the offline stories, the creative drafts. No cache is ever deleted
 * whole, because that would take unrelated work with it.
 */
const purgeProtectedResponses = async () => {
  const names = await caches.keys();
  let removed = 0;
  await Promise.all(names.map(async (name) => {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    const stale = keys.filter((request) => isProtectedUrl(request.url));
    await Promise.all(stale.map(async (request) => {
      const gone = await cache.delete(request);
      if (gone) removed += 1;
    }));
  }));
  return removed;
};

/** The offline answer for a protected path: never the application shell. */
const protectedOfflineResponse = () => new Response(
  JSON.stringify({ error: 'offline', code: 'OFFLINE_PROTECTED' }),
  {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  },
);

/** The offline answer for any other API path. Byte for byte the one before. */
const genericOfflineResponse = () => new Response(
  JSON.stringify({ error: 'offline' }),
  { status: 503, headers: { 'Content-Type': 'application/json' } },
);

/**
 * Is this one of the application's own API paths?
 *
 * Lowercased, because Express runs with `caseSensitive: false`, so /API/V1/…
 * reaches the same handler; trailing slashes are stripped for the same reason.
 * The bare /api is included: it matches no route, but its 404 is not worth
 * writing down either.
 *
 * NOT percent-decoded. `new URL().pathname` keeps %XX exactly as written, and
 * Express matches the still-encoded path too, so the two agree on their own.
 * Whether an intermediary normalises an encoded path BEFORE Express sees it is
 * NOT established here; no decoding or rewriting is invented to cover it.
 */
const isApiPath = (pathname) => {
  const path = String(pathname || '').toLowerCase().replace(/\/+$/, '');
  return path === '/api' || path.startsWith('/api/');
};

// ── Install: skip waiting to activate immediately ──────────────────────
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// ── Activate: clean old caches, and drop any protected answer already kept ─
self.addEventListener('activate', (event) => {
  // Awaited, both of them: the worker does not start answering until the
  // protected answers an older version may have written are gone.
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k !== CACHE_NAME && k !== STORY_CACHE).map((k) => caches.delete(k))
    );
    await purgeProtectedResponses();
    await self.clients.claim();
  })());
});

// ── Fetch: network-first for HTML & API, cache-first for hashed assets ─
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // EVERY API path: network only. Nothing is cloned, buffered, written or read.
  //
  // HOISTED ABOVE THE NAVIGATION BRANCH ON PURPOSE. A navigation to an API URL
  // -- typing /api/v1/social-profiles into the address bar, or following a
  // link to it -- carries request.mode === 'navigate'. Below the navigation
  // branch, such a request would be cached there and, when the network is
  // away, read back through a GLOBAL caches.match spanning every generation.
  // Above it, there is no such path.
  //
  // It also REPLACES the former generic API branch rather than deleting it:
  // deleting that branch on its own would drop /api/ requests through to the
  // catch-all below, which caches and reads globally too. Network-only has to
  // be a gate, not an omission.
  //
  // An unreachable network answers as an API would -- never with the shell --
  // and a protected path keeps its own offline contract.
  //
  // WHAT THIS DOES NOT DO: it does not remove an API answer an older worker
  // already wrote, and it does not depend on removing one. It declines to
  // read, whatever happens to be there.
  if (isApiPath(url.pathname)) {
    const offlineAnswer = isProtectedPath(url.pathname)
      ? protectedOfflineResponse
      : genericOfflineResponse;
    // `cache: 'no-store'` keeps the BROWSER's own HTTP cache out of it as
    // well. That is the client side only: an answer that must not be kept by
    // an intermediary needs the server to say so in its own headers.
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(offlineAnswer));
    return;
  }

  // Navigation requests (HTML pages): always network-first
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match(request)
            .catch(() => undefined)
            .then((r) => r || caches.match('/index.html').catch(() => undefined))
            .then((r) => r || new Response('Offline', { status: 503, statusText: 'Service Unavailable' }))
        )
    );
    return;
  }

  // Hashed static assets (/assets/*): cache-first (Vite content-hashes these)
  // If a cached asset returns 404 from network, the build has changed — purge
  // stale cache and tell the client to reload with the fresh index.html.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request)
        .catch(() => undefined)
        .then((cached) => {
          if (cached) return cached;
          return fetch(request).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => {});
              return res;
            }
            // Asset 404 means a new build deployed with different hashes —
            // purge the stale asset cache so the next navigation loads fresh.
            if (res.status === 404) {
              caches.delete(CACHE_NAME).catch(() => {});
            }
            return res;
          });
        })
        .catch(() => new Response('', { status: 503 }))
    );
    return;
  }

  // Everything else: network-first
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(request)
          .catch(() => undefined)
          .then((r) => r || new Response('', { status: 503 }))
      )
  );
});

// ── Message handler: cache/retrieve stories explicitly ─────────────────
self.addEventListener('message', (event) => {
  const { type, payload } = event.data || {};

  // An identity transition in the app — a sign-out, a sign-in, an account
  // replaced without a sign-out, or a change seen in another tab. Every
  // protected answer this browser kept is dropped before the new identity can
  // be shown anything. Awaited, and answered, so the app can wait for it.
  if (type === 'IDENTITY_CHANGED' || type === 'PURGE_PROTECTED') {
    const done = purgeProtectedResponses().then((removed) => {
      if (event.source) {
        event.source.postMessage({ type: 'PROTECTED_PURGED', removed });
      }
      return removed;
    });
    if (event.waitUntil) event.waitUntil(done);
    return;
  }

  if (type === 'CACHE_STORY') {
    // payload: { id, title, text, metadata }
    caches.open(STORY_CACHE).then((cache) => {
      const response = new Response(JSON.stringify(payload), {
        headers: { 'Content-Type': 'application/json' },
      });
      cache.put(`/offline-stories/${payload.id}`, response);
    });
  }

  if (type === 'GET_CACHED_STORIES') {
    caches.open(STORY_CACHE).then(async (cache) => {
      const keys = await cache.keys();
      const stories = await Promise.all(
        keys.map(async (req) => {
          const res = await cache.match(req);
          return res ? res.json() : null;
        })
      );
      event.source.postMessage({
        type: 'CACHED_STORIES',
        stories: stories.filter(Boolean),
      });
    });
  }

  if (type === 'DELETE_CACHED_STORY') {
    caches.open(STORY_CACHE).then((cache) => {
      cache.delete(`/offline-stories/${payload.id}`);
    });
  }
});
