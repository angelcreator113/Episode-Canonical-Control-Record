/**
 * S2-1A — mounted Socket.IO authentication, room authorization and protected
 * outbound delivery (D8-3J).
 *
 * These exercise the PRODUCTION handlers of src/sockets/index.js — the real
 * handshake middleware, the real per-connection handler registration and the
 * real outbound authorization boundary — against controlled transport doubles.
 * No server is started and no socket is opened.
 *
 * What is mocked, and what that does NOT establish:
 *   - authenticateBearerToken is mocked per case, so these establish how the
 *     handshake REACTS to each classified outcome, not that real tokens verify.
 *   - the transport is a double, so these establish the handler's delivery
 *     DECISION, not Socket.IO's wire behaviour. Real delivery evidence needs
 *     the separately proposed loopback package.
 */

// A mocked Socket.IO constructor: initializeSocket is exercised for real, but
// no server is constructed and no port is bound. Jest permits a factory to use
// an out-of-scope binding whose name begins with `mock`.
const mockServerInstances = [];
jest.mock('socket.io', () => ({
  Server: jest.fn(function MockServer(httpServer, opts) {
    const rooms = new Map();
    const sockets = new Map();
    const namespace = { adapter: { rooms }, sockets };
    const instance = {
      httpServer,
      opts,
      rooms,
      sockets,
      middlewares: [],
      connectionHandlers: [],
      closeCallbacks: [],
      disconnectSocketsCalls: 0,
      closeBehavior: null,
      use(fn) { this.middlewares.push(fn); return this; },
      on(event, fn) { if (event === 'connection') this.connectionHandlers.push(fn); return this; },
      of() { return namespace; },
      disconnectSockets() { this.disconnectSocketsCalls += 1; },
      async close(fn) {
        this.closeCallbacks.push(fn);
        if (this.closeBehavior) return this.closeBehavior(fn);
        if (fn) fn();
        return undefined;
      },
    };
    mockServerInstances.push(instance);
    return instance;
  }),
}));

// No Cognito verifier can be constructed on this path.
jest.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: jest.fn(() => ({ verify: jest.fn() })) },
}));

// The real module, with only the shared helper replaced: userInGroup stays
// real so ADMIN semantics are the established ones.
jest.mock('../../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../../src/middleware/auth');
  return { ...actual, authenticateBearerToken: jest.fn() };
});

const { authenticateBearerToken } = require('../../../src/middleware/auth');
const {
  authenticateSocket,
  registerSocketHandlers,
  emitToAuthorizedRoom,
  closeSockets,
  initializeSocket,
  emitExportProgress,
  emitExportComplete,
  emitExportFailed,
} = require('../../../src/sockets');
const { Server } = require('socket.io');

const FUTURE = () => Math.floor(Date.now() / 1000) + 3600;

const okResult = (over = {}) => ({
  ok: true,
  source: 'cognito',
  alg: 'RS256',
  user: {
    id: 'user-1',
    email: 'admin@example.invalid',
    name: 'Admin',
    groups: ['ADMIN'],
    tokenUse: 'access',
    issuedAt: Math.floor(Date.now() / 1000),
    expiresAt: FUTURE(),
    source: 'cognito',
    raw: { sub: 'user-1', secret: 'must-not-be-retained' },
    ...over,
  },
});

const makeSocket = (over = {}) => {
  const socket = {
    id: over.id || 'sock-1',
    connected: over.connected !== undefined ? over.connected : true,
    data: over.data || {},
    rooms: new Set(),
    handlers: {},
    emitted: [],
    disconnected: 0,
    handshake: { auth: over.auth || {} },
    on(event, fn) { this.handlers[event] = fn; },
    join(room) { this.rooms.add(room); },
    leave(room) { this.rooms.delete(room); },
    emit(event, payload) { this.emitted.push([event, payload]); },
    disconnect() { this.disconnected += 1; this.connected = false; },
  };
  return socket;
};

const makeIo = (sockets, room) => {
  const rooms = new Map();
  if (room) rooms.set(room, new Set(sockets.map((s) => s.id)));
  const registry = new Map(sockets.map((s) => [s.id, s]));
  return { of: () => ({ adapter: { rooms }, sockets: registry }) };
};

const authenticatedIdentity = (over = {}) => ({
  identity: {
    id: 'user-1',
    groups: ['ADMIN'],
    expiresAtMs: Date.now() + 3600000,
    source: 'cognito',
    ...over,
  },
});

