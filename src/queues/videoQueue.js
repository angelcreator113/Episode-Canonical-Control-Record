/**
 * Video Export Queue
 * Bull queue for managing video export/render jobs
 * Supports progress tracking via Socket.io
 */

const Bull = require('bull');
// D8-10A -- the module object, not a destructured binding: `crypto.randomUUID`
// is the Node.js built-in the export worker already uses, and reaching it
// through the module keeps the one call site observable to a scoped test double.
// The `uuid` package is deliberately NOT used here: tests/setup.js replaces it
// globally with a double that returns non-canonical "test-uuid-..." strings, so
// an identifier built from it could never be asserted to be a canonical v4.
const crypto = require('crypto');
const { redisConfig } = require('../config/redis');

// The stored binding requirement. Version 1 means: the export's own object lives
// under exports/<episodeId>/<exportInstanceId>/<uploadId>.mp4 and retrieval
// refuses anything else (src/services/exportStorageAuthorization.js).
const BINDING_VERSION_1 = 1;

let queueErrorLogged = false;
let queueConnErrorLogged = false;

// Shared Redis options for Bull's internal connections (client, subscriber, bclient)
const sharedRedisOpts = {
  host: redisConfig.host,
  port: redisConfig.port,
  password: redisConfig.password,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  lazyConnect: true,
  retryStrategy(times) {
    if (times > 5) {
      if (!queueErrorLogged) {
        console.warn('⚠️  Bull queue: Redis unavailable — stopping reconnection attempts');
        queueErrorLogged = true;
      }
      return null; // Stop retrying
    }
    return Math.min(times * 500, 3000);
  },
};

// Bull uses ioredis-style config (host/port), not the redis URL format
// ── Initialization control (startup-control tranche) ─────────────────────────
// VIDEO_QUEUE_ENABLED follows the repository's existing opt-out flag convention
// (AI_CACHE_ENABLED, aiResponseCache.js:33): on unless the value is exactly
// 'false', so unset or unrecognised values keep today's behaviour. When it is
// 'false', this module constructs no Bull queue and no Redis client, registers
// no processor, and refuses every operation explicitly rather than reporting an
// empty queue. Jobs already persisted in Redis are never read, removed,
// cancelled, cleaned, paused or completed by the disabled path.
const QUEUE_ENABLED = process.env.VIDEO_QUEUE_ENABLED !== 'false';
const DISABLED_MESSAGE =
  'The video export queue is switched off on the server (VIDEO_QUEUE_ENABLED is false), so nothing was queued.';

function isQueueEnabled() { return QUEUE_ENABLED; }

function queueDisabledError() {
  const err = new Error(DISABLED_MESSAGE);
  err.code = 'QUEUE_DISABLED';
  err.queueDisabled = true;
  err.flag = 'VIDEO_QUEUE_ENABLED';
  err.status = 503;
  err.publicMessage = DISABLED_MESSAGE;
  return err;
}

// Used only when disabled. An explicit, finite interface built from the methods
// this repository actually calls on these queue objects — not a catch-all. A
// catch-all Proxy was tried first and rejected: it returned a rejected promise
// for `on()` (so event registration floated a rejection) and for
// Symbol.toStringTag (so merely inspecting or logging the object raised an
// unhandled rejection). Here listener registration is synchronous and
// chainable, processor registration throws synchronously, data operations
// reject with the typed error, close() is inert, and any property not listed is
// plainly undefined, so inspection, Symbols and promise assimilation behave as
// they do for any ordinary object.
const REJECTING_METHODS = Object.freeze([
  'add', 'getJob', 'getWaiting', 'getActive', 'getCompleted', 'getFailed', 'getDelayed',
  'getWaitingCount', 'getActiveCount', 'getCompletedCount', 'getFailedCount',
  'getDelayedCount', 'getPausedCount', 'clean', 'empty', 'obliterate', 'removeJobs',
  'pause', 'resume', 'isPaused', 'getJobCounts', 'getJobs',
]);

