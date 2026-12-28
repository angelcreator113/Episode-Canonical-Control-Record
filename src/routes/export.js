/**
 * Export API Routes
 * Handles video export job creation, status tracking, listing, and cancellation
 */

const express = require('express');
const router = express.Router();
// One safe Content-Disposition value for the file handler below: the export
// file name is whatever the job recorded, which no code in this repository
// produces (D8-2V, Evoni, 2026-12-24).
const { contentDisposition } = require('../utils/contentDisposition');

// Which stage of starting an export was running when it failed. Fixed labels,
// nothing taken from the exception: D8-2V §10 keeps the operation and the
// failure category and drops the exception's own words, so a stage label is
// safe even when the exception carries a bucket, a key, a SQL statement, a bind
// parameter or a row. A label not on this list is reported as 'unknown', so a
// future stage name cannot leak through by being passed here.
const EXPORT_START_STAGES = Object.freeze([
  'validate', 'episode-read', 'beat-scene-sync', 'scenes-read',
  'omitted-beats-read', 'timeline-read', 'queue-submit',
]);
/** The stage as a fixed label, or 'unknown'. Never the exception's text. */
function exportStartStage(stage) {
  return EXPORT_START_STAGES.includes(stage) ? stage : 'unknown';
}

/**
 * A JSON answer on a path where the file headers may already be set.
 * Content-Disposition is removed (it names a file this body is not) and the
 * media type is stated as JSON, because res.json() does not replace a type
 * that was set explicitly. res.json() does set Content-Length itself
 * (express/lib/response.js:187), so the length is not touched here.
 * no-store, the status and the body's field names are left as they were.
 */
const jsonAfterFileHeaders = (res, status, body) => {
  res.removeHeader('Content-Disposition');
  res.type('application/json');
  return res.status(status).json(body);
};
const { requireAuth, authorize } = require('../middleware/auth');
const { noStoreProtected } = require('../middleware/noStoreProtected');
const { addExportJob, getExportJob, getQueueStats, cancelExportJob, videoQueue, isQueueEnabled } = require('../queues/videoQueue');

// ── Export queue availability ────────────────────────────────────────────────
// Reuses the 503 contract this file already returns when Redis is down, so the
// frontend needs no new case. Called after authMiddleware and after the
// existing validation, and always before any state change, so a refusal never
// creates a record, charges anything, or reports a job as queued.
function exportQueueUnavailable(res) {
  if (isQueueEnabled()) return false;
  console.warn('[Export] refused: VIDEO_QUEUE_ENABLED is false');
  // ExportPanel.jsx:45 and :72 display `err.response?.data?.error`, not
  // `.message`, so the actionable sentence goes in `error` as well: the existing
  // frontend then shows why nothing was queued, with no frontend change. The
  // Redis-down 503 further down this file keeps its own wording.
  res.status(503).json({
    success: false,
    error: 'Video export is switched off on the server (VIDEO_QUEUE_ENABLED is false), so nothing was queued.',
    message: 'The video export queue is switched off on the server (VIDEO_QUEUE_ENABLED is false), so nothing was queued.',
    code: 'QUEUE_DISABLED',
    available: false,
  });
  return true;
}
const _db = require('../config/database');
const { sequelize } = require('../models');
const s3Service = require('../services/S3Service');
// ONE storage authorization decision, consumed identically by the download and
// file handlers below (D8-7F). It is pure: no client, no I/O, and `env` is
// injected per call, so requiring it here initializes nothing.
const {
  REFUSALS: STORAGE_REFUSALS,
  EPISODE_UUID,
  authorizeExportObject,
} = require('../services/exportStorageAuthorization');
const AWS = require('aws-sdk');

// Admin only, in every environment (SEC-6, Evoni's admin-only ruling
// 2026-10-29). It was optionalAuth whenever NODE_ENV was not 'production',
// so a box started without NODE_ENV took export jobs from anyone.
const authMiddleware = [requireAuth, authorize(['ADMIN'])];

// ============================================================================
// Response boundary for the export status and list endpoints
// ============================================================================
// The vocabularies below are the SAME literals this router already used inside
// its handlers, hoisted so the response boundary can reuse them instead of
// declaring a second settings registry. Keys and fallbacks are unchanged.

const PLATFORM_RESOLUTIONS = {
  youtube:   { width: 1920, height: 1080 },
  instagram: { width: 1080, height: 1920 },
  tiktok:    { width: 1080, height: 1920 },
  twitter:   { width: 1200, height: 675 },
  square:    { width: 1080, height: 1080 },
  cinema:    { width: 2560, height: 1440 },
};

const QUALITY_RESOLUTIONS = {
  '4k':    { width: 3840, height: 2160 },
  '1080p': { width: 1920, height: 1080 },
  '720p':  { width: 1280, height: 720 },
  '480p':  { width: 854,  height: 480 },
};

const EXPORT_MIME_TYPES = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

// One fixed sentence in place of the driver's, the provider's or the renderer's
// own words. It deliberately does NOT say the export has finally failed: Bull
// moves a retryable attempt to `delayed` rather than `failed` (bull/lib/job.js
// :298, :313-319), so a caller may still see this job recover.
const EXPORT_FAILURE_MESSAGE = 'The export encountered a processing error.';