describe('S2-1A handshake authentication', () => {
  let errorSpy;
  let logSpy;

  beforeEach(() => {
    authenticateBearerToken.mockReset();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  const refusal = (next) => next.mock.calls[0][0];

  test('an anonymous handshake is refused as AUTH_REQUIRED and never reaches the helper', async () => {
    const next = jest.fn();
    await authenticateSocket(makeSocket(), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_REQUIRED' });
    expect(authenticateBearerToken).not.toHaveBeenCalled();
  });

  test.each([
    ['a non-string credential', { token: 12345 }],
    ['an empty credential', { token: '   ' }],
  ])('%s is refused as AUTH_REQUIRED', async (_label, auth) => {
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth }), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_REQUIRED' });
    expect(authenticateBearerToken).not.toHaveBeenCalled();
  });

  test('an invalid token is refused as AUTH_INVALID', async () => {
    authenticateBearerToken.mockResolvedValue({ ok: false, kind: 'invalid', cause: new Error('nope') });
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'bad.token' } }), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_INVALID' });
  });

  test('an expired identity is refused as AUTH_INVALID even when the helper succeeded', async () => {
    authenticateBearerToken.mockResolvedValue(okResult({ expiresAt: Math.floor(Date.now() / 1000) - 1 }));
    const next = jest.fn();
    const socket = makeSocket({ auth: { token: 'expired.token' } });
    await authenticateSocket(socket, next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_INVALID' });
    expect(socket.data.identity).toBeUndefined();
  });

  test('a classified configuration failure is refused as AUTH_UNAVAILABLE with fixed diagnostics', async () => {
    authenticateBearerToken.mockResolvedValue({ ok: false, kind: 'config', cause: new Error('COGNITO_USER_POOL_ID missing') });
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'x.y.z' } }), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_UNAVAILABLE' });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]).toEqual(['[Socket] Authentication is not configured on this server.']);
  });

  test('a classified infrastructure failure is refused as AUTH_UNAVAILABLE with fixed diagnostics', async () => {
    authenticateBearerToken.mockResolvedValue({ ok: false, kind: 'infra', cause: new Error('connect ECONNREFUSED') });
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'x.y.z' } }), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_UNAVAILABLE' });
    expect(errorSpy.mock.calls[0]).toEqual(['[Socket] The authentication service could not be reached.']);
  });

  test('an unexpected helper exception is handled safely and its message is never logged', async () => {
    authenticateBearerToken.mockRejectedValue(new Error('TypeError: cannot read sub of null'));
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'x.y.z' } }), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_UNAVAILABLE' });
    expect(errorSpy.mock.calls[0]).toEqual(['[Socket] A handshake could not be evaluated.']);
    const logged = JSON.stringify(errorSpy.mock.calls) + JSON.stringify(logSpy.mock.calls);
    expect(logged).not.toContain('cannot read sub');
  });

  test.each([
    ['a missing identity', { id: undefined }],
    ['a blank identity', { id: '   ' }],
    ['a non-string identity', { id: 42 }],
    ['malformed group metadata', { groups: 'ADMIN' }],
    ['a missing expiration', { expiresAt: undefined }],
    ['a non-finite expiration', { expiresAt: Infinity }],
    ['a non-integer expiration', { expiresAt: 1.5 }],
    ['a negative expiration', { expiresAt: -10 }],
    ['an unsafe expiration in milliseconds', { expiresAt: Number.MAX_SAFE_INTEGER }],
  ])('%s is refused as AUTH_INVALID', async (_label, over) => {
    authenticateBearerToken.mockResolvedValue(okResult(over));
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'x.y.z' } }), next);
    expect(refusal(next).data).toEqual({ reason: 'AUTH_INVALID' });
  });

  test('a valid identity is accepted and only the minimum metadata is retained', async () => {
    const result = okResult();
    authenticateBearerToken.mockResolvedValue(result);
    const socket = makeSocket({ auth: { token: 'good.token' } });
    const next = jest.fn();

    await authenticateSocket(socket, next);

    expect(next).toHaveBeenCalledWith();
    expect(Object.keys(socket.data.identity).sort()).toEqual(['expiresAtMs', 'groups', 'id', 'source']);
    expect(socket.data.identity.id).toBe('user-1');
    expect(socket.data.identity.expiresAtMs).toBe(result.user.expiresAt * 1000);
    expect(socket.data.identity.groups).not.toBe(result.user.groups);
    expect(JSON.stringify(socket.data.identity)).not.toContain('must-not-be-retained');
    expect(JSON.stringify(socket.data.identity)).not.toContain('admin@example.invalid');
  });

  test('no refusal carries a token, a cause or provider text', async () => {
    authenticateBearerToken.mockResolvedValue({ ok: false, kind: 'invalid', cause: new Error('JwtExpiredError from provider') });
    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'secret-token-value' } }), next);
    const err = refusal(next);
    const serialized = JSON.stringify({ message: err.message, data: err.data });
    expect(serialized).not.toContain('secret-token-value');
    expect(serialized).not.toContain('provider');
    expect(err.message).toBe('Authentication failed');
  });
});