function buildDisabledQueue(queueName) {
  const stub = { name: queueName, disabled: true };
  // Listeners: synchronous and chainable. Never a promise, so nothing can float.
  for (const m of ['on', 'once', 'off', 'addListener', 'removeListener', 'removeAllListeners']) {
    stub[m] = () => stub;
  }
  // Registering a processor against a disabled queue is a programming error, and
  // a synchronous throw cannot become an unhandled rejection.
  stub.process = () => { throw queueDisabledError(); };
  // Shutdown is inert: nothing was opened, so closing resolves.
  stub.close = () => Promise.resolve();
  for (const m of REJECTING_METHODS) stub[m] = () => Promise.reject(queueDisabledError());
  return Object.freeze(stub);
}

const videoQueue = QUEUE_ENABLED ? new Bull('video-export', {
  createClient(_type) {
    const IORedis = require('ioredis');
    const client = new IORedis(sharedRedisOpts);
    // Attach error handler immediately to prevent unhandled rejections
    client.on('error', (err) => {
      if (err.message.includes('ECONNREFUSED')) {
        if (!queueConnErrorLogged) {
          console.error('\u274c Queue error:', err.message);
          queueConnErrorLogged = true;
        }
      } else {
        console.error('❌ Queue error:', err.message);
      }
    });
    return client;
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: {
      age: 24 * 3600,  // Keep completed jobs for 24 hours
      count: 100,       // Keep last 100 completed jobs
    },
    removeOnFail: {
      age: 7 * 24 * 3600, // Keep failed jobs for 7 days
    },
  },
  settings: {
    stalledInterval: 30000,    // Check for stalled jobs every 30s
    maxStalledCount: 2,        // Mark as failed after 2 stalls
    lockDuration: 300000,      // 5 min lock (video exports can be long)
    lockRenewTime: 150000,     // Renew lock halfway through
  },
}) : buildDisabledQueue('video-export');

// ============================================================================
// Queue Event Handlers
// ============================================================================

if (QUEUE_ENABLED) {
videoQueue.on('waiting', (jobId) => {
  console.log(`📋 Export job ${jobId} waiting in queue`);
});

videoQueue.on('active', (job) => {
  console.log(`🎬 Export job ${job.id} started processing`);
});

videoQueue.on('completed', (job, result) => {
  console.log(`✅ Export job ${job.id} completed`);
  console.log(`   Output: ${result?.outputPath || 'N/A'}`);
});

videoQueue.on('failed', (job, err) => {
  console.error(`❌ Export job ${job.id} failed: ${err.message}`);
  if (job.attemptsMade < job.opts.attempts) {
    console.log(`   Retry ${job.attemptsMade}/${job.opts.attempts} scheduled`);
  }
});

videoQueue.on('stalled', (jobId) => {
  console.warn(`⚠️  Export job ${jobId} stalled`);
});

videoQueue.on('progress', (job, progress) => {
  console.log(`📊 Export job ${job.id} progress: ${progress}%`);
});

videoQueue.on('error', (error) => {
  // Only log non-connection errors once (connection errors handled by createClient error handler)
  if (error.message.includes('ECONNREFUSED')) {
    if (!queueConnErrorLogged) {
      console.error('❌ Queue error:', error.message);
      queueConnErrorLogged = true;
    }
  } else {
    console.error('❌ Queue error:', error.message);
  }
});
}

// ============================================================================
// Queue Helper Functions
// ============================================================================

/**
 * Add an export job to the queue
 * @param {Object} jobData - Export configuration
 * @param {string} jobData.episodeId - Episode ID
 * @param {string} jobData.compositionId - Composition ID
 * @param {string} jobData.format - Output format (mp4, mov, webm)
 * @param {string} jobData.resolution - Output resolution (1920x1080, etc.)
 * @param {string} jobData.quality - Quality preset (low, medium, high, ultra)
 * @param {string} jobData.userId - User who requested the export
 * @param {Object} [options] - Bull job options override. `jobId` is REFUSED; see below.
 * @returns {Promise<Bull.Job>}
 *
 * Server-owned creation evidence (D8-10A). Every new export job carries:
 *   bindingVersion    1, the stored retrieval requirement.
 *   exportInstanceId  a canonical lowercase UUID v4, generated ONCE here, per
 *                     creation invocation, from no input whatsoever -- not the
 *                     Bull job id (a reusable Redis counter), not the episode,
 *                     user, clock or attempt count, and not anything the caller
 *                     supplied.
 *
 * Both are assigned AFTER the caller-data spread, so caller input cannot override
 * them, exactly as `createdAt` has always worked.
 *
 * A Bull retry re-runs the same stored job record, so the retry keeps this same
 * logical instance. The per-execution workspace identifier and the per-upload
 * identifier are generated separately, inside the worker.
 */
