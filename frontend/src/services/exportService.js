/**
 * Export Service
 * Frontend API client for the video export system
 * Uses the shared axios instance and Socket.io for real-time progress
 */

import api from './api';
import { io } from 'socket.io-client';
import { identityEpoch, isCurrentEpoch, subscribeIdentity } from '../utils/authSession';

// Socket.io singleton
let socket = null;

// The one credential accessor this app already uses (services/api.js).
const readToken = () => localStorage.getItem('authToken') || localStorage.getItem('token');

// jobId -> { epoch, instance, handlers }. The minimum state needed to tell a
// current subscription from a superseded one: the identity epoch it was made
// under and a monotonic instance number for this job.
const activeSubscriptions = new Map();
let subscriptionInstances = 0;

// Bounded manual recovery. The installed client (socket.io-client 4.8.3)
// destroys the socket on a namespace-level refusal — CONNECT_ERROR and a
// server-initiated DISCONNECT both call destroy(), which clears the manager
// subscriptions — so `socket.active` is false and the manager will NOT retry.
// Only those cases get a bounded manual attempt; a transport failure leaves
// `active` true and is left to the manager's own reconnection.
//
// The budget is LIFECYCLE-wide: it is not restored by a successful connection,
// only at a lifecycle boundary (final-subscription removal, explicit
// disconnect, identity replacement).
const MAX_MANUAL_RECONNECTS = 3;
const MANUAL_RECONNECT_DELAY_MS = 2000;
let manualReconnects = 0;
let reconnectTimer = null;

const clearReconnectTimer = () => {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
};

const detachFrom = (target, entry) => {
  if (!target || !entry) return;
  Object.entries(entry.handlers).forEach(([event, fn]) => target.off(event, fn));
};

/** Drop every subscription and pending recovery work. */
const clearAllSubscriptions = () => {
  activeSubscriptions.forEach((entry) => detachFrom(socket, entry));
  activeSubscriptions.clear();
  clearReconnectTimer();
  manualReconnects = 0;
};

/** Re-join only the subscriptions that still belong to the current identity. */
const rejoinActiveSubscriptions = () => {
  if (!socket || !socket.connected) return;
  activeSubscriptions.forEach((entry, jobId) => {
    if (!isCurrentEpoch(entry.epoch)) return;
    socket.emit('join-export', jobId);
  });
};

/**
 * Retire the current Socket instance and, when subscriptions survive, replace
 * it through this same singleton owner.
 *
 * Why an instance is retired rather than patched: the installed client decides
 * `isConnected` as `connected && !engine._hasPingExpired()` and pushes anything
 * else onto `sendBuffer`, which it never clears on disconnect or destroy — only
 * flushes on the next connection. So an obsolete `join-export` can be replayed
 * after a reconnect and create a membership nothing is listening for. Retiring
 * the instance is the only way to prevent that replay without touching private
 * internals: `disconnect()` calls `destroy()`, which clears the manager
 * subscriptions and closes the manager, so the retired transport is released
 * before any replacement exists and its buffer dies with it. The installed
 * `lookup()` treats an existing namespace in the cached manager as a new
 * connection, so the replacement is genuinely a fresh Socket with an empty
 * buffer, not the retired one handed back.
 */
const retireSocket = () => {
  const retiring = socket;
  if (!retiring) return;
  activeSubscriptions.forEach((entry) => detachFrom(retiring, entry));
  socket = null;
  clearReconnectTimer();
  retiring.disconnect();

  if (activeSubscriptions.size === 0 || !readToken()) return;
  // The replacement is application-initiated recovery within this same
  // lifecycle. getSocket() charges it against the one bounded budget and
  // refuses once that budget is spent, so it is accounted for exactly once and
  // no second counter exists here. When it refuses, the obsolete transport has
  // still been retired, surviving subscriptions keep their ownership, and HTTP
  // polling carries the export: nothing reconnects merely to keep a socket
  // available.
  const replacement = getSocket();
  if (!replacement) return;
  activeSubscriptions.forEach((entry) => {
    if (!isCurrentEpoch(entry.epoch)) return;
    Object.entries(entry.handlers).forEach(([event, fn]) => replacement.on(event, fn));
  });
};

/**
 * Handle a namespace-level refusal.
 *
 * `origin` is the Socket the callback was registered on. A retired instance can
 * still deliver a delayed refusal, and such a callback must not reach the
 * replacement: it is identified by its origin, not neutralized incidentally by
 * the replacement's `active` property.
 */
