/**
 * Real-transport acceptance for the PRODUCTION export client against the
 * PRODUCTION mounted socket server.
 *
 * Real and unmocked: frontend/src/services/exportService.js, authSession.js,
 * the mounted src/sockets/index.js, authenticateBearerToken -> tokenService
 * HS256, the installed socket.io / socket.io-client, the guard adapter and the
 * endpoint registry. Only ./api (HTTP) is mocked.
 *
 * Containment (source-established): the mounted chain requires only socket.io
 * (sockets/index.js:6), ../middleware/auth (:12), aws-jwt-verify +
 * ../services/tokenService (auth.js:1-2), jsonwebtoken + crypto
 * (tokenService.js:7-8). Nothing reaches models, database config, queues,
 * sequelize, ioredis, bull or AWS, and src/server.js is never required.
 *
 * Cognito/JWKS are unreachable: verifyToken dispatches on the token's own alg
 * header, so synthetic HS256 takes the HS256 path, and getCognitoConfig()
 * throws AUTH_CONFIG_MISSING before any network with the pool/client unset.
 *
 * Initialization order (D8-4V §10, matching the authorized sequence):
 * create server -> initializeSocket() -> listen(0,'127.0.0.1') -> await
 * listening -> trustTestServer() -> verify -> only then connect. Registration
 * still follows listen because registry.js:175-186 needs a resolved address().
 *
 * Shutdown ownership is read from the existing closeSockets() contract, never
 * inferred from a local flag: initializeSocket() claims ownership at :460
 * (attachedHttpServer) BEFORE constructing the Server at :462, so a throw
 * between the two leaves ownership claimed with io null, and closeSockets()
 * then reports httpClosureAttempted:false. Cleanup reads that field and closes
 * the listener itself in exactly that case. No second shutdown system.
 *
 * Guard mode stays report-only. Authorized registered loopback produces NO
 * event (decide() returns null), so authorized activity is established through
 * real registration, connection, authentication, room and delivery
 * observations, never through attempt counts.
 *
 * Dedicated exact-file invocation only: the guard patches process-wide and has
 * no uninstall.
 */

import { describe, test, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Fail-visible HTTP boundary. Every unexpected operation is RECORDED before the
// rejection is returned, so a production catch handler cannot conceal it: the
// assertions read the record, not the promise. No URL body, header or
// credential is retained — method and path only.
const httpCalls = [];
vi.mock('./api', () => {
  const record = (method) => (...args) => {
    httpCalls.push(`${method} ${typeof args[0] === 'string' ? args[0] : '(non-string target)'}`);
    return Promise.reject(new Error(`unexpected HTTP ${method} in a transport test`));
  };
  return {
    default: {
      get: record('GET'), post: record('POST'), put: record('PUT'),
      patch: record('PATCH'), delete: record('DELETE'),
    },
  };
});

// Guard instrumentation first, before any production transport module loads.
require('../../../tests/networkGuard/setup.js');

const core = require('../../../tests/networkGuard/core.js');
const registry = require('../../../tests/networkGuard/registry.js');
const guard = require('../../../tests/networkGuard/vitestContext.js');
const http = require('node:http');
// Claim inspection without a library. The middle segment of a JWS is
// base64url-encoded JSON; this reads it and NOTHING MORE. It does not verify
// the signature and must not be read as establishing one -- the refusal under
// test is the server's, not this helper's. Previously jsonwebtoken.decode(),
// a backend dependency that is not installed under frontend/ and only
// resolved locally through the repository-root node_modules symlink.
const decodeClaims = (token) =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));

const SELF = 'frontend/src/services/exportService.transport.test.js';
const ADMIN_GROUP = 'ADMIN';
const SECRET = 'd8-4v-synthetic-secret-for-tests-only-32chars';
const DEADLINE = 4000;
const QUIET = 2000;
// reconnectionDelay 2000 with randomizationFactor 0.5 gives 1000-3000 ms for
// the first attempt; 6000 covers that plus a handshake. Derived, not retained.
const RECONNECT_DEADLINE = 6000;

const reportableAttempts = (events) => events.filter((e) => !e.canary && e.type === 'attempt');
const findingEvents = (events) => events.filter((e) => !e.canary && e.type === 'finding');
const canaryEvents = (events) => events.filter((e) => e.canary);
const otherCategories = (events) => events.filter((e) => e.type !== 'attempt' && e.type !== 'finding');

let sockets; let exportService; let authSession; let ioClient; let tokenService;

// JWT_EXPIRY is included: the expired-credential case scopes it to one call.
const ENV_KEYS = ['JWT_SECRET', 'NODE_ENV', 'JWT_EXPIRY', 'COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID'];
const STORAGE_KEYS = ['authToken', 'token', 'refreshToken', 'user'];
const savedEnv = new Map();
const savedStorage = new Map();

