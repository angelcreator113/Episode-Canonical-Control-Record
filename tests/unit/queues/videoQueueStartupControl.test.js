/**
 * Permanent regression coverage for the video export queue's startup control
 * (VIDEO_QUEUE_ENABLED). Converts the standalone startup-control harness into
 * repository tests.
 *
 * WHAT IS LOADED. tests/setup.js replaces src/queues/videoQueue for every suite,
 * so a plain require() here would assert the global mock's behaviour and would
 * pass whether or not the gate exists. This file loads the REAL module through
 * jest.requireActual, the same way tests/unit/queues/exportJobCreation.test.js
 * does, and mocks Bull, ioredis and the Redis config beneath it so that nothing
 * connects. The bull double records its construction count, which is how "no
 * Bull initialization" is asserted rather than assumed.
 *
 * Defects this protects against, all found by the earlier harness:
 *   - Bull constructed (and a Redis client opened) even with the flag off.
 *   - A disabled queue reporting six zeros, so a dead queue looked healthy.
 *   - addExportJob resolving with a job id when nothing was queued.
 *   - Inspecting or logging the disabled queue raising unhandled rejections
 *     (the rejected-Proxy design that was tried and rejected).
 *   - A disabled path reading, cancelling, cleaning or completing jobs that are
 *     still persisted in Redis.
 *
 * No Redis, no network, no application startup. Stage 3a decision C: nothing
 * here opens a socket or probes reachability.
 */
const BULL_CALLS = [];
jest.mock('bull', () => jest.fn().mockImplementation((name, opts) => {
  BULL_CALLS.push({ name, opts });
  return {
    on: jest.fn(),
    process: jest.fn(),
    add: jest.fn().mockResolvedValue({ id: 'real-1' }),
    close: jest.fn().mockResolvedValue(),
    getWaitingCount: jest.fn().mockResolvedValue(1),
    getActiveCount: jest.fn().mockResolvedValue(2),
    getCompletedCount: jest.fn().mockResolvedValue(3),
    getFailedCount: jest.fn().mockResolvedValue(4),
    getDelayedCount: jest.fn().mockResolvedValue(5),
    getJob: jest.fn().mockResolvedValue(null),
    clean: jest.fn().mockResolvedValue(),
  };
}));

const IOREDIS_CALLS = [];
jest.mock('ioredis', () => jest.fn().mockImplementation(() => {
  IOREDIS_CALLS.push(1);
  return { on: jest.fn(), quit: jest.fn() };
}));

jest.mock('../../../src/config/redis', () => ({
  redisConfig: { host: '127.0.0.1', port: 6379, password: undefined },
}));

const MODULE = '../../../src/queues/videoQueue';
const FLAG = 'VIDEO_QUEUE_ENABLED';

// The module reads the flag once, at load. Each case therefore sets the
// environment, resets the registry and loads it again -- not require(), which
// tests/setup.js has replaced.
function loadWith(value) {
  const had = Object.prototype.hasOwnProperty.call(process.env, FLAG);
  const previous = process.env[FLAG];
  if (value === undefined) delete process.env[FLAG];
  else process.env[FLAG] = value;
  BULL_CALLS.length = 0;
  IOREDIS_CALLS.length = 0;
  let mod;
  jest.isolateModules(() => { mod = jest.requireActual(MODULE); });
  if (had) process.env[FLAG] = previous;
  else delete process.env[FLAG];
  return mod;
}

describe('videoQueue startup control: what is loaded', () => {
  test('the suite exercises the real module, not the global queue mock', () => {
    const mocked = require(MODULE);
    const real = loadWith(undefined);
    // Positive evidence rather than an omission: the global double's
    // isQueueEnabled is a jest mock, the real module's is a plain function
    // closing over the frozen QUEUE_ENABLED, and the two modules are distinct.
    expect(jest.isMockFunction(mocked.isQueueEnabled)).toBe(true);
    expect(jest.isMockFunction(real.isQueueEnabled)).toBe(false);
    expect(typeof real.isQueueEnabled).toBe('function');
    expect(real.isQueueEnabled()).toBe(true);
    expect(real).not.toBe(mocked);
  });
});

describe('videoQueue startup control: the flag', () => {
  test("unset keeps today's behaviour: Bull is constructed once", () => {
    const m = loadWith(undefined);
    expect(m.isQueueEnabled()).toBe(true);
    expect(BULL_CALLS).toHaveLength(1);
    expect(BULL_CALLS[0].name).toBe('video-export');
  });

  test("'false' constructs no Bull queue and no Redis client", () => {
    const m = loadWith('false');
    expect(m.isQueueEnabled()).toBe(false);
    expect(BULL_CALLS).toHaveLength(0);
    expect(IOREDIS_CALLS).toHaveLength(0);
  });

  test.each([['true'], ['1'], ['0'], ['FALSE'], ['no'], ['']])(
    'only the exact string false disables it: %p leaves it on',
    (value) => {
      const m = loadWith(value);
      expect(m.isQueueEnabled()).toBe(true);
      expect(BULL_CALLS).toHaveLength(1);
    },
  );
});