const handleConnectError = (err, origin) => {
  if (!origin || origin !== socket) return;          // a retired instance owns nothing
  const reason = err && err.data ? err.data.reason : undefined;
  console.warn('\u{1F50C} Export socket could not connect.');

  // A transport failure leaves the manager's own subscriptions intact, so the
  // manager owns recovery and no competing application attempt is scheduled.
  if (origin.active) return;
  if (activeSubscriptions.size === 0) return;        // nothing needs a connection
  if (!readToken()) return;                          // nothing to connect with

  // Only a transient server-side condition is recovered from. AUTH_REQUIRED and
  // AUTH_INVALID are never retried — not even after the stored credential
  // changes — and an unrecognized reason fails closed. HTTP owns refresh, and
  // HTTP polling remains the recovery path in every refused case.
  if (reason !== 'AUTH_UNAVAILABLE') return;

  if (manualReconnects >= MAX_MANUAL_RECONNECTS) return;

  manualReconnects += 1;
  const scheduledEpoch = identityEpoch();
  clearReconnectTimer();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    // Re-establish, at firing time, everything the decision was based on.
    if (!socket || socket !== origin) return;        // singleton replaced
    if (!isCurrentEpoch(scheduledEpoch)) return;     // identity replaced
    if (activeSubscriptions.size === 0) return;      // nothing left to serve
    if (!readToken()) return;                        // credential gone
    socket.connect();
  }, MANUAL_RECONNECT_DELAY_MS * manualReconnects);
};

// A logout, an account change or a group change raises the identity epoch. A
// token refresh does not (authSession.readIdentity never reads a token's
// value), which is why the credential is re-read per connection attempt
// instead of being bound to the epoch.
subscribeIdentity(() => {
  clearAllSubscriptions();
  disconnectSocket();
});

export function getSocket() {
  if (socket) return socket;
  // Never attempt an anonymous connection: the mounted server authenticates
  // every handshake, and HTTP polling remains the recovery mechanism.
  const token = readToken();
  if (!token) return null;

  // Creating a transport while current-epoch subscriptions already survive is
  // RECOVERY for the existing lifecycle, not the initial connection of a new
  // one - whichever entry point asks for it: a later subscription, a retirement
  // replacement, or a direct call to this exported accessor. Charging it here,
  // at the one place a socket is ever created, is what stops an exhausted
  // lifecycle from acquiring another transport by adding a subscription.
  //
  // An empty registry is a genuinely new lifecycle: the budget was reset when
  // its final subscription was removed, so its initial connection is free.
  if (activeSubscriptions.size > 0) {
    if (manualReconnects >= MAX_MANUAL_RECONNECTS) return null;
    manualReconnects += 1;
  }

  const baseURL = import.meta.env.VITE_API_BASE || '';
  socket = io(baseURL || window.location.origin, {
    transports: ['websocket', 'polling'],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 2000,
    // The installed client calls a function-valued `auth` with a callback on
    // every transport open, so each attempt sends the credential in force then.
    auth: (cb) => cb({ token: readToken() }),
  });

  // Every lifecycle callback is bound to the instance it was registered on, so
  // a retired instance can neither rejoin rooms on, nor clear the timer of, nor
  // consume the budget of its replacement.
  const instance = socket;

  instance.on('connect', () => {
    if (instance !== socket) return;
    // The manual budget is deliberately NOT restored here: it spans the
    // subscription lifecycle, so a connect/refuse cycle cannot renew it.
    clearReconnectTimer();
    console.log('\u{1F50C} Export socket connected:', instance.id);
    rejoinActiveSubscriptions();
  });

  instance.on('disconnect', (reason) => {
    // A server-initiated disconnect destroys the client socket, so neither the
    // manager nor this module reconnects. That is deliberate: HTTP polling is
    // the recovery path, and no second scheduler forces socket restoration.
    console.log('\u{1F50C} Export socket disconnected:', reason);
  });

  instance.on('connect_error', (err) => handleConnectError(err, instance));

  instance.connect();
  return instance;
}

export function disconnectSocket() {
  clearReconnectTimer();
  manualReconnects = 0;
  if (socket) {
    activeSubscriptions.forEach((entry) => detachFrom(socket, entry));
    socket.disconnect();
    socket = null;
  }
  activeSubscriptions.clear();
}

/**
 * Start an export job
 * @param {string} episodeId
 * @param {Object} settings - { platform, quality, format, compositionId? }
 * @returns {Promise<Object>} - { success, jobId, status, settings }
 */
export async function startExport(episodeId, settings) {
  const response = await api.post(`/api/v1/episodes/${episodeId}/export`, settings);
  return response.data;
}

/**
 * Get status of a specific export job
 * @param {string} jobId
 * @returns {Promise<Object>} - { jobId, state, progress, stage, result, error }
 */