let held = null;
let httpServer = null;
let registeredPort = null;
let initAttempted = false;
const clients = [];
const unsubscribes = [];
let cleanupFailed = false;

const take = () => { held = guard.enter(); return held; };

/** The application's own generator, two arguments as the contract defines. */
function token({ sub = 'synthetic-admin', groups = [ADMIN_GROUP] } = {}) {
  return tokenService.generateToken({ id: sub, email: `${sub}@synthetic.invalid`, groups }, 'access');
}

/** An already-expired credential: JWT_EXPIRY is scoped to this one call. */
function expiredToken() {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'JWT_EXPIRY');
  const prior = process.env.JWT_EXPIRY;
  try {
    // timespan() = floor(iat + ms('-10s')/1000) = iat - 10 (jsonwebtoken
    // lib/timespan.js:7-11; sign.js:20 accepts any non-empty string), so the
    // NumericDate is already past with no real-time sleep.
    process.env.JWT_EXPIRY = '-10s';
    return token({ sub: 'synthetic-expired' });
  } finally {
    if (had) process.env.JWT_EXPIRY = prior; else delete process.env.JWT_EXPIRY;
  }
}

/** Create -> mount -> listen -> await -> register -> verify. */
async function mount() {
  if (cleanupFailed) throw new Error('a previous case could not be cleaned up: refusing to mount another server');
  expect(guard.assertLive(held)).toBe(SELF);
  httpServer = http.createServer();
  initAttempted = true;
  sockets.initializeSocket(httpServer);          // ownership claimed here
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);  // literal loopback, ephemeral
  });
  const address = httpServer.address();
  expect(address.address).toBe('127.0.0.1');
  expect(address.port).toBeGreaterThan(0);
  registeredPort = registry.trustTestServer(httpServer);
  expect(registeredPort).toBe(address.port);
  const servers = core.getState().registry.servers;
  expect(servers.has(registeredPort)).toBe(true);
  expect(servers.get(registeredPort).file).toBe(SELF);
  return `http://127.0.0.1:${address.port}`;
}

/** Raw client: server transport-capability evidence only, not the production client. */
function rawClient(url, auth, transports = ['polling', 'websocket']) {
  const socket = ioClient.io(url, { transports, autoConnect: false, reconnection: false, auth: (cb) => cb(auth) });
  clients.push(socket);
  return socket;
}

function waitFor(emitter, event, predicate = () => true, ms = DEADLINE) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const done = (fn, arg) => { if (timer) clearTimeout(timer); emitter.off(event, onEvent); fn(arg); };
    const onEvent = (payload) => { if (predicate(payload)) done(resolve, payload); };
    timer = setTimeout(() => done(reject, new Error(`timed out waiting for ${event}`)), ms);
    emitter.on(event, onEvent);
  });
}

function neverArrives(emitter, event, ms = QUIET) {
  return new Promise((resolve, reject) => {
    const onEvent = (payload) => { clearTimeout(timer); emitter.off(event, onEvent); reject(new Error(`${event} arrived unexpectedly`)); };
    const timer = setTimeout(() => { emitter.off(event, onEvent); resolve(); }, ms);
    emitter.on(event, onEvent);
  });
}

const prodTransport = () => {
  const s = exportService.getSocket();
  return s && s.io && s.io.engine && s.io.engine.transport ? s.io.engine.transport.name : null;
};

beforeAll(async () => {
  await guard.ready();
  for (const k of ENV_KEYS) savedEnv.set(k, Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined);
  for (const k of STORAGE_KEYS) savedStorage.set(k, window.localStorage.getItem(k));
  try {
    process.env.JWT_SECRET = SECRET;            // >= 32 chars (tokenService.js:21-28)
    process.env.NODE_ENV = 'test';              // no issuer/audience either side
    delete process.env.COGNITO_USER_POOL_ID;    // no Cognito/JWKS path is reachable
    delete process.env.COGNITO_CLIENT_ID;
    sockets = require('../../../src/sockets/index.js');
    tokenService = require('../../../src/services/tokenService.js');
    ioClient = require('socket.io-client');
    exportService = await import('./exportService.js');
    authSession = await import('../utils/authSession.js');
  } catch (err) {
    // Restoration must happen even when setup itself fails.
    for (const [k, v] of savedEnv) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    for (const [k, v] of savedStorage) { if (v === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, v); }
    throw err;
  }
});

