/**
 * authSession — the one access-token refresh and the one session wipe, shared
 * by apiClient's response interceptor (services/api.js) and authedFetch
 * (utils/authedFetch.js), so both follow one auth contract (Task #1902).
 *
 * Moved here from services/api.js unchanged, except that the refresh is now
 * single-flight. api.js imports and re-exports both; neither is copied.
 */
import axios from 'axios';

// Only a real answer that the refresh token is no good ends the session: a
// 401 from POST /auth/refresh (AUTH_REFRESH_FAILED), a 400 (no or malformed
// refresh token), or no refresh token stored. Anything else (the server
// restarting during a deploy, a 502/503/504 from the load balancer, a
// network error, a 429, a 500) says nothing about the session, so it is
// retried a few times and then reported as a server problem, and the user
// stays signed in. Evoni, 2026-10-23: signed out right after a deploy.
export class RefreshFailed extends Error {
  constructor(message, { sessionOver, status = null, cause, staleIdentity = false } = {}) {
    super(message);
    this.name = 'RefreshFailed';
    this.sessionOver = !!sessionOver;
    // P3A-1 (Evoni, 2026-12-19): the refresh belonged to a session that is no
    // longer the one signed in. Never a dead session — the session that is
    // here now is perfectly alive and must be left exactly as it is.
    this.staleIdentity = !!staleIdentity;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

/** True when a refresh failed only because its session is no longer the current one. */
export const refreshWasStale = (err) => !!(err && err.staleIdentity);

// Statuses worth waiting out: the API is restarting or briefly unreachable.
const RETRY_STATUSES = new Set([502, 503, 504]);
// About 15 s in all, long enough for a pm2 restart to come back up.
export const REFRESH_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Uses bare axios so the refresh request bypasses apiClient's interceptor
// (no recursion). Same base URL as apiClient.
const refreshAccessToken = async (owner) => {
  // P3A-1: `owner` is the identity epoch of the session that asked for this
  // refresh. Before this refresh writes a credential, clears one, reports a
  // dead session, or waits to try again, it checks that its session is still
  // the one signed in. A refresh takes seconds and can retry for ~15 s, which
  // is plenty of time for someone to sign out, sign in as somebody else, or
  // lose ADMIN in another tab.
  const stale = (cause) => new RefreshFailed(
    'The signed-in account changed while the session was being refreshed',
    { sessionOver: false, staleIdentity: true, cause },
  );
  if (!isCurrentEpoch(owner)) throw stale();
  const refreshToken = localStorage.getItem('refreshToken');
  if (!refreshToken) throw new RefreshFailed('No refresh token in storage', { sessionOver: true });
  const baseURL = import.meta.env.VITE_API_BASE || '';
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await axios.post(`${baseURL}/api/v1/auth/refresh`, { refreshToken });
    } catch (err) {
      // Checked before anything is concluded from this answer: a refusal
      // aimed at a session that has already ended must not sign out the one
      // that replaced it.
      if (!isCurrentEpoch(owner)) throw stale(err);
      const status = err?.response?.status ?? null;
      if (status === 401 || status === 400) {
        throw new RefreshFailed('The refresh token was refused', { sessionOver: true, status, cause: err });
      }
      // No response at all is a network error (the server is down or the
      // connection dropped mid-restart): worth waiting out like a 502.
      const transient = status === null || RETRY_STATUSES.has(status);
      if (transient && attempt < REFRESH_RETRY_DELAYS_MS.length) {
        console.warn(`authSession: refresh got ${status || 'no response'}; retrying`);
        await wait(REFRESH_RETRY_DELAYS_MS[attempt]);
        if (!isCurrentEpoch(owner)) throw stale(err);   // nothing to come back for
        continue;
      }
      throw new RefreshFailed('The session could not be refreshed right now', { sessionOver: false, status, cause: err });
    }
    if (!isCurrentEpoch(owner)) throw stale();          // before writing a credential
    const newToken = res.data?.data?.accessToken;
    if (!newToken) throw new RefreshFailed('No accessToken in refresh response', { sessionOver: true, status: res.status });
    // Last check, immediately before the write: the token belongs to `owner`,
    // and `owner` is still who is signed in.
    if (!isCurrentEpoch(owner)) throw stale();
    localStorage.setItem('authToken', newToken);
    return newToken;
  }
};

/** True when a refresh failure means the session is over (sign out). */
export const refreshEndsSession = (err) => !!(err && err.sessionOver);

// Single-flight: concurrent callers (the interceptor, authedFetch, several
// streams expiring together) await one refresh call, not N. The refresh
// token does not rotate (POST /auth/refresh returns only an access token),
// so N refreshes would not invalidate each other; one call keeps the
// refreshLimiter budget (10/minute) from being spent and a 429 from reading
// as a failed session.
let inFlight = null;
let inFlightOwner = null;
export function refreshAccessTokenOnce() {
  const owner = identityEpoch();
  // Single-flight WITHIN a session (P3A-1). A caller only joins a refresh its
  // own session started: a new account must never wait on, or be handed the
  // result of, a refresh begun by the previous one.
  if (inFlight && inFlightOwner === owner) return inFlight;
  const mine = refreshAccessToken(owner).finally(() => {
    // Only the refresh that is still the current one clears the slot. An old
    // session's refresh settling late must not clear the new session's.
    if (inFlight === mine) { inFlight = null; inFlightOwner = null; }
  });
  inFlight = mine;
  inFlightOwner = owner;
  return mine;
}

/** For tests and diagnostics: which session owns the refresh in flight, if any. */
export const refreshInFlightOwner = () => (inFlight ? inFlightOwner : null);