describe('S2-1A protected room authorization', () => {
  let logSpy;

  beforeEach(() => {
    jest.useFakeTimers();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    await closeSockets();
    jest.useRealTimers();
    logSpy.mockRestore();
  });

  test('an ADMIN connection joins its export room and is acknowledged', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    const ack = jest.fn();

    socket.handlers['join-export']('4242', ack);

    expect(socket.rooms.has('export:4242')).toBe(true);
    expect(ack).toHaveBeenCalledWith({ ok: true });
  });

  test('a repeated join is safe and leaves one membership', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    socket.handlers['join-export']('4242');
    socket.handlers['join-export']('4242');
    expect([...socket.rooms]).toEqual(['export:4242']);
  });

  test('a join without an acknowledgement callback does not throw', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    expect(() => socket.handlers['join-export']('4242')).not.toThrow();
    expect(socket.rooms.has('export:4242')).toBe(true);
  });

  test('a non-ADMIN connection is refused and joins nothing', () => {
    const socket = makeSocket({ data: authenticatedIdentity({ groups: ['EDITOR'] }) });
    registerSocketHandlers(socket);
    const ack = jest.fn();

    socket.handlers['join-export']('4242', ack);

    expect(socket.rooms.size).toBe(0);
    expect(ack).toHaveBeenCalledWith({ ok: false, reason: 'NOT_AUTHORIZED' });
    expect(socket.disconnected).toBe(0);
  });

  // Two distinct requirements, deliberately separated.
  //
  // A1: an identity that is ALREADY expired when handlers would be registered.
  // Production ends that connection before registering anything, so there is no
  // join handler to call - asserting the real refusal path is the only honest
  // way to establish it. Calling a handler that legitimately does not exist
  // would test nothing.
  test('an already-expired identity is disconnected and never gets protected handlers', () => {
    const socket = makeSocket({ id: 'sock-expired-at-registration', data: authenticatedIdentity({ expiresAtMs: Date.now() - 1 }) });

    registerSocketHandlers(socket);

    expect(socket.disconnected).toBe(1);
    expect(Object.keys(socket.handlers)).toEqual([]);   // nothing to invoke
    expect(socket.rooms.size).toBe(0);                  // no protected membership
    expect(jest.getTimerCount()).toBe(0);               // and no timer was armed
  });

  // A2: a connection that was VALID when its handlers were registered and only
  // then expires. The clock is advanced with setSystemTime, which moves
  // Date.now() WITHOUT running the armed expiry timer, so this establishes the
  // join-time authorization boundary itself rather than the timer's cleanup.
  test('a connection that expires after registration cannot then join a protected room', () => {
    const socket = makeSocket({ id: 'sock-expires-after-registration', data: authenticatedIdentity({ expiresAtMs: Date.now() + 60000 }) });

    registerSocketHandlers(socket);
    // Genuinely registered while valid, with exactly one timer armed.
    expect(typeof socket.handlers['join-export']).toBe('function');
    expect(jest.getTimerCount()).toBe(1);

    jest.setSystemTime(Date.now() + 120000);            // expired; timer NOT run
    expect(jest.getTimerCount()).toBe(1);               // still pending, so the
    expect(socket.disconnected).toBe(0);                // refusal below is not it
    const ack = jest.fn();

    socket.handlers['join-export']('4242', ack);

    expect(socket.rooms.size).toBe(0);
    expect(ack).toHaveBeenCalledWith({ ok: false, reason: 'NOT_AUTHORIZED' });
    expect(socket.disconnected).toBe(1);                // the join itself ends it
  });

  test.each([
    ['a non-numeric identifier', 'not-a-job'],
    ['a room-shaped identifier', 'export:4242'],
    ['an empty identifier', ''],
    ['an object', { jobId: '4242' }],
    ['a negative number', -1],
  ])('%s is refused as an invalid subscription', (_label, value) => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    const ack = jest.fn();

    socket.handlers['join-export'](value, ack);

    expect(socket.rooms.size).toBe(0);
    expect(ack).toHaveBeenCalledWith({ ok: false, reason: 'INVALID_SUBSCRIPTION' });
  });

  test('an episode subscription is refused pending policy, and the handler is preserved', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    const ack = jest.fn();

    expect(typeof socket.handlers['join-episode']).toBe('function');
    socket.handlers['join-episode']('ep-1', ack);

    expect(socket.rooms.size).toBe(0);
    expect(ack).toHaveBeenCalledWith({ ok: false, reason: 'NOT_AUTHORIZED' });
  });

  test('leaving an existing membership is permitted and acknowledged', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    socket.handlers['join-export']('4242');

    const ack = jest.fn();
    socket.handlers['leave-export']('4242', ack);

    expect(socket.rooms.has('export:4242')).toBe(false);
    expect(ack).toHaveBeenCalledWith({ ok: true });
  });
});

describe('S2-1A protected outbound delivery', () => {
  const room = 'export:4242';

  test('only authorized recipients receive a protected event, exactly once', () => {
    const admin = makeSocket({ id: 'a', data: authenticatedIdentity() });
    const editor = makeSocket({ id: 'b', data: authenticatedIdentity({ groups: ['EDITOR'] }) });
    const expired = makeSocket({ id: 'c', data: authenticatedIdentity({ expiresAtMs: Date.now() - 1 }) });
    const anonymous = makeSocket({ id: 'd' });
    [admin, editor, expired, anonymous].forEach((s) => s.rooms.add(room));

    const delivered = emitToAuthorizedRoom(room, 'export:progress', { jobId: '4242' },
      makeIo([admin, editor, expired, anonymous], room));

    expect(delivered).toBe(1);
    expect(admin.emitted).toEqual([['export:progress', { jobId: '4242' }]]);
    expect(editor.emitted).toEqual([]);
    expect(expired.emitted).toEqual([]);
    expect(anonymous.emitted).toEqual([]);
  });

  test('an expired room member is disconnected rather than delivered to', () => {
    const expired = makeSocket({ id: 'c', data: authenticatedIdentity({ expiresAtMs: Date.now() - 1 }) });
    expired.rooms.add(room);

    emitToAuthorizedRoom(room, 'export:complete', { jobId: '4242' }, makeIo([expired], room));

    expect(expired.disconnected).toBe(1);
    expect(expired.emitted).toEqual([]);
  });

  test('a stale adapter member is skipped safely', () => {
    const io = makeIo([], room);
    io.of().adapter.rooms.set(room, new Set(['gone']));
    // One invocation only: the return value is the assertion.
    expect(emitToAuthorizedRoom(room, 'export:failed', { jobId: '4242' }, io)).toBe(0);
  });

  test('a member whose own room set no longer holds the room is skipped', () => {
    const admin = makeSocket({ id: 'a', data: authenticatedIdentity() });
    expect(emitToAuthorizedRoom(room, 'export:progress', { jobId: '4242' }, makeIo([admin], room))).toBe(0);
    expect(admin.emitted).toEqual([]);
  });

  test('an unknown room delivers nothing', () => {
    const admin = makeSocket({ id: 'a', data: authenticatedIdentity() });
    admin.rooms.add(room);
    expect(emitToAuthorizedRoom('export:9999', 'export:progress', {}, makeIo([admin], room))).toBe(0);
  });

  test('a disconnected member receives nothing', () => {
    const admin = makeSocket({ id: 'a', connected: false, data: authenticatedIdentity() });
    admin.rooms.add(room);
    expect(emitToAuthorizedRoom(room, 'export:progress', {}, makeIo([admin], room))).toBe(0);
  });

  test('delivery is decided at emit time, not by whether an expiration timer has fired', () => {
    // No timer is involved here at all: the recipient is authorized a moment
    // before expiry and refused a moment after, with nothing else changed.
    const admin = makeSocket({ id: 'a', data: authenticatedIdentity({ expiresAtMs: Date.now() + 50 }) });
    admin.rooms.add(room);
    const io = makeIo([admin], room);

    expect(emitToAuthorizedRoom(room, 'export:progress', { jobId: '4242' }, io)).toBe(1);

    admin.data.identity.expiresAtMs = Date.now() - 1;
    expect(emitToAuthorizedRoom(room, 'export:progress', { jobId: '4242' }, io)).toBe(0);
  });
});

