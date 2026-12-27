'use strict';

/**
 * Scene Refinement Queue — v1.0
 *
 * Multi-pass auto-refinement pipeline using Bull queue.
 * When a generated angle scores below threshold, it is automatically
 * queued for regeneration with refined prompts (up to MAX_PASSES).
 *
 * Flow:
 *   1. After angle generation, if quality_score < threshold → add to queue
 *   2. Worker picks up job → calls regenerateAngleRefined with artifact flags
 *   3. Re-analyzes quality → if still below threshold and passes < max, re-queues
 *   4. After final pass (or quality met), runs post-processing pipeline
 */

const Bull = require('bull');
const { claimRow, isLiveGeneration } = require('../services/generationClaimService');
const { redisConfig } = require('../config/redis');

const MAX_REFINEMENT_PASSES = 3;
const QUALITY_THRESHOLD = 70;

let queueErrorLogged = false;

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
        console.warn('[RefinementQueue] Redis unavailable — stopping reconnection');
        queueErrorLogged = true;
      }
      return null;
    }
    return Math.min(times * 500, 3000);
  },
};

// ── Initialization control (startup-control tranche) ─────────────────────────
// SCENE_REFINEMENT_QUEUE_ENABLED follows the repository's existing opt-out flag
// convention (AI_CACHE_ENABLED, aiResponseCache.js:33): on unless the value is
// exactly 'false', so unset or unrecognised values keep today's behaviour. When
// it is 'false', this module constructs no Bull queue and no Redis client,
// registers no processor, makes no provider call, and refuses every operation
// explicitly. Jobs already persisted in Redis are never read, removed,
// cancelled, cleaned, paused or completed by the disabled path. Independent of
// VIDEO_QUEUE_ENABLED.
const QUEUE_ENABLED = process.env.SCENE_REFINEMENT_QUEUE_ENABLED !== 'false';
const DISABLED_MESSAGE =
  'Scene refinement is switched off on the server (SCENE_REFINEMENT_QUEUE_ENABLED is false), so nothing was queued.';

function isQueueEnabled() { return QUEUE_ENABLED; }