// `platform`, `quality` and `format` are whatever the request body carried
// (export.js:54, :207 store them without validation), so a name is echoed only
// when the router's own vocabulary owns it. hasOwnProperty, because a stored
// value can name an inherited property such as `constructor` or `toString`.
const ownedBy = (vocabulary, value) =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(vocabulary, value)
    ? value
    : null;

// Every resolution this export system can store is produced at one place: the
// `${width}x${height}` built from these two maps when a job is created, with
// the platform default used when the quality preset does not name one. The set
// is therefore DERIVED from the maps above rather than written out again, so it
// cannot drift from them and adds no second resolution registry. A value that
// is not in it -- a historical dimension, an unsupported one that happens to
// look like WxH, or anything else -- is reported as null rather than replaced
// by a valid resolution that would misrepresent the job.
const SUPPORTED_RESOLUTIONS = new Set(
  [...Object.values(PLATFORM_RESOLUTIONS), ...Object.values(QUALITY_RESOLUTIONS)]
    .map(({ width, height }) => `${width}x${height}`),
);

const safeResolution = (value) =>
  typeof value === 'string' && SUPPORTED_RESOLUTIONS.has(value) ? value : null;

// Bull's own state vocabulary, read from the installed implementation
// (bull/lib/job.js, Job.prototype.getState). `stuck` is Bull's OWN answer when
// no state matched, so it is also the answer used for a value outside the set:
// it claims neither completion nor terminal failure.
const BULL_STATES = new Set(['completed', 'failed', 'delayed', 'active', 'waiting', 'paused', 'stuck']);

const safeState = (value) => (typeof value === 'string' && BULL_STATES.has(value) ? value : 'stuck');

// Bull generates an export job id by incrementing a Redis counter and nothing
// in this router or queue passes a custom one, so a normal id is a decimal
// string. This is a SHAPE boundary rather than a canonicality claim: it keeps
// the established response semantics for a historical or custom id instead of
// reporting an identifier the job really has as null, while refusing arbitrary
// text, a storage reference, a path or a control character. It is the same
// character class this router already applies to an identifier before putting
// one in a header (see the file handler below).
const safeJobIdentifier = (value) =>
  typeof value === 'string' || typeof value === 'number'
    ? (/^[A-Za-z0-9_-]{1,64}$/.test(String(value)) ? String(value) : null)
    : null;

// An episode identifier is narrower, and canonically so: a job exists only once
// `SELECT ... FROM episodes WHERE id = $1` matched a row, and that column is a
// UUID (src/models/Episode.js:17-22 and
// src/migrations/20240101000001-create-episodes.js:6-11; no later migration
// alters it -- the only changeColumn calls on that table touch show_name,
// season_number and the legacy dates). So every episode identifier a stored job
// can carry is a canonical hyphenated UUID, not a decimal.
//
// The earlier comment here asserted an integer primary key and the test was
// /^[0-9]{1,19}$/. That premise was wrong, so this field was reported as null
// for every real job; the suite did not catch it because its fixtures used
// decimal strings. Omission fails safe, so nothing was disclosed by it.
//
// ANY UUID version is accepted: DataTypes.UUID is a PostgreSQL `uuid` column,
// which accepts any version, and UUIDV4 is the generation default rather than a
// column constraint -- so a v1 or nil identifier, or one written by an earlier
// producer, is still a legitimate stored value. The form is the repository's
// own established UUID test, used verbatim in wardrobeController,
// sceneStudioController, eventTermsService and others, so this adds no second
// identifier contract. The `uuid` package's own validate() is NOT used, and
// the reason is narrower than an earlier draft of this comment stated: its
// regex (node_modules/uuid/dist/regex.js, uuid 9.0.1) is
//   /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}
//     |00000000-0000-0000-0000-000000000000)$/i
// so it DOES accept a version 1 identifier and, through the explicit
// alternation, the nil identifier. What it refuses is a version nibble of 6, 7
// or 8 and any variant nibble outside [89ab] -- constraints the PostgreSQL
// `uuid` column does not impose, since the column stores any 128-bit value. A
// job written by an earlier or future producer could therefore carry a
// legitimate stored identifier the package would reject.
//
// This pattern matches the application's hyphenated representation only. It is
// NOT every textual spelling PostgreSQL accepts on input (braces and
// hyphen-free forms among them): the column canonicalizes on output, and this
// helper reports a stored job value, so the application representation is the
// contract here. It does not redefine database input validation.
//
// The value is returned EXACTLY as stored, with no trimming and no re-casing.
// The worker builds `exports/${episodeId}/${timestamp}.mp4` from this same raw
// string (src/workers/videoRenderer.js:591), so a normalized report would name
// a different storage namespace than the object actually stored. This helper
// projects a response field and nothing else: its one consumer is the list row
// below. It is not an authorization decision, and no storage, namespace or
// bucket boundary reads it.
// The pattern itself now lives in exportStorageAuthorization.js, so the one
// representation serves both this response projection and the authorization
// decision without a second copy. The two responsibilities stay apart: this
// helper returns a presentation-safe null, which authorization must never read
// as permission -- the decision refuses explicitly instead.
const safeEpisodeIdentifier = (value) =>
  typeof value === 'string' && EPISODE_UUID.test(value) ? value : null;

