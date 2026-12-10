'use strict';

/**
 * The jobs that prepare a clip's voice for Voice Studio (Voice plan V2;
 * Evoni, 2026-10-30), kept in voice_footage_jobs so they survive restarts.
 *
 * The API only queues jobs (a new Lala upload, or Prepare Voice). The
 * footage-only worker (src/workers/voiceFootageWorker.js) claims and runs
 * them; nothing else does. Rules:
 *
 *   - Claiming is atomic and global: under one transaction-level advisory
 *     lock, a job is claimed only when no other job is running with a
 *     fresh heartbeat, so a second worker never runs one alongside (one
 *     extraction at a time).
 *   - A running job beats every HEARTBEAT_MS. One silent for STALE_MS
 *     (the worker stopped or the server restarted) is failed as
 *     "interrupted" when the next claim looks.
 *   - Transient failures (storage or network trouble, an interruption) are
 *     retried automatically as new attempts, after a wait, up to
 *     MAX_ATTEMPTS. Permanent ones (no sound, the original missing, not
 *     eligible, not enough disk) wait for Prepare Voice.
 *   - Idempotent: one live (queued, running or succeeded) job per key, so
 *     a clip is never prepared twice; Prepare Voice on a prepared clip
 *     returns its job.
 *
 * Nothing is deleted, and nothing here touches the clip, its original or
 * its cut-out.
 */

const os = require('os');

const KIND_EXTRACT = 'extract';
const HEARTBEAT_MS = 20 * 1000;
const STALE_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000]; // before attempt 2, attempt 3
const LOCK_KEY = 'voice_footage_jobs.claim';

// Lanes whose footage is prepared (Evoni, 2026-10-30: Lala first; others
// switched on one at a time after testing, by S3's character profiles).
// JustAWoman's lane is never prepared for Lala's workflow.
const ELIGIBLE_PERFORMERS = Object.freeze(['lala']);

/** Whether footage on this lane is prepared for Voice Studio (S3 replaces this with per-character settings). */
const footageExtractionEnabledFor = (performer) => ELIGIBLE_PERFORMERS.includes(String(performer || '').toLowerCase());

/** VOICE_FROM_FOOTAGE=on (with Voice Studio on): off by default. */
const enabled = () => String(process.env.VOICE_FROM_FOOTAGE || '').toLowerCase() === 'on'
  && String(process.env.VOICE_STUDIO || '').toLowerCase() === 'on';

const extractKey = (clip) => `extract:${clip.id}:${clip.s3_key_raw}`;

