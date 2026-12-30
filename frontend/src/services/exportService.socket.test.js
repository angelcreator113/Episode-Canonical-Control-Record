/**
 * S2-1A — export socket client lifecycle (D8-3J).
 *
 * The component under test is the real exportService module. `socket.io-client`
 * is replaced by a double, so these establish what the service DOES — which
 * credential it sends, which rooms it rejoins, which callbacks it refuses —
 * and NOT that Socket.IO delivers anything. The installed client's contracts
 * these are written against (socket.io-client 4.8.3): a function-valued `auth`
 * is called with a callback on every transport open; CONNECT_ERROR and a
 * server-initiated DISCONNECT both call destroy(), after which `active` is
 * false and the manager does not retry.
 */
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';

// vi.hoisted keeps the doubles initialized before the hoisted vi.mock factory
// can run, which is the supported arrangement in the installed Vitest 0.34.6.
const { sockets, makeSocket } = vi.hoisted(() => {
  const sockets = [];
  const makeSocket = () => {
    const socket = {
      id: 'sock-1',
      connected: false,
      active: true,
      listeners: {},
      emitted: [],
      connects: 0,
      disconnects: 0,
      on(event, fn) {
        (this.listeners[event] = this.listeners[event] || []).push(fn);
      },
      off(event, fn) {
        this.listeners[event] = (this.listeners[event] || []).filter((f) => f !== fn);
      },
      emit(...args) { this.emitted.push(args); },
      connect() { this.connects += 1; return this; },
      disconnect() { this.disconnects += 1; this.connected = false; return this; },
      fire(event, ...args) { (this.listeners[event] || []).slice().forEach((fn) => fn(...args)); },
      count(event) { return (this.listeners[event] || []).length; },
    };
    return socket;
  };
  return { sockets, makeSocket };
});

vi.mock('socket.io-client', () => ({
  io: vi.fn((url, opts) => {
    const socket = makeSocket();
    socket.url = url;
    socket.opts = opts;
    sockets.push(socket);
    return socket;
  }),
}));

vi.mock('./api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

const load = async () => {
  vi.resetModules();
  sockets.length = 0;
  return import('./exportService');
};

const signIn = (sub = 'user-1') => {
  localStorage.setItem('authToken', 'token-1');
  localStorage.setItem('user', JSON.stringify({ sub, groups: ['ADMIN'] }));
};

describe('export socket connection ownership', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  afterEach(() => {
    localStorage.clear();
  });

  test('no connection is attempted before a credential exists', async () => {
    const svc = await load();
    expect(svc.getSocket()).toBeNull();
    expect(sockets).toHaveLength(0);
  });

  test('a subscription without a credential returns a safe no-op and subscribes to nothing', async () => {
    const svc = await load();
    const unsub = svc.subscribeToExportProgress('4242', {});
    expect(sockets).toHaveLength(0);
    expect(() => unsub()).not.toThrow();
  });

  // This establishes the ACCESSOR CONTRACT the service supplies — that invoking
  // the supplied callback yields the credential in force. It does not establish
  // that the real client invokes it; that rests on the installed source.
  test('the supplied auth accessor yields the credential in force at each call', async () => {
    signIn();
    const svc = await load();
    svc.getSocket();

    const { auth, autoConnect } = sockets[0].opts;
    expect(autoConnect).toBe(false);
    expect(typeof auth).toBe('function');

    const first = vi.fn();
    auth(first);
    expect(first).toHaveBeenCalledWith({ token: 'token-1' });

    // A refresh replaces the stored credential without changing identity: the
    // next attempt must send the new one.
    localStorage.setItem('authToken', 'token-2');
    const second = vi.fn();
    auth(second);
    expect(second).toHaveBeenCalledWith({ token: 'token-2' });
  });

  test('one singleton is reused and connect() is called explicitly', async () => {
    signIn();
    const svc = await load();
    const a = svc.getSocket();
    const b = svc.getSocket();
    expect(a).toBe(b);
    expect(sockets).toHaveLength(1);
    expect(a.connects).toBe(1);
  });
});

