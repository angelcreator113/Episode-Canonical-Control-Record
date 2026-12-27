/**
 * Socket.io Server Configuration
 * Real-time communication for export progress, notifications, and collaboration
 */

const { Server } = require('socket.io');

// The application's single identity authority (D8-3G, validated 64/64). The
// socket handshake reuses it rather than verifying tokens itself: calling the
// verifier directly would lose group extraction, the identity shape and the
// configuration/infrastructure split.
const { authenticateBearerToken, userInGroup } = require('../middleware/auth');

let io = null;

// socket.id -> expiration timer. Cleanup assistance only: the authorization
// boundary is re-checked at every protected join and every protected delivery,
// so a delayed or absent timer cannot extend access.
const expiryTimers = new Map();

// Set once closure begins, so a handshake still resolving cannot establish a
// connection after the closure sequence has passed over it.
let shuttingDown = false;

// Whether this mounted instance was attached to an HTTP server, and therefore
// whether its closure owns that server's closure. Recorded at initialization so
// no Socket.IO internal has to be read during shutdown.
let attachedHttpServer = false;

// The whole of the closure state: the one closure of the mounted instance.
// Memoizing it is what keeps ownership from drifting back to the process
// shutdown fallback - a repeated or concurrent request returns this same
// promise, so the instance is closed once and its outcome is never lost or
// downgraded. It is cleared only by a fresh mount.
let closurePromise = null;

// Client-facing refusal codes. Fixed strings only: no token, decoded payload,
// verifier error, internal cause or configuration detail ever reaches a client
// or a socket log line.
const SOCKET_AUTH_REASONS = Object.freeze({
  REQUIRED: 'AUTH_REQUIRED',
  INVALID: 'AUTH_INVALID',
  UNAVAILABLE: 'AUTH_UNAVAILABLE',
});

const SOCKET_AUTH_MESSAGES = Object.freeze({
  AUTH_REQUIRED: 'Authentication required',
  AUTH_INVALID: 'Authentication failed',
  AUTH_UNAVAILABLE: 'Authentication is temporarily unavailable',
});

// Protected export access is ADMIN-wide, matching the existing HTTP export
// routes. This package preserves that boundary; it is not a ruling on a
// long-term per-owner export policy.
const ADMIN_GROUP = 'ADMIN';

// setTimeout's maximum supported delay. Node fires anything larger immediately,
// so a larger delay is left without a timer rather than silently expiring now.
const MAX_TIMER_DELAY_MS = 2147483647;

// Bull assigns export job identifiers from a Redis counter and this service
// never passes a custom jobId (src/queues/videoQueue.js addExportJob, called by
// src/routes/export.js with no options), so an identifier is a decimal counter
// value. A Redis counter is a signed 64-bit integer, i.e. at most 19 digits —
// the bound below is that contract, not an arbitrary limit.
// Canonical positive decimal counter: no zero, no leading zero, at most the
// 19 digits a signed 64-bit Redis counter can produce.
const EXPORT_JOB_ID = /^[1-9][0-9]{0,18}$/;
const INT64_MAX = '9223372036854775807';

/**
 * Build a Socket.IO middleware refusal carrying only a fixed reason code.
 * The installed client (socket.io-client 4.8.3) surfaces `err.data` on its
 * `connect_error` event, so `{ reason }` is what a client can read.
 */
const refuseSocket = (reason) => {
  const err = new Error(SOCKET_AUTH_MESSAGES[reason]);
  err.data = { reason };
  return err;
};

/**
 * Convert a NumericDate expiration (seconds) to milliseconds, or null when the
 * value cannot be used. Nothing is truncated or coerced: a value that is not a
 * safe integer in both units is refused.
 */
const socketExpiryMs = (expiresAt) => {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) return null;
  const ms = expiresAt * 1000;
  if (!Number.isSafeInteger(ms)) return null;
  return ms;
};

/**
 * Accept an export job identifier in either JSON encoding of the same stored
 * value (a decimal string, or a safe positive integer) and return the
 * canonical string form. Returns '' for anything malformed or ambiguous.
 */