class FootageJobError extends Error {
  /** retryable: a transient failure the worker tries again; otherwise it waits for Prepare Voice. */
  constructor(code, message, { retryable = false } = {}) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

const rows = async (sequelize, sql, replacements, transaction) => (await sequelize.query(sql, { replacements, transaction }))[0] || [];
const one = async (...args) => (await rows(...args))[0] || null;

const JOB_COLUMNS = `id, episode_id, raw_clip_id, performer, kind, status, attempt, idempotency_key, input_ref, output_source_id,
  retryable, error_code, error_message, requested_by, trigger, run_after, started_at, heartbeat_at, finished_at, worker_id, created_at, updated_at`;

/** The live (queued, running or succeeded) job for a key, or null. */
const liveJob = (sequelize, kind, key, t) => one(sequelize,
  `SELECT ${JOB_COLUMNS} FROM voice_footage_jobs
    WHERE kind = :kind AND idempotency_key = :key AND status IN ('queued', 'running', 'succeeded') AND deleted_at IS NULL
    ORDER BY created_at DESC LIMIT 1`, { kind, key }, t);

/** The most recent job for a key (any status), or null. */
const lastJob = (sequelize, kind, key, t) => one(sequelize,
  `SELECT ${JOB_COLUMNS} FROM voice_footage_jobs
    WHERE kind = :kind AND idempotency_key = :key AND deleted_at IS NULL
    ORDER BY created_at DESC LIMIT 1`, { kind, key }, t);

const isUniqueViolation = (err) => err && (err.original?.code === '23505' || err.parent?.code === '23505' || err.name === 'SequelizeUniqueConstraintError');

/**
 * Queues extraction for a clip. Resolves { job, created }: the live job
 * when there is one (never a second), else a new queued row. attempt: the
 * attempt number (a retry passes the next one). Throws FootageJobError
 * NOT_ELIGIBLE for a lane that isn't prepared.
 */
async function enqueueExtract(sequelize, clip, { trigger = 'upload', requestedBy = null, attempt = 1, runAfter = null, transaction = null } = {}) {
  if (!footageExtractionEnabledFor(clip.performer)) {
    throw new FootageJobError('NOT_ELIGIBLE', "Voice is prepared only for Lala's footage for now.");
  }
  const key = extractKey(clip);
  const live = await liveJob(sequelize, KIND_EXTRACT, key, transaction);
  if (live) return { job: live, created: false };
  try {
    const job = await one(sequelize,
      `INSERT INTO voice_footage_jobs (episode_id, raw_clip_id, performer, kind, status, attempt, idempotency_key, input_ref, requested_by, trigger, run_after)
       VALUES (:episodeId, :clipId, :performer, :kind, 'queued', :attempt, :key, :input, :requestedBy, :trigger, COALESCE(:runAfter, NOW()))
       RETURNING ${JOB_COLUMNS}`,
      {
        episodeId: clip.episode_id, clipId: clip.id, performer: String(clip.performer).toLowerCase(), kind: KIND_EXTRACT,
        attempt, key, input: clip.s3_key_raw, requestedBy, trigger, runAfter,
      }, transaction);
    return { job, created: true };
  } catch (err) {
    // Another request queued it a moment ago: return that one.
    if (isUniqueViolation(err)) {
      const raced = await liveJob(sequelize, KIND_EXTRACT, key, transaction);
      if (raced) return { job: raced, created: false };
    }
    throw err;
  }
}

/**
 * After a new upload (both upload paths): queues extraction when the flag
 * is on and the lane is eligible. Never throws: an upload is never failed
 * by this (logged instead). Resolves the job or null.
 */
async function onClipUploaded(sequelize, clip, { userId = null } = {}) {
  if (!enabled() || !clip || !footageExtractionEnabledFor(clip.performer) || !clip.s3_key_raw) return null;
  try {
    const { job } = await enqueueExtract(sequelize, clip, { trigger: 'upload', requestedBy: userId });
    return job;
  } catch (err) {
    console.error(`[voiceFootage] could not queue voice preparation for clip ${clip.id} (the upload is kept):`, err.message);
    return null;
  }
}

/**
 * Prepare Voice (admin): queues extraction for an existing clip, such as
 * footage uploaded before this existed. A clip already prepared, or with
 * a job queued or running, returns that job. After a failure, a new
 * attempt is queued.
 */
async function prepare(sequelize, clip, { userId = null } = {}) {
  const key = extractKey(clip);
  const last = await lastJob(sequelize, KIND_EXTRACT, key);
  const attempt = last && last.status === 'failed' ? Math.min(last.attempt + 1, 20) : 1;
  return enqueueExtract(sequelize, clip, { trigger: last && last.status === 'failed' ? 'retry' : 'prepare', requestedBy: userId, attempt });
}

/**
 * Marks running jobs whose heartbeat is older than STALE_MS failed as
 * interrupted (transient), and queues their retry. Inside the claim's
 * transaction. Resolves the number recovered.
 */
async function recoverStale(sequelize, transaction, { staleMs = STALE_MS } = {}) {
  const stale = await rows(sequelize,
    `UPDATE voice_footage_jobs
        SET status = 'failed', retryable = TRUE, error_code = 'INTERRUPTED',
            error_message = 'Stopped before it finished (the worker or the server restarted).',
            finished_at = NOW(), updated_at = NOW()
      WHERE status = 'running' AND deleted_at IS NULL
        AND COALESCE(heartbeat_at, started_at, created_at) < NOW() - (:staleMs::text || ' milliseconds')::interval
      RETURNING ${JOB_COLUMNS}`, { staleMs }, transaction);
  for (const job of stale) {
    console.error(`[voiceFootage] job ${job.id} (clip ${job.raw_clip_id}, attempt ${job.attempt}) was interrupted`);
    // eslint-disable-next-line no-await-in-loop
    await queueRetry(sequelize, job, transaction);
  }
  return stale.length;
}

/** Queues the next attempt of a failed transient job, when attempts remain. Resolves the new job or null. */
async function queueRetry(sequelize, failed, transaction) {
  if (failed.attempt >= MAX_ATTEMPTS) {
    console.error(`[voiceFootage] job ${failed.id} failed ${failed.attempt} times; waiting for Prepare Voice`);
    return null;
  }
  const delay = RETRY_DELAYS_MS[Math.min(failed.attempt - 1, RETRY_DELAYS_MS.length - 1)];
  try {
    return await one(sequelize,
      `INSERT INTO voice_footage_jobs (episode_id, raw_clip_id, performer, kind, status, attempt, idempotency_key, input_ref, requested_by, trigger, run_after)
       VALUES (:episodeId, :clipId, :performer, :kind, 'queued', :attempt, :key, :input, :requestedBy, 'retry', NOW() + (:delay::text || ' milliseconds')::interval)
       RETURNING ${JOB_COLUMNS}`,
      {
        episodeId: failed.episode_id, clipId: failed.raw_clip_id, performer: failed.performer, kind: failed.kind,
        attempt: failed.attempt + 1, key: failed.idempotency_key, input: failed.input_ref, requestedBy: failed.requested_by, delay,
      }, transaction);
  } catch (err) {
    if (isUniqueViolation(err)) return null; // a live job for the key already exists
    throw err;
  }
}

/**
 * Claims the next due job, atomically, for workerId. Resolves the job
 * (now running) or null when none is due, or when another job is still
 * running with a fresh heartbeat (one at a time across every worker).
 */
async function claimNext(sequelize, workerId, { staleMs = STALE_MS } = {}) {
  return sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: LOCK_KEY }, transaction });
    await recoverStale(sequelize, transaction, { staleMs });
    const busy = await one(sequelize,
      `SELECT id FROM voice_footage_jobs WHERE status = 'running' AND deleted_at IS NULL LIMIT 1`, {}, transaction);
    if (busy) return null;
    return one(sequelize,
      `UPDATE voice_footage_jobs
          SET status = 'running', started_at = NOW(), heartbeat_at = NOW(), worker_id = :workerId, updated_at = NOW()
        WHERE id = (
          SELECT id FROM voice_footage_jobs
           WHERE status = 'queued' AND run_after <= NOW() AND deleted_at IS NULL
           ORDER BY run_after, created_at
           LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING ${JOB_COLUMNS}`, { workerId }, transaction);
  });
}