describe('export subscription lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    signIn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  const subscribe = (svc, jobId, cbs = {}) => svc.subscribeToExportProgress(jobId, cbs);

  test('an event for another job is rejected', async () => {
    const svc = await load();
    const onProgress = vi.fn();
    subscribe(svc, '4242', { onProgress });
    sockets[0].connected = true;

    sockets[0].fire('export:progress', { jobId: '9999', percent: 10 });
    expect(onProgress).not.toHaveBeenCalled();

    sockets[0].fire('export:progress', { jobId: '4242', percent: 10 });
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  test('listeners are not duplicated when the same job is resubscribed', async () => {
    const svc = await load();
    subscribe(svc, '4242', {});
    subscribe(svc, '4242', {});
    expect(sockets[0].count('export:progress')).toBe(1);
  });

  // ── A processing-attempt failure is not terminal ────────────────────────
  // The queue retries, so the notification must be delivered WITHOUT retiring
  // the subscription; otherwise a later success can never reach the page.

  test('an attempt failure is delivered but does not retire the subscription', async () => {
    const svc = await load();
    const onFailed = vi.fn();
    const onProgress = vi.fn();
    subscribe(svc, '4242', { onFailed, onProgress });
    sockets[0].connected = true;

    sockets[0].fire('export:failed', { jobId: '4242' });

    expect(onFailed).toHaveBeenCalledTimes(1);
    // Every listener is still attached, the instance is still live, and no
    // leave packet went out: nothing was torn down.
    expect(sockets[0].count('export:failed')).toBe(1);
    expect(sockets[0].count('export:progress')).toBe(1);
    expect(sockets[0].count('export:complete')).toBe(1);
    expect(sockets[0].disconnects).toBe(0);
    expect(sockets[0].connected).toBe(true);
    expect(sockets[0].emitted).not.toContainEqual(['leave-export', '4242']);
    expect(sockets).toHaveLength(1);

    // The retry's progress still arrives on the same subscription.
    sockets[0].fire('export:progress', { jobId: '4242', percent: 40 });
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  test('a completion after an attempt failure is still delivered, and releases', async () => {
    const svc = await load();
    const onFailed = vi.fn();
    const onComplete = vi.fn();
    subscribe(svc, '4242', { onFailed, onComplete });
    sockets[0].connected = true;

    sockets[0].fire('export:failed', { jobId: '4242' });
    sockets[0].fire('export:complete', { jobId: '4242' });

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    // Completion is still the terminal event: it releases the subscription.
    expect(sockets[0].count('export:complete')).toBe(0);
    expect(sockets[0].disconnects).toBe(1);
  });

  test('repeated attempt failures do not duplicate listeners or subscriptions', async () => {
    const svc = await load();
    const onFailed = vi.fn();
    const unsub = subscribe(svc, '4242', { onFailed });
    const sock = sockets[0];

    // The mock's `connected` is a plain property: assigning it fires nothing,
    // so a subscription made while disconnected emits no membership packet.
    // The production join is reached either at subscribe time, when the socket
    // is ALREADY connected, or from the service's own 'connect' handler, which
    // rejoins the active subscriptions. Drive the real disconnected-to-
    // connected lifecycle through the existing mock event mechanism, exactly
    // as the reconnect case does, so production emits the join itself.
    expect(sock.emitted.filter(([e]) => e === 'join-export')).toHaveLength(0);
    sock.connected = true;
    sock.fire('connect');

    // POSITIVE BASELINE, established before any failure is delivered.
    const joins = () => sock.emitted.filter(([e]) => e === 'join-export');
    expect(joins().map(([, id]) => id)).toEqual(['4242']);  // exactly one, for this job
    expect(sockets).toHaveLength(1);                        // exactly one instance
    expect(sock.connected).toBe(true);
    expect(sock.count('export:progress')).toBe(1);
    expect(sock.count('export:complete')).toBe(1);
    expect(sock.count('export:failed')).toBe(1);
    expect(sock.emitted.filter(([e]) => e === 'leave-export')).toHaveLength(0);
    expect(sock.disconnects).toBe(0);

    sock.fire('export:failed', { jobId: '4242' });
    sock.fire('export:failed', { jobId: '4242' });
    sock.fire('export:failed', { jobId: '4242' });

    expect(onFailed).toHaveBeenCalledTimes(3);         // each one is delivered
    expect(sock.count('export:failed')).toBe(1);       // but only ever one listener
    expect(sock.count('export:progress')).toBe(1);     // and the others still attached
    expect(sock.count('export:complete')).toBe(1);
    expect(sockets).toHaveLength(1);                   // still one instance
    expect(sock.connected).toBe(true);                 // still connected
    expect(typeof unsub).toBe('function');             // the subscription still stands
    expect(joins()).toHaveLength(1);                   // the ONE original join, no more
    expect(sock.emitted.filter(([e]) => e === 'leave-export')).toHaveLength(0);
    expect(sock.disconnects).toBe(0);
  });

  test('an explicit unsubscribe still retires a subscription that saw a failure', async () => {
    const svc = await load();
    const onFailed = vi.fn();
    const unsub = subscribe(svc, '4242', { onFailed });
    sockets[0].connected = true;

    sockets[0].fire('export:failed', { jobId: '4242' });
    expect(sockets[0].count('export:failed')).toBe(1);

    unsub();

    expect(sockets[0].count('export:failed')).toBe(0);
    expect(sockets[0].disconnects).toBe(1);
    sockets[0].fire('export:failed', { jobId: '4242' });
    expect(onFailed).toHaveBeenCalledTimes(1);        // nothing further is delivered
  });

  test('an attempt failure for another job never reaches this subscription', async () => {
    const svc = await load();
    const onFailed = vi.fn();
    subscribe(svc, '4242', { onFailed });
    sockets[0].connected = true;

    sockets[0].fire('export:failed', { jobId: '9999' });

    expect(onFailed).not.toHaveBeenCalled();
    expect(sockets[0].count('export:failed')).toBe(1); // and nothing was retired
  });

  test('a terminal completion removes the subscription and its listeners', async () => {
    const svc = await load();
    const onComplete = vi.fn();
    subscribe(svc, '4242', { onComplete });
    sockets[0].connected = true;

    sockets[0].fire('export:complete', { jobId: '4242' });

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(sockets[0].count('export:complete')).toBe(0);

    // This was the only subscription, so teardown takes the final-subscription
    // branch: it releases the instance outright rather than emitting a leave
    // packet for a connection it is about to destroy. Asserting the leave would
    // demand behaviour the service deliberately does not have.
    expect(sockets[0].disconnects).toBe(1);
    expect(sockets[0].connected).toBe(false);
    expect(sockets[0].emitted).not.toContainEqual(['leave-export', '4242']);
    expect(sockets).toHaveLength(1);                  // no needless replacement

    // A duplicate completion cannot call back again.
    sockets[0].fire('export:complete', { jobId: '4242' });
    expect(onComplete).toHaveBeenCalledTimes(1);

    // And the retired instance cannot pull a new transport back through the
    // recovery path: the refusal arrives from an instance the module no longer
    // owns, so nothing is scheduled and nothing is created.
    sockets[0].fire('connect_error', new Error('refused after completion'));
    expect(sockets).toHaveLength(1);
  });

  test('a stale unsubscribe cannot remove a newer subscription', async () => {
    const svc = await load();
    const first = vi.fn();
    const staleUnsub = subscribe(svc, '4242', { onProgress: first });
    const second = vi.fn();
    subscribe(svc, '4242', { onProgress: second });
    sockets[0].connected = true;

    staleUnsub();

    sockets[0].fire('export:progress', { jobId: '4242', percent: 20 });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  test('a stale acknowledgement cannot change current subscription state', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.connected = true;
    const first = vi.fn();
    const unsub = subscribe(svc, '4242', { onProgress: first });
    const join = sock.emitted.find(([event]) => event === 'join-export');
    unsub();                                   // the subscription is abandoned

    const second = vi.fn();
    subscribe(svc, '4242', { onProgress: second });
    const refusals = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((msg) => refusals.push(msg));

    join[2]({ ok: false, reason: 'NOT_AUTHORIZED' });

    // The stale acknowledgement neither reports a refusal for the current
    // subscription nor removes its membership or handlers.
    expect(refusals).toHaveLength(0);
    sockets[sockets.length - 1].connected = true;
    sockets[sockets.length - 1].fire('export:progress', { jobId: '4242', percent: 30 });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  test('no join or leave is buffered while the socket is disconnected', async () => {
    const svc = await load();
    const unsub = subscribe(svc, '4242', {});   // socket.connected is false
    unsub();
    expect(sockets[0].emitted).toHaveLength(0);
  });

  test('a reconnect rejoins only current active subscriptions', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    const abandoned = subscribe(svc, '1111', {});
    subscribe(svc, '2222', {});

    // The transport is not deliverable, so abandoning one of two subscriptions
    // retires this instance and re-establishes the survivor on a replacement.
    // The reconnect therefore has to be fired on the instance that now OWNS the
    // survivor; firing it on the retired one tests nothing, because the service
    // refuses events from an instance it no longer owns.
    abandoned();
    expect(sockets).toHaveLength(2);
    const current = sockets[1];

    current.connected = true;
    current.fire('connect');

    const joins = current.emitted.filter(([event]) => event === 'join-export').map(([, id]) => id);
    expect(joins).toEqual(['2222']);                  // survivor only, never 1111

    // The obsolete instance cannot rejoin anything, nor take ownership back.
    sock.connected = true;
    sock.fire('connect');
    expect(sock.emitted.filter(([event]) => event === 'join-export')).toHaveLength(0);
    expect(sock.disconnects).toBe(1);

    // And the retirement was charged against the one bounded budget, so the
    // recovery restriction is still in force rather than reset by the rejoin.
    expect(sockets).toHaveLength(2);
  });

  test('an identity change clears subscriptions, pending recovery and the socket', async () => {
    const svc = await load();
    const { syncIdentity } = await import('../utils/authSession');
    const sock = svc.getSocket();
    sock.connected = true;
    const onProgress = vi.fn();
    subscribe(svc, '4242', { onProgress });

    localStorage.setItem('user', JSON.stringify({ sub: 'user-2', groups: ['ADMIN'] }));
    syncIdentity();

    expect(sock.disconnects).toBe(1);
    sock.fire('export:progress', { jobId: '4242', percent: 50 });
    expect(onProgress).not.toHaveBeenCalled();
  });
});

describe('bounded recovery after refusal', () => {
  beforeEach(() => {
    localStorage.clear();
    signIn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  const refuse = (sock, reason) => {
    sock.active = false;                        // the installed client destroys on refusal
    const err = new Error('refused');
    err.data = { reason };
    sock.fire('connect_error', err);
  };

  test('a transport failure is left to the manager, with no manual attempt', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.active = true;
    sock.fire('connect_error', new Error('xhr poll error'));
    vi.advanceTimersByTime(60000);
    expect(sock.connects).toBe(1);              // only the initial explicit connect
  });

  test('AUTH_REQUIRED is not retried', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});
    refuse(sock, 'AUTH_REQUIRED');
    vi.advanceTimersByTime(60000);
    expect(sock.connects).toBe(1);
  });

  test('a repeatedly refused credential cannot create an uncontrolled retry loop', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    for (let i = 0; i < 10; i += 1) {
      refuse(sock, 'AUTH_UNAVAILABLE');
      vi.advanceTimersByTime(60000);
    }

    expect(sock.connects).toBeLessThanOrEqual(4);   // the initial connect plus at most three
  });

  test('no reconnection is attempted once the last subscription is abandoned', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    const unsub = svc.subscribeToExportProgress('4242', {});
    unsub();

    refuse(sock, 'AUTH_UNAVAILABLE');
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });

  test('disconnectSocket cancels pending recovery work', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});
    refuse(sock, 'AUTH_UNAVAILABLE');

    svc.disconnectSocket();
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
    expect(sock.disconnects).toBe(1);
  });
});