// Legitimate zero is preserved; a non-finite, out-of-range or non-numeric
// progress falls back to 0, which is the fallback both handlers already used.
const safeProgress = (value) => {
  const n = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 0;
};

// Bull increments attemptsMade (bull/lib/job.js:586); zero is legitimate, and a
// fractional or unsafe integer is not an attempt count at all.
const safeAttempts = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

// A non-negative safe integer count, for the five queue statistics.
const safeCount = safeAttempts;

// new Date(NaN).toISOString() THROWS, and so does a Date built from a FINITE
// number beyond the ECMAScript time-value limit of +-8.64e15, which becomes an
// invalid Date. A finite positive check alone therefore still lets a malformed
// stored value turn an otherwise valid response into a 500, so the limit itself
// is applied here. An invalid value is reported as null -- the established
// representation for a missing timestamp -- never as the current time.
const MAX_TIME_VALUE = 8.64e15;

const safeTimestamp = (value) =>
  Number.isFinite(value) && value > 0 && value <= MAX_TIME_VALUE
    ? new Date(value).toISOString()
    : null;

// The five counts, selected by name, so no future property of the queue
// statistics object can reach the response. No additional queue request is
// made: this reads the object the existing single getQueueStats() call returned.
const exportQueueStats = (stats) => ({
  waiting: safeCount(stats?.waiting),
  active: safeCount(stats?.active),
  completed: safeCount(stats?.completed),
  failed: safeCount(stats?.failed),
  delayed: safeCount(stats?.delayed),
});

// The settings envelope, selected field by field from job.data.
const exportSettings = (data) => ({
  platform: ownedBy(PLATFORM_RESOLUTIONS, data?.platform),
  quality: ownedBy(QUALITY_RESOLUTIONS, data?.quality),
  format: ownedBy(EXPORT_MIME_TYPES, data?.format),
  resolution: safeResolution(data?.resolution),
});

// The one namespace this service's own export objects are written to:
// src/workers/videoRenderer.js builds `exports/${episodeId}/${timestamp}.mp4`
// and uploadToS3 is the only producer of an export's stored reference.
/**
 * One refusal -> HTTP answer mapping for both retrieval handlers.
 *
 * A reference that is missing, unusable, conflicting, for another bucket, for
 * another episode or ambiguous is, to the caller, a completed export with
 * nothing deliverable behind it: the existing 404 contract. Its message is
 * NEUTRAL -- it no longer tells anyone to render the episode again, because
 * rendering again cannot repair any of these, and for a configuration fault it
 * would be actively wrong advice.
 *
 * Missing or invalid export storage configuration is a SERVER fault, not a bad
 * reference, so it answers 503 with fixed temporary-unavailability text.
 *
 * Nothing here carries a refusal code, a reference, a bucket, a key, a
 * credential or an exception message to the client.
 */
