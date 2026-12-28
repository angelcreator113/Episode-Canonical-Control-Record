/**
 * Behavioural regression coverage for the startup banner's Redis and export
 * queue lines (src/server.js).
 *
 * THE DEFECT THIS PROTECTS AGAINST. Wrapping the Redis probe in
 * `if (mockRedisConsumersEnabled())` moved `const redisAvailable` into a nested
 * block while two references to it remained in the server.listen() callback.
 * That is a ReferenceError on every start, and no test saw it: the probe's own
 * suite asserts source ordering and exercises src/config/redis.js, never the
 * listen path, and the pre-push hook runs neither lint nor tests.
 *
 * So this file runs the real startServer() and the real listen callback, with
 * every external boundary replaced: http.createServer returns a stand-in whose
 * listen() invokes its callback without binding a port, the models' sequelize
 * is a stub, Socket.IO initialisation is a stub, and the Redis and queue
 * modules are mocks. NO PORT IS BOUND, NO DATABASE IS CONTACTED, NO REDIS
 * CONNECTION IS ATTEMPTED and no real socket server is created.
 */
// The module under test. STARTUP_BANNER_SERVER lets the identical test run
// against a temporary, isolated copy of src/server.js -- used once to show this
// file failing against the defective implementation for its own reason, with
// the working tree's corrected copy left untouched.
const SERVER = process.env.STARTUP_BANNER_SERVER || '../../../src/server';

const mockListen = jest.fn((port, host, cb) => { if (cb) cb(); });
jest.mock('http', () => ({
  createServer: jest.fn(() => ({ listen: mockListen, on: jest.fn(), close: jest.fn((cb) => cb && cb()) })),
}));

const mockExpressApp = Object.assign(function app() {}, { corsOptions: { origin: true } });
jest.mock('../../../src/app', () => mockExpressApp);