describe('S2-1A connection cleanup', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('an already expired connection is disconnected and registers no handlers', () => {
    const socket = makeSocket({ data: authenticatedIdentity({ expiresAtMs: Date.now() - 1 }) });
    registerSocketHandlers(socket);
    expect(socket.disconnected).toBe(1);
    expect(socket.handlers['join-export']).toBeUndefined();
  });

  test('an unauthenticated handshake leaves no timer behind', () => {
    const socket = makeSocket();              // no identity: an abandoned handshake
    registerSocketHandlers(socket);
    jest.advanceTimersByTime(3600000);
    expect(socket.disconnected).toBe(0);
  });

  test('the expiration timer disconnects the connection when it fires', () => {
    const socket = makeSocket({ data: authenticatedIdentity({ expiresAtMs: Date.now() + 1000 }) });
    registerSocketHandlers(socket);
    expect(socket.disconnected).toBe(0);
    jest.advanceTimersByTime(1001);
    expect(socket.disconnected).toBe(1);
  });

  test('disconnecting clears the timer, and repeated cleanup is safe', () => {
    const socket = makeSocket({ data: authenticatedIdentity({ expiresAtMs: Date.now() + 1000 }) });
    registerSocketHandlers(socket);

    socket.handlers.disconnect('transport close');
    socket.handlers.disconnect('transport close');
    jest.advanceTimersByTime(5000);

    expect(socket.disconnected).toBe(0);     // the timer did not fire after disconnect
  });

  test('closeSockets clears remaining timers and is safe to call twice with no server', async () => {
    const socket = makeSocket({ data: authenticatedIdentity({ expiresAtMs: Date.now() + 1000 }) });
    registerSocketHandlers(socket);

    await closeSockets();
    await closeSockets();
    jest.advanceTimersByTime(5000);

    expect(socket.disconnected).toBe(0);
  });
});

