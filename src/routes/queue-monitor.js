/**
 * Queue Monitor Route
 * Bull Board dashboard for monitoring export job queues
 * Available at /admin/queues in development
 */

const express = require('express');
const router = express.Router();
const { createBullBoard } = require('@bull-board/api');
const { BullAdapter } = require('@bull-board/api/bullAdapter');
const { ExpressAdapter } = require('@bull-board/express');
const { videoQueue, isQueueEnabled } = require('../queues/videoQueue');

// ============================================================================
// Bull Board Dashboard
// ============================================================================

// Bull Board wraps a live Bull queue, so it is built only when the queue was
// constructed. With VIDEO_QUEUE_ENABLED=false this module still loads and still
// mounts, but the dashboard is replaced by an explicit unavailable answer: the
// monitor reports availability rather than an empty dashboard.
if (isQueueEnabled()) {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath('/admin/queues');

  createBullBoard({
    queues: [new BullAdapter(videoQueue)],
    serverAdapter,
  });

  // Mount Bull Board UI
  router.use('/', serverAdapter.getRouter());
} else {
  router.use('/', (req, res, next) => {
    if (req.path.startsWith('/stats') || req.path.startsWith('/recent')) return next();
    return res.status(503).json({
      available: false,
      code: 'QUEUE_DISABLED',
      error: 'Queue dashboard unavailable',
      message: 'The video export queue is switched off on the server (VIDEO_QUEUE_ENABLED is false), so there is no queue to display.',
    });
  });
}

// Both JSON endpoints answer with availability, never with fabricated zero
// counts or an empty job list.
function monitorUnavailable(res) {
  if (isQueueEnabled()) return false;
  res.status(503).json({
    available: false,
    code: 'QUEUE_DISABLED',
    error: 'Queue monitoring unavailable',
    message: 'The video export queue is switched off on the server (VIDEO_QUEUE_ENABLED is false), so no queue state exists to report.',
  });
  return true;
}

// ============================================================================
// Queue Stats API (JSON endpoint)
// ============================================================================

router.get('/stats', async (req, res) => {
  if (monitorUnavailable(res)) return undefined;
  try {
    const [waiting, active, completed, failed, delayed, paused] = await Promise.all([
      videoQueue.getWaitingCount(),
      videoQueue.getActiveCount(),
      videoQueue.getCompletedCount(),
      videoQueue.getFailedCount(),
      videoQueue.getDelayedCount(),
      videoQueue.getPausedCount(),
    ]);

    res.json({
      queue: 'video-export',
      counts: { waiting, active, completed, failed, delayed, paused },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('❌ Error fetching queue stats:', error);
    res.status(500).json({ error: 'Failed to fetch queue stats' });
  }
});

// ============================================================================
// Recent Jobs API
// ============================================================================

router.get('/recent', async (req, res) => {
  if (monitorUnavailable(res)) return undefined;
  try {
    const limit = parseInt(req.query.limit, 10) || 20;

    const [active, completed, failed, waiting] = await Promise.all([
      videoQueue.getActive(0, limit),
      videoQueue.getCompleted(0, limit),
      videoQueue.getFailed(0, limit),
      videoQueue.getWaiting(0, limit),
    ]);

    const formatJob = (job) => ({
      id: job.id,
      name: job.name,
      data: job.data,
      progress: job.progress(),
      attemptsMade: job.attemptsMade,
      timestamp: job.timestamp,
      processedOn: job.processedOn,
      finishedOn: job.finishedOn,
      failedReason: job.failedReason,
    });

    res.json({
      active: active.map(formatJob),
      completed: completed.map(formatJob),
      failed: failed.map(formatJob),
      waiting: waiting.map(formatJob),
    });
  } catch (error) {
    console.error('❌ Error fetching recent jobs:', error);
    res.status(500).json({ error: 'Failed to fetch recent jobs' });
  }
});

module.exports = router;