jest.mock('../../../src/models', () => ({
  sequelize: {
    authenticate: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockResolvedValue([[]]),
    close: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../../src/sockets', () => ({
  initializeSocket: jest.fn(),
  closeSockets: jest.fn().mockResolvedValue(undefined),
}));

const mockTestRedisConnection = jest.fn();
const mockRedisConsumersEnabled = jest.fn();
jest.mock('../../../src/config/redis', () => ({
  testRedisConnection: (...a) => mockTestRedisConnection(...a),
  redisConsumersEnabled: (...a) => mockRedisConsumersEnabled(...a),
  closeRedis: jest.fn().mockResolvedValue(undefined),
}));

// src/server.js:277 starts this worker whenever NODE_ENV !== 'production',
// consulting no switch of its own, so booting here would start its poll loop
// and leave it running past teardown. Stubbed: this file tests the banner.
jest.mock('../../../src/workers/sceneGenerationWorker', () => ({ start: jest.fn(), stop: jest.fn() }));

const mockIsQueueEnabled = jest.fn();
jest.mock('../../../src/queues/videoQueue', () => ({
  isQueueEnabled: (...a) => mockIsQueueEnabled(...a),
  closeQueue: jest.fn().mockResolvedValue(undefined),
}));

/** Runs the real startServer() and returns every console line it printed. */
async function boot({ consumers, probe, queue }) {
  mockRedisConsumersEnabled.mockReturnValue(consumers);
  mockTestRedisConnection.mockResolvedValue(probe);
  mockIsQueueEnabled.mockReturnValue(queue);
  const lines = [];
  const log = jest.spyOn(console, 'log').mockImplementation((...a) => lines.push(a.join(' ')));
  const warn = jest.spyOn(console, 'warn').mockImplementation((...a) => lines.push(a.join(' ')));
  // startServer()'s own catch logs the error and then calls process.exit(1)
  // (src/server.js:338-341). Both are captured, so a throw inside the listen
  // callback shows up here as text instead of killing the worker.
  const err = jest.spyOn(console, 'error').mockImplementation((...a) =>
    lines.push(a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ')));
  const exit = jest.spyOn(process, 'exit').mockImplementation((code) => { lines.push(`process.exit(${code})`); });
  const saved = {};
  // Every background starter off, through the candidate's own switches, so
  // booting here starts no scheduler, worker or interval that would outlive
  // the test. These are existing controls, not a new mechanism.
  const OFF = {
    NODE_ENV: 'development', // startServer() returns immediately under 'test' (src/server.js:183)
    VIDEO_QUEUE_ENABLED: 'false', SCENE_REFINEMENT_QUEUE_ENABLED: 'false',
    CFO_SCHEDULER_ENABLED: 'false', POST_RELEASE_SCHEDULER_ENABLED: 'false',
    PRESENCE_TRACKING_ENABLED: 'false', ACTIVITY_LOGGING_ENABLED: 'false',
    NOTIFICATIONS_ENABLED: 'false', AI_CACHE_ENABLED: 'false',
    FEED_SCHEDULER_ENABLED: 'false', PULSE_ENGINE_ENABLED: 'false',
    WORLD_MOMENTS_ENABLED: 'false', AMBER_CLI_EXECUTION_ENABLED: 'false',
    GENERATION_WORKER_ENABLED: 'false',
  };
  for (const [k, v] of Object.entries(OFF)) { saved[k] = process.env[k]; process.env[k] = v; }
  try {
    let mod;
    jest.isolateModules(() => { mod = require(SERVER); });
    await mod.startServer();
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    log.mockRestore();
    warn.mockRestore();
    err.mockRestore();
    exit.mockRestore();
  }
  return lines;
}

const redisLine = (lines) => lines.find((l) => l.includes('✓ Redis:'));
const queueLine = (lines) => lines.find((l) => l.includes('✓ Export Queue:'));

afterEach(() => { jest.clearAllMocks(); });

describe('startup banner: the mockListen callback runs without an unbound reference', () => {
  test('no consumer enabled: the banner reports not probed and nothing is probed', async () => {
    const lines = await boot({ consumers: false, probe: false, queue: false });
    // The defect this file exists for: the banner referred to a variable the
    // probe's own block had taken out of scope, so every start threw here.
    expect(lines.join('\n')).not.toContain('is not defined');
    expect(lines.join('\n')).not.toContain('Failed to start server');
    expect(redisLine(lines)).toContain('not probed (no consumer enabled)');
    expect(mockTestRedisConnection).not.toHaveBeenCalled();
    expect(mockListen).toHaveBeenCalled();
  });

  test('a consumer enabled and the probe succeeds: connected', async () => {
    const lines = await boot({ consumers: true, probe: true, queue: true });
    expect(mockTestRedisConnection).toHaveBeenCalledTimes(1);
    expect(redisLine(lines)).toContain('connected');
    expect(redisLine(lines)).not.toContain('unavailable');
  });

  test('a consumer enabled and the probe fails: unavailable, with the existing warnings', async () => {
    const lines = await boot({ consumers: true, probe: false, queue: true });
    expect(redisLine(lines)).toContain('unavailable');
    expect(lines.join('\n')).toContain('Redis not available - export queue will not function');
  });
});

describe('startup banner: the export queue line comes from its own configuration', () => {
  test('a disabled queue is reported as disabled, whatever Redis did', async () => {
    const enabledRedis = await boot({ consumers: true, probe: true, queue: false });
    expect(queueLine(enabledRedis)).toContain('disabled by configuration');
    const noRedis = await boot({ consumers: false, probe: false, queue: false });
    expect(queueLine(noRedis)).toContain('disabled by configuration');
  });

  test('an enabled queue with a reachable Redis is not described as ready', async () => {
    const lines = await boot({ consumers: true, probe: true, queue: true });
    expect(queueLine(lines)).toContain('enabled; Redis reachable');
    expect(queueLine(lines)).not.toMatch(/\bready\b/);
  });

  test('an enabled queue with an unavailable Redis says so', async () => {
    const lines = await boot({ consumers: true, probe: false, queue: true });
    expect(queueLine(lines)).toContain('enabled, but Redis is unavailable');
  });

  test('an enabled queue that was never probed is reported as inconsistent, not ready', async () => {
    const lines = await boot({ consumers: false, probe: false, queue: true });
    expect(queueLine(lines)).toContain('enabled, but Redis was not probed');
  });
});
