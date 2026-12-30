/**
 * Permanent regression coverage for what the HTTP surface answers when a queue
 * is switched off.
 *
 * WHAT THIS DOES AND DOES NOT COVER. These routes are mounted against an
 * EXPLICITLY CONTROLLED DOUBLE of src/queues/videoQueue, declared in this file,
 * which overrides the global double in tests/setup.js. That is deliberate: the
 * global double has no isQueueEnabled at all, so a route mounted against it
 * would throw a TypeError rather than exercise the gate, and asserting against
 * it would prove nothing about either implementation. So:
 *
 *   - This suite covers the ROUTE's behaviour: that each handler asks about
 *     availability before doing anything, and what it then returns.
 *   - It does NOT cover real queue initialization. That is covered by
 *     tests/unit/queues/videoQueueStartupControl.test.js, which loads the real
 *     module through requireActual. No claim of real queue coverage is made
 *     here.
 *
 * Defects this protects against:
 *   - A disabled queue answering 200 with zero counts or an empty job list, so
 *     a switched-off queue looked like an idle one.
 *   - A refusal arriving after a state change: a record created, a provider
 *     charged, or a job reported as queued.
 *   - The actionable sentence reaching a field the frontend does not read.
 *
 * No Redis, no network, no application startup, no database query.
 */
const express = require('express');
const request = require('supertest');

// Named with the mock prefix: Jest hoists jest.mock factories above the file
// and refuses any other out-of-scope reference from inside one.
let mockEnabled = true;
const mockAddExportJob = jest.fn();
const mockGetQueueStats = jest.fn();
const mockGetExportJob = jest.fn();
const mockCancelExportJob = jest.fn();

// Overrides the global double from tests/setup.js for this suite only.
jest.mock('../../../src/queues/videoQueue', () => ({
  isQueueEnabled: () => mockEnabled,
  videoQueue: { name: 'video-export', on: jest.fn(), getJob: jest.fn() },
  addExportJob: (...a) => mockAddExportJob(...a),
  getQueueStats: (...a) => mockGetQueueStats(...a),
  getExportJob: (...a) => mockGetExportJob(...a),
  cancelExportJob: (...a) => mockCancelExportJob(...a),
  cleanOldJobs: jest.fn(),
  closeQueue: jest.fn(),
}));

// Authorization is not what these tests are about; the gate must sit AFTER it,
// which is asserted separately from the source below.
jest.mock('../../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { id: 'u1', role: 'ADMIN' }; next(); },
  authorize: () => (req, _res, next) => next(),
  authMiddleware: (req, _res, next) => { req.user = { id: 'u1', role: 'ADMIN' }; next(); },
  optionalAuth: (req, _res, next) => next(),
}));

// The POST handler verifies the episode exists before it checks availability,
// so the gate is only reached once that query has answered. A double returns one
// row; no database is contacted. This is also why the refusal cannot be reported
// as happening before ALL work: one existence read precedes it. It still
// precedes every state change -- no record, no charge, nothing enqueued.
const mockQuery = jest.fn().mockResolvedValue([[{
  id: '2f9a7c1d-4b6e-4a28-9f03-5c7d1e8b4a62', title: 'E', episode_number: 1, show_id: 's1',
}]]);
jest.mock('../../../src/models', () => ({
  sequelize: { query: (...a) => mockQuery(...a) },
}));

// Bull Board wraps a live queue. Doubles keep this suite from needing it.
jest.mock('@bull-board/api', () => ({ createBullBoard: jest.fn() }), { virtual: true });
jest.mock('@bull-board/api/bullAdapter', () => ({ BullAdapter: jest.fn() }), { virtual: true });
jest.mock('@bull-board/express', () => ({
  ExpressAdapter: jest.fn().mockImplementation(() => ({
    setBasePath: jest.fn(),
    // require() inside the factory: a hoisted factory may not close over an
    // outer binding, but require is on its allowed list.
    getRouter: () => require('express').Router(),
  })),
}), { virtual: true });

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const EXPORT_SRC = fs.readFileSync(path.join(ROOT, 'src/routes/export.js'), 'utf8');

function mount(modulePath) {
  let router;
  jest.isolateModules(() => { router = require(modulePath); });
  const app = express();
  app.use(express.json());
  app.use('/', router);
  return app;
}