/** Keeps a running job's heartbeat fresh. Resolves false when the job is no longer this worker's. */
async function heartbeat(sequelize, jobId, workerId) {
  const row = await one(sequelize,
    `UPDATE voice_footage_jobs SET heartbeat_at = NOW(), updated_at = NOW()
      WHERE id = :jobId AND status = 'running' AND worker_id = :workerId RETURNING id`, { jobId, workerId });
  return Boolean(row);
}

/** Marks the job succeeded with its source. Only a running job of this worker. */
async function succeed(sequelize, jobId, workerId, sourceId) {
  return one(sequelize,
    `UPDATE voice_footage_jobs
        SET status = 'succeeded', output_source_id = :sourceId, retryable = NULL, error_code = NULL, error_message = NULL,
            finished_at = NOW(), updated_at = NOW()
      WHERE id = :jobId AND status = 'running' AND worker_id = :workerId RETURNING ${JOB_COLUMNS}`, { jobId, workerId, sourceId });
}

/**
 * Marks the job failed with a plain message; a retryable failure queues
 * the next attempt (in the same transaction). Resolves { job, retry }.
 */
async function fail(sequelize, jobId, workerId, err) {
  const retryable = Boolean(err && err.retryable);
  const code = String(err?.code || 'FAILED').slice(0, 60);
  const message = String(err?.message || 'Preparing the voice failed.').slice(0, 1000);
  return sequelize.transaction(async (transaction) => {
    const job = await one(sequelize,
      `UPDATE voice_footage_jobs
          SET status = 'failed', retryable = :retryable, error_code = :code, error_message = :message,
              finished_at = NOW(), updated_at = NOW()
        WHERE id = :jobId AND status = 'running' AND worker_id = :workerId RETURNING ${JOB_COLUMNS}`,
      { jobId, workerId, retryable, code, message }, transaction);
    const retry = job && retryable ? await queueRetry(sequelize, job, transaction) : null;
    return { job, retry };
  });
}