const STORAGE_REFUSAL_RESPONSES = Object.freeze({
  [STORAGE_REFUSALS.CONFIG_MISSING]: { status: 503, body: { error: 'Export storage unavailable', message: 'Downloads are temporarily unavailable. Please try again later.' } },
  [STORAGE_REFUSALS.CONFIG_INVALID]: { status: 503, body: { error: 'Export storage unavailable', message: 'Downloads are temporarily unavailable. Please try again later.' } },
});
const STORAGE_REFUSAL_DEFAULT = Object.freeze({
  status: 404,
  body: { error: 'Download not available', message: 'This export has no download available.' },
});
const storageRefusalResponse = (code) => STORAGE_REFUSAL_RESPONSES[code] || STORAGE_REFUSAL_DEFAULT;
// Fixed text per code, never a value. One sentence each so the log distinguishes
// them without writing down what was refused.
const STORAGE_REFUSAL_LOGS = Object.freeze({
  [STORAGE_REFUSALS.REFERENCE_MISSING]: 'A completed export recorded no storage reference.',
  [STORAGE_REFUSALS.REFERENCE_INVALID]: 'A completed export recorded an unusable storage reference value.',
  [STORAGE_REFUSALS.REFERENCE_CONFLICT]: 'A completed export recorded storage references that disagree.',
  [STORAGE_REFUSALS.REFERENCE_UNSUPPORTED]: 'A stored export reference was not one this service recognises.',
  [STORAGE_REFUSALS.CONFIG_MISSING]: 'No export storage bucket is configured on this server.',
  [STORAGE_REFUSALS.CONFIG_INVALID]: 'The configured export storage bucket is not a usable bucket name.',
  [STORAGE_REFUSALS.BUCKET_UNAPPROVED]: 'A stored export reference named a bucket this service does not serve.',
  [STORAGE_REFUSALS.EPISODE_UNESTABLISHED]: 'A completed export carried no usable episode identifier.',
  [STORAGE_REFUSALS.EPISODE_DISAGREEMENT]: 'A completed export carried episode identifiers that disagree.',
  [STORAGE_REFUSALS.NAMESPACE_MISMATCH]: 'A stored export reference was outside its own episode namespace.',
  [STORAGE_REFUSALS.KEY_AMBIGUOUS]: 'A stored export reference had an object name this service cannot resolve unambiguously.',

  // D8-12B -- the version 1 binding refusals. The shared service has returned
  // these since D8-9A; until now they reached this map unmapped and logged
  // `undefined`, which named no rule at all.
  [STORAGE_REFUSALS.REFERENCE_AMBIGUOUS]: 'A stored export reference could not be read unambiguously.',
  [STORAGE_REFUSALS.BINDING_VERSION_INVALID]: 'A completed export recorded an unusable binding version.',
  [STORAGE_REFUSALS.BINDING_VERSION_UNSUPPORTED]: 'A completed export recorded a binding version this service does not serve.',
  [STORAGE_REFUSALS.BINDING_INCOMPLETE]: 'A completed export recorded an incomplete storage binding.',
  [STORAGE_REFUSALS.INSTANCE_INVALID]: 'A completed export recorded an unusable export instance.',
  [STORAGE_REFUSALS.UPLOAD_INVALID]: 'A stored export reference carried an unusable upload identifier.',
  [STORAGE_REFUSALS.OBJECT_SHAPE_INVALID]: 'A stored export reference had an object name of the wrong shape.',
  [STORAGE_REFUSALS.COMPLETION_KEY_MISSING]: 'A completed export recorded no completion key for its binding.',
  [STORAGE_REFUSALS.COMPLETION_KEY_MISMATCH]: 'A completed export recorded a completion key that disagrees with its reference.',
  [STORAGE_REFUSALS.COMPLETION_URL_MISSING]: 'A completed export recorded no download reference for its binding.',
});
// Selection only: it decides which fixed sentence is logged and nothing else. An
// own-property check, because the map above inherits Object.prototype and a
// plain lookup would answer a name like `constructor` with a function; a type
// check, because a non-string would otherwise be coerced into a key. The
// unexpected value is never returned, interpolated or logged.
const STORAGE_REFUSAL_LOG_DEFAULT =
  'An export was refused by a storage rule this build does not describe.';
const storageRefusalLog = (code) =>
  typeof code === 'string' && Object.prototype.hasOwnProperty.call(STORAGE_REFUSAL_LOGS, code)
    ? STORAGE_REFUSAL_LOGS[code]
    : STORAGE_REFUSAL_LOG_DEFAULT;