afterEach(async () => {
  const handle = held;
  held = null;
  const unexpected = httpCalls.splice(0);
  try {
    for (const off of unsubscribes.splice(0)) { try { off(); } catch { /* surfaced below */ } }
    try { exportService.disconnectSocket(); } catch { /* surfaced below */ }
    for (const c of clients.splice(0)) { try { c.removeAllListeners(); c.disconnect(); } catch { /* surfaced below */ } }
    if (initAttempted) {
      const closure = await sockets.closeSockets();
      initAttempted = false;
      if (!closure.httpClosureAttempted && httpServer && httpServer.listening) {
        // Ownership was claimed internally but never delegated (a throw between
        // sockets/index.js:460 and :462). The listener is ours to close.
        await new Promise((resolve) => httpServer.close(resolve));
      }
      expect(closure.httpCloseError).toBeFalsy();
      if (closure.httpClosureAttempted) {
        // Delegated ownership is NOT proof the callback ran: the normal mounted
        // teardown must show the closure actually observed (sockets/index.js
        // :316-317), alongside the inactive listener state asserted below.
        expect(closure.httpClosureObserved).toBe(true);
      }
    } else if (httpServer && httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    if (registeredPort !== null) {
      // No unregister API exists. Retained registry METADATA is expected; what
      // must be gone is a LIVE listener.
      const entry = core.getState().registry.servers.get(registeredPort);
      expect(Boolean(entry && entry.server && entry.server.listening)).toBe(false);
      registeredPort = null;
    }
    httpServer = null;
    for (const k of STORAGE_KEYS) {
      const original = savedStorage.get(k);
      if (original === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, original);
    }
    // The module-level identity survives a storage restore, so re-synchronise
    // through the existing public interface AFTER the keys are back. Its
    // watcher only clears subscriptions and disconnects - it never creates a
    // socket - and the epoch stays monotonic: nothing is reset or rewound.
    if (authSession) authSession.syncIdentity();
    // Asserted after cleanup has run, so a failure here cannot skip teardown.
    expect(unexpected).toEqual([]);
  } catch (err) {
    cleanupFailed = true;
    throw err;
  } finally {
    if (handle) guard.release(handle);
  }
});

describe('production export client — authentication and authorization', () => {
  test('no socket is created without a usable credential', () => {
    take();
    window.localStorage.removeItem('authToken');
    window.localStorage.removeItem('token');
    const off = exportService.subscribeToExportProgress('100', { onProgress: () => {} });
    unsubscribes.push(off);
    expect(exportService.getSocket()).toBeNull();
    expect(core.getState().registry.servers.size).toBe(0);
  });

  test('the production client authenticates through the real HS256 authority and joins its export room', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const connection = waitFor(sockets.getIO(), 'connection');
    const seen = [];
    unsubscribes.push(exportService.subscribeToExportProgress('101', { onProgress: (d) => seen.push(d) }));
    const serverSocket = await connection;
    expect(serverSocket.data.identity.id).toBe('synthetic-admin');
    expect(serverSocket.data.identity.groups).toContain(ADMIN_GROUP);
    expect(serverSocket.data.identity.source).toBe('local-hs256');
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:101')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('101', { percent: 42 });
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: DEADLINE });
    expect(seen[0]).toMatchObject({ jobId: '101', percent: 42 });
  }, { timeout: 15000 });

  test('an authenticated non-ADMIN identity connects, is refused the room, and receives no protected event', async () => {
    take();
    const url = await mount();
    const connection = waitFor(sockets.getIO(), 'connection');
    const client = rawClient(url, { token: token({ sub: 'synthetic-viewer', groups: ['VIEWER'] }) });
    const connected = waitFor(client, 'connect');
    const progress = neverArrives(client, 'export:progress');
    client.connect();
    const serverSocket = await connection;
    await connected;
    // The negative result below is only meaningful because this identity really
    // authenticated and the connection really works.
    expect(client.connected).toBe(true);
    expect(serverSocket.data.identity.id).toBe('synthetic-viewer');
    expect(serverSocket.data.identity.groups).toEqual(['VIEWER']);
    const ack = await new Promise((resolve) => client.emit('join-export', '102', resolve));
    expect(ack).toEqual({ ok: false, reason: 'NOT_AUTHORIZED' });
    expect(serverSocket.rooms.has('export:102')).toBe(false);
    // POSITIVE CONTROL for the protected-event path itself: an ADMIN client
    // joins the same room and really receives the event, so the emitter, the
    // identifier and the delivery path are all proven working while the
    // non-ADMIN client receives nothing. The absence is attributable to
    // authorization, not to a dead client or an invalid identifier.
    const adminConn = waitFor(sockets.getIO(), 'connection', (sk) => sk.data.identity.id === 'synthetic-admin');
    const admin = rawClient(url, { token: token() });
    admin.connect();
    const adminSocket = await adminConn;
    expect(await new Promise((r) => admin.emit('join-export', '102', r))).toEqual({ ok: true });
    expect(adminSocket.rooms.has('export:102')).toBe(true);
    const adminGot = waitFor(admin, 'export:progress', (d) => d.jobId === '102');
    sockets.emitExportProgress('102', { percent: 10 });
    expect(await adminGot).toMatchObject({ jobId: '102', percent: 10 });
    await progress;
    expect(client.connected).toBe(true);
  }, { timeout: 20000 });

  test('an already-expired synthetic credential is refused and establishes no identity or room', async () => {
    take();
    const url = await mount();
    const raw = expiredToken();
    const claims = decodeClaims(raw);             // payload only, not a verifier
    expect(claims.exp).toBeLessThan(claims.iat);  // expired NumericDate
    expect(claims.exp).toBeLessThan(Math.floor(Date.now() / 1000));
    const client = rawClient(url, { token: raw });
    const refusal = waitFor(client, 'connect_error');
    const progress = neverArrives(client, 'export:progress', QUIET);
    client.connect();
    expect(await refusal).toBeTruthy();
    expect(client.connected).toBe(false);
    // getConnectedClients() is io.engine.clientsCount (sockets/index.js:569-574):
    // ENGINE.IO TRANSPORT connections, not authenticated namespace sockets. A
    // handshake refused by io.use() still holds an open transport until the
    // client closes it, so this is a bounded SETTLEMENT observation of the
    // transport, not an authentication assertion and not a sleep.
    await vi.waitFor(() => expect(sockets.getConnectedClients()).toBe(0), { timeout: DEADLINE });
    sockets.emitExportProgress('103', { percent: 1 });
    await progress;
  }, { timeout: 15000 });

  test('a protected event for one job never reaches a client subscribed to another', async () => {
    take();
    const url = await mount();
    const connection = waitFor(sockets.getIO(), 'connection');
    const client = rawClient(url, { token: token() });
    client.connect();
    const serverSocket = await connection;
    expect(await new Promise((r) => client.emit('join-export', '104', r))).toEqual({ ok: true });
    expect(serverSocket.rooms.has('export:104')).toBe(true);
    const other = neverArrives(client, 'export:complete');
    sockets.emitExportComplete('105', { ok: true });
    const mine = waitFor(client, 'export:progress', (d) => d.jobId === '104');
    sockets.emitExportProgress('104', { percent: 1 });
    await mine;                                   // positive control
    await other;
  }, { timeout: 15000 });
});