describe('S2-1A canonical export job identifiers', () => {
  let logSpy;
  let sockets;

  beforeEach(() => {
    sockets = 0;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  // registerSocketHandlers arms a real one-hour expiry timer per connection and
  // keys it by socket.id. Reusing one id made each socket overwrite the previous
  // entry, orphaning that timer's handle where no cleanup could reach it. Unique
  // ids keep every handle reachable, and releasing them here through the
  // production cleanup path - rather than by clearing timers globally, which
  // would mask a real cleanup regression - keeps the event loop empty.
  afterEach(async () => {
    await closeSockets();
    logSpy.mockRestore();
  });

  const joinWith = (value) => {
    sockets += 1;
    const socket = makeSocket({ id: `sock-canonical-${sockets}`, data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    const ack = jest.fn();
    socket.handlers['join-export'](value, ack);
    return { socket, ack };
  };

  test.each([
    ['the signed 64-bit maximum', '9223372036854775807'],
    ['a canonical mid-range identifier', '4242'],
    ['the smallest identifier', '1'],
    ['a safe positive integer', 4242],
  ])('%s is accepted and produces the canonical room', (_label, value) => {
    const { socket, ack } = joinWith(value);
    expect(ack).toHaveBeenCalledWith({ ok: true });
    expect([...socket.rooms]).toEqual([`export:${String(value)}`]);
  });

  test.each([
    ['the signed 64-bit maximum plus one', '9223372036854775808'],
    ['a twenty-digit value', '99999999999999999999'],
    ['a string zero', '0'],
    ['a numeric zero', 0],
    ['a leading zero', '04242'],
    ['an all-zero value', '000'],
    ['a negative string', '-1'],
    ['a negative number', -1],
    ['leading whitespace', ' 4242'],
    ['trailing whitespace', '4242 '],
    ['a decimal fraction', '42.0'],
    ['exponent notation', '4e3'],
    ['an empty string', ''],
    ['an unsafe numeric value', Number.MAX_SAFE_INTEGER + 1],
    ['a non-integer number', 42.5],
    ['an array', ['4242']],
    ['an object', { jobId: '4242' }],
    ['null', null],
  ])('%s is refused as an invalid subscription', (_label, value) => {
    const { socket, ack } = joinWith(value);
    expect(ack).toHaveBeenCalledWith({ ok: false, reason: 'INVALID_SUBSCRIPTION' });
    expect(socket.rooms.size).toBe(0);
  });

  test('join and leave normalize to the same canonical room', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);

    socket.handlers['join-export'](4242);          // numeric encoding
    expect(socket.rooms.has('export:4242')).toBe(true);

    socket.handlers['leave-export']('4242');       // string encoding of the same value
    expect(socket.rooms.has('export:4242')).toBe(false);
  });

  test('a non-canonical leave is refused rather than silently ignored', () => {
    const socket = makeSocket({ data: authenticatedIdentity() });
    registerSocketHandlers(socket);
    socket.handlers['join-export']('4242');

    const ack = jest.fn();
    socket.handlers['leave-export']('04242', ack);

    expect(ack).toHaveBeenCalledWith({ ok: false, reason: 'INVALID_SUBSCRIPTION' });
    expect(socket.rooms.has('export:4242')).toBe(true);   // untouched
  });
});

describe('S2-1A authoritative payload identity', () => {
  let logSpy;
  let httpServer;

  const mountWithAdmin = (room) => {
    const admin = makeSocket({ id: 'a', data: authenticatedIdentity() });
    admin.rooms.add(room);
    const instance = mockServerInstances[mockServerInstances.length - 1];
    instance.sockets.set(admin.id, admin);
    instance.rooms.set(room, new Set([admin.id]));
    return { admin, instance };
  };

  beforeEach(() => {
    mockServerInstances.length = 0;
    Server.mockClear();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    httpServer = { listen: jest.fn(), close: jest.fn() };
    initializeSocket(httpServer);
  });

  afterEach(async () => {
    await closeSockets();
    logSpy.mockRestore();
  });

  // The eight stage values the worker actually emits (videoRenderer.js:62-96):
  // seven fixed labels and one parameterised render label.
  const SAFE_STAGE_LABELS = [
    'Initializing export...',
    'Downloading assets...',
    'Preparing scene frames...',
    'Generating video...',
    'Rendering video... 42%',
    'Uploading video...',
    'Cleaning up...',
    'Export complete!',
  ];

  test.each([
    ['export:progress', emitExportProgress, { percent: 10, jobId: '9999' }],
    ['export:complete', emitExportComplete, { downloadUrl: 'https://example.invalid/a.mp4', jobId: '9999' }],
    ['export:failed', emitExportFailed, { message: 'boom', jobId: '9999' }],
  ])('%s keeps the function argument authoritative against a conflicting caller identifier', (event, emit, data) => {
    const { admin } = mountWithAdmin('export:4242');

    emit('4242', data);

    expect(admin.emitted).toHaveLength(1);
    const [emittedEvent, payload] = admin.emitted[0];
    expect(emittedEvent).toBe(event);
    expect(payload.jobId).toBe('4242');
    expect(typeof payload.timestamp).toBe('string');
  });

  test('a caller cannot override the timestamp', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 5, timestamp: 'not-a-timestamp' });
    expect(admin.emitted[0][1].timestamp).not.toBe('not-a-timestamp');
  });

  // ---- S2-1B: the export payload boundary -------------------------------
  // The three emitters select fields explicitly instead of spreading the
  // caller's object, and validate each permitted value. Exact-key assertions
  // are used throughout: a test that only checks one sensitive property is
  // absent would still permit arbitrary other properties through.

  test('progress keeps its legitimate values and a safe stage label', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 30, stage: 'Preparing scene frames...' });
    const payload = admin.emitted[0][1];
    expect(Object.keys(payload).sort()).toEqual(['jobId', 'percent', 'stage', 'timestamp']);
    expect(payload.percent).toBe(30);
    expect(payload.stage).toBe('Preparing scene frames...');
  });

  test.each(SAFE_STAGE_LABELS)('the production stage label %p survives the boundary', (label) => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 50, stage: label });
    expect(admin.emitted[0][1].stage).toBe(label);
  });

  test('the compatibility progress field remains supported', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { progress: 42 });
    const payload = admin.emitted[0][1];
    expect(Object.keys(payload).sort()).toEqual(['jobId', 'progress', 'timestamp']);
    expect(payload.progress).toBe(42);
  });

  test.each([['percent'], ['progress']])('a legitimate zero %s is not discarded', (key) => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { [key]: 0 });
    const payload = admin.emitted[0][1];
    expect(Object.prototype.hasOwnProperty.call(payload, key)).toBe(true);
    expect(payload[key]).toBe(0);
  });

  test('unexpected caller fields are excluded from a progress payload', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', {
      percent: 10,
      message: 'Preparing scene frames...',          // the duplicate the worker sends
      outputPath: '/srv/exports/tmp/4242/output.mp4',
      videoUrl: 'https://sentinel.invalid/exports/1/2.mp4',
      bucket: 'sentinel-bucket',
      key: 'exports/1/2.mp4',
      episodeId: 'sentinel-episode',
      platform: 'sentinel-platform',
    });
    expect(Object.keys(admin.emitted[0][1]).sort()).toEqual(['jobId', 'percent', 'timestamp']);
  });

  test.each([
    ['a nested object', { nested: 'sentinel-bucket/exports/1/2.mp4' }],
    ['an array', [1, 2, 3]],
    ['a numeric string', '50'],
    ['a storage string', 's3://sentinel-bucket/exports/1/2.mp4'],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['an out-of-range number', 1024],
    ['a negative number', -1],
  ])('%s cannot pass through a numeric progress field', (_label, value) => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: value, progress: value });
    expect(Object.keys(admin.emitted[0][1]).sort()).toEqual(['jobId', 'timestamp']);
  });

  test.each([
    ['the lower rendering boundary', 'Rendering video... 0%'],
    ['the upper rendering boundary', 'Rendering video... 100%'],
    ['an intermediate rendering percentage', 'Rendering video... 67%'],
  ])('%s is accepted', (_label, value) => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 50, stage: value });
    expect(admin.emitted[0][1].stage).toBe(value);
  });

  // THE BYPASS THE PREVIOUS FILTER PERMITTED. Every value below is short, free
  // of path separators and free of control characters, so the earlier
  // length-and-shape filter FORWARDED it. Exact vocabulary membership excludes
  // it. These are the cases that establish the correction, not the URL, path
  // and control-character cases the old filter already rejected.
  test.each([
    ['arbitrary short text', 'sentinel arbitrary text'],
    ['credential-like text', 'token sentinelABCDEF1234567890'],
    ['a bearer-style credential', 'Bearer sentinel-aaaaaaaaaaaaaaaa'],
    ['private production metadata', 'sentinel-bucket-name'],
    ['an object key without separators', 'sentinel_exports_1_2.mp4'],
    ['provider error text', 'ffmpeg exited with code 1'],
    ['an exception message', 'AccessDenied: sentinel'],
    ['an account identifier', 'account sentinel-1234567890'],
    ['email-like text', 'sentinel.person@sentinel.invalid'],
    ['an episode title', 'Episode 7: Sentinel Reveal'],
    ['a valid label with an unauthorized suffix', 'Export complete! sentinel'],
    ['a valid label with an unauthorized prefix', 'sentinel Export complete!'],
    ['a render label with a suffix', 'Rendering video... 42% sentinel'],
    ['a render label with a prefix', 'sentinel Rendering video... 42%'],
    ['a render label with a trailing newline', 'Rendering video... 42%\n'],
    ['a trailing newline and extra line', 'Rendering video... 42%\nsentinel'],
    ['a trailing carriage return', 'Rendering video... 42%\r'],
    ['a fixed label with a trailing newline', 'Export complete!\n'],
    ['a fixed label with a trailing carriage return', 'Export complete!\r'],
    ['leading whitespace', ' Export complete!'],
    ['trailing whitespace', 'Export complete! '],
    ['internal extra whitespace', 'Rendering video...  42%'],
    ['an over-range rendering percentage', 'Rendering video... 101%'],
    ['a negative rendering percentage', 'Rendering video... -5%'],
    ['a non-finite rendering percentage', 'Rendering video... NaN%'],
    ['a fractional rendering percentage', 'Rendering video... 42.5%'],
    ['a zero-padded rendering percentage', 'Rendering video... 042%'],
    ['a rendering label with no percentage', 'Rendering video... %'],
    ['a rendering label with no percent sign', 'Rendering video... 42'],
    ['different capitalization', 'export complete!'],
    ['different punctuation', 'Export complete'],
    ['a filesystem path', '/srv/exports/tmp/4242/output.mp4'],
    ['a windows path', 'C:\\exports\\4242\\output.mp4'],
    ['a storage reference', 's3://sentinel-bucket/exports/1/2.mp4'],
    ['a URL', 'https://sentinel.invalid/exports/1/2.mp4'],
    ['an over-long label', 'x'.repeat(65)],
    ['an empty label', ''],
    ['a control character', 'Rendering\u0000video'],
    ['a non-string', { stage: 'nested' }],
    ['a nested object', { toString: () => 'Export complete!' }],
    ['an array of labels', ['Export complete!']],
    ['a number', 42],
  ])('%s is refused as a stage label, and the valid progress still arrives', (_label, value) => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 10, stage: value });
    const payload = admin.emitted[0][1];
    expect(Object.keys(payload).sort()).toEqual(['jobId', 'percent', 'timestamp']);
    expect(payload.percent).toBe(10);
    expect(JSON.stringify(payload)).not.toMatch(/sentinel|ffmpeg|Bearer|token|@/i);
  });

  test('an unrecognized stage does not suppress the event or a zero progress', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 0, progress: 0, stage: 'sentinel arbitrary text' });
    const payload = admin.emitted[0][1];
    expect(Object.keys(payload).sort()).toEqual(['jobId', 'percent', 'progress', 'timestamp']);
    expect(payload.percent).toBe(0);
    expect(payload.progress).toBe(0);
  });

  test('valid numeric progress is still delivered when stage is omitted entirely', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress('4242', { percent: 55 });
    expect(Object.keys(admin.emitted[0][1]).sort()).toEqual(['jobId', 'percent', 'timestamp']);
    expect(admin.emitted[0][1].percent).toBe(55);
  });

  test('a completion payload carries exactly its approved fields', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportComplete('4242', {
      downloadUrl: 'https://sentinel.invalid/exports/1/2.mp4',
      duration: 12,
      fileSize: 99,
      outputPath: '/srv/exports/tmp/4242/output.mp4',
      videoUrl: 'https://sentinel.invalid/exports/1/2.mp4',
      s3Url: 's3://sentinel-bucket/exports/1/2.mp4',
      episodeId: 'sentinel-episode',
      platform: 'sentinel-platform',
      success: true,
    });
    const payload = admin.emitted[0][1];
    expect(Object.keys(payload).sort()).toEqual(['jobId', 'timestamp']);
    expect(JSON.stringify(payload)).not.toMatch(/sentinel/);
  });

  test('a failure payload carries exactly its approved fields and no diagnostics', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportFailed('4242', {
      message: 'ffmpeg exited with code 1: /srv/exports/tmp/4242/output.mp4',
      code: 'SENTINEL_PROVIDER_CODE',
      retriesLeft: 2,
      stack: 'Error: sentinel\n    at sentinel',
      s3Url: 's3://sentinel-bucket/exports/1/2.mp4',
    });
    const payload = admin.emitted[0][1];
    expect(Object.keys(payload).sort()).toEqual(['jobId', 'message', 'timestamp']);
    expect(payload.message).toBe('The export encountered a processing error.');
    expect(JSON.stringify(payload)).not.toMatch(/sentinel|ffmpeg|srv|s3|retriesLeft/i);
  });

  test('the fixed failure message does not claim permanent failure', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportFailed('4242', { message: 'boom' });
    // The worker emits this on EVERY failed attempt and the queue may still
    // retry, so the wording must not assert that the export has finally failed.
    expect(admin.emitted[0][1].message).not.toMatch(/permanent|final|cannot be retried|gave up/i);
  });

  test('a numeric producer identifier reaches the room and payload in canonical form', () => {
    const { admin } = mountWithAdmin('export:4242');
    emitExportProgress(4242, { percent: 50 });
    expect(admin.emitted).toHaveLength(1);
    expect(admin.emitted[0][1].jobId).toBe('4242');
  });

  test('cross-room isolation: a conflicting identifier cannot reach another room', () => {
    const { admin, instance } = mountWithAdmin('export:4242');
    const other = makeSocket({ id: 'b', data: authenticatedIdentity() });
    other.rooms.add('export:5555');
    instance.sockets.set(other.id, other);
    instance.rooms.set('export:5555', new Set([other.id]));

    emitExportProgress('4242', { percent: 10, jobId: '5555' });

    expect(admin.emitted).toHaveLength(1);
    expect(admin.emitted[0][1].jobId).toBe('4242');
    expect(other.emitted).toEqual([]);
  });

  test.each([
    ['a non-canonical producer identifier', '04242'],
    ['a zero producer identifier', '0'],
    ['an over-limit producer identifier', '9223372036854775808'],
  ])('%s fails closed with no protected delivery', (_label, value) => {
    const { admin, instance } = mountWithAdmin(`export:${value}`);
    instance.rooms.set(`export:${value}`, new Set([admin.id]));
    admin.rooms.add(`export:${value}`);

    emitExportProgress(value, { percent: 10 });

    expect(admin.emitted).toEqual([]);
  });
});