export async function getExportStatus(jobId) {
  const response = await api.get(`/api/v1/export/status/${jobId}`);
  return response.data;
}

/**
 * List recent exports for the current user
 * @param {number} limit
 * @returns {Promise<Object>} - { exports, total, queueStats }
 */
export async function getAllExports(limit = 20) {
  const response = await api.get(`/api/v1/exports`, { params: { limit } });
  return response.data;
}

/**
 * Cancel a pending export job
 * @param {string} jobId
 * @returns {Promise<Object>}
 */
export async function cancelExport(jobId) {
  const response = await api.delete(`/api/v1/export/${jobId}`);
  return response.data;
}

/**
 * Get download URL for a completed export
 * @param {string} jobId
 * @returns {Promise<Object>} - { downloadUrl, fileName, fileSize, format }
 */
export async function getExportDownload(jobId) {
  const response = await api.get(`/api/v1/export/download/${jobId}`);
  return response.data;
}

/**
 * Subscribe to real-time export progress via Socket.io
 * @param {string} jobId - The export job ID to watch
 * @param {Object} callbacks - { onProgress, onComplete, onFailed }
 * @returns {Function} unsubscribe function
 */
export function subscribeToExportProgress(jobId, { onProgress, onComplete, onFailed }) {
  const key = String(jobId);
  const epoch = identityEpoch();
  subscriptionInstances += 1;
  const instance = subscriptionInstances;

  const sock = getSocket();
  if (!sock) {
    // No credential yet: nothing is subscribed and nothing is torn down.
    // The page's HTTP polling still completes the export.
    return () => {};
  }

  // True only while this exact subscription is still the current one for this
  // job, under the identity that created it.
  const owned = () => {
    const current = activeSubscriptions.get(key);
    return !!current && current.instance === instance && isCurrentEpoch(current.epoch);
  };
  const forThisJob = (data) => !!data && String(data.jobId) === key;

  const handleProgress = (data) => {
    if (owned() && forThisJob(data) && onProgress) onProgress(data);
  };

  const handleComplete = (data) => {
    if (!owned() || !forThisJob(data)) return;
    if (onComplete) onComplete(data);
    teardown();
  };

  // A processing-attempt failure is NOT a terminal job failure: the export
  // queue retries, and only the authoritative queue state settles the job. So
  // the notification is DELIVERED but nothing is retired -- retiring here would
  // detach the listeners and, as the last subscription, destroy the transport,
  // after which a successful retry's completion could never be delivered.
  // Retirement stays with actual terminal completion, the explicit unsubscribe
  // the page calls when authoritative status settles, identity invalidation and
  // lifecycle cleanup.
  const handleFailed = (data) => {
    if (!owned() || !forThisJob(data)) return;
    if (onFailed) onFailed(data);
  };

  const handlers = {
    'export:progress': handleProgress,
    'export:complete': handleComplete,
    'export:failed': handleFailed,
  };

  // A stale unsubscribe cannot remove a newer subscription: it only acts while
  // it still owns the registry entry.
  function teardown() {
    const current = activeSubscriptions.get(key);
    if (!current || current.instance !== instance) return;
    activeSubscriptions.delete(key);
    detachFrom(socket, current);

    if (activeSubscriptions.size === 0) {
      // Nothing is left to serve: stop manual recovery AND the manager's own
      // reconnection, and release the instance along with anything it buffered.
      clearReconnectTimer();
      manualReconnects = 0;
      if (socket) {
        socket.disconnect();
        socket = null;
      }
      return;
    }

    if (socket && socket.connected) {
      socket.emit('leave-export', key);
      return;
    }
    // Subscriptions survive but this one is abandoned while the transport is
    // not deliverable: retire the instance so an obsolete membership packet
    // can never be replayed, and re-establish the survivors on a fresh one.
    retireSocket();
  }

  const previous = activeSubscriptions.get(key);
  if (previous) detachFrom(sock, previous);
  activeSubscriptions.set(key, { epoch, instance, handlers });

  Object.entries(handlers).forEach(([event, fn]) => sock.on(event, fn));

  if (sock.connected) {
    sock.emit('join-export', key, (ack) => {
      // A late acknowledgement from a superseded subscription changes nothing.
      if (!owned()) return;
      if (ack && ack.ok === false) {
        console.warn('\u{1F4FA} Export subscription was refused.');
      }
    });
  }

  return teardown;
}

export default {
  startExport,
  getExportStatus,
  getAllExports,
  cancelExport,
  getExportDownload,
  getSocket,
  disconnectSocket,
  subscribeToExportProgress,
};