describe('production export client — subscription ownership', () => {
  test('repeated subscription and explicit unsubscribe deliver once, then not at all', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const connection = waitFor(sockets.getIO(), 'connection');
    const seen = [];
    exportService.subscribeToExportProgress('106', { onProgress: (d) => seen.push(d) });
    const off = exportService.subscribeToExportProgress('106', { onProgress: (d) => seen.push(d) });
    const serverSocket = await connection;
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:106')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('106', { percent: 5 });
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: DEADLINE });
    off();
    const before = seen.length;
    sockets.emitExportProgress('106', { percent: 6 });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(seen).toHaveLength(before);
  }, { timeout: 20000 });

  test('a stale unsubscribe cannot remove its replacement, and the replacement still receives events', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const connection = waitFor(sockets.getIO(), 'connection');
    const stale = []; const fresh = [];
    const offStale = exportService.subscribeToExportProgress('107', { onProgress: (d) => stale.push(d) });
    unsubscribes.push(exportService.subscribeToExportProgress('107', { onProgress: (d) => fresh.push(d) }));
    const serverSocket = await connection;
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:107')).toBe(true), { timeout: DEADLINE });
    offStale();
    sockets.emitExportProgress('107', { percent: 7 });
    await vi.waitFor(() => expect(fresh).toHaveLength(1), { timeout: DEADLINE });
    expect(stale).toHaveLength(0);
  }, { timeout: 15000 });

  test('terminal completion releases the subscription and later events are not delivered', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const connection = waitFor(sockets.getIO(), 'connection');
    const done = []; const after = [];
    exportService.subscribeToExportProgress('108', { onComplete: (d) => done.push(d), onProgress: (d) => after.push(d) });
    const serverSocket = await connection;
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:108')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportComplete('108', { ok: true });
    await vi.waitFor(() => expect(done).toHaveLength(1), { timeout: DEADLINE });
    sockets.emitExportProgress('108', { percent: 99 });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(after).toHaveLength(0);
  }, { timeout: 20000 });

  // A processing-attempt failure is NOT terminal: the queue retries, so the
  // subscription has to survive the notification or a later success can never
  // be delivered. Completion is what releases it. This exercises the real
  // registered-loopback transport; it does NOT establish Bull retry behavior,
  // which only a runtime queue can.
  test('an attempt failure keeps the subscription, and a later completion is still delivered', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const connection = waitFor(sockets.getIO(), 'connection');
    const failed = []; const done = []; const after = []; const afterDone = [];
    exportService.subscribeToExportProgress('109', {
      onFailed: (d) => failed.push(d),
      onComplete: (d) => done.push(d),
      onProgress: (d) => (done.length ? afterDone : after).push(d),
    });
    const serverSocket = await connection;
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:109')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportFailed('109', { reason: 'synthetic' });
    await vi.waitFor(() => expect(failed).toHaveLength(1), { timeout: DEADLINE });

    // Still subscribed: the retry's progress arrives on the SAME subscription.
    sockets.emitExportProgress('109', { percent: 50 });
    await vi.waitFor(() => expect(after).toHaveLength(1), { timeout: DEADLINE });

    // And the retry's completion reaches the completion callback.
    sockets.emitExportComplete('109', { ok: true });
    await vi.waitFor(() => expect(done).toHaveLength(1), { timeout: DEADLINE });

    // Completion remains terminal: it releases, so later events stop.
    sockets.emitExportProgress('109', { percent: 99 });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(afterDone).toHaveLength(0);
    expect(failed).toHaveLength(1);
  }, { timeout: 20000 });

  test('a retired client instance stops delivering while its replacement receives normally', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const firstConn = waitFor(sockets.getIO(), 'connection');
    const retiredSeen = [];
    exportService.subscribeToExportProgress('110', { onProgress: (d) => retiredSeen.push(d) });
    const firstSocket = await firstConn;
    await vi.waitFor(() => expect(firstSocket.rooms.has('export:110')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('110', { percent: 1 });
    await vi.waitFor(() => expect(retiredSeen).toHaveLength(1), { timeout: DEADLINE });  // positive delivery first
    const retiredInstance = exportService.getSocket();     // passive here: an instance exists
    exportService.disconnectSocket();                      // the public retirement operation
    // getSocket() is NOT a passive accessor: with `socket` null and a credential
    // still stored it CREATES and connects a replacement (exportService.js:286-297
    // via getSocket()). Retirement is therefore observed on the retained
    // reference and on actual server-side closure, never by a null assertion,
    // and no credential is cleared merely to make one pass.
    await vi.waitFor(() => expect(retiredInstance.connected).toBe(false), { timeout: DEADLINE });
    // TRANSPORT-level closure of the retired connection (io.engine.clientsCount),
    // observed rather than assumed. This is not a claim about namespace
    // membership or server-side identity revocation.
    await vi.waitFor(() => expect(sockets.getConnectedClients()).toBe(0), { timeout: DEADLINE });
    const secondConn = waitFor(sockets.getIO(), 'connection', (s) => s.id !== firstSocket.id);
    const replacementSeen = [];
    unsubscribes.push(exportService.subscribeToExportProgress('110', { onProgress: (d) => replacementSeen.push(d) }));
    const secondSocket = await secondConn;
    expect(exportService.getSocket()).not.toBe(retiredInstance);
    await vi.waitFor(() => expect(secondSocket.rooms.has('export:110')).toBe(true), { timeout: DEADLINE });
    const before = retiredSeen.length;
    sockets.emitExportProgress('110', { percent: 2 });
    await vi.waitFor(() => expect(replacementSeen).toHaveLength(1), { timeout: DEADLINE });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(retiredSeen).toHaveLength(before);              // no obsolete callback delivery
    expect(replacementSeen).toHaveLength(1);               // and no duplicate
  }, { timeout: 40000 });
  test('disconnected teardown retires the instance internally and re-establishes only the surviving subscription', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const firstConn = waitFor(sockets.getIO(), 'connection');
    const keptSeen = [];
    const droppedSeen = [];
    unsubscribes.push(exportService.subscribeToExportProgress('111', { onProgress: (d) => keptSeen.push(d) }));
    const offDropped = exportService.subscribeToExportProgress('112', { onProgress: (d) => droppedSeen.push(d) });
    const firstSocket = await firstConn;
    const original = exportService.getSocket();            // passive: an instance exists
    await vi.waitFor(() => {
      expect(firstSocket.rooms.has('export:111')).toBe(true);
      expect(firstSocket.rooms.has('export:112')).toBe(true);
    }, { timeout: DEADLINE });
    sockets.emitExportProgress('111', { percent: 1 });
    sockets.emitExportProgress('112', { percent: 1 });
    await vi.waitFor(() => {
      expect(keptSeen).toHaveLength(1);
      expect(droppedSeen).toHaveLength(1);
    }, { timeout: DEADLINE });                             // positive delivery on both, before interruption
    const replacementConn = waitFor(sockets.getIO(), 'connection', (s) => s.id !== firstSocket.id, RECONNECT_DEADLINE);
    // The disconnected state is observed deterministically, with NO sleep: the
    // teardown runs from the client's own disconnect event, so socket.connected
    // is false when it executes and teardown takes the internal retirement
    // branch at exportService.js:349-356 -> retireSocket(), which detaches the
    // survivors, disconnects the retiring instance (cancelling its Manager
    // reconnection) and builds a replacement at :100.
    const disconnected = new Promise((resolve) => original.once('disconnect', resolve));
    firstSocket.conn.close();                              // real transport interruption
    await disconnected;
    expect(original.connected).toBe(false);                // observed BEFORE teardown
    offDropped();                                          // disconnected teardown of one of two
    const replacement = await replacementConn;
    // Retirement is established by observable behaviour and the source-supported
    // call path, not by claiming to have seen retireSocket() invoked.
    expect(exportService.getSocket()).not.toBe(original);
    expect(original.connected).toBe(false);
    await vi.waitFor(() => expect(replacement.rooms.has('export:111')).toBe(true), { timeout: RECONNECT_DEADLINE });
    expect([...replacement.rooms].filter((r) => r.startsWith('export:'))).toEqual(['export:111']);
    const keptBefore = keptSeen.length;
    const droppedBefore = droppedSeen.length;
    sockets.emitExportProgress('111', { percent: 2 });
    sockets.emitExportProgress('112', { percent: 2 });
    await vi.waitFor(() => expect(keptSeen).toHaveLength(keptBefore + 1), { timeout: DEADLINE });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(keptSeen).toHaveLength(keptBefore + 1);         // exactly one, no duplicate
    expect(droppedSeen).toHaveLength(droppedBefore);       // obsolete callback stays silent
    offDropped();                                          // a stale repeat cannot affect the survivor
    sockets.emitExportProgress('111', { percent: 3 });
    await vi.waitFor(() => expect(keptSeen).toHaveLength(keptBefore + 2), { timeout: DEADLINE });
  }, { timeout: 40000 });

});