// ============================================================================
// POST /api/v1/episodes/:episodeId/export  — Start a new export job
// ============================================================================
router.post('/episodes/:episodeId/export', authMiddleware, async (req, res) => {
  let stage = 'validate';
  try {
    // See EXPORT_START_STAGES: a fixed label, for the failure log only.
    stage = 'validate';
    const { episodeId } = req.params;
    const { platform, quality, format, compositionId } = req.body;
    const userId = req.user?.id || 'anonymous';

    // Validate required fields
    if (!platform || !quality || !format) {
      return res.status(400).json({
        error: 'Missing required fields',
        message: 'platform, quality, and format are required',
      });
    }

    // The same two maps, now declared once at module scope.
    const platformResolutions = PLATFORM_RESOLUTIONS;
    const qualityResolutions = QUALITY_RESOLUTIONS;

    const platformRes = platformResolutions[platform] || platformResolutions.youtube;
    const qualityRes = qualityResolutions[quality];
    const resolution = qualityRes
      ? `${qualityRes.width}x${qualityRes.height}`
      : `${platformRes.width}x${platformRes.height}`;

    // Fetch episode to verify it exists
    stage = 'episode-read';
    const [episodeRows] = await sequelize.query(
      'SELECT id, title, episode_number, show_id FROM episodes WHERE id = $1',
      { bind: [episodeId] }
    );

    if (!episodeRows || episodeRows.length === 0) {
      return res.status(404).json({ error: 'Episode not found' });
    }

    // Availability is checked after authorization and validation, and before any
    // further work: no timeline read, no job record, no enqueue when disabled.
    if (exportQueueUnavailable(res)) {
      return undefined;
    }

    const episode = episodeRows[0];

    // L12a (§8(hh)): the beats' scenes are brought up to date first.
    const { syncBeatScenesQuietly } = require('../services/beatScenesService');
    stage = 'beat-scene-sync';
    const sync = await syncBeatScenesQuietly(sequelize, episodeId, 'export');

    // Fetch scenes for this episode
    stage = 'scenes-read';
    const [scenes] = await sequelize.query(
      `SELECT id, title, scene_number, duration_seconds, background_url,
              characters, ui_elements
       FROM scenes
       WHERE episode_id = $1 AND deleted_at IS NULL
       ORDER BY scene_number ASC`,
      { bind: [episodeId] }
    );

    if (scenes.length === 0) {
      return res.status(400).json({
        error: 'No scenes found',
        message: 'Episode must have at least one scene to export',
      });
    }

    // S1-A gap 1 (Evoni, 2026-11-25): a synchronisation that lost a race
    // wrote nothing, and it lost it because another writer was changing this
    // episode's scenes at that moment — so the list this export would freeze
    // is not verified, and the check below would read it mid-change. The
    // answer is the repo's own retryable refusal (409 with code RETRY, as
    // utils/episodeLocks.RetryableConflictError carries): nothing was
    // changed, ask again. A material failure is not a refusal of its own:
    // the authoritative checks decide, exactly as they did before, so a
    // warning alone never fails an export. `sync` can also be undefined
    // (a caller's test double), which is not a failure either.
    if (sync?.outcome === 'failed' && sync.retryable === true) {
      // Fixed text (D8-2V §10): the operation and the failure category, with no
      // episode id. The answer below already carries the context the caller
      // needs, and a log line outlives the request.
      console.error('[Export] An export was refused: the scene sync lost a race, so the scene list is unverified.');
      return res.status(409).json({
        success: false,
        error: 'This episode cannot be exported yet',
        message: "Someone else was changing this episode's scenes at the same moment, so the scene list could not be verified. "
          + 'Nothing was changed: try the export again.',
        code: 'RETRY',
        retryable: true,
        scene_sync: { outcome: sync.outcome, retryable: true, warnings: sync.warnings },
      });
    }

    // S1-A, Decision 3 (Evoni, 2026-11-25): the non-empty check above is no
    // longer the only integrity decision. A beat of the CURRENT plan with a
    // live Scene Set, no live scene and no previously removed scene of its
    // own is content the intended export is short of, so the export is
    // refused rather than shipped truncated. Everything else is allowed:
    // safely held scenes, historical removals and the live production rows
    // still pointing at them, a beat with no location, and a beat at a
    // removed Scene Set — none of those is a reason to block, and no count
    // of scenes is required. This uses the plan and the scenes the sync
    // already reads; it adds no readiness engine and no stored state.
    stage = 'omitted-beats-read';
    const [omitted] = await sequelize.query(
      `SELECT DISTINCT p.beat_number, p.beat_name
         FROM scene_plans p
         JOIN scene_sets st ON st.id = p.scene_set_id AND st.deleted_at IS NULL
         LEFT JOIN scenes live ON live.scene_plan_id = p.id AND live.deleted_at IS NULL
         LEFT JOIN scenes gone ON gone.episode_id = p.episode_id AND gone.deleted_at IS NOT NULL
              AND (gone.scene_plan_id = p.id OR gone.scene_number = p.beat_number)
        WHERE p.episode_id = $1 AND p.deleted_at IS NULL
          AND live.id IS NULL AND gone.id IS NULL
        ORDER BY p.beat_number ASC`,
      { bind: [episodeId] }
    );
    if (omitted.length > 0) {
      const beats = omitted.map((b) => b.beat_number);
      // Fixed text (D8-2V §10). The beat numbers and the episode stay in the
      // answer, which is where the caller reads them.
      console.error('[Export] An export was refused: a required beat has no scene.');
      return res.status(409).json({
        error: 'This episode cannot be exported yet',
        message: `The scene for ${beats.length === 1 ? 'beat' : 'beats'} ${beats.join(', ')} could not be `
          + 'synchronized, so the exported episode would be missing it. Open the Scenes tab to resolve those beats, then export again.',
        code: 'EXPORT_SCENES_UNVERIFIED',
        beats,
        scene_sync: sync ? { outcome: sync.outcome, warnings: sync.warnings } : { outcome: 'failed' },
      });
    }

    // Fetch timeline data (keyframes, etc) if available
    stage = 'timeline-read';
    let timelineData = null;
    try {
      const [tlRows] = await sequelize.query(
        `SELECT keyframes, beats, markers, audio_clips, character_clips
         FROM timeline_data
         WHERE episode_id = $1
         LIMIT 1`,
        { bind: [episodeId] }
      );
      if (tlRows && tlRows.length > 0) {
        timelineData = tlRows[0];
      }
    } catch (e) {
      // timeline_data table may not exist — non-fatal
      console.warn('[Export] The timeline data could not be read; continuing without it.');
    }

    // Build the export job payload
    stage = 'queue-submit';
    const jobData = {
      episodeId,
      compositionId: compositionId || null,
      format: format || 'mp4',
      resolution,
      quality: quality || '1080p',
      platform,
      userId,
      episode: {
        id: episode.id,
        title: episode.title,
        episode_number: episode.episode_number,
      },
      scenes: scenes.map((s) => ({
        id: s.id,
        title: s.title,
        scene_number: s.scene_number,
        duration_seconds: s.duration_seconds || 5,
        background_url: s.background_url,
        background_color: '#1a1a2e',
        characters: s.characters || [],
        ui_elements: s.ui_elements || [],
      })),
      timelineData,
    };

    // Add to Bull queue (requires Redis)
    let job;
    try {
      job = await addExportJob(jobData);
    } catch (queueError) {
      // Redis/Bull unavailable — return a clear error instead of generic 500
      const isRedisDown = queueError.message.includes('Connection is closed')
        || queueError.message.includes('ECONNREFUSED');
      if (isRedisDown) {
        console.warn('[Export] The export queue is unavailable.');
        return res.status(503).json({
          success: false,
          error: 'Export service unavailable',
          message: 'Video export requires Redis which is not currently running. Please try again later or contact support.',
        });
      }
      throw queueError; // Re-throw non-Redis errors
    }

    return res.status(202).json({
      success: true,
      message: 'Export job queued',
      jobId: job.id,
      status: 'queued',
      episode: {
        id: episode.id,
        title: episode.title,
      },
      settings: { platform, quality, format, resolution },
    });
  } catch (error) {
    // The stage, and nothing else: no message, code, stack, statement, bind
    // parameter, request body, storage identifier or row (D8-2V §10). The
    // answer below is unchanged.
    console.error(`[Export] An export could not be started. stage=${exportStartStage(stage)}`);
    return res.status(500).json({
      error: 'Failed to start export',
      // Fixed text, not the exception's own words (D8-2V §10).
      message: 'The export could not be started.',
    });
  }
});