const normalizeExportJobId = (value) => {
  const asString = typeof value === 'string'
    ? value
    : (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : '');
  if (!EXPORT_JOB_ID.test(asString)) return '';
  // The exact signed 64-bit ceiling, by length then lexical comparison: equal
  // length digit strings compare correctly, and no decimal string is ever
  // converted to a JavaScript number, so nothing loses precision.
  if (asString.length > INT64_MAX.length) return '';
  if (asString.length === INT64_MAX.length && asString > INT64_MAX) return '';
  return asString;
};

/** Call an optional acknowledgement without assuming the caller supplied one. */
const acknowledge = (ack, payload) => {
  if (typeof ack === 'function') ack(payload);
};

/** A live connection carrying a usable, unexpired authenticated identity. */
const connectionValid = (socket) => {
  if (!socket || socket.connected !== true) return false;
  const identity = socket.data && socket.data.identity;
  if (!identity || typeof identity.id !== 'string' || identity.id === '') return false;
  if (!Array.isArray(identity.groups)) return false;
  if (!Number.isSafeInteger(identity.expiresAtMs)) return false;
  return identity.expiresAtMs > Date.now();
};

/** connectionValid plus the existing ADMIN membership semantics. */
const exportAuthorized = (socket) => {
  if (!connectionValid(socket)) return false;
  return userInGroup({ groups: socket.data.identity.groups }, ADMIN_GROUP);
};

/**
 * Handshake authentication for the mounted transport.
 *
 * Exported so the mounted handler itself can be exercised by tests without
 * starting a server or opening a socket.
 */
async function authenticateSocket(socket, next) {
  const handshake = socket && socket.handshake;
  const token = handshake && handshake.auth ? handshake.auth.token : undefined;

  if (typeof token !== 'string' || token.trim() === '') {
    return next(refuseSocket(SOCKET_AUTH_REASONS.REQUIRED));
  }

  let result;
  try {
    // The helper's identity construction sits outside its own catch and can
    // throw, so a thrown exception is handled as well as a classified failure.
    result = await authenticateBearerToken(token);
  } catch (unexpected) {
    console.error('[Socket] A handshake could not be evaluated.');
    return next(refuseSocket(SOCKET_AUTH_REASONS.UNAVAILABLE));
  }

  if (!result || result.ok !== true) {
    const kind = result && result.kind;
    if (kind === 'config') {
      console.error('[Socket] Authentication is not configured on this server.');
      return next(refuseSocket(SOCKET_AUTH_REASONS.UNAVAILABLE));
    }
    if (kind === 'infra') {
      console.error('[Socket] The authentication service could not be reached.');
      return next(refuseSocket(SOCKET_AUTH_REASONS.UNAVAILABLE));
    }
    return next(refuseSocket(SOCKET_AUTH_REASONS.INVALID));
  }

  const user = result.user || {};
  const id = typeof user.id === 'string' ? user.id.trim() : '';
  const expiresAtMs = socketExpiryMs(user.expiresAt);

  if (!id || !Array.isArray(user.groups) || expiresAtMs === null || expiresAtMs <= Date.now()) {
    return next(refuseSocket(SOCKET_AUTH_REASONS.INVALID));
  }

  // A remaining lifetime past the supported timer delay cannot be armed, and an
  // accepted connection that can never carry its own expiry timer is refused
  // rather than admitted without one.
  if (expiresAtMs - Date.now() > MAX_TIMER_DELAY_MS) {
    return next(refuseSocket(SOCKET_AUTH_REASONS.INVALID));
  }

  // A handshake that completed after shutdown began must not establish a
  // connection the closure sequence has already passed over.
  if (shuttingDown) {
    return next(refuseSocket(SOCKET_AUTH_REASONS.UNAVAILABLE));
  }

  // The minimum needed for authorization, expiration and diagnostics. The raw
  // decoded payload, email, name and the helper's internal cause are not kept,
  // and the handshake credential is not copied anywhere.
  socket.data.identity = {
    id,
    groups: user.groups.slice(),
    expiresAtMs,
    source: user.source,
  };

  return next();
}