describe('production export client — identity and recovery', () => {
  test('identity replacement changes the epoch, clears subscriptions and suppresses the stale callback', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    // A genuine authenticated identity in the account shape the existing
    // authSession tests already use ({ sub, groups }): readIdentity() needs the
    // 'user' key for a named identity (authSession.js:182-194), and
    // syncIdentity() is the existing public synchronisation interface. No
    // schema is invented and no module state is touched directly.
    window.localStorage.setItem('authToken', token({ sub: 'synthetic-identity' }));
    window.localStorage.setItem('user', JSON.stringify({ sub: 'synthetic-identity', groups: [ADMIN_GROUP] }));
    const priorEpoch = authSession.identityEpoch();
    const authenticatedEpoch = authSession.syncIdentity();
    expect(authenticatedEpoch).not.toBe(priorEpoch);                 // a real transition INTO the identity
    expect(authSession.isCurrentEpoch(authenticatedEpoch)).toBe(true);
    expect(authSession.isCurrentEpoch(priorEpoch)).toBe(false);
    const connection = waitFor(sockets.getIO(), 'connection');
    const stale = [];
    exportService.subscribeToExportProgress('113', { onProgress: (d) => stale.push(d) });
    const serverSocket = await connection;
    expect(serverSocket.data.identity.id).toBe('synthetic-identity');
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:113')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('113', { percent: 1 });
    await vi.waitFor(() => expect(stale).toHaveLength(1), { timeout: DEADLINE });   // positive control
    const live = exportService.getSocket();                          // passive: an instance exists
    expect(live).not.toBeNull();
    // The production interface. Its identity watcher (exportService.js:153-156)
    // calls clearAllSubscriptions() and disconnectSocket(), so invalidation is
    // CLIENT-SIDE: the connection closes and the server socket leaves its rooms
    // as a CONSEQUENCE of that closure. This is NOT server-side credential
    // revocation, and nothing here claims it is. D8-4X assumed instead that the
    // server would still hold the room; that assumption was wrong.
    authSession.clearStoredSession();
    const invalidatedEpoch = authSession.identityEpoch();
    expect(invalidatedEpoch).not.toBe(authenticatedEpoch);
    expect(authSession.isCurrentEpoch(authenticatedEpoch)).toBe(false);
    await vi.waitFor(() => expect(live.connected).toBe(false), { timeout: DEADLINE });
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:113')).toBe(false), { timeout: DEADLINE });
    const before = stale.length;
    sockets.emitExportProgress('113', { percent: 11 });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(stale).toHaveLength(before);                              // obsolete callback stays silent
    // FUNCTIONING DELIVERY CONTROL AFTER invalidation: a fresh authorized raw
    // client joins the same room and really receives, so the suppression is
    // attributable to identity invalidation, not to a broken emitter or room.
    const ctlConn = waitFor(sockets.getIO(), 'connection', (sk) => sk.id !== serverSocket.id);
    const ctl = rawClient(url, { token: token() });
    ctl.connect();
    await ctlConn;
    expect(await new Promise((r) => ctl.emit('join-export', '113', r))).toEqual({ ok: true });
    const ctlGot = waitFor(ctl, 'export:progress', (d) => d.jobId === '113');
    sockets.emitExportProgress('113', { percent: 12 });
    expect(await ctlGot).toMatchObject({ jobId: '113', percent: 12 });
    expect(stale).toHaveLength(before);
  }, { timeout: 25000 });

  test('a replacement connection presents the current credential, not the retired one', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token({ sub: 'synthetic-first' }));
    const first = waitFor(sockets.getIO(), 'connection');
    unsubscribes.push(exportService.subscribeToExportProgress('114', { onProgress: () => {} }));
    const firstSocket = await first;
    expect(firstSocket.data.identity.id).toBe('synthetic-first');
    exportService.disconnectSocket();
    window.localStorage.setItem('authToken', token({ sub: 'synthetic-second' }));
    const second = waitFor(sockets.getIO(), 'connection', (s) => s.data.identity.id === 'synthetic-second');
    unsubscribes.push(exportService.subscribeToExportProgress('115', { onProgress: () => {} }));
    const secondSocket = await second;
    expect(secondSocket.data.identity.id).toBe('synthetic-second');
    expect(secondSocket.id).not.toBe(firstSocket.id);
  }, { timeout: 15000 });

  test('an underlying transport interruption reconnects, rejoins only the current room, and does not duplicate delivery', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const first = waitFor(sockets.getIO(), 'connection');
    const seen = [];
    unsubscribes.push(exportService.subscribeToExportProgress('116', { onProgress: (d) => seen.push(d) }));
    const firstSocket = await first;
    await vi.waitFor(() => expect(firstSocket.rooms.has('export:116')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('116', { percent: 1 });
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: DEADLINE });   // delivery before interruption
    const reconnected = waitFor(sockets.getIO(), 'connection', (s) => s.id !== firstSocket.id, RECONNECT_DEADLINE);
    // Engine.IO-level interruption, NOT a namespace disconnect: the client sees
    // a transport close, so Manager reconnection stays eligible
    // (manager.js:126-129). disconnect(true) would instead give
    // "io server disconnect" (client socket.js:642) and never reconnect.
    firstSocket.conn.close();
    await vi.waitFor(() => expect(firstSocket.connected).toBe(false), { timeout: DEADLINE });
    const secondSocket = await reconnected;
    expect(secondSocket.data.identity.id).toBe('synthetic-admin');   // current credential
    await vi.waitFor(() => expect(secondSocket.rooms.has('export:116')).toBe(true), { timeout: RECONNECT_DEADLINE });
    expect([...secondSocket.rooms].filter((r) => r.startsWith('export:'))).toEqual(['export:116']);
    const before = seen.length;
    sockets.emitExportProgress('116', { percent: 2 });
    await vi.waitFor(() => expect(seen).toHaveLength(before + 1), { timeout: DEADLINE });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(seen).toHaveLength(before + 1);                           // exactly one, no duplicate
  }, { timeout: 40000 });

  test('a deliberate server-initiated disconnect does not reconnect within a bounded window', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const first = waitFor(sockets.getIO(), 'connection');
    const seen = [];
    unsubscribes.push(exportService.subscribeToExportProgress('117', { onProgress: (d) => seen.push(d) }));
    const firstSocket = await first;
    await vi.waitFor(() => expect(firstSocket.rooms.has('export:117')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('117', { percent: 1 });
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: DEADLINE });
    const replacement = waitFor(sockets.getIO(), 'connection', (s) => s.id !== firstSocket.id, RECONNECT_DEADLINE);
    firstSocket.disconnect(true);                 // deliberate namespace disconnect
    await vi.waitFor(() => expect(sockets.getConnectedClients()).toBe(0), { timeout: DEADLINE });
    // Bounded observation only: this establishes no reconnection WITHIN the
    // window the installed reconnect configuration would have used, and is NOT
    // a claim of permanent non-reconnection.
    await expect(replacement).rejects.toThrow(/timed out/);
    const before = seen.length;
    sockets.emitExportProgress('117', { percent: 2 });
    await new Promise((r) => setTimeout(r, QUIET));
    expect(seen).toHaveLength(before);            // no obsolete callback delivery
  }, { timeout: 30000 });
});

