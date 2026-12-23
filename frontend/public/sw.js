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

const CACHE_NAME = 'lalaverse-v6';
const STORY_CACHE = 'lalaverse-stories-v1';

// ── The private asset catalog (Evoni, 2026-12-19) ──────────────────────
//
// Those reads are ADMIN-only now, and they answer with someone's private
// catalog, the stored storage addresses in it, or a signed download address.
// None of it may be written into Cache Storage or the browser's own cache,
// and none of it may be replayed to a later visitor of this browser — a
// different account, or the same person after their groups changed.
//
// This check runs FIRST, before the navigation branch below, because a
// navigation carries request.mode === 'navigate': typing /api/v1/assets into
// the address bar used to land in that branch, be cached under CACHE_NAME,
// and — when the network was away — be answered with the application shell
// (index.html) in place of the API. A page pretending to be an API answer is
// its own fault, on top of the caching.
//
// Matching follows what the server itself accepts: Express routes are neither
// case-sensitive nor strict about a trailing slash, so /API/V1/Assets and
// /api/v1/assets/ reach the same handler and are protected here as well. The
// query string is not part of the path and so never changes the verdict.
const PROTECTED_API_PREFIX = '/api/v1/assets';
const isProtectedPath = (pathname) => {
  const path = String(pathname || '').toLowerCase().replace(/\/+$/, '');
  return path === PROTECTED_API_PREFIX || path.startsWith(`${PROTECTED_API_PREFIX}/`);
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

  // The private catalog: network only, bypassing the browser's own cache.
  // Nothing is put in a cache, nothing is read from one, and an unreachable
  // network answers as an API would — never with the application shell.
  // Checked before the navigation branch on purpose (see the note above).
  if (isProtectedPath(url.pathname)) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(() => protectedOfflineResponse())
    );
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

  // API calls: network-first
  if (url.pathname.startsWith('/api/')) {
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
            .then((r) => r || new Response('{"error":"offline"}', {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }))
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
