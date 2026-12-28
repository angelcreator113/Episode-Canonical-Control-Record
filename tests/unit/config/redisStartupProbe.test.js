/**
 * Stage 3a Decision C: with every Redis consumer switched off, nothing in the
 * process may construct a Redis client or open a connection — including the
 * startup probe, which was previously unconditional (src/server.js).
 *
 * The prevention proved here is BEFORE the client exists: `redis.createClient`
 * is mocked and asserted never to be called, rather than a connection being
 * attempted and its error swallowed.
 *
 * The application is never started and no real Redis is contacted: this
 * exercises src/config/redis.js alone, with the redis package replaced.
 */
const fs = require('fs');
const path = require('path');

const mockCreateClient = jest.fn(() => {
  throw new Error('redis.createClient was called: a client was constructed');
});
jest.mock('redis', () => ({ createClient: (...args) => mockCreateClient(...args) }));

const KEYS = ['VIDEO_QUEUE_ENABLED', 'SCENE_REFINEMENT_QUEUE_ENABLED', 'AI_CACHE_ENABLED'];

/**
 * Load a fresh copy of the module under a given environment, and LEAVE that
 * environment in place: the module reads its controls once at load, exactly as
 * the three modules it mirrors do, so the environment must still be the one the
 * copy was loaded under while the test calls into it. afterEach restores it.
 */
function loadWith(env) {
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(env)) process.env[k] = v;
  let mod;
  jest.isolateModules(() => { mod = require('../../../src/config/redis'); });
  return mod;
}

const ALL_OFF = { VIDEO_QUEUE_ENABLED: 'false', SCENE_REFINEMENT_QUEUE_ENABLED: 'false', AI_CACHE_ENABLED: 'false' };

const SAVED = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
beforeEach(() => { mockCreateClient.mockClear(); });
afterEach(() => {
  for (const k of KEYS) {
    if (SAVED[k] === undefined) delete process.env[k]; else process.env[k] = SAVED[k];
  }
});

describe('Redis startup probe: every consumer disabled', () => {
  test('redisConsumersEnabled() is false', () => {
    expect(loadWith(ALL_OFF).redisConsumersEnabled()).toBe(false);
  });

  test('testRedisConnection() reports unavailable WITHOUT constructing a client', async () => {
    const { testRedisConnection } = loadWith(ALL_OFF);
    await expect(testRedisConnection()).resolves.toBe(false);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  test('repeated probes still construct nothing', async () => {
    const { testRedisConnection } = loadWith(ALL_OFF);
    await testRedisConnection();
    await testRedisConnection();
    await testRedisConnection();
    expect(mockCreateClient).not.toHaveBeenCalled();
  });
});

describe('Redis startup probe: a consumer is deliberately enabled', () => {
  // Opt-out semantics: anything other than exactly 'false' leaves the consumer on.
  test.each(KEYS)('%s unset keeps Redis needed', (key) => {
    const env = { ...ALL_OFF };
    delete env[key];
    expect(loadWith(env).redisConsumersEnabled()).toBe(true);
  });

  test.each([['true'], ['TRUE'], ['1'], ['']])(
    'VIDEO_QUEUE_ENABLED=%j keeps Redis needed (only exact "false" disables)',
    (value) => {
      expect(loadWith({ ...ALL_OFF, VIDEO_QUEUE_ENABLED: value }).redisConsumersEnabled()).toBe(true);
    },
  );

  test('with a consumer enabled the probe does reach the client', async () => {
    const { testRedisConnection } = loadWith({ ...ALL_OFF, AI_CACHE_ENABLED: 'true' });
    // createClient throws in this suite, so the probe must fail closed, not hang.
    await expect(testRedisConnection()).resolves.toBe(false);
    expect(mockCreateClient).toHaveBeenCalled();
  });
});

describe('the predicate stays in step with the controls it mirrors', () => {
  // redisConsumersEnabled() cannot require these modules (videoQueue and
  // sceneRefinementQueue require config/redis, and requiring a queue is what
  // builds its client), so drift is caught here instead.
  test.each([
    ['src/queues/videoQueue.js', "process.env.VIDEO_QUEUE_ENABLED !== 'false'"],
    ['src/queues/sceneRefinementQueue.js', "process.env.SCENE_REFINEMENT_QUEUE_ENABLED !== 'false'"],
    ['src/services/aiResponseCache.js', "process.env.AI_CACHE_ENABLED !== 'false'"],
  ])('%s still reads its control the same way', (file, expression) => {
    const src = fs.readFileSync(path.join(__dirname, '../../../', file), 'utf8');
    expect(src).toContain(expression);
  });

  test('server.js probes only inside the guard', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../src/server.js'), 'utf8');
    const guard = src.indexOf('if (redisConsumersEnabled()) {');
    const probe = src.indexOf('await testRedisConnection()');
    expect(guard).toBeGreaterThan(-1);
    expect(probe).toBeGreaterThan(guard);
  });
});