/**
 * Deliver a protected export event to explicitly authorized recipients only.
 *
 * Recipients are selected from the local in-memory adapter's room membership
 * and re-checked immediately before the delivery decision, so neither a
 * delayed expiration timer nor a membership that predates expiry can receive
 * protected information. This is NOT a room-wide broadcast.
 *
 * `ioInstance` defaults to the mounted server and exists so the boundary can be
 * exercised directly against a controlled transport double.
 *
 * Local-adapter dependency: the mounted transport configures no adapter, so
 * `socket.io-adapter`'s in-memory implementation is in use and membership is
 * readable synchronously. A distributed adapter would make this selection
 * asynchronous and remote, and would require its own decision.
 */
function emitToAuthorizedRoom(room, event, payload, ioInstance = io) {
  if (!ioInstance) return 0;
  const namespace = ioInstance.of('/');
  const members = namespace.adapter.rooms.get(room);
  if (!members) return 0;

  let delivered = 0;
  // Iterate a copy: disconnecting an expired recipient mutates the live Set.
  for (const socketId of Array.from(members)) {
    const socket = namespace.sockets.get(socketId);
    if (!socket) continue;                                   // stale adapter member
    if (!socket.rooms || !socket.rooms.has(room)) continue;   // membership changed
    if (!exportAuthorized(socket)) {
      // An individual disconnect failure must not stop later eligible
      // recipients from being considered. Fixed text only: no exception
      // message, payload, credential, signed URL or storage reference.
      if (!connectionValid(socket)) {
        try {
          socket.disconnect(true);
        } catch (disconnectError) {
          console.error('[Socket] A recipient could not be disconnected.');
        }
      }
      continue;
    }
    try {
      socket.emit(event, payload);
      delivered += 1;
    } catch (emitError) {
      console.error('[Socket] A protected event could not be delivered to a recipient.');
    }
  }
  return delivered;
}

/**
 * Close socket connections and clear expiration timers.
 *
 * socket.io 4.8.3's own `close()` disconnects every namespace socket, closes
 * the adapter, closes Engine.IO (every engine client, incomplete handshakes
 * included, and the WebSocket server) and then closes the HTTP server it was
 * attached to. When this module was mounted on an HTTP server, closure
 * ownership therefore passes to this function and NEVER returns to the process
 * shutdown fallback, so that the same server is not closed twice.
 *
 * The result reports three things, kept conceptually distinct:
 *
 *   httpClosureAttempted  Delegated OWNERSHIP - closure is this instance's
 *                         responsibility, so the caller must not close the HTTP
 *                         server itself. It does NOT assert that HTTP closure
 *                         was reached, attempted or completed; entering
 *                         `close()` proves none of those.
 *   httpClosureObserved   The HTTP closure callback actually ran.
 *   httpCloseError        The error the callback reported, or the failure that
 *                         occurred after delegation. Never synthesized.
 *
 * Successful completion is `httpClosureObserved && !httpCloseError`, and it is
 * never inferred from missing evidence. Repeated and concurrent calls return
 * the one remembered outcome without closing the instance again.
 */
async function closeSockets() {
  // Idempotent regardless of how often, or how concurrently, it is called.
  shuttingDown = true;
  for (const timer of expiryTimers.values()) clearTimeout(timer);
  expiryTimers.clear();

  // A closure already in flight or already settled is the authority: returning
  // its promise means the mounted instance is closed exactly once, the original
  // outcome is never lost, and ownership is never transferred back. While it is
  // unsettled the caller simply keeps waiting, where the existing 10-second
  // force-exit guard in src/server.js remains the final protection.
  if (closurePromise) return closurePromise;

  const instance = io;
  // Release the mounted reference before awaiting: nothing can register against
  // a server that is closing.
  io = null;
  const ownsHttpClosure = attachedHttpServer;
  attachedHttpServer = false;

  if (!instance) {
    // Nothing was mounted, or initialization was partial. Ownership was never
    // delegated, so the existing server fallback remains responsible for HTTP
    // closure. This is deliberately NOT memoized: no closure happened.
    return {
      httpClosureAttempted: false,
      httpClosureObserved: false,
      httpCloseError: null,
    };
  }

  closurePromise = (async () => {
    let httpClosureObserved = false;
    let httpCloseError = null;
    try {
      await instance.close((err) => {
        httpClosureObserved = true;
        if (err) httpCloseError = err;
      });
    } catch (closureError) {
      // A rejection or synchronous failure AFTER delegation. The failure is
      // reported through the contract rather than thrown, because the caller
      // reads a thrown error as "closure never happened" and would then close
      // the same HTTP server a second time. The error is surfaced, not
      // swallowed, and ownership is preserved.
      httpCloseError = closureError;
    }

    // Ownership was taken at delegation - when this instance was entered, not
    // when closure was observed - and it is reported for every later call
    // through this same remembered outcome.
    return {
      httpClosureAttempted: ownsHttpClosure,
      httpClosureObserved,
      httpCloseError,
    };
  })();

  return closurePromise;
}