describe('refusal handling and bounded recovery', () => {
  beforeEach(() => {
    localStorage.clear();
    signIn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  const refuse = (sock, reason) => {
    sock.active = false;                        // the installed client destroys on refusal
    const err = new Error('refused');
    err.data = { reason };
    sock.fire('connect_error', err);
  };

  test('a rejected credential gets no manual retry', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    refuse(sock, 'AUTH_INVALID');
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);              // only the initial explicit connect
  });

  test('a rejected credential gets no manual retry even after it is replaced', async () => {
    // No credential-derived value is retained anywhere, so a replacement cannot
    // make a refused identity eligible for automatic recovery. HTTP owns
    // refresh and HTTP polling remains the recovery path.
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    refuse(sock, 'AUTH_INVALID');
    localStorage.setItem('authToken', 'token-2');   // replaced by the HTTP layer
    vi.advanceTimersByTime(60000);
    localStorage.setItem('authToken', 'token-3');   // and replaced again
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });

  test('AUTH_REQUIRED gets no manual retry', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    refuse(sock, 'AUTH_REQUIRED');
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });

  test('an unrecognized refusal reason fails closed', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    refuse(sock, 'SOMETHING_NEW');
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });

  test('the retry budget spans the subscription lifecycle and is not renewed by a connection', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    for (let i = 0; i < 6; i += 1) {
      refuse(sock, 'AUTH_UNAVAILABLE');
      vi.advanceTimersByTime(60000);
      sock.connected = true;
      sock.fire('connect');                     // a successful connection in between
      sock.connected = false;
    }

    // Three manual attempts for the whole lifecycle, plus the initial connect.
    expect(sock.connects).toBe(4);
  });

  test('a scheduled retry does not fire after the identity is replaced', async () => {
    const svc = await load();
    const { syncIdentity } = await import('../utils/authSession');
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    refuse(sock, 'AUTH_UNAVAILABLE');
    localStorage.setItem('user', JSON.stringify({ sub: 'user-2', groups: ['ADMIN'] }));
    syncIdentity();
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });

  test('a scheduled retry does not fire after the credential is removed', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    refuse(sock, 'AUTH_UNAVAILABLE');
    localStorage.removeItem('authToken');
    localStorage.removeItem('token');
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });

  test('a transport failure schedules no competing manual attempt', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('4242', {});

    sock.active = true;                         // the manager owns recovery
    sock.fire('connect_error', new Error('xhr poll error'));
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
  });
});