describe('S2-1A recipient exception isolation', () => {
  const room = 'export:4242';
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  test('a recipient whose emit throws does not prevent a later authorized recipient', () => {
    const failing = makeSocket({ id: 'a', data: authenticatedIdentity() });
    failing.emit = () => { throw new Error('transport write failed: /private/ref'); };
    const healthy = makeSocket({ id: 'b', data: authenticatedIdentity() });
    [failing, healthy].forEach((s) => s.rooms.add(room));

    const delivered = emitToAuthorizedRoom(room, 'export:progress', { jobId: '4242' },
      makeIo([failing, healthy], room));

    expect(delivered).toBe(1);
    expect(healthy.emitted).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('private/ref');
  });

  test('a recipient whose disconnect throws does not prevent a later authorized recipient', () => {
    const expired = makeSocket({ id: 'a', data: authenticatedIdentity({ expiresAtMs: Date.now() - 1 }) });
    expired.disconnect = () => { throw new Error('already closed'); };
    const healthy = makeSocket({ id: 'b', data: authenticatedIdentity() });
    [expired, healthy].forEach((s) => s.rooms.add(room));

    const delivered = emitToAuthorizedRoom(room, 'export:complete', { jobId: '4242' },
      makeIo([expired, healthy], room));

    expect(delivered).toBe(1);
    expect(healthy.emitted).toHaveLength(1);
    expect(expired.emitted).toEqual([]);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('already closed');
  });
});