describe('export routes with the queue switched off (controlled double)', () => {
  let app;
  beforeAll(() => { mockEnabled = false; app = mount('../../../src/routes/export.js'); });
  afterAll(() => { mockEnabled = true; });
  beforeEach(() => jest.clearAllMocks());

  test('POST export: 503 with the flag named, and nothing is enqueued', async () => {
    const res = await request(app)
      .post('/episodes/2f9a7c1d-4b6e-4a28-9f03-5c7d1e8b4a62/export')
      // platform, quality and format are the handler's required fields. They
      // are supplied because the availability check sits AFTER validation: an
      // incomplete request is answered 400 whether the queue is on or off, which
      // the next test asserts on purpose.
      .send({ platform: 'youtube', quality: 'high', format: 'mp4', compositionId: 'c1' });
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ success: false, code: 'QUEUE_DISABLED', available: false });
    expect(mockAddExportJob).not.toHaveBeenCalled();
  });

  test('an incomplete request is still answered 400, not 503', async () => {
    // The gate deliberately sits after validation, so switching the queue off
    // does not change how a malformed request is answered.
    const res = await request(app)
      .post('/episodes/2f9a7c1d-4b6e-4a28-9f03-5c7d1e8b4a62/export')
      .send({ compositionId: 'c1' });
    expect(res.status).toBe(400);
    expect(mockAddExportJob).not.toHaveBeenCalled();
  });

  test('the sentence reaches `error`, which the frontend reads', () => {
    // ExportPanel.jsx reads err.response?.data?.error, not .message. The
    // sentence is in both; `error` is the one that is displayed.
    expect(EXPORT_SRC).toMatch(/error: 'Video export is switched off on the server \(VIDEO_QUEUE_ENABLED is false\), so nothing was queued\.'/);
  });

  test('GET /exports: 503, never an empty list', async () => {
    const res = await request(app).get('/exports');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('QUEUE_DISABLED');
    expect(res.body).not.toHaveProperty('exports');
    expect(mockGetQueueStats).not.toHaveBeenCalled();
  });

  test('GET status: 503, and the job store is not read', async () => {
    const res = await request(app).get('/export/status/job-1');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('QUEUE_DISABLED');
    expect(mockGetExportJob).not.toHaveBeenCalled();
  });

  test('DELETE: 503, and no cancellation of a persisted job', async () => {
    const res = await request(app).delete('/export/job-1');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('QUEUE_DISABLED');
    expect(mockCancelExportJob).not.toHaveBeenCalled();
  });

  test('every handler that touches the queue checks availability first', () => {
    // Six handlers; each begins its queue work behind the same check, so none
    // can grow a path that reaches the queue without asking.
    const callSites = EXPORT_SRC.match(/if \(exportQueueUnavailable\(res\)\)/g) || [];
    expect(callSites.length).toBe(6);
    // One definition, six call sites: seven mentions in all.
    expect((EXPORT_SRC.match(/exportQueueUnavailable/g) || []).length).toBe(7);
  });

  test('the check sits after authorization, not before it', () => {
    // The gate must never answer on behalf of an unauthenticated caller.
    const postHandler = EXPORT_SRC.slice(
      EXPORT_SRC.indexOf("router.post('/episodes/:episodeId/export'"),
      EXPORT_SRC.indexOf("router.get('/export/status/:jobId'"),
    );
    expect(postHandler).toMatch(/router\.post\([^)]*authMiddleware/);
    expect(postHandler.indexOf('authMiddleware')).toBeLessThan(postHandler.indexOf('exportQueueUnavailable'));
  });
});

describe('export routes with the queue on (controlled double)', () => {
  let app;
  beforeAll(() => { mockEnabled = true; app = mount('../../../src/routes/export.js'); });
  beforeEach(() => jest.clearAllMocks());

  test('the gate does not fire, and the handler reaches the queue', async () => {
    mockGetQueueStats.mockResolvedValue({ waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 });
    const res = await request(app).get('/exports');
    expect(res.status).not.toBe(503);
  });
});

describe('queue monitor with the queue switched off (controlled double)', () => {
  let app;
  beforeAll(() => { mockEnabled = false; app = mount('../../../src/routes/queue-monitor.js'); });
  afterAll(() => { mockEnabled = true; });

  test('the dashboard answers unavailable rather than showing an empty board', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ available: false, code: 'QUEUE_DISABLED' });
    expect(res.body.message).toMatch(/no queue to display/);
  });

  test('Bull Board is not constructed while disabled', () => {
    const { createBullBoard } = require('@bull-board/api');
    expect(createBullBoard).not.toHaveBeenCalled();
  });

  test('the JSON endpoints report availability, not fabricated zero counts', async () => {
    for (const p of ['/stats', '/recent']) {
      const res = await request(app).get(p);
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ available: false, code: 'QUEUE_DISABLED' });
      expect(res.body).not.toHaveProperty('waiting');
      expect(res.body).not.toHaveProperty('jobs');
    }
  });
});