describe('videoQueue startup control: no false success', () => {
  let m;
  beforeAll(() => { m = loadWith('false'); });

  test('addExportJob rejects; it never reports a job as queued', async () => {
    await expect(m.addExportJob({ episodeId: 'e1' })).rejects.toMatchObject({
      code: 'QUEUE_DISABLED',
      queueDisabled: true,
      flag: FLAG,
      status: 503,
    });
  });

  test('getQueueStats rejects rather than returning six zeros', async () => {
    const err = await m.getQueueStats().then(() => null, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('QUEUE_DISABLED');
    expect(err.publicMessage).toMatch(/switched off on the server/);
  });

  test.each([
    ['getExportJob', (q) => q.getExportJob('7')],
    ['cancelExportJob', (q) => q.cancelExportJob('7')],
    ['cleanOldJobs', (q) => q.cleanOldJobs()],
  ])('%s rejects: persisted jobs are not read, cancelled or pruned', async (_n, call) => {
    await expect(call(m)).rejects.toMatchObject({ code: 'QUEUE_DISABLED' });
  });

  test('closeQueue is inert and resolves: nothing was opened', async () => {
    await expect(m.closeQueue()).resolves.toBeUndefined();
  });
});

describe('videoQueue startup control: the disabled queue object', () => {
  let q;
  beforeAll(() => { q = loadWith('false').videoQueue; });

  test('it is a plain frozen object, marked disabled', () => {
    expect(q.name).toBe('video-export');
    expect(q.disabled).toBe(true);
    expect(Object.isFrozen(q)).toBe(true);
  });

  test('listener registration is synchronous and chainable, never a promise', () => {
    for (const m of ['on', 'once', 'off', 'addListener', 'removeListener', 'removeAllListeners']) {
      const r = q[m]('waiting', () => {});
      expect(r).toBe(q);
      expect(typeof r.then).toBe('undefined');
    }
  });

  test('process() throws synchronously: a rejection cannot float', () => {
    expect(() => q.process(() => {})).toThrow(/switched off on the server/);
  });

  test('inspecting, logging or stringifying it raises no unhandled rejection', async () => {
    const seen = [];
    const onUnhandled = (e) => seen.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      require('util').inspect(q);
      JSON.stringify(q);
      String(q);
      Object.prototype.toString.call(q);
      void q[Symbol.toStringTag];
      void q.thereIsNoSuchMethod;
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(seen).toEqual([]);
  });

  test('awaiting it does not assimilate: then is undefined', () => {
    expect(typeof q.then).toBe('undefined');
    expect(q.thereIsNoSuchMethod).toBeUndefined();
  });

  test('every data operation rejects with the typed error', async () => {
    const methods = [
      'add', 'getJob', 'getWaiting', 'getActive', 'getCompleted', 'getFailed', 'getDelayed',
      'getWaitingCount', 'getActiveCount', 'getCompletedCount', 'getFailedCount',
      'getDelayedCount', 'getPausedCount', 'clean', 'empty', 'obliterate', 'removeJobs',
      'pause', 'resume', 'isPaused', 'getJobCounts', 'getJobs',
    ];
    for (const name of methods) {
      expect(typeof q[name]).toBe('function');
      const err = await q[name]().then(() => null, (e) => e);
      expect(err && err.code).toBe('QUEUE_DISABLED');
    }
  });

  test('close() resolves', async () => {
    await expect(q.close()).resolves.toBeUndefined();
  });
});

describe('videoQueue startup control: the enabled path is unchanged', () => {
  test('with the flag off the module is the stub; with it on, Bull backs it', async () => {
    const off = loadWith('false');
    expect(off.videoQueue.disabled).toBe(true);
    const on = loadWith(undefined);
    expect(on.videoQueue.disabled).toBeUndefined();
    await expect(on.getQueueStats()).resolves.toEqual({
      waiting: 1, active: 2, completed: 3, failed: 4, delayed: 5,
    });
  });
});

// ---------------------------------------------------------------------------
// The shared contract itself. src/routes/queue-monitor.js destructures
// isQueueEnabled from this module and calls it at MODULE SCOPE (:22, :48), so a
// global double without it threw "isQueueEnabled is not a function" on load.
//
// WHAT THIS DOES NOT CLAIM. Restoring the interface does not make that route
// load under the test doubles, and never did: on origin/main the module built
// `new BullAdapter(videoQueue)` unconditionally, and tests/setup.js's stand-in
// is not a Bull queue, so the load threw there too -- caught by src/app.js:1474
// and logged as "Failed to load Queue Monitor routes". main passed all six CI
// jobs in that state, so the backend suite's export outcomes do not depend on
// this route loading. The candidate changed only which message is logged.
// This case therefore asserts exactly that: the missing-interface failure is
// gone, and what remains is the pre-existing non-Bull-queue condition.
// ---------------------------------------------------------------------------
describe('the contract src/routes/queue-monitor.js depends on', () => {
  test('the module-scope gate runs, and the load no longer fails for a missing interface', () => {
    const double = require(MODULE);
    expect(jest.isMockFunction(double.isQueueEnabled)).toBe(true);
    double.isQueueEnabled.mockClear();

    let threw = null;
    jest.isolateModules(() => {
      try { require('../../../src/routes/queue-monitor'); } catch (e) { threw = e; }
    });

    // The gate really was consulted during load, and answered the real default.
    expect(double.isQueueEnabled).toHaveBeenCalled();
    expect(double.isQueueEnabled()).toBe(true);

    // The failure this correction removes.
    expect(String(threw && threw.message)).not.toContain('isQueueEnabled is not a function');
    // The pre-existing condition it does not remove, stated rather than hidden.
    expect(threw && threw.message).toContain('non-Bull queue');
  });
});