describe('production export client — transport and evidence', () => {
  test('the production client transport is observed on its own connection, with delivery on it', async () => {
    take();
    const url = await mount();
    vi.stubEnv('VITE_API_BASE', url);
    window.localStorage.setItem('authToken', token());
    const connection = waitFor(sockets.getIO(), 'connection');
    const seen = [];
    unsubscribes.push(exportService.subscribeToExportProgress('118', { onProgress: (d) => seen.push(d) }));
    const serverSocket = await connection;
    const initial = prodTransport();
    let upgraded = null;
    const live = exportService.getSocket();
    live.io.engine.once('upgrade', (t) => { upgraded = t.name; });
    await vi.waitFor(() => expect(serverSocket.rooms.has('export:118')).toBe(true), { timeout: DEADLINE });
    sockets.emitExportProgress('118', { percent: 3 });
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: DEADLINE });
    const final = prodTransport();
    // The client prefers ['websocket','polling'], so a direct WebSocket with no
    // upgrade is valid and is NOT required to upgrade.
    expect(['websocket', 'polling']).toContain(initial);
    expect(['websocket', 'polling']).toContain(final);
    // eslint-disable-next-line no-console
    console.log(`[production-client-transport] initial=${initial} upgrade=${upgraded || 'none-observed'} final=${final} deliveredOnThisConnection=true delivery-transport=not-established`);
  }, { timeout: 15000 });

  test('RAW CLIENT (server capability only): a polling-first connection upgrades to websocket', async () => {
    take();
    const url = await mount();
    const client = rawClient(url, { token: token() }, ['polling', 'websocket']);
    const connected = waitFor(client, 'connect');
    client.connect();
    // manager.open() assigns this.engine SYNCHRONOUSLY (manager.js:139-145), so
    // the initial transport is readable and the upgrade waiter is attached here,
    // before any upgrade round trip can complete. D8-4X read both only after
    // awaiting connect, by which time the upgrade had already happened - which
    // is the source-supported reason it saw initial=websocket with no upgrade.
    const engine = client.io.engine;
    const initial = engine.transport.name;
    const upgrade = waitFor(engine, 'upgrade', () => true, DEADLINE);
    await connected;
    expect(client.connected).toBe(true);
    expect(initial).toBe('polling');                       // exact value, not toBeTruthy()
    const upgraded = await upgrade;
    expect(upgraded.name).toBe('websocket');               // an observed upgrade event
    const final = engine.transport.name;
    expect(final).toBe('websocket');
    // eslint-disable-next-line no-console
    console.log(`[raw-client-capability] initial=${initial} upgrade=${upgraded.name} final=${final} scope=server-transport-capability-only`);
  }, { timeout: 15000 });

  test('guard evidence shows authorized loopback registration and no reportable prohibited activity', async () => {
    take();
    await mount();
    const snapshot = guard.evidence();
    expect(snapshot.eventsAvailable).toBe(true);
    expect(snapshot.mode).toBe('report');
    expect(snapshot.attributed).toBe(SELF);
    expect(snapshot.registry.error).toBeUndefined();
    expect(snapshot.registry['test-server']).toEqual({ active: true, files: 6 });
    // Positive authorized activity: a real registered loopback listener owned by
    // this file. decide() records nothing for it, so this is the evidence.
    expect(snapshot.registeredServers).toEqual([{ port: registeredPort, id: 'test-server', file: SELF }]);
    expect(reportableAttempts(snapshot.events)).toHaveLength(0);
    expect(findingEvents(snapshot.events)).toHaveLength(0);
    expect(canaryEvents(snapshot.events)).toHaveLength(0);
    expect(otherCategories(snapshot.events)).toHaveLength(0);
    expect(snapshot.sinkErrors).toBe(0);
    expect(httpCalls).toEqual([]);
    // eslint-disable-next-line no-console
    console.log(`[guard-evidence] ${JSON.stringify({
      mode: snapshot.mode, requestedMode: snapshot.requestedMode, attributed: snapshot.attributed,
      hooks: snapshot.hooks, registry: snapshot.registry, registeredServers: snapshot.registeredServers,
      eventsAvailable: snapshot.eventsAvailable, events: snapshot.events.length,
      reportableAttempts: reportableAttempts(snapshot.events).length,
      findingEvents: findingEvents(snapshot.events).length,
      canaryEvents: canaryEvents(snapshot.events).length,
      otherCategories: otherCategories(snapshot.events).length,
      fileCounts: snapshot.fileCounts, sinkErrors: snapshot.sinkErrors, unexpectedHttp: httpCalls.length,
    })}`);
  });
});