describe('S2-1A expiration-delay boundary', () => {
  const MAX_TIMER_DELAY_MS = 2147483647;

  beforeEach(() => {
    authenticateBearerToken.mockReset();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    // A preceding closure sets the module's shutdown flag, which would refuse
    // every handshake. Mounting again is the production path that clears it.
    mockServerInstances.length = 0;
    initializeSocket({ listen: jest.fn(), close: jest.fn() });
  });

  afterEach(async () => {
    await closeSockets();
    jest.restoreAllMocks();
  });

  const run = async (expiresAt) => {
    authenticateBearerToken.mockResolvedValue(okResult({ expiresAt }));
    const socket = makeSocket({ auth: { token: 'good.token' } });
    const next = jest.fn();
    await authenticateSocket(socket, next);
    return { socket, next };
  };

  test('a remaining lifetime inside the supported timer delay is accepted', async () => {
    const seconds = Math.floor((Date.now() + MAX_TIMER_DELAY_MS - 60000) / 1000);
    const { socket, next } = await run(seconds);
    expect(next).toHaveBeenCalledWith();
    expect(socket.data.identity).toBeDefined();
  });

  test('a remaining lifetime beyond the supported timer delay is refused as AUTH_INVALID', async () => {
    const seconds = Math.ceil((Date.now() + MAX_TIMER_DELAY_MS + 600000) / 1000);
    const { socket, next } = await run(seconds);
    expect(next.mock.calls[0][0].data).toEqual({ reason: 'AUTH_INVALID' });
    expect(socket.data.identity).toBeUndefined();
  });

  test('an accepted connection always arms exactly one timer', () => {
    jest.useFakeTimers();
    const socket = makeSocket({ data: authenticatedIdentity({ expiresAtMs: Date.now() + 1000 }) });
    registerSocketHandlers(socket);
    expect(jest.getTimerCount()).toBe(1);
    socket.handlers.disconnect('transport close');
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
  });
});

