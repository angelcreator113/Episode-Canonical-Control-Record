/**
 * S2-1A — REAL-SERVER transport acceptance (D8-3W).
 *
 * Everything the targeted suites establish about src/sockets/index.js was
 * measured against a mocked `socket.io`. This file is the opposite: the server
 * is the real installed socket.io 4.8.3 over the real engine.io 6.6.11, mounted
 * by the real initializeSocket() on a real HTTP listener, and the peer is the
 * real socket.io-client 4.8.3 speaking the real Engine.IO protocol over
 * loopback TCP. Nothing in socket.io or engine.io is mocked.
 *
 * WHAT THIS FILE DOES NOT ESTABLISH, and must never be read as establishing:
 *   - Production frontend behaviour. This client is a generic test client, NOT
 *     frontend/src/services/exportService.js, so subscription ownership, the
 *     recovery budget, obsolete buffered-join retirement, manager reconnection
 *     cessation, survival of other subscriptions and any server-side overlap
 *     during production client retirement are all OUT OF SCOPE and remain open.
 *     Whether overlap occurs, and what it would mean, is unmeasured here.
 *   - Real Cognito or JWKS verification. authenticateBearerToken is the
 *     controlled boundary and returns synthetic identities; userInGroup stays
 *     real, so the ADMIN semantics under test are the production ones.
 *   - The full src/server.js process-shutdown path, which is blocked: neither
 *     src/server.js nor src/app.js nor the inactive SocketService is loaded.
 *
 * Transport is confined to listen(0, '127.0.0.1'), registered with the Jest
 * network guard's endpoint registry BEFORE any client connects. The guard hooks
 * net.Socket.prototype.connect, which both Engine.IO polling and the WebSocket
 * upgrade pass through, so an unregistered loopback port would be reported.
 * The guard is report-only and its canaries are excluded and unverified, so a
 * registered endpoint is not enforced isolation.
 */

const http = require('http');
const { trustTestServer } = require('../networkGuard/registry');

// Dependency seam 2 (D8-3W §1): the real socket.io-client, resolved normally.
// It was reached by an explicit path into frontend/node_modules, which the
// Tests job never installs -- that job runs `npm ci` at the repository root
// only -- so the suite could not load there at all. socket.io-client is now a
// root devDependency pinned to 4.8.3, the same version frontend/package-lock
// resolves and the version matching socket.io ^4.8.3 on the server side, so
// ordinary resolution finds it and its transitive dependencies. Nothing is
// added to the frontend, and no production dependency changes.
const { io: ioClient } = require('socket.io-client');

const mockAuth = { authenticateBearerToken: jest.fn() };
jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return { ...actual, authenticateBearerToken: (...args) => mockAuth.authenticateBearerToken(...args) };
});

const {
  initializeSocket,
  closeSockets,
  getIO,
  emitExportProgress,
} = require('../../src/sockets');

const HOST = '127.0.0.1';
const DEADLINE = 4000;            // handshake, acknowledgement and event waits
const CLEANUP_DEADLINE = 3000;    // Engine.IO reaching zero clients
const CLOSURE_DEADLINE = 5000;    // closeSockets() and a caller-owned close()
const CONTAINMENT_DEADLINE = 2000; // emergency release of this test's resources
const UPGRADE_WINDOW = 1500;      // optional, observed not required

// A Jest hook timeout reports that a wait did not finish; it is NOT evidence
// that a listener or transport was released. Every wait below carries its own
// deadline, and this ceiling only keeps the runner from cutting a bounded
// teardown short: normal teardown is bounded by CLEANUP + CLOSURE (8s) and
// failure containment adds at most CONTAINMENT (2s).
jest.setTimeout(20000);

/** How many times emergency containment ran. A passing case must never need it. */
let containmentInvocations = 0;

/**
 * Fixture isolation. A thrown afterEach does NOT stop Jest: the D8-3Z run
 * executed 22 further cases after its first teardown failure, each mounting a
 * new listener and instance over resources that were never released. Once this
 * holds a failure no further fixture may be mounted for the rest of the
 * execution, and it is never reset. A rejected promise, a discarded result and
 * a failed hook cancel nothing; this only stops NEW resources being created.
 */