afterAll(() => {
  for (const [k, v] of savedEnv) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  vi.unstubAllEnvs();
  const final = guard.evidence();
  expect(final.eventsAvailable).toBe(true);
  expect(reportableAttempts(final.events)).toHaveLength(0);
  expect(findingEvents(final.events)).toHaveLength(0);
  expect(canaryEvents(final.events)).toHaveLength(0);
  expect(otherCategories(final.events)).toHaveLength(0);
  expect(final.owner).toBeNull();
  expect(final.liveTask).toBe(false);
  expect(httpCalls).toEqual([]);          // zero unexpected HTTP at the terminal boundary
  expect(cleanupFailed).toBe(false);
  // eslint-disable-next-line no-console
  console.log(`[guard-teardown] ${JSON.stringify({
    requestedMode: final.requestedMode, mode: final.mode, hooks: final.hooks,
    registry: final.registry, registeredServers: final.registeredServers,
    eventsAvailable: final.eventsAvailable, events: final.events.length,
    reportableAttempts: reportableAttempts(final.events).length,
    findingEvents: findingEvents(final.events).length,
    canaryEvents: canaryEvents(final.events).length,
    otherCategories: otherCategories(final.events).length,
    sinkErrors: final.sinkErrors, finalContext: core.getState().context,
    finalOwner: final.owner, finalRunnerLiveness: final.liveTask,
    unexpectedHttp: httpCalls.length, cleanupFailed,
  })}`);
});