// noStoreProtected goes on each protected GET rather than on the router:
// this router is mounted at /api/v1, so a router-level `use` would also run
// for every request merely passing through on its way to another router.
// It is first in each chain, so the header is on an authentication or
// authorization refusal as much as on a success.
// ============================================================================
// GET /api/v1/export/status/:jobId  — Get status of a specific export job
// ============================================================================
router.get('/export/status/:jobId', noStoreProtected, authMiddleware, async (req, res) => {
  if (exportQueueUnavailable(res)) return undefined;   // unavailable, never an empty list or zero counts
  try {
    const { jobId } = req.params;
    const job = await getExportJob(jobId);

    if (!job) {
      return res.status(404).json({ error: 'Export job not found' });
    }

    const state = await job.getState();
    const progress = job.progress();

    // The internal job.returnvalue is READ nowhere in this response: it holds
    // the raw unsigned storage URL, its bucket and key, and whatever else a
    // future worker adds. It stays on the job untouched, because the authorized
    // download and file endpoints resolve their URL from it (export.js below).
    // `error` carries a fixed sentence rather than job.failedReason, which is a
    // raw exception message from FFmpeg, the upload, the filesystem or an asset
    // download. `stage` stays null: job.progress() is called with a NUMBER
    // (workers/videoRenderer.js:58), so this field has always been null, and no
    // stage vocabulary is introduced here.
    return res.json({
      jobId: safeJobIdentifier(job.id),
      state: safeState(state),
      progress: safeProgress(typeof progress === 'number' ? progress : progress?.percent),
      stage: null,
      createdAt: safeTimestamp(job.timestamp),
      processedAt: safeTimestamp(job.processedOn),
      completedAt: safeTimestamp(job.finishedOn),
      settings: exportSettings(job.data),
      error: state === 'failed' ? EXPORT_FAILURE_MESSAGE : null,
      attempts: safeAttempts(job.attemptsMade),
    });
  } catch (error) {
    console.error('[Export] An export status could not be read.');
    // Fixed text in place of the driver's or the provider's own words. The
    // status and the field names are unchanged: the pages read `error` first
    // (components/ExportPanel.jsx:45, pages/ExportPage.jsx:211).
    return res.status(500).json({ error: 'Failed to get export status', message: 'The export status could not be read.' });
  }
});

// ============================================================================
// GET /api/v1/exports  — List recent export jobs for the current user
// ============================================================================
router.get('/exports', noStoreProtected, authMiddleware, async (req, res) => {
  if (exportQueueUnavailable(res)) return undefined;   // unavailable, never an empty list or zero counts
  try {
    const userId = req.user?.id || 'anonymous';
    const limit = parseInt(req.query.limit) || 20;

    // Get recent jobs from all states
    const [waiting, active, completed, failed] = await Promise.all([
      videoQueue.getWaiting(0, limit),
      videoQueue.getActive(0, limit),
      videoQueue.getCompleted(0, limit),
      videoQueue.getFailed(0, limit),
    ]);

    // Each group is already fetched separately above, so the group a job came
    // from is known here. Tagging it costs nothing and is what decides whether
    // a failure message is shown - no per-row job.getState() request is made,
    // so the list keeps its existing four queue requests and gains no N+1.
    const allJobs = [
      ...waiting.map((job) => ({ job, group: 'waiting' })),
      ...active.map((job) => ({ job, group: 'active' })),
      ...completed.map((job) => ({ job, group: 'completed' })),
      ...failed.map((job) => ({ job, group: 'failed' })),
    ];

    // Filter by userId and format response. As in the status response, the
    // internal job.returnvalue is not forwarded and the raw failedReason is
    // replaced by the fixed sentence, shown only for a job this fetch found in
    // the failed group - so a completed job, or one waiting on an automatic
    // retry, never reports a stale terminal failure. episodeTitle is dropped:
    // it has no consumer and is private production metadata. Nothing stored on
    // the job is modified.
    const userJobs = allJobs
      .filter(({ job }) => job.data.userId === userId)
      .map(({ job, group }) => ({
        jobId: safeJobIdentifier(job.id),
        episodeId: safeEpisodeIdentifier(job.data.episodeId),
        platform: ownedBy(PLATFORM_RESOLUTIONS, job.data.platform),
        quality: ownedBy(QUALITY_RESOLUTIONS, job.data.quality),
        format: ownedBy(EXPORT_MIME_TYPES, job.data.format),
        resolution: safeResolution(job.data.resolution),
        createdAt: safeTimestamp(job.timestamp),
        completedAt: safeTimestamp(job.finishedOn),
        progress: safeProgress(job.progress()),
        error: group === 'failed' ? EXPORT_FAILURE_MESSAGE : null,
      }));

    // Sort by created date descending
    userJobs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Get queue stats
    const stats = await getQueueStats();

    return res.json({
      exports: userJobs.slice(0, limit),
      total: userJobs.length,
      queueStats: exportQueueStats(stats),
    });
  } catch (error) {
    console.error('[Export] The export list could not be read.');
    return res.status(500).json({ error: 'Failed to list exports', message: 'The export list could not be read.' });
  }
});

