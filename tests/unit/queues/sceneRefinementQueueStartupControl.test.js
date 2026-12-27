/**
 * Permanent regression coverage for the scene refinement queue's startup
 * control (SCENE_REFINEMENT_QUEUE_ENABLED).
 *
 * WHAT IS LOADED. Unlike src/queues/videoQueue, this module is NOT replaced by
 * tests/setup.js -- a plain require() would reach the real file. It is still
 * loaded through jest.requireActual inside jest.isolateModules, because the flag
 * is read once at module load and each case needs a fresh load; requireActual
 * also keeps the suite correct if a global mock is ever added for this module.
 * Bull, ioredis and the Redis config are doubles, so nothing connects.
 *
 * Defects this protects against:
 *   - Bull constructed, and a Redis client opened, with the flag off.
 *   - registerWorker registering a processor against a disabled queue.
 *   - autoRefineIfNeeded returning null while disabled, which is this
 *     function's own "nothing was needed" answer and would read a skipped
 *     refinement as a finished one.
 *   - getQueueStats reporting zeros for a queue that is not running.
 *
 * No Redis, no network, no application startup.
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

// registerWorker() pulls these in only on the enabled path. Doubles keep the
// suite from loading the generation stack to prove a processor was registered.
jest.mock('../../../src/services/sceneGenerationService', () => ({}), { virtual: true });
jest.mock('../../../src/services/postProcessingService', () => ({}), { virtual: true });
jest.mock('../../../src/services/artifactDetectionService', () => ({ refineFixes: jest.fn() }), { virtual: true });

const MODULE = '../../../src/queues/sceneRefinementQueue';
const FLAG = 'SCENE_REFINEMENT_QUEUE_ENABLED';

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

describe('sceneRefinementQueue startup control: the flag', () => {
  test("unset keeps today's behaviour: Bull is constructed once", () => {
    const m = loadWith(undefined);
    expect(m.isQueueEnabled()).toBe(true);
    expect(BULL_CALLS).toHaveLength(1);
    expect(BULL_CALLS[0].name).toBe('scene-refinement');
  });

  test("'false' constructs no Bull queue and no Redis client", () => {
    const m = loadWith('false');
    expect(m.isQueueEnabled()).toBe(false);
    expect(BULL_CALLS).toHaveLength(0);
    expect(IOREDIS_CALLS).toHaveLength(0);
  });

  test.each([['true'], ['1'], ['FALSE'], ['']])(
    'only the exact string false disables it: %p leaves it on',
    (value) => {
      expect(loadWith(value).isQueueEnabled()).toBe(true);
      expect(BULL_CALLS).toHaveLength(1);
    },
  );
});

describe('sceneRefinementQueue startup control: registerWorker', () => {
  test('disabled: it registers no processor and says so by returning false', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const m = loadWith('false');
      expect(m.registerWorker()).toBe(false);
      expect(() => m.refinementQueue.process('refine-angle', 2, () => {})).toThrow(/switched off/);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('registerWorker skipped'));
    } finally {
      warn.mockRestore();
    }
  });

  test('enabled: a processor is registered on the Bull-backed queue', () => {
    const m = loadWith(undefined);
    m.registerWorker();
    expect(m.refinementQueue.process).toHaveBeenCalledWith('refine-angle', 2, expect.any(Function));
  });
});

describe('sceneRefinementQueue startup control: no false success', () => {
  let m;
  beforeAll(() => { m = loadWith('false'); });

  test('addRefinementJob rejects; nothing is reported as queued', async () => {
    await expect(m.addRefinementJob({ angleId: 'a1' })).rejects.toMatchObject({
      // 409, mirroring the refusal the feed scheduler already returns when its
      // own flag is off (feedSchedulerRoutes.js), not the export queue's 503.
      code: 'QUEUE_DISABLED', flag: FLAG, status: 409,
    });
  });

  test('autoRefineIfNeeded throws rather than returning its own null', async () => {
    const err = await m.autoRefineIfNeeded({ quality_score: 1 }, {}).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('QUEUE_DISABLED');
  });

  test('getQueueStats rejects rather than returning zeros', async () => {
    await expect(m.getQueueStats()).rejects.toMatchObject({ code: 'QUEUE_DISABLED' });
  });

  test('getRefinementJob rejects: persisted jobs are not read', async () => {
    await expect(m.getRefinementJob('7')).rejects.toMatchObject({ code: 'QUEUE_DISABLED' });
  });

  test('closeQueue is inert and resolves', async () => {
    await expect(m.closeQueue()).resolves.toBeUndefined();
  });
});

describe('sceneRefinementQueue startup control: the disabled queue object', () => {
  let q;
  beforeAll(() => { q = loadWith('false').refinementQueue; });

  test('it is a plain frozen object, marked disabled', () => {
    expect(q.name).toBe('scene-refinement');
    expect(q.disabled).toBe(true);
    expect(Object.isFrozen(q)).toBe(true);
  });

  test('listeners are synchronous and chainable', () => {
    expect(q.on('waiting', () => {})).toBe(q);
    expect(typeof q.on('waiting', () => {}).then).toBe('undefined');
  });

  test('inspecting or logging it raises no unhandled rejection', async () => {
    const seen = [];
    const onUnhandled = (e) => seen.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      require('util').inspect(q);
      JSON.stringify(q);
      void q[Symbol.toStringTag];
      void q.noSuchMethod;
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(seen).toEqual([]);
    expect(typeof q.then).toBe('undefined');
  });

  test('the enabled path still answers from Bull', async () => {
    const on = loadWith(undefined);
    await expect(on.getQueueStats()).resolves.toEqual({
      waiting: 1, active: 2, completed: 3, failed: 4, delayed: 5,
    });
  });
});
