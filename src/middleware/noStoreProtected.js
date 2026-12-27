/**
 * Protected production responses: never written down by a cache.
 *
 * `private` keeps a shared cache out; `no-store` asks that the body not be
 * written down at all. The spelling is the one the asset catalog and the
 * episode reads already send (src/routes/assets.js, src/routes/episodes.js),
 * so protected answers across the API declare the same thing.
 *
 * ORDERING. Mount this FIRST in a protected chain — ahead of a router-level
 * feature gate, ahead of requireAuth, ahead of authorize, ahead of parameter
 * validation — so the header is on the response whichever of them answers:
 * a feature-gate 404, an authentication refusal, an authorization refusal, a
 * validation failure, a handler error, or a success. Mounted after any of
 * them, it is skipped for exactly the refusals that name an episode or a job.
 *
 * Where a router is mounted on its own exact prefix, noStoreProtectedReads is
 * the right thing to put in `router.use(...)`: it is this middleware narrowed
 * to GET and HEAD, so a read's refusals are covered without touching the
 * response contract of a POST, PUT, PATCH, DELETE or OPTIONS under the same
 * mount. Where a router is mounted on a prefix it shares with others
 * (routes/export.js is mounted at /api/v1), a router-level `use` would also
 * run for requests that merely pass through on their way to another router,
 * so the middleware goes on each protected GET route instead.
 *
 * WHAT THIS IS NOT. A header is a declaration, not an enforcement mechanism.
 * It does not guarantee that every cache, proxy or service worker honours it:
 * the service worker in frontend/public/sw.js keeps protected answers out of
 * Cache Storage itself, by path, and does not rely on this header to do it.
 * Treating the header as proof of containment would be a mistake.
 *
 * Refusing to store a `private` response is this application's own
 * conservative policy. HTTP's `private` forbids only a shared cache; a
 * browser's own store is permitted to keep such a response. We decline to.
 */

const PROTECTED_CACHE_CONTROL = 'private, no-store';

/** Declare a protected production response unstorable. Changes nothing else. */
const noStoreProtected = (req, res, next) => {
  res.set('Cache-Control', PROTECTED_CACHE_CONTROL);
  next();
};

/**
 * The same declaration, narrowed to reads, for `router.use(...)` on a router
 * mounted at its own exact prefix.
 *
 * GET and HEAD, because Express answers a HEAD from the GET handler, so the
 * two are one route and must declare the same thing. Every other method falls
 * through untouched: a write's response contract is not part of this.
 *
 * Deliberately BROADER than the routes themselves in one way, recorded rather
 * than hidden: it also covers a GET that matches no route under the mount, so
 * a 404 naming an episode or a book declares the header too. That is wanted --
 * the path is the part worth not writing down -- but it is coverage the route
 * list alone does not describe.
 */
const noStoreProtectedReads = (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return noStoreProtected(req, res, next);
  return next();
};

module.exports = { noStoreProtected, noStoreProtectedReads, PROTECTED_CACHE_CONTROL };