// ============================================================================
// DELETE /api/v1/export/:jobId  — Cancel a pending export job
// ============================================================================
router.delete('/export/:jobId', authMiddleware, async (req, res) => {
  if (exportQueueUnavailable(res)) return undefined;   // unavailable, never an empty list or zero counts
  try {
    const { jobId } = req.params;
    const job = await getExportJob(jobId);

    if (!job) {
      return res.status(404).json({ error: 'Export job not found' });
    }

    const state = await job.getState();

    if (state === 'completed') {
      return res.status(400).json({
        error: 'Cannot cancel completed job',
        message: 'This export has already finished',
      });
    }

    await cancelExportJob(jobId);

    return res.json({
      success: true,
      message: `Export job ${jobId} cancelled`,
      previousState: state,
    });
  } catch (error) {
    console.error('[Export] An export could not be cancelled.');
    return res.status(500).json({ error: 'Failed to cancel export', message: 'The export could not be cancelled.' });
  }
});

// ============================================================================
// GET /api/v1/export/download/:jobId  — Get download URL for completed export
// ============================================================================
router.get('/export/download/:jobId', noStoreProtected, authMiddleware, async (req, res) => {
  if (exportQueueUnavailable(res)) return undefined;   // unavailable, never an empty list or zero counts
  try {
    const { jobId } = req.params;
    const job = await getExportJob(jobId);

    if (!job) {
      return res.status(404).json({ error: 'Export job not found' });
    }

    const state = await job.getState();

    if (state !== 'completed') {
      return res.status(400).json({
        error: 'Export not ready',
        message: `Export is currently ${state}`,
      });
    }

    const result = job.returnvalue;

    // ONE shared decision (src/services/exportStorageAuthorization.js): it
    // selects the stored reference across all three historical fields, reads it
    // with the repository's strict parser, requires the explicitly configured
    // export bucket, requires a valid episode identifier from the job, and
    // requires the object to sit in THAT episode's own namespace under an
    // unambiguous key. Nothing is signed until it succeeds.
    const authorized = authorizeExportObject(job, process.env);
    if (!authorized.ok) {
      // Fixed text per code; the reference, the key and the bucket are never
      // written down, here or in the response.
      console.warn(`[Export] ${storageRefusalLog(authorized.code)}`);
      const answer = storageRefusalResponse(authorized.code);
      return res.status(answer.status).json(answer.body);
    }
    const { bucket, key } = authorized;

    // The link is SIGNED, or it is refused: the stored reference is never handed
    // back as a download URL (D8-3C §1, Option B). It used to be, whenever
    // signing failed, which put the bucket and the object key into a browser.
    const fileName = result.fileName || `export-${jobId}.${job.data.format || 'mp4'}`;

    let downloadUrl;
    try {
      downloadUrl = await s3Service.getPreSignedUrl(bucket, key, 3600, {
        ResponseContentDisposition: `attachment; filename="${fileName}"`,
      });
      // Fixed text only: a bucket, a storage key, a signed URL or a file
      // name in a log is the protected reference itself, written down.
      console.log('[Export] Generated a presigned download URL.');
    } catch (presignErr) {
      // No fallback to the stored reference (D8-3C §5). No error message and no
      // provider code either: both can carry the key. Nothing retries the
      // signing here and nothing touches the job, so the same completed export
      // can be signed by a later request without rendering the episode again.
      console.error('[Export] The download link could not be signed.');
      return res.status(500).json({
        error: 'Failed to get download URL',
        message: 'The download link could not be produced.',
      });
    }

    return res.json({
      downloadUrl,
      fileName,
      fileSize: result.fileSize || null,
      format: job.data.format,
    });
  } catch (error) {
    // Fixed text: no error object, no stack, no message, no provider code --
    // any of them can carry the bucket, the key or the signed URL. The
    // payload's own message is fixed text too, as of D8-2V §10.
    console.error('[Export] Could not produce a download URL for an export job.');
    return res.status(500).json({ error: 'Failed to get download URL', message: 'The download link could not be produced.' });
  }
});