describe('instance retirement and membership protection', () => {
  beforeEach(() => {
    localStorage.clear();
    signIn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  test('abandoning one subscription while disconnected retires the instance and keeps the others', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.connected = true;
    const surviving = vi.fn();
    const abandon = svc.subscribeToExportProgress('1111', {});
    svc.subscribeToExportProgress('2222', { onProgress: surviving });

    sock.connected = false;                     // nothing is provably deliverable
    abandon();

    // The contaminated instance is retired and a fresh one replaces it, so
    // nothing it may have buffered can be replayed.
    expect(sock.disconnects).toBe(1);
    expect(sockets.length).toBe(2);
    const replacement = sockets[1];
    expect(replacement).not.toBe(sock);

    // The surviving subscription is restored on the replacement and nothing
    // obsolete is rejoined.
    replacement.connected = true;
    replacement.fire('connect');
    const joins = replacement.emitted.filter(([e]) => e === 'join-export').map(([, id]) => id);
    expect(joins).toEqual(['2222']);
    replacement.fire('export:progress', { jobId: '2222', percent: 40 });
    expect(surviving).toHaveBeenCalledTimes(1);
  });

  test('a retired instance cannot deliver to a restored subscription', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.connected = true;
    const onProgress = vi.fn();
    const abandon = svc.subscribeToExportProgress('1111', {});
    svc.subscribeToExportProgress('2222', { onProgress });

    sock.connected = false;
    abandon();

    sock.connected = true;                      // the retired socket, were it to fire
    sock.fire('export:progress', { jobId: '2222', percent: 10 });
    expect(onProgress).not.toHaveBeenCalled();
  });

  test('abandoning the last subscription stops manager-controlled reconnection too', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.connected = true;
    const unsub = svc.subscribeToExportProgress('4242', {});

    unsub();

    // Final abandonment ends the lifecycle: the client socket is disconnected,
    // which stops the manager's own reconnection as well as the manual timer. No
    // leave packet is emitted, and requiring one would contradict that choice -
    // the room membership dies with the connection on the client side. Whether
    // the server removes the room membership is NOT established here.
    expect(sock.disconnects).toBe(1);            // the manager is stopped, not just the timer
    expect(sock.connected).toBe(false);
    expect(sock.emitted).not.toContainEqual(['leave-export', '4242']);
    expect(sockets).toHaveLength(1);             // no replacement was created

    // The abandoned subscription receives nothing further: its listeners are
    // detached, so a later delivery on that instance reaches no handler.
    expect(sock.count('export:progress')).toBe(0);
    expect(sock.count('export:complete')).toBe(0);
    expect(sock.count('export:failed')).toBe(0);

    // Pending manual recovery cannot raise a new transport, and an obsolete
    // manager reconnect cannot restore the abandoned membership.
    sock.fire('connect_error', new Error('refused after abandonment'));
    expect(sockets).toHaveLength(1);
    sock.connected = true;
    sock.fire('connect');
    expect(sock.emitted.filter(([event]) => event === 'join-export')).toHaveLength(1);

    // A genuinely new lifecycle is still possible through the existing API.
    const again = svc.subscribeToExportProgress('4242', {});
    expect(sockets).toHaveLength(2);
    again();
  });

  test('an old instance callback cannot alter the replacement instance state', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.connected = true;
    const abandon = svc.subscribeToExportProgress('1111', {});
    svc.subscribeToExportProgress('2222', {});
    sock.connected = false;
    abandon();
    const replacement = sockets[1];

    // The retired instance now reports a refusal: it owns nothing.
    sock.active = false;
    const err = new Error('refused');
    err.data = { reason: 'AUTH_UNAVAILABLE' };
    sock.fire('connect_error', err);
    vi.advanceTimersByTime(60000);

    expect(replacement.connects).toBe(1);        // its own explicit connect only
    expect(sock.connects).toBe(1);
  });

  test('a delayed refusal from a retired instance has no effect on its replacement', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    sock.connected = true;
    const onProgress = vi.fn();
    const abandon = svc.subscribeToExportProgress('1111', {});
    svc.subscribeToExportProgress('2222', { onProgress });
    sock.connected = false;
    abandon();
    const replacement = sockets[1];

    // The replacement is mid-recovery with a timer of its own armed.
    replacement.active = false;
    const transient = new Error('refused');
    transient.data = { reason: 'AUTH_UNAVAILABLE' };
    replacement.fire('connect_error', transient);

    // Only now does the retired instance report its own delayed refusal. It is
    // identified by its origin, not neutralized by the replacement's `active`
    // property, so it schedules nothing, consumes no budget, clears no timer
    // and alters no ownership.
    sock.active = false;
    const delayed = new Error('refused');
    delayed.data = { reason: 'AUTH_UNAVAILABLE' };
    sock.fire('connect_error', delayed);

    vi.advanceTimersByTime(60000);

    // The replacement's own armed recovery still fired exactly once, which is
    // what establishes that the retired callback did not clear its timer.
    expect(replacement.connects).toBe(2);
    expect(sock.connects).toBe(1);
    expect(sockets.length).toBe(2);              // no further instance created
    replacement.connected = true;
    replacement.fire('export:progress', { jobId: '2222', percent: 10 });
    expect(onProgress).toHaveBeenCalledTimes(1); // ownership unchanged
  });

  test('a replacement connection consumes the same bounded recovery budget', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    const abandon = svc.subscribeToExportProgress('1111', {});
    svc.subscribeToExportProgress('2222', {});

    const refuse = (s) => {
      s.active = false;
      const err = new Error('refused');
      err.data = { reason: 'AUTH_UNAVAILABLE' };
      s.fire('connect_error', err);
    };

    refuse(sock);                                // budget 1
    vi.advanceTimersByTime(60000);
    refuse(sock);                                // budget 2
    vi.advanceTimersByTime(60000);
    expect(sock.connects).toBe(3);               // initial + two recoveries

    abandon();                                   // retirement: budget 3
    const replacement = sockets[1];
    expect(replacement.connects).toBe(1);

    refuse(replacement);                         // budget already exhausted
    vi.advanceTimersByTime(60000);

    // No fourth application-initiated recovery: the transport is not restored
    // merely to keep a socket available, the surviving subscription keeps its
    // ownership, and HTTP polling carries the export from here.
    expect(replacement.connects).toBe(1);
    expect(sockets.length).toBe(2);
  });

  test('repeated retirement cannot bypass the recovery limit', async () => {
    const svc = await load();
    svc.getSocket();
    const abandons = ['1111', '2222', '3333', '4444']
      .map((id) => svc.subscribeToExportProgress(id, {}));
    svc.subscribeToExportProgress('5555', {});   // always a survivor

    abandons[0]();                               // budget 1, replacement #2
    abandons[1]();                               // budget 2, replacement #3
    abandons[2]();                               // budget 3, replacement #4
    expect(sockets.length).toBe(4);

    abandons[3]();                               // budget exhausted: no replacement

    expect(sockets.length).toBe(4);
  });

  test('a later subscription cannot acquire a transport once recovery is exhausted', async () => {
    const svc = await load();
    const sock = svc.getSocket();                // initial connection, free
    const surviving = vi.fn();
    svc.subscribeToExportProgress('1111', { onProgress: surviving });

    const refuse = (s) => {
      s.active = false;
      const err = new Error('refused');
      err.data = { reason: 'AUTH_UNAVAILABLE' };
      s.fire('connect_error', err);
    };

    for (let i = 0; i < 3; i += 1) { refuse(sock); vi.advanceTimersByTime(60000); }
    expect(sock.connects).toBe(4);               // initial + three recoveries
    expect(sockets.length).toBe(1);

    // The transport is gone and the budget is spent. Adding a subscription is
    // not a new lifecycle: the survivor still belongs to this one.
    sock.connected = false;
    svc.subscribeToExportProgress('2222', {});

    expect(sockets.length).toBe(1);              // no transport was created
    expect(sock.connects).toBe(4);               // and nothing was reconnected

    // The surviving subscription keeps valid ownership, and HTTP polling is
    // what carries the export from here.
    sock.connected = true;
    sock.fire('export:progress', { jobId: '1111', percent: 70 });
    expect(surviving).toHaveBeenCalledTimes(1);
  });

  test('repeated later subscriptions cannot bypass the exhausted budget', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('1111', {});

    const refuse = (s) => {
      s.active = false;
      const err = new Error('refused');
      err.data = { reason: 'AUTH_UNAVAILABLE' };
      s.fire('connect_error', err);
    };
    for (let i = 0; i < 3; i += 1) { refuse(sock); vi.advanceTimersByTime(60000); }

    for (const id of ['2222', '3333', '4444', '5555']) {
      svc.subscribeToExportProgress(id, {});
    }
    vi.advanceTimersByTime(60000);

    expect(sockets.length).toBe(1);
    expect(sock.connects).toBe(4);
  });

  test('a retirement replacement is charged exactly once, not twice', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    const abandon = svc.subscribeToExportProgress('1111', {});
    svc.subscribeToExportProgress('2222', {});

    sock.connected = false;
    abandon();                                   // retirement + replacement

    // One charge for the replacement, so two application-initiated recoveries
    // remain. Were it charged twice, only one would remain and the third
    // refusal below would be refused instead of scheduled.
    const replacement = sockets[1];
    const refuse = (s) => {
      s.active = false;
      const err = new Error('refused');
      err.data = { reason: 'AUTH_UNAVAILABLE' };
      s.fire('connect_error', err);
    };
    refuse(replacement); vi.advanceTimersByTime(60000);
    refuse(replacement); vi.advanceTimersByTime(60000);

    expect(replacement.connects).toBe(3);        // its own connect + two recoveries
    refuse(replacement); vi.advanceTimersByTime(60000);
    expect(replacement.connects).toBe(3);        // budget now spent
  });

  test('removing the final subscription permits a genuinely new lifecycle', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    const unsub = svc.subscribeToExportProgress('1111', {});

    const refuse = (s) => {
      s.active = false;
      const err = new Error('refused');
      err.data = { reason: 'AUTH_UNAVAILABLE' };
      s.fire('connect_error', err);
    };
    for (let i = 0; i < 3; i += 1) { refuse(sock); vi.advanceTimersByTime(60000); }
    expect(sock.connects).toBe(4);               // exhausted

    unsub();                                     // the lifecycle ends here

    // A new lifecycle may establish its initial connection, and that initial
    // connection is not charged against the spent budget.
    svc.subscribeToExportProgress('2222', {});
    expect(sockets.length).toBe(2);
    expect(sockets[1].connects).toBe(1);
  });

  test('explicit disconnection restores a new lifecycle, a connection alone does not', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    svc.subscribeToExportProgress('1111', {});

    const refuse = (s) => {
      s.active = false;
      const err = new Error('refused');
      err.data = { reason: 'AUTH_UNAVAILABLE' };
      s.fire('connect_error', err);
    };
    refuse(sock);
    vi.advanceTimersByTime(60000);
    sock.connected = true;
    sock.fire('connect');                        // a success resets nothing
    sock.connected = false;
    refuse(sock); vi.advanceTimersByTime(60000);
    refuse(sock); vi.advanceTimersByTime(60000);
    refuse(sock); vi.advanceTimersByTime(60000);
    expect(sock.connects).toBe(4);               // three recoveries, no more

    svc.disconnectSocket();                      // an authorized reset boundary
    svc.subscribeToExportProgress('2222', {});

    expect(sockets.length).toBe(2);
    expect(sockets[1].connects).toBe(1);
  });

  test('abandoning the final subscription prevents any further recovery', async () => {
    const svc = await load();
    const sock = svc.getSocket();
    const unsub = svc.subscribeToExportProgress('4242', {});

    unsub();                                     // the lifecycle ends here

    sock.active = false;
    const err = new Error('refused');
    err.data = { reason: 'AUTH_UNAVAILABLE' };
    sock.fire('connect_error', err);
    vi.advanceTimersByTime(60000);

    expect(sock.connects).toBe(1);
    expect(sockets.length).toBe(1);              // nothing was reconnected
  });
});