/**
 * Register the per-connection handlers for an authenticated socket.
 *
 * Extracted from the connection callback so the mounted handlers themselves —
 * the ADMIN room gate, the episode refusal, the leave paths and the
 * expiration timer — can be exercised against a controlled transport double
 * without starting a server or opening a socket. This is the production
 * handler, not a test-only copy.
 */
function registerSocketHandlers(socket) {
  console.log(`🔌 Client connected: ${socket.id}`);

  // Arm the expiration timer only for a connection that actually
  // authenticated and is still here after the asynchronous handshake.
  const identity = socket.data && socket.data.identity;
  if (identity && socket.connected) {
    const delay = identity.expiresAtMs - Date.now();
    if (delay <= 0) {
      socket.disconnect(true);
      return;
    }
    // The handshake refuses anything past MAX_TIMER_DELAY_MS, so every accepted
    // connection can arm exactly one timer. Cleanup stays best-effort; the
    // security boundary remains the delivery-time authorization check.
    expiryTimers.set(
      socket.id,
      setTimeout(() => {
        expiryTimers.delete(socket.id);
        socket.disconnect(true);
      }, delay)
    );
  }

  // ------------------------------------------------------------------
  // Join export-specific room for targeted progress updates
  // ------------------------------------------------------------------
  socket.on('join-export', (exportJobId, ack) => {
    const jobId = normalizeExportJobId(exportJobId);
    if (!jobId) {
      return acknowledge(ack, { ok: false, reason: 'INVALID_SUBSCRIPTION' });
    }
    if (!exportAuthorized(socket)) {
      // An expired or unusable identity ends the connection; a valid
      // non-ADMIN identity is simply refused this subscription.
      if (!connectionValid(socket)) socket.disconnect(true);
      return acknowledge(ack, { ok: false, reason: 'NOT_AUTHORIZED' });
    }
    const room = `export:${jobId}`;
    socket.join(room);   // Socket.IO room membership is a Set: repeat joins are safe
    console.log(`📺 Client ${socket.id} joined room ${room}`);
    return acknowledge(ack, { ok: true });
  });

  socket.on('leave-export', (exportJobId, ack) => {
    const jobId = normalizeExportJobId(exportJobId);
    if (!jobId) {
      return acknowledge(ack, { ok: false, reason: 'INVALID_SUBSCRIPTION' });
    }
    const room = `export:${jobId}`;
    socket.leave(room);  // leaving is always permitted for an existing membership
    console.log(`📺 Client ${socket.id} left room ${room}`);
    return acknowledge(ack, { ok: true });
  });

  // ------------------------------------------------------------------
  // Join episode room for collaboration features (future)
  // ------------------------------------------------------------------
  socket.on('join-episode', (episodeId, ack) => {
    // Refused pending an established episode-event authorization policy: the
    // repository distinguishes public episode viewing from private production
    // event subscriptions, and no source establishes this room's audience.
    // The handler and its event name are preserved, and the mounted episode
    // rooms have no producer today.
    console.log(`📺 Episode subscription refused for ${socket.id}`);
    return acknowledge(ack, { ok: false, reason: 'NOT_AUTHORIZED' });
  });

  socket.on('leave-episode', (episodeId) => {
    const room = `episode:${episodeId}`;
    socket.leave(room);
  });

  // ------------------------------------------------------------------
  // Disconnect
  // ------------------------------------------------------------------
  socket.on('disconnect', (reason) => {
    const timer = expiryTimers.get(socket.id);
    if (timer) {
      clearTimeout(timer);
      expiryTimers.delete(socket.id);
    }
    console.log(`🔌 Client disconnected: ${socket.id} (${reason})`);
  });

  socket.on('error', (err) => {
    console.error(`❌ Socket error (${socket.id}):`, err.message);
  });
}

