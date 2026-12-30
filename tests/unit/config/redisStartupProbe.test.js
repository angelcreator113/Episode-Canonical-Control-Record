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
  // requireActual: tests/setup.js now carries a partial double of this module,
  // and this suite is the one that must see the real implementation. Safe here
  // because the redis transport is already mocked above, so no load of the real
  // module can reach a socket.
  jest.isolateModules(() => { mod = jest.requireActual('../../../src/config/redis'); });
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

describe('the AI response cache consults its gates before it builds a client', () => {
  // getRedis() is private, so what can be exercised is exercised, and the
  // ordering -- which is the correction -- is asserted on the source, the same
  // STRUCTURAL convention tests/unit/app/schedulerStartupControls.test.js uses.
  const CACHE_SRC = fs.readFileSync(path.join(__dirname, '../../../src/services/aiResponseCache.js'), 'utf8');

  // The cache reaches a client only through config/redis.getRedisClient, which
  // the shared partial double replaces with a jest.fn. Asserting on THAT is the
  // real property -- "no client was requested"; asserting on redis.createClient
  // here would pass whatever the cache did, because the double never reaches it.
  const requestedClient = () => require('../../../src/config/redis').getRedisClient;

  test('a disabled cache reports disabled and requests no client at load', () => {
    let mod;
    requestedClient().mockClear();
    for (const k of KEYS) delete process.env[k];
    process.env.AI_CACHE_ENABLED = 'false';
    jest.isolateModules(() => { mod = require('../../../src/services/aiResponseCache'); });
    expect(mod.CACHE_ENABLED).toBe(false);
    expect(requestedClient()).not.toHaveBeenCalled();
  });

  test('an enabled cache still reports enabled, and still requests none until it is used', () => {
    let mod;
    requestedClient().mockClear();
    for (const k of KEYS) delete process.env[k];
    jest.isolateModules(() => { mod = require('../../../src/services/aiResponseCache'); });
    expect(mod.CACHE_ENABLED).toBe(true);
    // Lazy by design: the client is requested on first use, not at load.
    expect(requestedClient()).not.toHaveBeenCalled();
  });

  test('both gates are read before getRedisClient(), and the cache gate first', () => {
    // Executable lines only: the explanatory comment inside getRedis() names
    // getRedisClient() too, and a comment is not a call.
    const body = CACHE_SRC.slice(CACHE_SRC.indexOf('async function getRedis()'))
      .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    const cacheGate = body.indexOf('if (!CACHE_ENABLED)');
    const aggregateGate = body.indexOf('if (!redisConsumersEnabled())');
    const construct = body.indexOf('getRedisClient()');
    expect(cacheGate).toBeGreaterThan(-1);
    expect(aggregateGate).toBeGreaterThan(-1);
    expect(construct).toBeGreaterThan(-1);
    expect(cacheGate).toBeLessThan(aggregateGate);      // the cache's own control first
    expect(aggregateGate).toBeLessThan(construct);      // and both before any client
  });

  test('the aggregate is not treated as proof that the cache itself is on', () => {
    // AI_CACHE_ENABLED=false must disable this cache even while another
    // consumer keeps the aggregate true.
    const { redisConsumersEnabled } = loadWith({ AI_CACHE_ENABLED: 'false', VIDEO_QUEUE_ENABLED: 'true' });
    expect(redisConsumersEnabled()).toBe(true);
    let mod;
    jest.isolateModules(() => { mod = require('../../../src/services/aiResponseCache'); });
    expect(mod.CACHE_ENABLED).toBe(false);
  });
});

describe('the shared test setup keeps both Bull queues off Redis', () => {
  // Both real modules build their Bull clients at load when enabled, which is
  // the default. The shared doubles are what keeps a test run off Redis; the
  // real behaviour stays covered through jest.requireActual in the queues'
  // own suites.
  const SETUP = fs.readFileSync(path.join(__dirname, '../../setup.js'), 'utf8');

  test.each([
    ['../src/queues/videoQueue'],
    ['../src/queues/sceneRefinementQueue'],
  ])('%s is doubled in tests/setup.js', (mod) => {
    expect(SETUP).toContain(`jest.mock('${mod}'`);
  });

  test('each double reports an ENABLED queue, matching the real default', () => {
    expect(SETUP.match(/isQueueEnabled: jest\.fn\(\(\) => true\)/g)).toHaveLength(2);
  });

  test('the real modules are still reachable for the suites that need them', () => {
    for (const f of [
      '../queues/sceneRefinementQueueStartupControl.test.js',
      '../queues/videoQueueStartupControl.test.js',
    ]) {
      const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      expect(src).toContain('jest.requireActual');
    }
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