describe('S2-1A mounted initialization and closure ownership', () => {
  let httpServer;
  let logSpy;

  beforeEach(() => {
    mockServerInstances.length = 0;
    Server.mockClear();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    httpServer = { listen: jest.fn(), close: jest.fn() };
  });

  afterEach(async () => {
    await closeSockets();
    logSpy.mockRestore();
  });

  const mounted = () => mockServerInstances[mockServerInstances.length - 1];

  test('exactly one server is constructed, attached to the given HTTP server', () => {
    initializeSocket(httpServer);
    expect(Server).toHaveBeenCalledTimes(1);
    expect(mounted().httpServer).toBe(httpServer);
    expect(mockServerInstances).toHaveLength(1);
  });

  test('connection-state recovery is not enabled', () => {
    initializeSocket(httpServer);
    expect(mounted().opts.connectionStateRecovery).toBeUndefined();
  });

  test('the authentication middleware is registered, and it is the exported one', () => {
    initializeSocket(httpServer);
    expect(mounted().middlewares).toEqual([authenticateSocket]);
  });

  test('a connection handler is registered through the mounted entry point', () => {
    initializeSocket(httpServer);
    expect(mounted().connectionHandlers).toHaveLength(1);
    expect(typeof mounted().connectionHandlers[0]).toBe('function');
  });

  test('the registered connection handler actually registers the protected handlers', () => {
    initializeSocket(httpServer);
    const socket = makeSocket({ data: authenticatedIdentity() });

    mounted().connectionHandlers[0](socket);

    expect(Object.keys(socket.handlers).sort()).toEqual(
      ['disconnect', 'error', 'join-episode', 'join-export', 'leave-episode', 'leave-export']
    );
  });

  test('the protected emitters deliver through that same mounted instance', () => {
    initializeSocket(httpServer);
    const admin = makeSocket({ id: 'a', data: authenticatedIdentity() });
    admin.rooms.add('export:4242');
    mounted().sockets.set('a', admin);
    mounted().rooms.set('export:4242', new Set(['a']));

    emitExportProgress('4242', { percent: 25 });

    expect(admin.emitted).toHaveLength(1);
    expect(admin.emitted[0][0]).toBe('export:progress');
  });

  // These cases establish the ownership contract that src/server.js depends on,
  // and they establish it from the behaviour required of a shutdown rather than
  // from the module's chosen field values. `httpClosureAttempted` means
  // DELEGATED OWNERSHIP - the caller must not close the HTTP server itself - and
  // it deliberately does not assert that HTTP closure was reached. Observation
  // and the error outcome are separate. These are module-contract assertions
  // against a mocked Socket.IO constructor: they establish what the mounted
  // module reports, NOT that a real transport, Engine.IO client or HTTP server
  // was actually cleaned up, and NOT the process-shutdown behaviour of
  // src/server.js, which is not exercised here.

  test('closure acts on that same instance and takes ownership of the HTTP closure', async () => {
    initializeSocket(httpServer);
    const instance = mounted();

    const result = await closeSockets();

    expect(instance.closeCallbacks).toHaveLength(1);
    expect(typeof instance.closeCallbacks[0]).toBe('function');
    // Ownership rests here, so the caller must not close the server again.
    expect(result.httpClosureAttempted).toBe(true);
  });

  test('an observed callback with no error establishes confirmed completion', async () => {
    initializeSocket(httpServer);

    const result = await closeSockets();

    expect(result.httpClosureObserved).toBe(true);
    expect(result.httpCloseError).toBeNull();
  });

  test('an HTTP closure error is exposed and keeps ownership here', async () => {
    initializeSocket(httpServer);
    const failure = new Error('ERR_SERVER_NOT_RUNNING');
    mounted().closeBehavior = (fn) => { if (fn) fn(failure); };

    const result = await closeSockets();

    // Observed, but not successful: the error is surfaced through the contract
    // and ownership is NOT handed back, so no second close is invited.
    expect(result.httpClosureObserved).toBe(true);
    expect(result.httpCloseError).toBe(failure);
    expect(result.httpClosureAttempted).toBe(true);
  });

  test('a closure that fails before the callback keeps ownership and exposes the failure', async () => {
    initializeSocket(httpServer);
    const failure = new Error('engine closure failed');
    mounted().closeBehavior = () => { throw failure; };

    // It must not reject: the caller reads a thrown error as "closure never
    // happened" and would then close the same HTTP server a second time.
    const result = await closeSockets();

    expect(result.httpClosureAttempted).toBe(true);     // ownership preserved
    expect(result.httpClosureObserved).toBe(false);     // completion unknown
    expect(result.httpCloseError).toBe(failure);        // the ACTUAL failure
  });

  test('an asynchronous closure rejection cannot transfer ownership back', async () => {
    initializeSocket(httpServer);
    const failure = new Error('http closure rejected');
    mounted().closeBehavior = () => Promise.reject(failure);

    const result = await closeSockets();

    expect(result.httpClosureAttempted).toBe(true);
    expect(result.httpClosureObserved).toBe(false);
    expect(result.httpCloseError).toBe(failure);
  });

  test('an unsettled closure is never represented as completed', async () => {
    initializeSocket(httpServer);
    mounted().closeBehavior = () => new Promise(() => {});   // never settles

    const settled = jest.fn();
    closeSockets().then(settled, settled);
    await Promise.resolve();
    await Promise.resolve();

    // Nothing is reported at all while closure is outstanding: no success, no
    // error, no ownership hand-back. The existing 10-second force-exit guard in
    // src/server.js remains the final protection, and no timer is added here.
    expect(settled).not.toHaveBeenCalled();

    // Release the outstanding closure before teardown: a fresh mount clears the
    // memoized promise, so this describe's afterEach does not await forever.
    initializeSocket(httpServer);
  });

  test('a repeated closure does not close the same instance twice', async () => {
    initializeSocket(httpServer);
    const instance = mounted();

    const first = await closeSockets();
    const second = await closeSockets();

    expect(instance.closeCallbacks).toHaveLength(1);
    // The original outcome is remembered rather than downgraded, so ownership
    // cannot drift back to the fallback on a later call.
    expect(second).toEqual(first);
    expect(second.httpClosureAttempted).toBe(true);
  });

  test('concurrent closure requests share one closure and one outcome', async () => {
    initializeSocket(httpServer);
    const instance = mounted();

    const [a, b, c] = await Promise.all([closeSockets(), closeSockets(), closeSockets()]);

    expect(instance.closeCallbacks).toHaveLength(1);
    expect(a.httpClosureAttempted).toBe(true);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  test('closure with no mounted instance leaves the HTTP fallback to the caller', async () => {
    // "No mount in the current module lifecycle" is a distinct state from
    // "delegated closure with a remembered result", and the memoized closure
    // promise is cleared only by a fresh mount - deliberately, so a closed
    // instance never hands HTTP ownership back merely because its reference was
    // released. Establishing the no-mount state therefore needs a genuinely
    // fresh module lifecycle, not a reordering, and the memoization is left
    // exactly as it is. Nothing is constructed inside the isolated registry, so
    // it leaves no stale instance, listener or timer behind.
    let result;
    await new Promise((resolve, reject) => {
      jest.isolateModules(() => {
        const fresh = require('../../../src/sockets');
        fresh.closeSockets().then((r) => { result = r; resolve(); }, reject);
      });
    });

    expect(result.httpClosureAttempted).toBe(false);
    expect(result.httpClosureObserved).toBe(false);
    expect(result.httpCloseError).toBeNull();
    expect(mockServerInstances).toHaveLength(0);   // nothing was ever mounted
    expect(Server).not.toHaveBeenCalled();
  });


  test('a handshake completing after closure began is refused as AUTH_UNAVAILABLE', async () => {
    initializeSocket(httpServer);
    await closeSockets();
    authenticateBearerToken.mockReset();
    authenticateBearerToken.mockResolvedValue(okResult());

    const next = jest.fn();
    await authenticateSocket(makeSocket({ auth: { token: 'good.token' } }), next);

    expect(next.mock.calls[0][0].data).toEqual({ reason: 'AUTH_UNAVAILABLE' });
  });
});