/** A whole number, or null for anything else (an absent or malformed column value). */
const intOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};

/**
 * Whether a succeeded job's output source really is this clip's extracted
 * audio, judged from the joined source row alone (Evoni, 2026-12-09).
 * Fail-closed: the source id is offered ONLY when every part holds, so a row
 * that is inconsistent — for any reason, including rows written before
 * createExtractedSource stopped reusing a same-file upload — is reported as
 * 'unverified' and is never passed off as extracted audio.
 *
 *   1. the source is of kind 'extracted';
 *   2. its source_raw_clip_id IS this job's clip;
 *   3. it belongs to this job's episode;
 *   4. it is live (not soft-deleted, and the row is actually there);
 *   5. its range is present and ordered (0 <= in < out).
 *
 * Resolves { source_id, source_kind, provenance, source_duration_ms }:
 * provenance is 'extracted' (usable), 'unverified' (there, not usable) or
 * null (the job has produced nothing yet). source_kind is reported whatever
 * the verdict, so the page can say what the source actually is.
 */
function sourceProvenance(job) {
  if (job.status !== 'succeeded' || !job.output_source_id) {
    return { source_id: null, source_kind: null, provenance: null, source_duration_ms: null };
  }
  const kind = job.src_kind || null;
  const inMs = intOrNull(job.src_in_ms);
  const outMs = intOrNull(job.src_out_ms);
  const verified = kind === 'extracted'
    && job.src_raw_clip_id != null && String(job.src_raw_clip_id) === String(job.raw_clip_id)
    && job.src_episode_id != null && String(job.src_episode_id) === String(job.episode_id)
    && job.src_deleted_at == null
    && inMs != null && outMs != null && inMs >= 0 && inMs < outMs;
  if (!verified) return { source_id: null, source_kind: kind, provenance: 'unverified', source_duration_ms: null };
  return {
    source_id: job.output_source_id,
    source_kind: kind,
    provenance: 'extracted',
    source_duration_ms: intOrNull(job.src_duration_ms),
  };
}

/**
 * The Files page's voice line for each clip of the episode (admin): the
 * latest job per clip as { [clipId]: { status, attempt, error, retrying,
 * finished_at } }.
 *
 * It also carries what a take needs (Evoni, 2026-12-09), so Voice Studio can
 * make a take from a clip's prepared audio without a second endpoint:
 * source_id / source_kind / provenance (sourceProvenance, fail-closed) and
 * the clip's own beat markers, passed through exactly as they are stored —
 * nothing here estimates or interpolates a time. Still one episode: the job
 * rows are filtered by episode_id, and a source is only offered when it
 * belongs to that same episode.
 *
 * beat_marks and end_beat_number are read the way rawClipsService reads them
 * (through to_jsonb, so a database where 20261023235900 / 20261028120000 have
 * not run answers "not supported" instead of failing).
 *
 * What marks_supported does and does not establish (Evoni, 2026-12-09).
 * to_jsonb(row) carries a key for every column the row has, so a column that
 * EXISTS but is NULL is JSON null — present, and distinguishable from a
 * column that is not there, whose key is absent and whose `->` is SQL NULL.
 * That is the whole of what the probe reads. It is NOT a column check: this
 * query LEFT JOINs the clip, and when no clip row matches, to_jsonb(c) is
 * itself SQL NULL, so the probe answers exactly as it would for a missing
 * column while saying nothing about the schema. has_clip separates the two,
 * and marks_supported is therefore THREE-valued:
 *
 *   true   the column is there for this clip (markers may still be null);
 *   false  the clip is there and the column is not (migration not run);
 *   null   no clip row joined, so the column was never examined.
 *
 * Nothing here queries information_schema, so a false is evidence from this
 * clip's own row, not a verified statement about the table.
 *
 * The source's own row is NOT joined here. Design R5.5 B1-12 keeps the Voice
 * Studio table names inside voiceStudioService, and this service is allowed
 * the source as a foreign key only (tests/unit/guards/voiceStudioGuard.test.js
 * holds that line, and caught the join that used to be in this query). So the
 * lineage is asked of the owning service, by the ids the job rows already
 * hold, and merged onto the rows under the same src_* names sourceProvenance
 * reads. studio is injectable for tests.
 */