/**
 * Everything this browser holds about the signed-in account, and nothing else:
 * the user's own work (drafts, scenes, remembered choices) is left alone.
 * Separate from the redirect so it can be called, and tested, on its own —
 * `import.meta.env.DEV` is replaced at build time and cannot be stubbed.
 */
export const clearStoredSession = () => {
  localStorage.removeItem('authToken');
  localStorage.removeItem('token');        // the legacy key, still read as a fallback
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');         // Phase 3: the account itself, not just its token
  syncIdentity();                          // drops private catalog rows and the worker's copies
};

export const wipeSessionAndRedirect = () => {
  // Skip in DEV — keeps hot-reload from kicking devs to /login on every
  // restart. Nothing is cleared in DEV either, unchanged from before: a dev
  // build never serves a second account.
  if (import.meta.env.DEV) return;
  clearStoredSession();
  window.location.href = '/login';
};

/* ------------------------------------------------------------------ *
 * Identity transitions (Phase 3, Evoni 2026-12-19).
 *
 * The Asset Library is ADMIN-only and private, so what one account saw
 * must not survive into the next one: not in a cache, not in a component's
 * state, and not as an answer that arrives after the switch.
 *
 * The identity is derived from the stored account — its subject id, failing
 * that its id or email, plus the groups it was given — and NEVER from a
 * token. A token is replaced on every ordinary refresh, so keying on one
 * would read each refresh as a new account; and a token is a secret, which
 * has no business being a cache key. Two sessions of the same person with
 * the same groups are one identity; a different person, or the same person
 * without ADMIN, is a different one.
 *
 * The epoch counts transitions. It starts at 0 and only ever goes up, so a
 * request stamped with an older epoch is known to belong to a previous
 * account whatever happened in between.
 * ------------------------------------------------------------------ */

const ANONYMOUS = 'anonymous';
// A token with no stored account: one identity, stable across refreshes.
const UNNAMED_SESSION = 'session:unnamed';

const normalizeGroups = (account) => {
  const raw = account?.groups || account?.['cognito:groups'] || account?.roles || [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .map((g) => String(g || '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
};

/** The current account's identity, read from storage. Never reads a token's value. */
export const readIdentity = () => {
  let account = null;
  try {
    const stored = localStorage.getItem('user');
    account = stored ? JSON.parse(stored) : null;
  } catch {
    account = null;                      // unreadable storage counts as no account
  }
  const hasToken = !!(localStorage.getItem('authToken') || localStorage.getItem('token'));
  const who = account?.sub || account?.id || account?.userId || account?.username || account?.email;
  if (!who) return hasToken ? UNNAMED_SESSION : ANONYMOUS;
  return `${who}#${normalizeGroups(account)}`;
};

let identity = (() => {
  try {
    return readIdentity();
  } catch {
    return ANONYMOUS;
  }
})();
let epoch = 0;
const watchers = new Set();

/** The identity in force right now. */
export const currentIdentity = () => identity;
/** How many identity transitions this page has seen. Starts at 0, only rises. */
export const identityEpoch = () => epoch;
/** True while an answer stamped with this epoch still belongs to the account that asked. */
export const isCurrentEpoch = (stamped) => stamped === epoch;

/** Called on every transition: hooks, loaders and pickers drop what they hold. */
export const subscribeIdentity = (fn) => {
  watchers.add(fn);
  return () => { watchers.delete(fn); };
};

/**
 * Ask the service worker to drop the asset answers it kept. Best effort: no
 * worker, an old browser or a worker that has not taken control yet simply
 * means there is nothing of the previous account to drop there.
 */
const purgeWorkerCopies = () => {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
  if (!sw) return;
  const message = { type: 'IDENTITY_CHANGED' };
  try {
    if (sw.controller) { sw.controller.postMessage(message); return; }
    sw.getRegistration?.()
      .then((reg) => { (reg?.active || reg?.waiting)?.postMessage(message); })
      .catch(() => {});
  } catch {
    /* a worker that refuses a message is not a reason to keep the user waiting */
  }
};

/**
 * Re-read the stored account. When it is the same account with the same
 * groups — the ordinary case, including every token refresh — nothing
 * happens. When it is not, the epoch rises, every watcher is told, and the
 * worker is asked to drop its copies. Returns the epoch in force after.
 */
export const syncIdentity = () => {
  let next;
  try {
    next = readIdentity();
  } catch {
    next = ANONYMOUS;
  }
  if (next === identity) return epoch;
  identity = next;
  epoch += 1;
  purgeWorkerCopies();
  watchers.forEach((fn) => {
    try {
      fn(epoch);
    } catch (err) {
      console.error('authSession: an identity watcher threw:', err?.message || err);
    }
  });
  return epoch;
};

// Another tab signing in, signing out or replacing the account. The old
// listener in AuthContext saw only authToken being REMOVED, so a tab that
// swapped one account for another went unnoticed; a replacement is a
// transition too. Storage events do not fire in the tab that wrote, so each
// tab calls syncIdentity itself after a login or a logout.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (!e || (e.key && e.key !== 'authToken' && e.key !== 'token' && e.key !== 'user')) return;
    syncIdentity();
  });
}

// The codes the contract acts on (F-Auth-4 Path 1, fix plan v2.0 §4.6).
// Permission/format failures: surfaced to the caller, never a redirect.
export const PASS_THROUGH_CODES = new Set([
  'AUTH_INVALID_FORMAT',
  'AUTH_GROUP_REQUIRED',
  'AUTH_ROLE_REQUIRED',
]);

// No session present: wipe and redirect.
export const SESSION_FAIL_CODES = new Set([
  'AUTH_REQUIRED',
  'AUTH_MISSING_TOKEN',
]);