// ============================================================================
// GET /api/v1/export/file/:jobId  — Stream the file through the backend (avoids CORS)
// ============================================================================
router.get('/export/file/:jobId', noStoreProtected, authMiddleware, async (req, res) => {
  if (exportQueueUnavailable(res)) return undefined;   // unavailable, never an empty list or zero counts
  try {
    const { jobId } = req.params;
    const job = await getExportJob(jobId);

    if (!job) {
      return res.status(404).json({ error: 'Export job not found' });
    }

    const state = await job.getState();
    if (state !== 'completed') {
      return res.status(400).json({ error: 'Export not ready', message: `Export is currently ${state}` });
    }

    const result = job.returnvalue;

    // THE SAME decision the download handler consumes. This route used to carry
    // its own inline URL parse with no bucket check and no namespace check at
    // all, and then called headObject and getObject on whatever it extracted --
    // so it could reach any object the backend had credentials for. That parser
    // is gone; there is one policy now, and no metadata lookup and no object
    // retrieval happens before it succeeds.
    const authorized = authorizeExportObject(job, process.env);
    if (!authorized.ok) {
      console.warn(`[Export] ${storageRefusalLog(authorized.code)}`);
      const answer = storageRefusalResponse(authorized.code);
      return jsonAfterFileHeaders(res, answer.status, answer.body);
    }
    const { bucket, key } = authorized;

    const format = job.data.format || 'mp4';
    const fileName = result.fileName || `export-${jobId}.${format}`;
    const mimeTypes = EXPORT_MIME_TYPES;   // the same map, declared once at module scope

    // If ?preview=true, serve inline for in-browser playback; otherwise attachment for download
    const isPreview = req.query.preview === 'true';
    // The fallback name is built from two values that arrive from outside: the
    // job id is a path segment, and the format is whatever the request body
    // carried (it is stored without validation). Neither is checked here for
    // the LOOKUP or for the media type -- both unchanged -- only for use
    // inside a header, and each is replaced by a fixed part when it does not
    // fit that use. hasOwnProperty, because `format` can name an inherited
    // property such as constructor.
    const safeJobId = /^[A-Za-z0-9_-]{1,64}$/.test(String(jobId)) ? jobId : 'file';
    const supportedFormat = Object.prototype.hasOwnProperty.call(mimeTypes, format);
    const safeFormat = supportedFormat ? format : 'mp4';
    // The same own-property test decides the media type. mimeTypes[format]
    // alone resolves an INHERITED name -- `constructor`, `toString` -- to
    // something that is not a media type at all, and `format` is whatever the
    // request body carried. An unsupported format keeps the octet-stream
    // answer it has always had; a supported one keeps its own type.
    const mediaType = supportedFormat ? mimeTypes[format] : 'application/octet-stream';
    const safeFallback = `export-${safeJobId}.${safeFormat}`;
    // An existing inline preview keeps its bare header, unchanged (D8-2V §7).
    const disposition = isPreview
      ? 'inline'
      : contentDisposition(fileName, { fallback: safeFallback });

    // The preview/download word is a fixed choice of two, not a value.
    console.log(`[Export] Streaming an export file (${isPreview ? 'preview' : 'download'}).`);

    const s3 = new AWS.S3({
      region: process.env.AWS_REGION,
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    });

    // Get the object metadata first to set Content-Length
    try {
      const head = await s3.headObject({ Bucket: bucket, Key: key }).promise();
      res.setHeader('Content-Length', head.ContentLength);
    } catch (headErr) {
      console.warn('[Export] Could not read the export object metadata; continuing without Content-Length.');
    }

    res.setHeader('Content-Type', mediaType);
    res.setHeader('Content-Disposition', disposition);

    const s3Stream = s3.getObject({ Bucket: bucket, Key: key }).createReadStream();
    s3Stream.on('error', () => {
      console.error('[Export] The export file stream failed.');
      // The SDK's stream is a PassThrough and the SDK EMITS the failure on it
      // (aws-sdk/lib/request.js, createReadStream: `stream.emit('error', err)`)
      // rather than destroying it, so an errored source is still live here.
      // It is destroyed explicitly, with NO argument, so this same handler is
      // not called again. Both answers below need this, not just the abort.
      s3Stream.unpipe(res);
      if (!s3Stream.destroyed) s3Stream.destroy();
      if (!res.headersSent) {
        jsonAfterFileHeaders(res, 500, { error: 'Failed to stream file from S3' });
        return;
      }
      // Headers and some bytes are already out, so the failure cannot be told
      // in the response. Ending it normally is what made a truncated download
      // look complete when the metadata read had failed and there was no
      // Content-Length to contradict it: the transport is aborted instead.
      res.destroy();
    });
    s3Stream.pipe(res);
  } catch (error) {
    // Fixed text only (D8-2I §4). The exception itself named the bucket, the
    // key, the file name or the provider's own words, depending on where in
    // the try it was thrown, and a log line outlives the request.
    // The RESPONSE below now carries fixed text as well (D8-2V §8): the
    // payload used to return the exception's own words to the caller.
    console.error('[Export] Could not stream an export file.');
    if (!res.headersSent) {
      return jsonAfterFileHeaders(res, 500, {
        error: 'Failed to stream file',
        // Fixed text: the exception here names the bucket, the key, the file
        // name or the provider's own words, by where it was thrown.
        message: 'The export file could not be streamed.',
      });
    }
  }
});

module.exports = router;