let lifecycleUnresolved = null;

/**
 * Fixture ownership, so a blocked beforeEach can never make afterEach operate
 * on a previous or partly built fixture:
 *   none      nothing created yet, or creation was refused
 *   partial   a listener exists but the mount did not complete
 *   current   fully mounted and owned by the running case
 *   released  disposed normally
 *   unresolved disposition could not be established; references are RETAINED
 */
let fixtureState = 'none';

/** A synthetic identity. No token is ever verified and none is real. */
const identity = (over = {}) => ({
  ok: true,
  user: {
    id: 'user-admin-1',
    groups: ['ADMIN'],
    expiresAt: Math.floor((Date.now() + 3600000) / 1000),
    source: 'synthetic',
    ...over,
  },
});

describe('S2-1A real-server transport acceptance', () => {
  let httpServer;
  let port;
  let clients;
  // closeSockets() releases the module reference BEFORE it awaits, so after a
  // timeout getIO() is null and the engine is unreachable through production
  // state. The instance initializeSocket() returns is kept here so emergency
  // containment never depends on the operation that just failed.
  let mountedInstance;
  // The suite's own observation of real Engine.IO closes.
  let engineConnection = null;
  const cleanupWaiters = new Set();

  /**
   * The one deadline mechanism in this file. It bounds the WAIT; it cannot
   * cancel the underlying operation, so a late settlement is absorbed and can
   * never surface as an unhandled rejection in a later case, mutate a fixture
   * or be mistaken for success.
   */
  const deadline = (operation, ms, label) => {
    const guarded = Promise.resolve(operation);
    guarded.catch(() => {});                    // late rejection cannot escape
    let timer;
    return Promise.race([
      guarded,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} did not settle within ${ms}ms`)), ms);
      }),
    ]).finally(() => clearTimeout(timer));
  };

  /**
   * ACTUAL Engine.IO cleanup observation.
   *
   * The installed Engine.IO emits no "connection_close" on its server; a
   * listener can be registered for any name, which is not evidence that the
   * event exists. The real seam is the server's `connection` event plus each
   * Engine.IO socket's single `close` emission. Because the engine registers
   * its own decrementing handler at server.js:331 BEFORE it emits
   * `connection`, a handler attached from inside a `connection` handler always
   * runs after `clientsCount` has been decremented, so the count read here is
   * the settled one.
   *
   * This is attached at every mount site, before any client can connect, and
   * resolution is based on OBSERVED SERVER STATE (`clientsCount` and the
   * namespace collection), never on an assumed event. There is no polling.
   */
  const observeEngine = (instance) => {
    engineConnection = (raw) => { raw.once('close', notifyCleanup); };
    instance.engine.on('connection', engineConnection);
  };

  /** Release the suite's own observation listener and any pending waiter. */
  const releaseObservation = () => {
    if (mountedInstance && engineConnection) {
      mountedInstance.engine.off('connection', engineConnection);
    }
    engineConnection = null;
    for (const waiter of Array.from(cleanupWaiters)) waiter.cancel();
    cleanupWaiters.clear();
  };

  /** True only when the server itself reports no client and no namespace socket. */
  const serverIsQuiet = (instance) =>
    instance.engine.clientsCount === 0 && instance.of('/').sockets.size === 0;

  /** Re-check observed state for every pending waiter. Called on a real close. */
  function notifyCleanup() {
    if (!mountedInstance) return;
    if (!serverIsQuiet(mountedInstance)) return;
    for (const waiter of Array.from(cleanupWaiters)) waiter.resolve('observed');
  }

  /**
   * Resolve once the SERVER reports cleanup. State is checked immediately, so
   * a cleanup that already happened is never waited for; otherwise the waiter
   * is settled by an actual socket close. The waiter, its timer and its
   * registration are released on success, rejection and timeout alike. A
   * client calling disconnect() is never accepted as evidence of this.
   */
  const serverQuiet = (ms = CLEANUP_DEADLINE) => {
    const instance = mountedInstance;
    if (!instance) return Promise.resolve('no mounted instance');
    if (serverIsQuiet(instance)) return Promise.resolve('already quiet');
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: (value) => { finish(); resolve(value); },
        cancel: () => { finish(); reject(new Error('cleanup observation was released before it settled')); },
      };
      const finish = () => { clearTimeout(timer); cleanupWaiters.delete(waiter); };
      const timer = setTimeout(() => {
        finish();
        reject(new Error(`Engine.IO cleanup did not reach zero clients within ${ms}ms`));
      }, ms);
      cleanupWaiters.add(waiter);
    });
  };

  /**
   * Release every client this case opened, through the supported disconnect()
   * API, and then wait for the SERVER to report the cleanup. A refused
   * handshake never connected, so nothing is awaited for it.
   */
  const releaseClients = async () => {
    const live = clients.filter((client) => client.connected);
    for (const client of clients) client.removeAllListeners();
    for (const client of live) client.disconnect();
    // References are NOT discarded here: the disposition is established first,
    // and `clients` is cleared only once teardown has settled.
    return live.length === 0 ? 'no live client' : 'disconnect issued';
  };

  /**
   * Resolve on the named event, or reject at the deadline. Never an open wait.
   *
   * The promise carries a `dispose()` that releases exactly the two resources
   * this waiter owns: its own timer and its own `onEvent` listener for this
   * one event. It is idempotent, touches no other listener (never
   * removeAllListeners), and is a no-op once the waiter has settled. A waiter
   * that is disposed before settling simply never settles, which is not a
   * rejection and cannot become an unhandled one. Promise.race abandons its
   * loser; it does not cancel it, so callers that race MUST dispose.
   */
  const once = (client, event, ms = DEADLINE) => {
    let dispose;
    const waiter = new Promise((resolve, reject) => {
      let released = false;
      const release = () => {
        if (released) return;                   // idempotent
        released = true;
        clearTimeout(timer);
        client.off(event, onEvent);             // exactly this waiter's listener
      };
      function onEvent(arg) { release(); resolve(arg); }
      const timer = setTimeout(() => {
        release();
        reject(new Error(`timed out after ${ms}ms waiting for "${event}"`));
      }, ms);
      client.on(event, onEvent);
      dispose = release;
    });
    waiter.dispose = dispose;      // set synchronously by the executor above
    return waiter;
  };

  /** A real client against the registered loopback port. Tracked for teardown. */
  const connect = (token) => {
    const client = ioClient(`http://${HOST}:${port}`, {
      auth: token === undefined ? {} : { token },
      transports: ['polling', 'websocket'],
      reconnection: false,
      forceNew: true,
      timeout: DEADLINE,
    });
    // Public observation seams on the installed client: the manager's engine
    // names the transport actually in use, and emits "upgrade" with the
    // transport it moved to. Nothing is inferred from the configuration above.
    // Both listeners are registered synchronously, before any I/O: the manager
    // builds its engine during this call, and the handshake and any upgrade
    // need a round trip. The engine's own "open" fires when the handshake
    // completes, on the transport that actually carried it and before an
    // upgrade probe can begin, so that read is the ACTUAL initial transport
    // rather than whatever is in use once Socket.IO reports "connect".
    client.observed = { initial: null, upgraded: null, final: null };
    client.io.engine.once('open', () => { client.observed.initial = client.io.engine.transport.name; });
    client.io.engine.on('upgrade', (transport) => { client.observed.upgraded = transport && transport.name; });
    clients.push(client);
    return client;
  };

  /** Connect and settle: { ok: true } or { ok: false, reason }. */
  const settle = async (token) => {
    const client = connect(token);
    const connected = once(client, 'connect');
    const refused = once(client, 'connect_error');
    // The racing branches below observe each outcome, so a rejection is still
    // propagated to the caller. These absorb only a settlement of the RAW
    // waiter, so an outcome that landed before disposal can never surface as
    // an unhandled rejection. Nothing genuine is swallowed.
    connected.catch(() => {});
    refused.catch(() => {});
    try {
      const outcome = await Promise.race([
        connected.then(() => ({ ok: true })),
        refused.then((err) => ({ ok: false, reason: err && err.data && err.data.reason })),
      ]);
      return { client, ...outcome };
    } finally {
      // Unconditional: success, authentication refusal, timeout and any
      // unexpected error all release both waiters' timers and listeners, so no
      // referenced timer and no listener is ever abandoned.
      connected.dispose();
      refused.dispose();
    }
  };

  /** Emit `event` and resolve with the payload, or null once the deadline passes. */
  const receiveOrSilence = (client, event, ms = 600) => new Promise((resolve) => {
    const timer = setTimeout(() => { client.off(event, onEvent); resolve(null); }, ms);
    function onEvent(payload) { clearTimeout(timer); client.off(event, onEvent); resolve(payload); }
    client.on(event, onEvent);
  });

  const roomMembers = (room) => {
    const members = getIO().of('/').adapter.rooms.get(room);
    return members ? Array.from(members) : [];
  };

  const joinExport = (client, jobId) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('join-export was never acknowledged')), DEADLINE);
    client.emit('join-export', jobId, (ack) => { clearTimeout(timer); resolve(ack); });
  });

  /**
   * The ONLY place a listener is created or a socket server mounted. It
   * refuses to build anything once a lifecycle is unresolved, and it leaves
   * `fixtureState` accurate at every step, so a refused or partly built
   * fixture can never be torn down as if it were the current one.
   */
  const mountFixture = async (label) => {
    if (lifecycleUnresolved) {
      fixtureState = 'none';
      throw lifecycleUnresolved;      // the ORIGINAL failure, preserved
    }
    fixtureState = 'partial';
    httpServer = http.createServer();
    await deadline(new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, HOST, resolve);
    }), CLEANUP_DEADLINE, label);
    port = httpServer.address().port;
    // The guard trusts a loopback listener only once it is registered, and only
    // while it listens. Registration precedes every client connection.
    trustTestServer(httpServer);

    mountedInstance = initializeSocket(httpServer);
    // Attached before any client can connect, so no connection is missed.
    observeEngine(mountedInstance);
    fixtureState = 'current';
  };

  beforeEach(async () => {
    clients = [];
    mockAuth.authenticateBearerToken.mockReset();
    mockAuth.authenticateBearerToken.mockResolvedValue(identity());

    await mountFixture('ephemeral loopback listen(0, 127.0.0.1)');
  });

  afterEach(async () => {
    // A refused or already disposed fixture is NOT torn down: nothing here may
    // touch a previous case's resources.
    if (fixtureState === 'none' || fixtureState === 'released') return;
    if (fixtureState === 'unresolved') return;   // references deliberately kept

    const failures = [];

    // (1) Release the clients this case owns, through supported APIs. Ordinary
    // teardown does NOT require the server to reach zero first: that state is
    // produced by closeSockets(), the operation invoked next, so requiring it
    // beforehand was a circular prerequisite. Cases that explicitly accept
    // client-initiated disconnection or server-initiated expiry observe their
    // own cleanup in their own bodies, before this runs, so closeSockets()
    // cannot mask a failed disconnection or expiry requirement.
    try { await releaseClients(); } catch (err) { failures.push(err); }

    let closure = null;
    try {
      closure = await deadline(closeSockets(), CLOSURE_DEADLINE, 'closeSockets()');
    } catch (err) { failures.push(err); }

    // (3) Observe the ACTUAL Engine.IO and namespace cleanup the closure
    // performed, rather than assuming it from the call returning.
    if (closure) {
      try { await serverQuiet(); } catch (err) { failures.push(err); }
      try {
        expect(mountedInstance.engine.clientsCount).toBe(0);
        expect(mountedInstance.of('/').sockets.size).toBe(0);
      } catch (err) { failures.push(err); }
    }

    // (4) Verify the listener's actual state under the closure contract. The
    // three fields stay separate: delegation, observation, error.
    if (closure && closure.httpClosureAttempted) {
      // Ownership was DELEGATED: this teardown must not close the same server.
      try {
        expect(closure.httpClosureObserved).toBe(true);
        expect(closure.httpCloseError).toBeNull();
        expect(httpServer.listening).toBe(false);
      } catch (err) { failures.push(err); }
    } else if (closure) {
      // (B) The contract returned ownership, so closing here IS the contract.
      try {
        await deadline(new Promise((resolve, reject) => {
          httpServer.close((err) => (err ? reject(err) : resolve()));
        }), CLOSURE_DEADLINE, 'caller-owned httpServer.close()');
      } catch (err) { failures.push(err); }
    }

    // (C) Emergency containment for THIS test's own resources, entered only
    // when the normal path failed or the listener survived. Node's close()
    // does not destroy upgraded WebSocket connections, so remaining sockets
    // are destroyed explicitly first. It releases resources; it never repairs
    // the verdict: the original failure is preserved and rethrown, so a
    // contained case can never be reported as passing.
    if (failures.length > 0 || httpServer.listening) {
      containmentInvocations += 1;
      // Node's HTTP closeAllConnections() does NOT destroy connections upgraded
      // to another protocol, so a WebSocket is released through the TRANSPORT:
      // disconnectSockets(true) closes the underlying connections, and
      // engine.close() closes every remaining client and cleans up incomplete
      // handshakes. Only then do the HTTP-level operations apply, to polling
      // sockets and the listener itself. None of this touches anything outside
      // this test's own server.
      try {
        if (mountedInstance) {
          mountedInstance.disconnectSockets(true);
          mountedInstance.engine.close();
        }
      } catch (containmentError) { failures.push(containmentError); }
      if (typeof httpServer.closeAllConnections === 'function') httpServer.closeAllConnections();
      if (httpServer.listening) {
        await deadline(new Promise((resolve) => httpServer.close(() => resolve())),
          CONTAINMENT_DEADLINE, 'emergency containment close').catch((err) => failures.push(err));
      }
      if (failures.length === 0) {
        failures.push(new Error('the HTTP listener survived a closure that claimed delegated ownership'));
      }
    }

    // (5) Release the suite's own observation listener and waiters, and (6)
    // discard fixture references ONLY once the disposition is established.
    // When it is not, the references are deliberately RETAINED so nothing is
    // mounted over them and the resources stay reachable.
    if (failures.length > 0) {
      fixtureState = 'unresolved';
      const first = failures[0];
      first.message = `${first.message} [containment invocations: ${containmentInvocations}]`;
      // No further fixture may be mounted for the rest of this execution.
      if (!lifecycleUnresolved) lifecycleUnresolved = first;
      throw first;
    }

    releaseObservation();
    clients = [];
    fixtureState = 'released';
  });

  // ==================================================================
  // A — actual handshake authentication (6)
  // ==================================================================
  describe('A: handshake authentication over real transport', () => {
    test('a handshake with no credential is refused by the real server', async () => {
      const { ok, reason } = await settle(undefined);

      expect(ok).toBe(false);
      expect(reason).toBe('AUTH_REQUIRED');
      expect(mockAuth.authenticateBearerToken).not.toHaveBeenCalled();
      // The namespace never accepted the identity: _cleanup() runs before the
      // CONNECT_ERROR packet, so the socket is never added to nsp.sockets.
      expect(mountedInstance.of('/').sockets.size).toBe(0);
      expect(roomMembers('export:4242')).toEqual([]);
      // Cleanup is client-initiated (destroy -> manager._close -> engine.close)
      // and completes over the transport, so it CANNOT have happened at the
      // instant connect_error fires. It is observed here, in the body, before
      // any production shutdown could satisfy it.
      await serverQuiet();
      expect(mountedInstance.engine.clientsCount).toBe(0);
    });

    test('a handshake with an invalid credential is refused', async () => {
      mockAuth.authenticateBearerToken.mockResolvedValue({ ok: false, kind: 'token' });

      const { ok, reason } = await settle('not-a-valid-token');

      expect(ok).toBe(false);
      expect(reason).toBe('AUTH_INVALID');
      expect(mountedInstance.of('/').sockets.size).toBe(0);
      // Observed, not assumed: the refused client closes itself, and the close
      // must reach the server before the count can drop.
      await serverQuiet();
      expect(mountedInstance.engine.clientsCount).toBe(0);
    });

    test('an authentication infrastructure failure is refused as unavailable', async () => {
      mockAuth.authenticateBearerToken.mockResolvedValue({ ok: false, kind: 'infra' });

      const { ok, reason } = await settle('any.token');

      expect(ok).toBe(false);
      expect(reason).toBe('AUTH_UNAVAILABLE');
    });

    test('a valid synthetic ADMIN identity completes a real connection', async () => {
      const { ok, client } = await settle('admin.token');

      expect(ok).toBe(true);
      expect(client.connected).toBe(true);
      expect(client.id).toEqual(expect.any(String));
      expect(getIO().engine.clientsCount).toBe(1);

      // Observed, never inferred: Engine.IO opens on polling when both
      // transports are offered, so the INITIAL transport is deterministic.
      expect(client.observed.initial).toBe('polling');

      // The upgrade is observed if it happens and is NOT required: a bounded
      // window, then whichever transport is actually in use is recorded. No
      // WebSocket coverage is claimed unless this assertion saw the upgrade.
      await new Promise((resolve) => setTimeout(resolve, UPGRADE_WINDOW));
      client.observed.final = client.io.engine.transport.name;
      expect(['polling', 'websocket']).toContain(client.observed.final);
      if (client.observed.upgraded !== null) {
        expect(client.observed.upgraded).toBe('websocket');
        expect(client.observed.final).toBe('websocket');
      }

      // Retained in the execution capture so the observation does not have to
      // be reconstructed from a conditional assertion. Fixed format, synthetic
      // only: no credential, payload, socket identifier or provider data.
      // "upgrade=not-observed" means none occurred inside the existing window,
      // which is a narrower result than an upgrade and is reported as such.
      // Observing an upgrade does NOT by itself establish that any protected
      // event was delivered over WebSocket.
      console.log(
        `[transport-observation] case=admin-real-connection initial=${client.observed.initial} `
        + `upgrade=${client.observed.upgraded === null ? 'not-observed' : `observed:${client.observed.upgraded}`} `
        + `final=${client.observed.final} window=${UPGRADE_WINDOW}ms delivery-transport=not-established`,
      );
    });

    test('a valid non-ADMIN identity connects but is refused protected membership', async () => {
      mockAuth.authenticateBearerToken.mockResolvedValue(identity({ id: 'user-editor-1', groups: ['EDITOR'] }));

      const { ok, client } = await settle('editor.token');
      expect(ok).toBe(true);                       // the handshake itself succeeds

      const ack = await joinExport(client, '4242');

      expect(ack).toEqual({ ok: false, reason: 'NOT_AUTHORIZED' });
      expect(roomMembers('export:4242')).toEqual([]);
      // Production denies only the protected operation: a valid non-ADMIN
      // identity is NOT disconnected (src/sockets/index.js:384-386).
      expect(client.connected).toBe(true);
    });

    test('an expired identity is refused at the handshake', async () => {
      mockAuth.authenticateBearerToken.mockResolvedValue(
        identity({ expiresAt: Math.floor((Date.now() - 1000) / 1000) }),
      );

      const { ok, reason } = await settle('expired.token');

      expect(ok).toBe(false);
      expect(reason).toBe('AUTH_INVALID');
      expect(mountedInstance.of('/').sockets.size).toBe(0);
      // Observed, not assumed: the refused client closes itself, and the close
      // must reach the server before the count can drop.
      await serverQuiet();
      expect(mountedInstance.engine.clientsCount).toBe(0);
    });
  });

  // ==================================================================
  // B — protected room membership on the real adapter (8)
  // ==================================================================
  describe('B: protected room membership', () => {
    test('an authorized ADMIN joins the canonical export room', async () => {
      const { client } = await settle('admin.token');

      const ack = await joinExport(client, '4242');

      expect(ack).toEqual({ ok: true });
      expect(roomMembers('export:4242')).toEqual([client.id]);
    });

    test('an unauthorized connection receives no protected export event', async () => {
      // The ADMIN positive control joins first, so the SAME emission through
      // the real production emitter has a legitimate recipient and the silence
      // below cannot be a false pass from a dead socket or a broken listener.
      const { client: admin } = await settle('admin.token');
      expect(await joinExport(admin, '4242')).toEqual({ ok: true });

      mockAuth.authenticateBearerToken.mockResolvedValue(identity({ groups: ['VIEWER'] }));
      const { ok, client: viewer } = await settle('viewer.token');
      expect(ok).toBe(true);                       // a valid identity connects

      expect(await joinExport(viewer, '4242')).toEqual({ ok: false, reason: 'NOT_AUTHORIZED' });
      expect(roomMembers('export:4242')).toEqual([admin.id]);

      // Both listeners are registered BEFORE the emission.
      const toViewer = receiveOrSilence(viewer, 'export:progress');
      const toAdmin = receiveOrSilence(admin, 'export:progress');
      emitExportProgress('4242', { progress: 42 });

      await expect(toViewer).resolves.toBeNull();
      await expect(toAdmin).resolves.toMatchObject({ jobId: '4242', progress: 42 });
      // Refusing a subscription must not end a valid connection, and it stays
      // connected throughout the bounded negative-delivery observation.
      expect(viewer.connected).toBe(true);
      expect(roomMembers('export:4242')).toEqual([admin.id]);
    });

    test.each([
      ['an empty identifier', ''],
      ['a non-numeric identifier', 'not-a-job'],
      ['a leading zero', '0123'],
      ['zero', '0'],
      ['a negative identifier', '-1'],
      ['a value past the signed 64-bit maximum', '9223372036854775808'],
      ['a decimal', '42.5'],
    ])('%s is refused and joins no room', async (_label, value) => {
      const { client } = await settle('admin.token');

      const ack = await joinExport(client, value);

      expect(ack).toEqual({ ok: false, reason: 'INVALID_SUBSCRIPTION' });
      expect(getIO().of('/').adapter.rooms.get(`export:${value}`)).toBeUndefined();
    });

    test('a repeated join leaves exactly one membership', async () => {
      const { client } = await settle('admin.token');

      expect(await joinExport(client, '4242')).toEqual({ ok: true });
      expect(await joinExport(client, '4242')).toEqual({ ok: true });

      expect(roomMembers('export:4242')).toEqual([client.id]);
    });

    test('an explicit leave removes the membership from the real adapter', async () => {
      const { client } = await settle('admin.token');
      await joinExport(client, '4242');
      expect(roomMembers('export:4242')).toEqual([client.id]);

      client.emit('leave-export', '4242');
      // Positive control: a round trip the server answers only after it has
      // processed the leave that was sent before it, so membership is read
      // after the server handled it rather than after an arbitrary wait.
      expect(await joinExport(client, '7777')).toEqual({ ok: true });

      expect(roomMembers('export:4242')).toEqual([]);
      expect(roomMembers('export:7777')).toEqual([client.id]);
    });

    test('a protected event reaches an authorized room member', async () => {
      const { client } = await settle('admin.token');
      await joinExport(client, '4242');

      const received = receiveOrSilence(client, 'export:progress');
      emitExportProgress('4242', { progress: 42 });

      await expect(received).resolves.toMatchObject({ jobId: '4242', progress: 42 });
    });

    test('a protected event does not reach an unrelated room', async () => {
      const { client } = await settle('admin.token');
      await joinExport(client, '7777');            // a different room

      const silence = receiveOrSilence(client, 'export:progress');
      emitExportProgress('4242', { progress: 42 });
      await expect(silence).resolves.toBeNull();

      // Positive delivery control on the SAME client and event, so the silence
      // above cannot be a false pass from a broken listener or a dead socket.
      await joinExport(client, '4242');
      const received = receiveOrSilence(client, 'export:progress');
      emitExportProgress('4242', { progress: 43 });
      await expect(received).resolves.toMatchObject({ jobId: '4242', progress: 43 });
    });

    test('a protected event does not reach a connection whose authorization expired', async () => {
      const { client: live } = await settle('admin.token');
      await joinExport(live, '4242');

      // A second connection joins the same room and then expires in place: the
      // identity is accepted at the handshake and the expiry is reached without
      // the client being told, which is the delivery-time boundary.
      mockAuth.authenticateBearerToken.mockResolvedValue(
        identity({ id: 'user-admin-2', expiresAt: Math.floor((Date.now() + 1200) / 1000) }),
      );
      const { client: expiring } = await settle('expiring.token');
      await joinExport(expiring, '4242');
      expect(roomMembers('export:4242')).toHaveLength(2);

      const toExpire = receiveOrSilence(expiring, 'export:progress', 2500);
      const toLive = receiveOrSilence(live, 'export:progress', 2500);
      await once(expiring, 'disconnect');          // the real expiry disconnect
      emitExportProgress('4242', { progress: 44 });

      await expect(toExpire).resolves.toBeNull();  // the expired peer gets nothing
      await expect(toLive).resolves.toMatchObject({ jobId: '4242', progress: 44 });
    });
  });

  // ==================================================================
  // C — actual disconnection and cleanup (5)
  // ==================================================================
  describe('C: disconnection and cleanup', () => {
    test('expiry disconnects a real client', async () => {
      mockAuth.authenticateBearerToken.mockResolvedValue(
        identity({ expiresAt: Math.floor((Date.now() + 1200) / 1000) }),
      );
      const { client } = await settle('short.token');
      expect(client.connected).toBe(true);

      const reason = await once(client, 'disconnect', 3000);

      expect(typeof reason).toBe('string');
      expect(client.connected).toBe(false);
    });

    test('server-side membership is gone once an expired connection is disconnected', async () => {
      mockAuth.authenticateBearerToken.mockResolvedValue(
        identity({ expiresAt: Math.floor((Date.now() + 1200) / 1000) }),
      );
      const { client } = await settle('short.token');
      await joinExport(client, '4242');
      expect(roomMembers('export:4242')).toEqual([client.id]);

      await once(client, 'disconnect', 3000);
      // Server-observed, bounded, and already-quiet aware.
      await serverQuiet();

      expect(roomMembers('export:4242')).toEqual([]);
    });

    test('the Engine.IO client count returns to its baseline', async () => {
      expect(getIO().engine.clientsCount).toBe(0);
      const { client } = await settle('admin.token');
      expect(getIO().engine.clientsCount).toBe(1);

      client.disconnect();
      await serverQuiet();

      expect(getIO().engine.clientsCount).toBe(0);
    });

    test('an explicit client disconnection removes server-side membership', async () => {
      const { client } = await settle('admin.token');
      await joinExport(client, '4242');
      const id = client.id;
      expect(roomMembers('export:4242')).toEqual([id]);

      client.disconnect();
      await serverQuiet();

      expect(roomMembers('export:4242')).toEqual([]);
      expect(getIO().of('/').sockets.has(id)).toBe(false);
    });

    test('closure releases the mounted transport and the HTTP listener it owns', async () => {
      const { client } = await settle('admin.token');
      await joinExport(client, '4242');
      expect(httpServer.listening).toBe(true);

      const closure = await deadline(closeSockets(), CLOSURE_DEADLINE, 'closeSockets()');

      // Delegated ownership, an OBSERVED callback and no error are three
      // separate facts; the listener state is read from the server itself.
      expect(closure.httpClosureAttempted).toBe(true);
      expect(closure.httpClosureObserved).toBe(true);
      expect(closure.httpCloseError).toBeNull();
      expect(httpServer.listening).toBe(false);
      expect(getIO()).toBeNull();

      // Re-mounted so the shared afterEach finds the state it expects; this
      // assertion establishes closure, not that a second mount is supported.
      // It goes through the SAME guarded mount site, so an unresolved
      // lifecycle blocks this listener too.
      releaseObservation();                        // the closed instance's seam
      await mountFixture('re-mount listen(0, 127.0.0.1)');
      client.removeAllListeners();
    });
  });
});