async function addExportJob(jobData, options = {}) {
  // With the queue switched off nothing is queued, so this exits before any
  // identifier is minted and before the queue is touched at all.
  if (!QUEUE_ENABLED) throw queueDisabledError();   // never report a job as queued

  // A caller-chosen jobId is REFUSED rather than honoured or quietly dropped.
  // Honouring one lets a caller address an unrelated queued job, or reuse an
  // identifier; dropping one silently would make the caller believe it took
  // effect. It also protects a contract that already exists elsewhere:
  // src/sockets/index.js validates export job identifiers against
  // /^[1-9][0-9]{0,18}$/, documented there as resting on this function never
  // passing a custom jobId. Presence is enough to refuse -- an explicit
  // `jobId: undefined` is still a caller trying to control the identifier.
  if (options && Object.prototype.hasOwnProperty.call(options, 'jobId')) {
    const error = new Error('An export job identifier is assigned by the queue, not by the caller');
    error.code = 'EXPORT_JOB_ID_UNASSIGNABLE';
    throw error;
  }

  // One logical export instance per creation invocation.
  const exportInstanceId = crypto.randomUUID();

  const job = await videoQueue.add('export-video', {
    ...jobData,
    createdAt: new Date().toISOString(),
    bindingVersion: BINDING_VERSION_1,
    exportInstanceId,
  }, {
    priority: jobData.priority || 0,
    ...options,
  });

  console.log(`📋 Export job ${job.id} added to queue`);
  return job;
}

/**
 * Get queue statistics
 * @returns {Promise<Object>} Queue counts by status
 */
async function getQueueStats() {
  if (!QUEUE_ENABLED) throw queueDisabledError();   // unavailable, not six zeros
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    videoQueue.getWaitingCount(),
    videoQueue.getActiveCount(),
    videoQueue.getCompletedCount(),
    videoQueue.getFailedCount(),
    videoQueue.getDelayedCount(),
  ]);

  return { waiting, active, completed, failed, delayed };
}

/**
 * Get a specific job by ID
 * @param {string} jobId
 * @returns {Promise<Bull.Job|null>}
 */
async function getExportJob(jobId) {
  if (!QUEUE_ENABLED) throw queueDisabledError();
  return videoQueue.getJob(jobId);
}

/**
 * Cancel a pending export job
 * @param {string} jobId
 * @returns {Promise<void>}
 */
async function cancelExportJob(jobId) {
  if (!QUEUE_ENABLED) throw queueDisabledError();   // no cancellation of persisted jobs
  const job = await videoQueue.getJob(jobId);
  if (job) {
    const state = await job.getState();
    if (state === 'waiting' || state === 'delayed') {
      await job.remove();
      console.log(`🗑️  Export job ${jobId} cancelled`);
    } else if (state === 'active') {
      // For active jobs, we'll need the worker to check for cancellation
      await job.update({ ...job.data, cancelled: true });
      console.log(`🛑 Export job ${jobId} marked for cancellation`);
    }
  }
}

/**
 * Clean up old jobs
 * @param {number} [gracePeriod=86400000] - Grace period in ms (default 24h)
 */
async function cleanOldJobs(gracePeriod = 86400000) {
  if (!QUEUE_ENABLED) throw queueDisabledError();   // no pruning while disabled
  await videoQueue.clean(gracePeriod, 'completed');
  await videoQueue.clean(gracePeriod * 7, 'failed');
  console.log('🧹 Old export jobs cleaned');
}

/**
 * Close the queue gracefully
 */
async function closeQueue() {
  // Inert when disabled: nothing was opened, so nothing is closed and no Redis
  // call is made. The existing shutdown caller in src/server.js is unchanged.
  if (!QUEUE_ENABLED) return;
  try {
    await videoQueue.close();
    console.log('✅ Video export queue closed');
  } catch (err) {
    console.error('❌ Error closing video queue:', err.message);
  }
}

module.exports = {
  videoQueue,
  BINDING_VERSION_1,
  isQueueEnabled,
  addExportJob,
  getQueueStats,
  getExportJob,
  cancelExportJob,
  cleanOldJobs,
  closeQueue,
};