async function statusForEpisode(sequelize, episodeId, { studio = require('./voiceStudioService') } = {}) {
  const latest = await rows(sequelize,
    `SELECT DISTINCT ON (j.raw_clip_id) j.*,
        c.beat_number AS clip_beat_number, c.label AS clip_label,
        c.id IS NOT NULL AS has_clip,
        to_jsonb(c) -> 'beat_marks' AS beat_marks,
        (to_jsonb(c) -> 'beat_marks') IS NOT NULL AS has_beat_marks,
        to_jsonb(c) -> 'end_beat_number' AS end_beat_number,
        (to_jsonb(c) -> 'end_beat_number') IS NOT NULL AS has_end_beat
      FROM voice_footage_jobs j
      LEFT JOIN episode_raw_clips c ON c.id = j.raw_clip_id
      WHERE j.episode_id = :episodeId AND j.kind = :kind AND j.deleted_at IS NULL
      ORDER BY j.raw_clip_id, j.created_at DESC`, { episodeId, kind: KIND_EXTRACT });
  const lineage = await studio.sourceLineage(sequelize, latest.map((j) => j.output_source_id));
  const out = {};
  for (const row of latest) {
    const src = row.output_source_id ? lineage.get(String(row.output_source_id)) : null;
    // An id with no row is "not there at all", which sourceProvenance already
    // refuses: src_kind stays null and the range is absent, so it cannot verify.
    const j = {
      ...row,
      src_kind: src ? src.source_kind : null,
      src_raw_clip_id: src ? src.source_raw_clip_id : null,
      src_episode_id: src ? src.episode_id : null,
      src_in_ms: src ? src.source_in_ms : null,
      src_out_ms: src ? src.source_out_ms : null,
      src_duration_ms: src ? src.duration_ms : null,
      src_deleted_at: src ? src.deleted_at : null,
    };
    const marks = j.has_beat_marks && Array.isArray(j.beat_marks) ? j.beat_marks : null;
    out[j.raw_clip_id] = {
      status: j.status,
      attempt: j.attempt,
      error: j.status === 'failed' ? j.error_message : null,
      waiting_for_retry: j.status === 'queued' && j.trigger === 'retry',
      needs_action: j.status === 'failed',
      updated_at: j.updated_at,
      ...sourceProvenance(j),
      clip_label: j.clip_label || null,
      beat_number: intOrNull(j.clip_beat_number),
      end_beat_number: j.has_end_beat ? intOrNull(j.end_beat_number) : null,
      beat_marks: marks,
      // Three-valued on purpose: null is "not examined" (no clip row joined),
      // never a claim that the column is missing.
      marks_supported: j.has_clip ? Boolean(j.has_beat_marks) : null,
    };
  }
  return out;
}

/** A name for this worker process in job rows (host and pid). */
const workerName = () => `${os.hostname()}:${process.pid}`.slice(0, 120);

/** A take's jobs that are waiting or running now (Evoni, 2026-11-12), for the take's removal to ask. */
async function activeJobsForClip(sequelize, clipId, transaction = null) {
  return rows(sequelize, `SELECT id, kind, status FROM voice_footage_jobs
    WHERE raw_clip_id = :clipId AND status IN ('queued', 'running') AND deleted_at IS NULL ORDER BY created_at, id`, { clipId }, transaction);
}

module.exports = {
  activeJobsForClip,
  KIND_EXTRACT, HEARTBEAT_MS, STALE_MS, MAX_ATTEMPTS, RETRY_DELAYS_MS, ELIGIBLE_PERFORMERS,
  FootageJobError, enabled, footageExtractionEnabledFor, extractKey,
  enqueueExtract, onClipUploaded, prepare, claimNext, recoverStale, heartbeat, succeed, fail, statusForEpisode, workerName,
  // Exported for the unit tests: the database's own constraints make several
  // inconsistent source rows impossible to insert, so the fail-closed rule is
  // proven against this function directly rather than against a fixture.
  sourceProvenance,
};