function queueDisabledError() {
  const err = new Error(DISABLED_MESSAGE);
  err.code = 'QUEUE_DISABLED';
  err.queueDisabled = true;
  err.flag = 'SCENE_REFINEMENT_QUEUE_ENABLED';
  err.status = 409;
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

const refinementQueue = QUEUE_ENABLED ? new Bull('scene-refinement', {
  createClient(_type) {
    const IORedis = require('ioredis');
    const client = new IORedis(sharedRedisOpts);
    client.on('error', (err) => {
      if (!err.message.includes('ECONNREFUSED') || !queueErrorLogged) {
        console.error('[RefinementQueue] Error:', err.message);
        if (err.message.includes('ECONNREFUSED')) queueErrorLogged = true;
      }
    });
    return client;
  },
  defaultJobOptions: {
    // One attempt: a retried pass pays for its image again (audit, 2026-10-15).
    attempts: 1,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { age: 24 * 3600, count: 50 },
    removeOnFail: { age: 7 * 24 * 3600 },
  },
  settings: {
    stalledInterval: 60000,
    maxStalledCount: 1,
    lockDuration: 600000,
    lockRenewTime: 300000,
  },
}) : buildDisabledQueue('scene-refinement');

// ─── QUEUE EVENTS ────────────────────────────────────────────────────────────

if (QUEUE_ENABLED) {
refinementQueue.on('active', (job) => {
  console.log(`[RefinementQueue] Job ${job.id} started — pass ${job.data.pass}/${MAX_REFINEMENT_PASSES}`);
});

refinementQueue.on('completed', (job, result) => {
  console.log(`[RefinementQueue] Job ${job.id} completed — score: ${result?.qualityScore || 'N/A'}`);
});

refinementQueue.on('failed', (job, err) => {
  console.error(`[RefinementQueue] Job ${job.id} failed: ${err.message}`);
});

refinementQueue.on('error', (error) => {
  if (!error.message.includes('ECONNREFUSED') || !queueErrorLogged) {
    console.error('[RefinementQueue] Queue error:', error.message);
  }
});
}

// ─── WORKER PROCESSOR ────────────────────────────────────────────────────────

/**
 * Register the refinement worker processor.
 * Must be called once at app startup.
 */
function registerWorker() {
  // No processor is registered while disabled; the caller is told, not misled.
  if (!QUEUE_ENABLED) {
    console.warn('[RefinementQueue] registerWorker skipped: SCENE_REFINEMENT_QUEUE_ENABLED is false');
    return false;
  }
  const sceneGenService = require('../services/sceneGenerationService');
  const postProcessService = require('../services/postProcessingService');
  const { refineFixes } = require('../services/artifactDetectionService');

  refinementQueue.process('refine-angle', 2, async (job) => {
    const {
      angleId,
      sceneSetId,
      artifactCategories,
      pass,
      qualityThreshold = QUALITY_THRESHOLD,
      runPostProcessing = true,
    } = job.data;

    // Load models lazily to avoid circular deps
    const { SceneAngle, SceneSet } = require('../models');

    const angle = await SceneAngle.findByPk(angleId);
    const set = await SceneSet.findByPk(sceneSetId);

    if (!angle || !set) {
      throw new Error(`Angle ${angleId} or Set ${sceneSetId} not found`);
    }

    // A pass refines the picture it was queued for: one regenerated since
    // (its Generate) is not overwritten (audit, 2026-10-15).
    if (job.data.attempt != null && (angle.generation_attempt || 0) !== job.data.attempt) {
      console.log(`[RefinementQueue] Pass ${pass} for ${angle.angle_name} dropped: the picture changed since it was queued`);
      return { pass, status: 'skipped', reason: 'picture changed' };
    }
    // Not while the set's base is being made: the pass would refine from
    // the old base, then the base be replaced (fourth audit, 2026-10-15).
    if (isLiveGeneration(set)) {
      console.log(`[RefinementQueue] Pass ${pass} for ${angle.angle_name} dropped: the base is being generated`);
      return { pass, status: 'skipped', reason: 'base generating' };
    }
    // One generation of an angle at a time, as the routes claim it: a Generate
    // clicked while this pass waited is not raced and paid for twice.
    if (!(await claimRow(SceneAngle.sequelize, 'angle', angle.id))) {
      console.log(`[RefinementQueue] Pass ${pass} for ${angle.angle_name} dropped: already being generated`);
      return { pass, status: 'skipped', reason: 'already generating' };
    }

    console.log(`[RefinementQueue] Pass ${pass}: regenerating ${angle.angle_name}`);
    job.progress(10);

    // Run regeneration with refined prompt
    let result;
    try {
      result = await sceneGenService.regenerateAngleRefined(
        angle,
        set,
        artifactCategories,
        { SceneAngle, SceneSet }
      );
    } catch (err) {
      // Refused before its generation began: the claim is released.
      await SceneAngle.update({ generation_status: 'failed' }, { where: { id: angle.id, generation_status: 'generating' } })
        .catch((updateErr) => console.error(`[RefinementQueue] Could not release angle ${angle.id}:`, updateErr.message));
      throw err;
    }

    job.progress(60);

    // Check if quality meets threshold
    if (result.qualityScore != null && result.qualityScore >= qualityThreshold) {
      console.log(`[RefinementQueue] Quality met (${result.qualityScore} >= ${qualityThreshold})`);

      // Run post-processing on the final result
      if (runPostProcessing) {
        try {
          const refreshedAngle = await SceneAngle.findByPk(angleId);
          await postProcessService.processAngleAssets(refreshedAngle, set, { SceneAngle });
        } catch (ppErr) {
          console.warn(`[RefinementQueue] Post-processing failed (non-blocking): ${ppErr.message}`);
        }
      }

      job.progress(100);
      return { qualityScore: result.qualityScore, pass, status: 'quality_met' };
    }

    // Another pass only with a score to compare and problems it can fix:
    // with no score (the check could not run) or nothing fixable, a pass
    // regenerated the same prompt and paid again (audit, 2026-10-15).
    const nextCategories = (result.artifactFlags || []).map(f => f.category).filter(Boolean);
    const canImprove = result.qualityScore != null && refineFixes(nextCategories).length > 0;
    if (pass < MAX_REFINEMENT_PASSES && canImprove) {
      console.log(`[RefinementQueue] Quality low (${result.qualityScore}), queuing pass ${pass + 1}`);
      const refined = await SceneAngle.findByPk(angleId, { attributes: ['generation_attempt'] });
      await addRefinementJob({
        angleId,
        sceneSetId,
        artifactCategories: nextCategories,
        pass: pass + 1,
        attempt: refined?.generation_attempt || 0,
        qualityThreshold,
        runPostProcessing,
      });

      job.progress(100);
      return { qualityScore: result.qualityScore, pass, status: 'requeued' };
    }

    // Max passes reached — run post-processing anyway on best result
    console.log(`[RefinementQueue] Max passes reached. Final score: ${result.qualityScore}`);

    if (runPostProcessing) {
      try {
        const refreshedAngle = await SceneAngle.findByPk(angleId);
        await postProcessService.processAngleAssets(refreshedAngle, set, { SceneAngle });
      } catch (ppErr) {
        console.warn(`[RefinementQueue] Post-processing failed (non-blocking): ${ppErr.message}`);
      }
    }

    job.progress(100);
    return { qualityScore: result.qualityScore, pass, status: 'max_passes_reached' };
  });

  console.log('[RefinementQueue] Worker registered');
}

// ─── API ─────────────────────────────────────────────────────────────────────

/**
 * Add a refinement job to the queue.
 */
async function addRefinementJob(data) {
  if (!QUEUE_ENABLED) throw queueDisabledError();   // never report a job as queued
  const pass = data.pass || 1;
  // One chain per picture: the job id names the angle, the pass and the
  // picture (generation_attempt), so a second click while a pass waits gets
  // that job back instead of a second paid chain (audit, 2026-10-15). A
  // finished job with the id (kept for the queue's history) is replaced.
  const jobId = data.attempt != null ? `refine-${data.angleId}-p${pass}-a${data.attempt}` : undefined;
  if (jobId) {
    const existing = await refinementQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (['waiting', 'active', 'delayed', 'paused'].includes(state)) {
        console.log(`[RefinementQueue] Job ${jobId} already ${state}; not added again`);
        existing.duplicate = true;
        return existing;
      }
      await existing.remove();
    }
  }
  const job = await refinementQueue.add('refine-angle', {
    ...data,
    pass,
    qualityThreshold: data.qualityThreshold || QUALITY_THRESHOLD,
    createdAt: new Date().toISOString(),
  }, {
    priority: data.priority || 0,
    ...(jobId ? { jobId } : {}),
  });

  console.log(`[RefinementQueue] Job ${job.id} added (angle: ${data.angleId}, pass: ${pass})`);
  return job;
}