/**
 * Initialize Socket.io with the HTTP server
 * @param {import('http').Server} httpServer - The HTTP server instance
 * @returns {Server} Socket.io server instance
 */
function initializeSocket(httpServer, corsOptions) {
  // Reuse the app-level CORS config so mobile IPs are allowed for WebSockets too.
  // Falls back to env var / localhost if corsOptions isn't passed.
  const corsConfig = corsOptions
    ? { origin: corsOptions.origin, methods: ['GET', 'POST'], credentials: true }
    : {
        origin: (process.env.SOCKET_IO_CORS_ORIGIN || 'http://localhost:5174')
          .split(',')
          .map((s) => s.trim()),
        methods: ['GET', 'POST'],
        credentials: true,
      };

  shuttingDown = false;
  attachedHttpServer = Boolean(httpServer);
  closurePromise = null;
  io = new Server(httpServer, {
    cors: corsConfig,
    transports: ['websocket', 'polling'],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  // ========================================================================
  // Connection Handling
  // ========================================================================

  // Authenticate every handshake with the application's identity authority
  // before any connection handler runs.
  io.use(authenticateSocket);

  io.on('connection', (socket) => registerSocketHandlers(socket));

  console.log('✅ Socket.io initialized');
  return io;
}

// ============================================================================
// Emit Helpers — used by export workers and routes
// ============================================================================

// The export payload boundary. Field selection alone is not enough: a permitted
// field can still carry a storage reference, a filesystem path or an arbitrary
// object, so each permitted value is checked for shape as well as for name.

// Fixed, user-facing, and deliberately not a claim of permanent failure: the
// worker emits this event on EVERY failed attempt, and the queue may still
// retry (videoQueue.js:52 attempts: 3), so wording that implied the export had
// permanently failed would be unsupported.
const EXPORT_FAILURE_MESSAGE = 'The export encountered a processing error.';

/**
 * A finite number in the established 0-100 range, zero included. Anything else -
 * a string, an object, an array, NaN, Infinity - is dropped rather than coerced,
 * so internal information cannot ride a numeric progress field.
 */
function safeProgressValue(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < 0 || value > 100) return undefined;
  return value;
}

// The seven fixed stage labels the worker emits (videoRenderer.js:62,68,72,82,
// 89,93,96), byte-exact. Membership of this closed set is the contract.
const EXPORT_STAGE_LABELS = new Set([
  'Initializing export...',
  'Downloading assets...',
  'Preparing scene frames...',
  'Generating video...',
  'Uploading video...',
  'Cleaning up...',
  'Export complete!',
]);

// The one parameterised label: `Rendering video... ${Math.round(pct)}%`
// (videoRenderer.js:85). Shape only; the numeric range and exactness are
// enforced below.
const RENDER_STAGE_PATTERN = /^Rendering video\.\.\. (0|[1-9][0-9]{0,2})%$/;

/**
 * Accept only the established stage vocabulary.
 *
 * A length limit plus rejection of path separators and control characters
 * bounded the SHAPE of the value but not its CONTENT: arbitrary short text
 * without a separator - an email address, an account identifier, a bucket
 * name, a token, a truncated provider message - still passed. Exact membership
 * of the worker's own vocabulary closes that bypass.
 *
 * Acceptance of the render label is confirmed by rebuilding the canonical
 * string and comparing it to the input, so no trailing line terminator or
 * stray character can survive regardless of regular-expression end-anchor
 * semantics. An unrecognised value is omitted, never trimmed or rewritten.
 */
function safeStageLabel(value) {
  if (typeof value !== 'string') return undefined;
  if (EXPORT_STAGE_LABELS.has(value)) return value;
  const match = RENDER_STAGE_PATTERN.exec(value);
  if (!match) return undefined;
  const percent = Number(match[1]);
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) return undefined;
  return value === `Rendering video... ${percent}%` ? value : undefined;
}

/**
 * Emit export progress to clients watching a specific job.
 * @param {string} jobId - The export job ID
 * @param {Object} data - Progress data; only percent, progress and stage are
 *   forwarded, each after value validation.
 */
function emitExportProgress(jobId, data) {
  // The function argument is the authoritative identifier: it is validated and
  // normalized here, and the room is derived from that canonical value. The
  // payload is built field by field, so nothing the caller supplies is copied
  // except the three permitted fields, and only after value validation.
  const canonicalId = normalizeExportJobId(jobId);
  if (!io || !canonicalId) return;
  const source = data && typeof data === 'object' ? data : {};
  const payload = { jobId: canonicalId, timestamp: new Date().toISOString() };
  const percent = safeProgressValue(source.percent);
  if (percent !== undefined) payload.percent = percent;
  const progress = safeProgressValue(source.progress);
  if (progress !== undefined) payload.progress = progress;
  const stage = safeStageLabel(source.stage);
  if (stage !== undefined) payload.stage = stage;
  emitToAuthorizedRoom(`export:${canonicalId}`, 'export:progress', payload);
}

/**
 * Emit export completion.
 * @param {string} jobId - The export job ID
 * @param {Object} _result - Accepted for the existing caller signature and
 *   deliberately not forwarded. The worker supplies the raw storage URL here;
 *   no consumer reads it, and the Download Video action obtains a URL from the
 *   authorized download endpoint instead (routes/export.js:409).
 */
function emitExportComplete(jobId, _result) {
  // The function argument is the authoritative identifier: it is validated and
  // normalized here, and the room is derived from that canonical value. The
  // payload is built field by field, so nothing the caller supplies is copied.
  const canonicalId = normalizeExportJobId(jobId);
  if (!io || !canonicalId) return;
  emitToAuthorizedRoom(`export:${canonicalId}`, 'export:complete', {
    jobId: canonicalId,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Emit export failure.
 * @param {string} jobId - The export job ID
 * @param {Object} _error - Accepted for the existing caller signature and
 *   deliberately not forwarded. The worker supplies a raw exception message,
 *   a provider code and a retry count here; a fixed user-facing message is
 *   sent in their place. Server-side diagnostic logging is unchanged.
 */
function emitExportFailed(jobId, _error) {
  // The function argument is the authoritative identifier: it is validated and
  // normalized here, and the room is derived from that canonical value. The
  // payload is built field by field, so nothing the caller supplies is copied.
  const canonicalId = normalizeExportJobId(jobId);
  if (!io || !canonicalId) return;
  emitToAuthorizedRoom(`export:${canonicalId}`, 'export:failed', {
    jobId: canonicalId,
    timestamp: new Date().toISOString(),
    message: EXPORT_FAILURE_MESSAGE,
  });
}

/**
 * Emit a notification to all connected clients
 * @param {Object} notification - { type, title, message }
 */
function emitNotification(notification) {
  if (io) {
    io.emit('notification', {
      ...notification,
      timestamp: new Date().toISOString(),
    });
  }
}

/**
 * Get the Socket.io instance (for use in routes/middleware)
 * @returns {Server|null}
 */
function getIO() {
  return io;
}

/**
 * Get connected client count
 * @returns {number}
 */
function getConnectedClients() {
  if (io) {
    return io.engine.clientsCount;
  }
  return 0;
}

module.exports = {
  initializeSocket,
  authenticateSocket,
  registerSocketHandlers,
  emitToAuthorizedRoom,
  closeSockets,
  emitExportProgress,
  emitExportComplete,
  emitExportFailed,
  emitNotification,
  getIO,
  getConnectedClients,
};