/**
 * Auto-refine an angle if quality is below threshold.
 * Called automatically after generation completes.
 */
async function autoRefineIfNeeded(sceneAngle, sceneSet) {
  // Deliberately NOT null while disabled: null is this function's "nothing was
  // needed" answer, and a skipped refinement must never read as a finished or
  // approved one. It throws so the caller cannot confuse the two. There is no
  // caller today (exported only), so no existing contract is broken.
  if (!QUEUE_ENABLED) throw queueDisabledError();
  const score = sceneAngle.quality_score;
  if (score == null || score >= QUALITY_THRESHOLD) {
    return null;
  }

  const categories = (sceneAngle.artifact_flags || [])
    .map(f => f.category)
    .filter(Boolean);

  if (categories.length === 0) {
    return null;
  }

  console.log(`[RefinementQueue] Auto-refine triggered for ${sceneAngle.angle_name} (score: ${score})`);

  return addRefinementJob({
    angleId: sceneAngle.id,
    sceneSetId: sceneSet.id,
    artifactCategories: categories,
    pass: 1,
    attempt: sceneAngle.generation_attempt || 0,
  });
}

/**
 * Get refinement queue stats.
 */
async function getQueueStats() {
  if (!QUEUE_ENABLED) throw queueDisabledError();   // unavailable, not zeros
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    refinementQueue.getWaitingCount(),
    refinementQueue.getActiveCount(),
    refinementQueue.getCompletedCount(),
    refinementQueue.getFailedCount(),
    refinementQueue.getDelayedCount(),
  ]);
  return { waiting, active, completed, failed, delayed };
}

async function getRefinementJob(jobId) {
  if (!QUEUE_ENABLED) throw queueDisabledError();
  return refinementQueue.getJob(jobId);
}

async function closeQueue() {
  // Inert when disabled: nothing was opened, so no Redis call is made.
  if (!QUEUE_ENABLED) return;
  try {
    await refinementQueue.close();
    console.log('[RefinementQueue] Queue closed');
  } catch (err) {
    console.error('[RefinementQueue] Close error:', err.message);
  }
}

module.exports = {
  refinementQueue,
  isQueueEnabled,
  registerWorker,
  addRefinementJob,
  autoRefineIfNeeded,
  getQueueStats,
  getRefinementJob,
  closeQueue,
  MAX_REFINEMENT_PASSES,
  QUALITY_THRESHOLD,
};
