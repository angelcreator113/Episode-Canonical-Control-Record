'use strict';

const express = require('express');
const router  = express.Router();
const { Op }  = require('sequelize');
const multer  = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { requireAuth } = require('../middleware/auth');
const { authorize } = require('../middleware/auth');
const { userInGroup } = require('../middleware/auth');
const { aiRateLimiter } = require('../middleware/aiRateLimiter');
const { validateUUIDParam, validateUUID } = require('../middleware/requestValidation');
const { uploadOrRefuse: sharedUploadOrRefuse } = require('../middleware/uploadOrRefuse');
const Anthropic          = require('@anthropic-ai/sdk');
const sceneGenService    = require('../services/sceneGenerationService');
const { noteBaseChanged, writeReview } = require('../services/baseDescriptionService');
const { isBudgetError } = require('../services/imageCostService');
const modelComparison = require('../services/sceneModelComparisonService');
const artifactService    = require('../services/artifactDetectionService');
const postProcessService = require('../services/postProcessingService');

const CLAUDE_MODEL = 'claude-sonnet-4-6';
let anthropicClient = null;
// S2: the "Your override" lines (readBriefOverrides, shared with venue
// generation in sceneBriefService).
const { readBriefOverrides } = require('../services/sceneBriefService');

// S3 (Evoni, 2026-09-30): "Generating for an event requires choosing that
// event explicitly; never the first match." The event a base brief is made
// for: { value: undefined } when not given (the base keeps the event its
// last brief was made for), { value: null } for no event (null or ''),
// { value: id } for an event of the set's show, { error, status } otherwise.
const EVENT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function readBriefEvent(raw, set) {
  if (raw === undefined) return { value: undefined };
  if (raw === null || raw === '') return { value: null };
  if (typeof raw !== 'string' || !EVENT_ID_RE.test(raw)) return { error: 'event_id must be an event id, or null for no event', status: 400 };
  const { loadBriefEvent } = require('../services/sceneBriefService');
  const event = await loadBriefEvent(SceneSet.sequelize, raw, set.show_id);
  if (!event) return { error: 'event_id is not an event of this scene set\'s show', status: 404 };
  return { value: event.id };
}

// S6: an approved base is refused replacement (regenerate, cascade,
// promote-to-base, upload) until Evoni un-approves it. Sends the 409 and
// returns true when refused.
const approvedBase = require('../services/approvedBaseService');
async function refuseApprovedBase(res, set) {
  const refusal = await approvedBase.baseReplaceRefusal(SceneSet.sequelize, set.id);
  if (!refusal) return false;
  res.status(refusal.status).json({ success: false, error: refusal.error, approved_base_of: refusal.approved_base_of });
  return true;
}

// S6: each set's approval, for Scene Sets: base_approved (its base is its
// World Location's approved base) and location_approved_base (that
// location's approved base, { scene_set_id, image_url }, or null).
async function withApprovals(sets) {
  const list = (sets || []).map((x) => (x && typeof x.toJSON === 'function' ? x.toJSON() : x));
  let out = list;
  try {
    const approvals = await approvedBase.approvalsForSets(SceneSet.sequelize, list);
    out = list.map((x) => {
      const a = x.world_location_id ? approvals.get(x.world_location_id) || null : null;
      return { ...x, base_approved: Boolean(a && a.scene_set_id === x.id), location_approved_base: a };
    });
  } catch (err) {
    console.warn('[SceneSets] approved bases not read:', err.message);
  }
  // The venue's own photo (2026-10-17), from the set's World Location.
  const venuePhotos = await require('../services/venuePhotoService').venuePhotosFor(SceneSet.sequelize, out.map((x) => x.world_location_id));
  out = out.map((x) => ({ ...x, venue_photo_url: (x.world_location_id && venuePhotos.get(String(x.world_location_id))) || null }));
  // L9 (§8(hh)): each set's looks, one per event, naming its event.
  try {
    const { looksForSets, eventsForSets } = require('../services/venueLookImageService');
    const looks = await looksForSets(SceneSet.sequelize, out.map((x) => x.id));
    // S8: the events using each set, for the panel's "Generate this look".
    const events = await eventsForSets(SceneSet.sequelize, out.map((x) => x.id));
    out = out.map((x) => ({ ...x, looks: looks.get(x.id) || [], events: events.get(x.id) || [] }));
  } catch (err) {
    console.warn('[SceneSets] looks not read:', err.message);
  }
  // Everyday sets and their event versions (2026-10-16): version_of and its
  // event for a version, event_versions for an everyday set.
  try {
    const { versionsForSets } = require('../services/sceneSetVersionService');
    const versions = await versionsForSets(SceneSet.sequelize, out);
    out = out.map((x) => ({ ...x, ...(versions.get(x.id) || { version_of: null, version_event: null, event_versions: [] }) }));
  } catch (err) {
    console.warn('[SceneSets] event versions not read:', err.message);
  }
  return out;
}

function getAnthropicClient() {
  if (!anthropicClient) {
    anthropicClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return anthropicClient;
}
const refinementQueue    = require('../queues/sceneRefinementQueue');

// ── Scene refinement availability ────────────────────────────────────────────
// Mirrors the refusal the feed scheduler already returns when its flag is off
// (feedSchedulerRoutes.js:110-112): 409, a plain sentence naming the flag, and
// an explicit code the frontend can tell apart from a successful submission.
// Checked after the route's existing auth and validation, before any state
// change, so a refusal never enqueues, marks a scene refined, or charges a
// provider call.
function refinementUnavailable(res) {
  if (refinementQueue.isQueueEnabled()) return false;
  console.warn('[SceneSets] refinement refused: SCENE_REFINEMENT_QUEUE_ENABLED is false');
  res.status(409).json({
    success: false,
    available: false,
    code: 'QUEUE_DISABLED',
    error: 'Scene refinement is switched off on the server (SCENE_REFINEMENT_QUEUE_ENABLED is false), so nothing was queued.',
    message: 'Scene refinement is switched off on the server (SCENE_REFINEMENT_QUEUE_ENABLED is false), so nothing was queued.',
  });
  return true;
}
const { SceneSet, SceneAngle, Show, Episode, SceneSetEpisode, GenerationJob } = require('../models');

const S3_BUCKET  = process.env.S3_PRIMARY_BUCKET || process.env.AWS_S3_BUCKET || process.env.S3_BUCKET_NAME;
const AWS_REGION = process.env.AWS_REGION || 'us-east-1';
const s3 = new S3Client({ region: AWS_REGION });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPEG, PNG, and WebP images are allowed'));
  },
});

// Refusals as 400/413, not 500 (middleware/uploadOrRefuse).
const uploadOrRefuse = (middleware) => sharedUploadOrRefuse(middleware, { label: 'Scene Sets upload' });

const uploadSceneSetImages = uploadOrRefuse(upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'images', maxCount: 20 },
]));

/**
 * One paid generation at a time for a set's base or an angle (audit,
 * 2026-10-15: a double click started and billed two). Claims the row by
 * marking it generating in one statement, unless it is generating already;
 * a claim older than the shared stale window (generationClaimService; a
 * run that died) can be taken again, as the page treats it
 * (hasLiveGeneration). Answers 409
 * ALREADY_GENERATING and returns false when the row is taken.
 */
const generationClaim = require('../services/generationClaimService');
/**
 * A row being generated now (claimed within the shared stale window): an
 * upload, a promote or a re-analysis would be overwritten by the run, or
 * free its claim for a second paid one (audit, 2026-10-15). Answers 409
 * ALREADY_GENERATING and returns true when it is.
 */
function refuseWhileGenerating(res, row, what) {
  if (!generationClaim.isLiveGeneration(row)) return false;
  res.status(409).json({ success: false, code: 'ALREADY_GENERATING', error: `${what} is being generated. Wait for it to finish.` });
  return true;
}

/**
 * An angle whose video is queued or being made: a new still would be
 * replaced under the clip, which moves the old one (fourth audit). Answers
 * 409 VIDEO_IN_PROGRESS and returns true when it is.
 */
async function refuseWhileVideoRuns(res, angle) {
  if (!GenerationJob) return false;
  const running = await GenerationJob.findOne({
    where: { job_type: 'generate_angle_video', scene_angle_id: angle.id, status: ['queued', 'processing'] },
  });
  if (!running) return false;
  res.status(409).json({ success: false, code: 'VIDEO_IN_PROGRESS', error: `The video of "${angle.angle_name || angle.angle_label}" is being made from its picture. Wait for it to finish.` });
  return true;
}

const SCENE_TYPES = Object.freeze(['HOME_BASE', 'CLOSET', 'EVENT_LOCATION', 'TRANSITION', 'OTHER']);
// A refused budget (the image budget or the Claude budget, code
// AI_BUDGET_EXCEEDED) is a 429 with its reason; anything else is a 500
// (fourth audit, 2026-10-15: budget refusals read as server errors).
const sendFail = (res, err) => (isBudgetError(err)
  ? res.status(429).json({ success: false, code: err.code, error: err.message })
  : res.status(500).json({ success: false, error: err.message }));
/** null when v is a list of ids; otherwise the 400 reason (a bad id was a database cast error, 500). */
const idListError = (name, v) => ((!Array.isArray(v) || v.some((id) => typeof id !== 'string' || !validateUUID(id)))
  ? `${name} must be a list of ids` : null);

/**
 * A set's text fields within their columns, and its tag lists lists of
 * short text: a longer or wrong-typed value was a database error, a 500
 * (fourth audit, 2026-10-15). null when the fields are fine, else the reason.
 */
const TEXT_LIMITS = Object.freeze({
  name: 255, base_runway_model: 255, time_of_day: 20, season: 20,
  canonical_description: 20000, negative_prompt: 5000, style_reference_url: 2048, base_still_url: 2048,
});
function fieldsError(fields) {
  if (fields.name !== undefined && !String(fields.name ?? '').trim()) return 'name cannot be empty';
  for (const [key, max] of Object.entries(TEXT_LIMITS)) {
    const v = fields[key];
    if (v == null) continue;
    if (typeof v !== 'string') return `${key} must be text`;
    if (v.length > max) return `${key} is ${max} characters at most`;
  }
  for (const key of ['mood_tags', 'aesthetic_tags']) {
    const v = fields[key];
    if (v == null) continue;
    if (!Array.isArray(v) || v.length > 50 || v.some((t) => typeof t !== 'string' || t.length > 100)) {
      return `${key} must be a list of up to 50 tags of 100 characters at most`;
    }
  }
  return null;
}

/**
 * Episodes to link to a set: each exists and, for a set of a show, is that
 * show's. null when they are fine, else the 400 reason.
 */
async function episodesError(episodeIds, showId) {
  const found = await Episode.findAll({ where: { id: episodeIds }, attributes: ['id', 'show_id'] });
  if (found.length !== new Set(episodeIds).size) return 'An episode was not found';
  if (showId && found.some((ep) => ep.show_id && String(ep.show_id) !== String(showId))) return 'An episode belongs to another show';
  return null;
}

async function claimGeneration(res, kind, id, what) {
  if (await generationClaim.claimRow(SceneSet.sequelize, kind, id)) return true;
  res.status(409).json({ success: false, code: 'ALREADY_GENERATING', error: `${what} is already being generated. Wait for it to finish.` });
  return false;
}

// generation_jobs is created by migration 20260323000000; the application
// never creates tables at runtime (Evoni, 2026-11-04; docs/reads/2026-11-04-runtime-ddl-inventory.md).

// ─── GET /  — list all scene sets ─────────────────────────────────────────────
// Audit TRUTH-02 (2026-10-03): a failed read is a failed read. Both queries
// failing is a 500 with code SCENE_SETS_UNAVAILABLE, never an empty success;
// the minimal query standing in for the one with includes is a success
// marked degraded, naming what it left out.

const DEGRADED_OMITTED = ['angles', 'show', 'episodes'];
const DEGRADED_TEXT = 'Views, show names and episode links could not be read for this list';

// Audit CTX-03 (2026-10-03): the list is scoped on the server. A shared set
// belongs to no show or is marked a franchise asset; it is usable by every
// show. scope: 'show' (this show only), 'shared', 'all'; with show_id and
// no scope, this show's sets plus the shared ones. limit and offset apply.
const SHARED_WHERE = { [Op.or]: [{ show_id: null }, { is_franchise_asset: true }] };
const SCOPES = ['show', 'shared', 'all'];
const MAX_LIMIT = 500;

/** The artifact categories a refine addresses: the ones given, else the angle's flagged ones. */
function refineCategories(given, angle) {
  if (Array.isArray(given)) return given.filter(c => typeof c === 'string' && c);
  return (angle?.artifact_flags || []).map(f => f?.category).filter(Boolean);
}

/** The query's where, or { error } for a bad request. Exported for tests. */
function sceneSetListScope(query = {}) {
  const showId = typeof query.show_id === 'string' && query.show_id.trim() ? query.show_id.trim() : null;
  const scope = query.scope == null || query.scope === '' ? null : String(query.scope);
  if (scope !== null && !SCOPES.includes(scope)) return { error: `scope must be one of ${SCOPES.join(', ')}` };
  if (scope === 'show' && !showId) return { error: 'scope=show needs show_id' };
  let limit = null;
  if (query.limit != null && query.limit !== '') {
    limit = Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { error: `limit must be a whole number from 1 to ${MAX_LIMIT}` };
  }
  let offset = 0;
  if (query.offset != null && query.offset !== '') {
    offset = Number(query.offset);
    if (!Number.isInteger(offset) || offset < 0) return { error: 'offset must be a whole number of 0 or more' };
  }
  let where = {};
  let effective = 'all';
  if (scope === 'show') { where = { show_id: showId }; effective = 'show'; }
  else if (scope === 'shared') { where = SHARED_WHERE; effective = 'shared'; }
  else if (scope === null && showId) { where = { [Op.or]: [{ show_id: showId }, ...SHARED_WHERE[Op.or]] }; effective = 'show+shared'; }
  return { where, scope: effective, showId, limit, offset };
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const scoped = sceneSetListScope(req.query);
    if (scoped.error) return res.status(400).json({ success: false, error: scoped.error });
    const { where, limit, offset } = scoped;
    let sets;
    let degraded = null;
    try {
      const includes = [{ model: SceneAngle, as: 'angles', required: false }];
      if (Show) includes.push({ model: Show, as: 'show', attributes: ['id', 'name', 'icon', 'color'], required: false });
      if (Episode && SceneSetEpisode) {
        includes.push({
          model: Episode,
          as: 'episodes',
          attributes: ['id', 'title', 'episode_number', 'season_number'],
          through: { attributes: [] },
          required: false,
        });
      }
      sets = await SceneSet.findAll({
        where,
        include: includes,
        order: [['created_at', 'DESC']],
        ...(limit ? { limit, offset, distinct: true, subQuery: false } : {}),
      });
    } catch (includeErr) {
      console.warn('Scene Sets query with includes failed, retrying minimal:', includeErr.message);
      try {
        sets = await SceneSet.findAll({ where, order: [['created_at', 'DESC']], ...(limit ? { limit, offset } : {}) });
        degraded = { omitted: DEGRADED_OMITTED, text: DEGRADED_TEXT, reason: includeErr.message };
      } catch (minErr) {
        console.error('Scene Sets minimal query also failed:', minErr.message);
        return res.status(500).json({ success: false, error: 'Scene sets could not be read', code: 'SCENE_SETS_UNAVAILABLE', detail: minErr.message });
      }
    }
    const data = await withApprovals(sets || []);
    const body = { success: true, count: data.length, data, scope: scoped.scope, ...(degraded ? { degraded } : {}) };
    if (scoped.showId) {
      body.show_id = scoped.showId;
      // The scope buttons' counts, from the same reads as the cards.
      const [show, shared, all] = await Promise.all([
        SceneSet.count({ where: { show_id: scoped.showId } }),
        SceneSet.count({ where: SHARED_WHERE }),
        SceneSet.count(),
      ]);
      body.counts = { show, shared, all };
    }
    if (limit) body.total = await SceneSet.count({ where });
    res.json(body);
  } catch (err) {
    console.error('Scene Sets GET / error:', err);
    res.status(500).json({ success: false, error: 'Scene sets could not be read', code: 'SCENE_SETS_UNAVAILABLE', detail: err.message });
  }
});

// ─── Static routes MUST be before /:id to avoid Express matching them as UUIDs ──

router.post('/ai-describe', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const { name, scene_type, user_notes } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured' });

    const client = getAnthropicClient();
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 500,
      messages: [{
        role: 'user',
        content: `You are a production designer writing a location description for "Styling Adventures with Lala", set in the LalaVerse. This description will be used to generate AI images of the location.

Location name: "${name}"
Scene type: ${scene_type || 'HOME_BASE'}
${user_notes ? `User notes: ${user_notes}` : ''}

Write a rich 2-3 sentence description that includes:
- Room SIZE (compact/medium/spacious/grand) and SHAPE
- Exact WALL COLORS and FLOORING
- Key FURNITURE with materials/colors and positions
- LIGHTING type and sources (warm, natural, neon, fairy lights, etc.)
- SIGNATURE DECOR (specific items that make this space unique)
- WINDOW VIEWS if applicable
- Overall MOOD and atmosphere

Be specific and visual — this description will directly generate images. Describe this place as it is; add no style, mood or lighting that the name, type and notes do not give.
Return ONLY the description paragraph, no labels or formatting.`,
      }],
    });

    const description = response.content?.[0]?.text?.trim() || '';
    res.json({ success: true, description });
  } catch (err) {
    console.error('AI describe error:', err);
    sendFail(res, err);
  }
});

router.get('/generation-check', requireAuth, (req, res) => {
  res.json({
    success: true,
    flux: !!process.env.FAL_KEY,
    runway: !!process.env.RUNWAY_ML_API_KEY,
    anthropic: !!process.env.ANTHROPIC_API_KEY,
    ready: !!(process.env.FAL_KEY || process.env.RUNWAY_ML_API_KEY),
    s3_bucket: !!process.env.S3_PRIMARY_BUCKET || !!process.env.AWS_S3_BUCKET || !!process.env.S3_BUCKET_NAME,
    message: process.env.FAL_KEY || process.env.RUNWAY_ML_API_KEY
      ? 'Image generation ready'
      : 'No image generation API key configured. Set FAL_KEY (Flux) or RUNWAY_ML_API_KEY (Runway).',
  });
});

// ─── BASE STILL MODELS + MODEL COMPARISON (Task #2396) ───────────────────────
// Registered before /:id so the literal paths are not read as ids.

// GET /base-models — the models a set's base still can use, each with its
// rate-table estimate, and the current default (SCENE_BASE_MODEL_DEFAULT).
router.get('/base-models', requireAuth, (req, res) => {
  try {
    const models = Object.values(sceneGenService.SCENE_BASE_MODELS).map((cfg) => ({
      key: cfg.key, label: cfg.label, model: cfg.model, provider: cfg.provider,
      width: cfg.width, height: cfg.height, quality: cfg.quality,
      estimate_usd: sceneGenService.estimateBaseStillCost(cfg.key).usd,
    }));
    res.json({ success: true, models, default_model: sceneGenService.defaultBaseModel() });
  } catch (err) {
    console.error('Scene Sets GET /base-models error:', err);
    sendFail(res, err);
  }
});

// POST /model-comparison — ADMIN. Two scene set ids (never free prompts;
// Evoni, 2026-10-02) × the chosen models (default all three) → one copy per
// model per set, each drawn from that set's Scene Brief, base stills only. Without confirm: true it
// generates nothing and answers 400 CONFIRM_REQUIRED with the estimate.
router.post('/model-comparison', requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const models = require('../models');
    const plan = await modelComparison.planComparison(req.body, models);
    if (req.body.confirm !== true) {
      return res.status(400).json({
        success: false,
        code: 'CONFIRM_REQUIRED',
        error: 'Review the estimate, then send the same request with confirm: true to generate.',
        estimate: plan.estimate,
        models: plan.modelKeys,
        sources: modelComparison.describeSources(plan),
      });
    }
    const missing = modelComparison.missingProviderKeys(plan.modelKeys);
    if (missing.length) {
      return res.status(503).json({ success: false, error: `Not configured: ${missing.join(', ')}` });
    }
    await modelComparison.assertComparisonBudget(plan.estimate);

    const { group, sets } = await modelComparison.createComparisonSets(plan, models, {
      requestedBy: req.user?.id || null,
    });
    res.status(202).json({
      success: true,
      data: {
        group,
        estimate: plan.estimate,
        sets: sets.map((s) => ({
          id: s.id, name: s.name, base_model: s.base_model,
          prompt_index: s.base_generation.comparison_prompt_index,
        })),
        status: 'generating',
      },
    });

    // Background: stills one after another (each budget-gated and logged).
    modelComparison.runComparison(sets, models)
      .then((results) => console.log(`[ModelComparison] ${group}: ${results.filter((r) => r.ok).length}/${results.length} stills generated`))
      .catch((err) => console.error(`[ModelComparison] ${group} run failed:`, err.message));
  } catch (err) {
    console.error('Scene Sets POST /model-comparison error:', err);
    if (res.headersSent) return;
    if (isBudgetError(err)) return res.status(429).json({ success: false, code: err.code, error: err.message });
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// GET /model-comparison — recent comparison groups.
router.get('/model-comparison', requireAuth, async (req, res) => {
  try {
    const groups = await modelComparison.listComparisons(require('../models'));
    res.json({ success: true, groups });
  } catch (err) {
    console.error('Scene Sets GET /model-comparison error:', err);
    sendFail(res, err);
  }
});

// GET /model-comparison/:group — the group side by side: per model, the two
// stills, size, and the cost logged in ai_usage_logs.
router.get('/model-comparison/:group', validateUUIDParam('group'), requireAuth, async (req, res) => {
  try {
    const data = await modelComparison.getComparison(req.params.group, require('../models'));
    if (!data) return res.status(404).json({ success: false, error: 'Comparison not found' });
    res.json({ success: true, data });
  } catch (err) {
    console.error('Scene Sets GET /model-comparison/:group error:', err);
    sendFail(res, err);
  }
});

// ─── POST /  — create a new scene set ─────────────────────────────────────────

const SET_EPISODE_LINK_ADMIN_MESSAGE = 'Only an admin can link a scene set to an episode.';

router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      name,
      scene_type,
      canonical_description,
      mood_tags,
      aesthetic_tags,
      beat_numbers,
      universe_id,
      show_id,
      base_runway_model,
      notes,
      episode_ids,
      time_of_day,
      season,
      world_location_id,
      base_model,
    } = req.body;

    // Linking a set to an episode is an ADMIN's (Evoni, 2026-11-22). The set
    // itself may still be made by any signed-in account, so the link is
    // refused here, whole and before anything is read or made, and never
    // dropped in silence. Absent, null and [] ask for no link.
    const asksForEpisodes = episode_ids != null && !(Array.isArray(episode_ids) && episode_ids.length === 0);
    if (asksForEpisodes && !userInGroup(req.user, 'ADMIN')) {
      return res.status(403).json({
        success: false,
        code: 'AUTH_GROUP_REQUIRED',
        error: SET_EPISODE_LINK_ADMIN_MESSAGE,
        message: SET_EPISODE_LINK_ADMIN_MESSAGE,
        fields: ['episode_ids'],
      });
    }

    if (!name || !scene_type) {
      return res.status(400).json({ success: false, error: 'name and scene_type are required' });
    }
    // Refused here with their reason: the database refused them as a 500.
    if (!SCENE_TYPES.includes(scene_type)) {
      return res.status(400).json({ success: false, error: `scene_type must be one of ${SCENE_TYPES.join(', ')}` });
    }
    if (episode_ids != null && idListError('episode_ids', episode_ids)) {
      return res.status(400).json({ success: false, error: idListError('episode_ids', episode_ids) });
    }
    if (world_location_id && !validateUUID(world_location_id)) {
      return res.status(400).json({ success: false, error: 'world_location_id must be a World Location id' });
    }
    for (const [key, value] of Object.entries({ show_id, universe_id })) {
      if (value && (typeof value !== 'string' || !validateUUID(value))) return res.status(400).json({ success: false, error: `${key} must be an id` });
    }
    const badField = fieldsError(req.body);
    if (badField) return res.status(400).json({ success: false, error: badField });
    if (show_id) {
      const [shows] = await SceneSet.sequelize.query('SELECT id FROM shows WHERE id = :id AND deleted_at IS NULL', { replacements: { id: show_id } });
      if (!shows.length) return res.status(400).json({ success: false, error: 'show_id must be an existing show' });
    }
    if (base_model != null && !sceneGenService.isBaseModelKey(base_model)) {
      return res.status(400).json({ success: false, error: `base_model must be one of ${Object.keys(sceneGenService.SCENE_BASE_MODELS).join(', ')} (or null for the default)` });
    }

    // D2 (Evoni, 2026-10-02): a set made while working in a show belongs to
    // it: the show given, else a linked episode's, else its universe's only show.
    const { resolveSetShowId } = require('../services/sceneSetUsesService');
    const resolvedShowId = await resolveSetShowId(SceneSet.sequelize, { show_id, episode_ids, universe_id });
    // The episodes exist and are the set's show's (fourth audit, 2026-10-15:
    // POST /:id/episodes checked them; creating a set with them did not).
    if (Array.isArray(episode_ids) && episode_ids.length) {
      const badEpisodes = await episodesError(episode_ids, resolvedShowId);
      if (badEpisodes) return res.status(400).json({ success: false, error: badEpisodes });
    }

    const createFields = {
      name,
      scene_type,
      canonical_description: canonical_description || null,
      mood_tags: mood_tags || [],
      aesthetic_tags: aesthetic_tags || [],
      beat_numbers: beat_numbers || [],
      universe_id: universe_id || null,
      show_id: resolvedShowId,
      world_location_id: world_location_id || null,
      base_runway_model: base_runway_model || 'gen3a_turbo',
      time_of_day: time_of_day || null,
      season: season || null,
      notes: notes || null,
      base_model: base_model || null,
      generation_status: 'pending',
    };
    let set;
    try {
      set = await SceneSet.create(createFields);
    } catch (createErr) {
      // Retry without generation_status if the column doesn't exist yet
      if (createErr.message && createErr.message.includes('generation_status')) {
        delete createFields.generation_status;
        set = await SceneSet.create(createFields);
      } else {
        throw createErr;
      }
    }

    // Link episodes if provided
    if (Array.isArray(episode_ids) && episode_ids.length > 0 && SceneSetEpisode) {
      for (const epId of episode_ids) {
        await SceneSetEpisode.findOrCreate({
          where: { scene_set_id: set.id, episode_id: epId },
          defaults: { scene_set_id: set.id, episode_id: epId },
        });
      }
    }

    // No auto-generation — user uploads or generates base manually
    res.status(201).json({ success: true, data: set });
  } catch (err) {
    console.error('Scene Sets POST / error:', err);
    sendFail(res, err);
  }
});

// ─── GET /artifact-categories  — list all artifact categories ────────────────
// Above GET /:id: registered after it, every request was a 400 from the id
// check (audit, 2026-10-15).

router.get('/artifact-categories', requireAuth, async (req, res) => {
  try {
    res.json({ success: true, data: artifactService.ARTIFACT_CATEGORIES });
  } catch (err) {
    console.error('Scene Sets GET /artifact-categories error:', err);
    sendFail(res, err);
  }
});

// ─── GET /:id  — single scene set with angles ────────────────────────────────

router.get('/:id', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const includes = [{ model: SceneAngle, as: 'angles' }];
    if (Show) includes.push({ model: Show, as: 'show', attributes: ['id', 'name', 'icon', 'color'] });
    if (Episode && SceneSetEpisode) {
      includes.push({
        model: Episode,
        as: 'episodes',
        attributes: ['id', 'title', 'episode_number', 'season_number'],
        through: { attributes: [] },
      });
    }
    const set = await SceneSet.findByPk(req.params.id, {
      include: includes,
      order: [[{ model: SceneAngle, as: 'angles' }, 'sort_order', 'ASC']],
    });
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const [data] = await withApprovals([set]);
    res.json({ success: true, data });
  } catch (err) {
    console.error('Scene Sets GET /:id error:', err);
    sendFail(res, err);
  }
});

// ─── PUT /:id  — update a scene set ──────────────────────────────────────────

// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.put('/:id', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const allowed = [
      'name', 'scene_type', 'canonical_description',
      'mood_tags', 'aesthetic_tags', 'beat_numbers',
      'world_location_id',
      'base_runway_model', 'base_still_url', 'notes',
      'style_reference_url', 'negative_prompt', 'variation_count',
      'time_of_day', 'season',
      'base_model',
      'show_id',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    // Values the database refuses are the request's mistake (400), not a 500.
    const badField = fieldsError(updates);
    if (badField) return res.status(400).json({ success: false, error: badField });
    if (req.body.room_properties !== undefined
      && (!req.body.room_properties || typeof req.body.room_properties !== 'object' || Array.isArray(req.body.room_properties)
        || JSON.stringify(req.body.room_properties).length > 20000)) {
      return res.status(400).json({ success: false, error: 'room_properties must be an object' });
    }
    if (updates.scene_type !== undefined && !SCENE_TYPES.includes(updates.scene_type)) {
      return res.status(400).json({ success: false, error: `scene_type must be one of ${SCENE_TYPES.join(', ')}` });
    }
    if (updates.variation_count !== undefined && updates.variation_count !== null
      && !(Number.isInteger(updates.variation_count) && updates.variation_count >= 1 && updates.variation_count <= 8)) {
      return res.status(400).json({ success: false, error: 'variation_count must be a whole number from 1 to 8' });
    }
    // A new base picture by edit follows the base's rules (S6): an approved
    // base is not replaced until it is un-approved; a base being generated is
    // not replaced under the run.
    if (updates.base_still_url !== undefined && updates.base_still_url !== set.base_still_url) {
      if (await refuseApprovedBase(res, set)) return;
      if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;
    }
    // base_model: one of SCENE_BASE_MODELS, or null/'' for the default (Task #2396).
    if (updates.base_model !== undefined) {
      if (updates.base_model === '' || updates.base_model === null) updates.base_model = null;
      else if (!sceneGenService.isBaseModelKey(updates.base_model)) {
        return res.status(400).json({ success: false, error: `base_model must be one of ${Object.keys(sceneGenService.SCENE_BASE_MODELS).join(', ')} (or null for the default)` });
      }
    }

    // D2 (Evoni, 2026-10-02): "add a Show choice to an existing set's edit
    // form". A real, live show, or null/'' for none.
    if (updates.show_id !== undefined) {
      if (updates.show_id === '' || updates.show_id === null) updates.show_id = null;
      else {
        const [shows] = await SceneSet.sequelize.query('SELECT id FROM shows WHERE id = :id AND deleted_at IS NULL',
          { replacements: { id: updates.show_id } }).catch((err) => { console.error('Scene Sets PUT show lookup failed:', err.message); return [[]]; });
        if (!shows.length) return res.status(400).json({ success: false, error: 'show_id must be an existing show' });
        // Not into this show while another show uses it (fourth audit,
        // 2026-10-15): its episodes would point at a set of a show not theirs.
        if (String(updates.show_id) !== String(set.show_id || '')) {
          const { otherShowUses } = require('../services/sceneSetUsesService');
          const uses = await otherShowUses(SceneSet.sequelize, set.id, updates.show_id);
          if (uses > 0) {
            return res.status(409).json({
              success: false, code: 'USED_BY_ANOTHER_SHOW',
              error: `"${set.name}" is used by another show (${uses} place${uses === 1 ? '' : 's'}): it cannot move to this show. Make a copy for this show, or leave it with no show to share it.`,
            });
          }
        }
      }
    }

    // A set's World Location: an existing one, or null/'' to unlink. An
    // approved base keeps its location until it is un-approved (S6).
    if (updates.world_location_id !== undefined) {
      if (updates.world_location_id === '') updates.world_location_id = null;
      if (updates.world_location_id && !/^[0-9a-f-]{36}$/i.test(String(updates.world_location_id))) {
        return res.status(400).json({ success: false, error: 'world_location_id must be an existing World Location' });
      }
      const refusal = await approvedBase.locationChangeRefusal(SceneSet.sequelize, set, updates.world_location_id);
      if (refusal) return res.status(refusal.status).json({ success: false, error: refusal.error });
    }

    const previousBaseUrl = set.base_still_url;
    await set.update(updates);

    // visual_language keys are changed in the database, one key at a time:
    // the set read above may be stale, and writing it back whole dropped
    // what an analysis or a generation wrote meanwhile (fourth audit).
    const mergeVisualLanguage = async (sql, replacements = {}) => {
      const [[row]] = await SceneSet.sequelize.query(
        `UPDATE scene_sets SET visual_language = ${sql}, updated_at = NOW() WHERE id = :id RETURNING visual_language`,
        { replacements: { id: set.id, ...replacements } });
      if (row) set.setDataValue('visual_language', row.visual_language);
    };
    // room_properties, with room_properties_manual so auto-extraction does not overwrite them.
    if (req.body.room_properties) {
      await mergeVisualLanguage(
        `COALESCE(visual_language, '{}'::jsonb) || jsonb_build_object('room_properties', CAST(:rp AS jsonb), 'room_properties_manual', true)`,
        { rp: JSON.stringify(req.body.room_properties) });
    }

    // If description changed, regenerate the base prompt and invalidate image analysis cache
    if (updates.canonical_description) {
      const sceneGenService = require('../services/sceneGenerationService');
      const newPrompt = sceneGenService.buildPrompt(set);
      // Invalidate image analysis so it re-extracts from the new description
      // context; a saved description answers a description review.
      await mergeVisualLanguage(`COALESCE(visual_language, '{}'::jsonb) - 'image_analysis' - 'description_review'`);
      await set.update({ base_runway_prompt: newPrompt });
    } else if (updates.base_still_url && updates.base_still_url !== previousBaseUrl) {
      await noteBaseChanged(SceneSet.sequelize, set.id, { origin: 'replaced', baseUrl: updates.base_still_url });
    }

    res.json({ success: true, data: set });
  } catch (err) {
    console.error('Scene Sets PUT /:id error:', err);
    sendFail(res, err);
  }
});

// ─── Everyday set or event version (Evoni, 2026-10-16) ─────────────────────
// GET  /:id/version-options  { everyday_sets, events } for the chooser
// PUT  /:id/version          { everyday_set_id: null } makes the set everyday;
//                            { everyday_set_id, event_id } makes it that
//                            everyday set's version for that event
//                            (sceneSetVersionService).
const VERSION_FAILED = 'The scene set version could not be read or changed. Nothing was changed.';
const sendVersionError = (res, err, label) => {
  const { SceneSetVersionError } = require('../services/sceneSetVersionService');
  if (err instanceof SceneSetVersionError) return res.status(err.status).json({ success: false, code: err.code, error: err.message });
  // A lock conflict that reached here (C1 PR 2): the retryable answer, never the database's words.
  const { asRetryable, RetryableConflictError } = require('../utils/episodeLocks');
  const retry = asRetryable(err);
  if (retry instanceof RetryableConflictError) return res.status(409).json({ success: false, code: retry.code, error: retry.message });
  // Anything else: a fixed sentence, the error's class in the log; its own text can be the database's.
  console.error(`${label} error: ${require('../services/sceneGenerationService').errorClassOf(err)}`);
  return res.status(500).json({ success: false, error: VERSION_FAILED });
};

router.get('/:id/version-options', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const { versionOptions } = require('../services/sceneSetVersionService');
    return res.json({ success: true, data: await versionOptions(SceneSet.sequelize, req.params.id) });
  } catch (err) {
    return sendVersionError(res, err, 'Scene Sets GET /:id/version-options');
  }
});

// ADMIN only (Evoni, 2026-10-19: this whole part of the site is admin only; the profile audit).
router.put('/:id/version', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { makeEventVersion, makeEveryday } = require('../services/sceneSetVersionService');
    const b = req.body || {};
    const data = b.everyday_set_id == null || b.everyday_set_id === ''
      ? await makeEveryday(SceneSet.sequelize, req.params.id, { returnEvent: b.return_event === true })
      : await makeEventVersion(SceneSet.sequelize, { setId: req.params.id, everydaySetId: b.everyday_set_id, eventId: b.event_id });
    return res.json({ success: true, data });
  } catch (err) {
    return sendVersionError(res, err, 'Scene Sets PUT /:id/version');
  }
});

// ─── POST /:id/description-review — answer a stale-description flag ────────
// Evoni, 2026-10-02: "when a set's base image changes (upload or generate),
// its stored description written by the image analysis should be refreshed
// or flagged" (baseDescriptionService). Body { action }:
//   use_suggested — the new base's analysis description replaces this one;
//   keep          — this description stays, and the flag is cleared.
router.post('/:id/description-review', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const action = req.body?.action;
    if (!['use_suggested', 'keep'].includes(action)) {
      return res.status(400).json({ success: false, error: 'action must be use_suggested or keep' });
    }
    const review = set.visual_language?.description_review || null;
    if (action === 'use_suggested') {
      const suggested = String(review?.suggested || '').trim();
      if (!suggested) {
        return res.status(409).json({ success: false, code: 'NO_SUGGESTION', error: 'There is no description of the new base image yet' });
      }
      await set.update({
        canonical_description: suggested,
        base_runway_prompt: sceneGenService.buildPrompt({ ...set.get({ plain: true }), canonical_description: suggested }),
      });
      await sceneGenService.mergeVisualLanguage(SceneSet, set.id, {
        description_source: { kind: 'image_analysis', source_url: review.base_url || set.base_still_url, text: suggested, at: new Date().toISOString() },
      });
    }
    await writeReview(SceneSet.sequelize, set.id, null);
    const fresh = await SceneSet.findByPk(set.id);
    res.json({ success: true, data: { canonical_description: fresh.canonical_description, visual_language: fresh.visual_language } });
  } catch (err) {
    console.error('Scene Sets POST /:id/description-review error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/refine-description  — AI refine while preserving visual anchors ─

router.post('/:id/refine-description', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured' });

    const { draft } = req.body;
    if (!draft) return res.status(400).json({ error: 'draft is required' });

    // Extract visual anchors from the current image analysis
    const vl = set.visual_language || {};
    const analysis = vl.image_analysis || {};
    const anchors = [];
    if (analysis.wall_color) anchors.push(`wall color: ${analysis.wall_color}`);
    if (analysis.flooring) anchors.push(`flooring: ${analysis.flooring}`);
    if (analysis.spatial_layout) anchors.push(`layout: ${analysis.spatial_layout}`);
    if (analysis.furniture?.length) anchors.push(`furniture: ${analysis.furniture.slice(0, 5).join(', ')}`);
    if (analysis.lighting_fixtures?.length) anchors.push(`lighting: ${analysis.lighting_fixtures.slice(0, 3).join(', ')}`);

    const client = getAnthropicClient();
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 500,
      messages: [{
        role: 'user',
        content: `You are editing a scene description for image generation. The user wants to improve the wording, but MUST preserve the visual identity so existing generated images stay consistent.

CURRENT DESCRIPTION (user's draft to refine):
"${draft}"

${anchors.length > 0 ? `VISUAL ANCHORS (these MUST be preserved — do not change colors, materials, or layout):
${anchors.map(a => `- ${a}`).join('\n')}` : ''}

Rewrite the description to be more vivid and specific while keeping ALL visual details (colors, furniture, layout, lighting, materials) identical. Improve the prose quality, add atmospheric detail, and make it more evocative — but if it says "lavender walls", keep "lavender walls". If it mentions specific furniture, keep those exact items.

Return ONLY the refined description paragraph.`,
      }],
    });

    const refined = response.content?.[0]?.text?.trim() || '';
    res.json({ success: true, refined });
  } catch (err) {
    console.error('Refine description error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/learn-location  — teach show brain about this location ────────

router.post('/:id/learn-location', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    // A parent must be an existing World Location: any value was written
    // after the knowledge entry was made, and a bad one was a 500.
    const parentId = req.body?.parent_location_id || null;
    if (parentId) {
      if (!validateUUID(parentId)) return res.status(400).json({ success: false, error: 'parent_location_id must be a World Location id' });
      const [parentRows] = await SceneSet.sequelize.query('SELECT id FROM world_locations WHERE id = :id AND deleted_at IS NULL',
        { replacements: { id: parentId } });
      if (!parentRows.length) return res.status(400).json({ success: false, error: 'The parent World Location was not found' });
    }
    const set = await SceneSet.findByPk(req.params.id, {
      include: [
        { model: SceneAngle, as: 'angles' },
        ...(require('../models').Show ? [{ model: require('../models').Show, as: 'show' }] : []),
      ],
    });
    if (!set) return res.status(404).json({ error: 'Scene set not found' });

    const models = require('../models');
    const { FranchiseKnowledge, WorldLocation } = models;

    // Create or update WorldLocation
    let worldLoc = set.world_location_id ? await WorldLocation.findByPk(set.world_location_id) : null;
    if (!worldLoc) {
      worldLoc = await WorldLocation.create({
        universe_id: set.universe_id || null,
        name: set.name,
        // A scene set names no city; the caller may (one of the five DREAM
        // cities, else none; wiring map, fix-list item 18).
        city: require('../utils/lalaHome').dreamCityName(req.body?.city),
        description: set.canonical_description || '',
        location_type: set.scene_type === 'EVENT_LOCATION' ? 'exterior' : 'interior',
        sensory_details: {
          sight: set.canonical_description?.slice(0, 200) || '',
          atmosphere: set.visual_language?.image_analysis?.atmosphere || '',
        },
        narrative_role: set.scene_type === 'HOME_BASE' ? 'sanctuary' : 'crossroads',
      });
      await set.update({ world_location_id: worldLoc.id });
    }

    // Create franchise knowledge entry about this location
    const vl = set.visual_language || {};
    const analysis = vl.image_analysis || {};
    const rp = vl.room_properties || {};
    const anglesInfo = (set.angles || []).map(a => a.angle_label).join(', ');

    const knowledgeContent = [
      `LOCATION: ${set.name}`,
      set.canonical_description ? `Description: ${set.canonical_description}` : '',
      set.show?.name ? `Show: ${set.show.name}` : '',
      rp.room_size ? `Room size: ${rp.room_size}` : '',
      analysis.wall_color ? `Wall color: ${analysis.wall_color}` : '',
      analysis.spatial_layout ? `Layout: ${analysis.spatial_layout}` : '',
      analysis.furniture?.length ? `Key furniture: ${analysis.furniture.slice(0, 6).join('; ')}` : '',
      anglesInfo ? `Available angles: ${anglesInfo}` : '',
      set.base_still_url ? `Has base image: yes` : 'Has base image: no',
    ].filter(Boolean).join('\n');

    // Check if entry already exists
    const existing = await FranchiseKnowledge.findOne({
      where: { title: `Location: ${set.name}`, category: 'world', status: 'active' },
    });

    if (existing) {
      await existing.update({ content: knowledgeContent });
    } else {
      await FranchiseKnowledge.create({
        title: `Location: ${set.name}`,
        content: knowledgeContent,
        category: 'world',
        severity: 'important',
        extracted_by: 'system',
        status: 'active',
        source_document: `scene-set-${set.id}`,
      });
    }

    // Link to parent location if specified (checked above); never itself.
    if (parentId && worldLoc && String(parentId) !== String(worldLoc.id)) {
      await worldLoc.update({ parent_location_id: parentId });
    }

    res.json({
      success: true,
      world_location_id: worldLoc.id,
      knowledge_created: !existing,
      message: `${set.name} registered in show brain and world map`,
    });
  } catch (err) {
    console.error('Learn location error:', err);
    sendFail(res, err);
  }
});

// ─── DELETE /:id  — soft-delete a scene set ──────────────────────────────────

// D1 (Evoni, 2026-10-02; §8(hh)): "Deleting a scene set that episodes,
// beats or locations use asks for a replacement set and moves every use
// (episode locations, plan beats, event scene_set_id, defaults) to it;
// deleting without a replacement shows how many uses will be left pointing
// at a removed set."
//   ?replacement_id=<set>  moves every use to that set, then deletes;
//   ?confirm_orphan=true   deletes, leaving the uses (counted in uses_left);
//   neither, on a set in use: 409 SET_IN_USE with the uses.

// GET /:id/uses — where the set is used.
router.get('/:id/uses', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id, { attributes: ['id'] });
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const { countUses } = require('../services/sceneSetUsesService');
    res.json({ success: true, data: await countUses(SceneSet.sequelize, set.id) });
  } catch (err) {
    console.error('Scene Sets GET /:id/uses error:', err);
    sendFail(res, err);
  }
});

// C1, PR 1 (Evoni, 2026-11-24): every check and every write of the delete
// runs in one transaction that holds the set's references in the Place
// order (sceneSetUsesService.withSetLocks: every affected episode FOR
// UPDATE, then its events, then the set rows). Read under those locks, in
// this order: the set still there, the approved base, a locked Place, an
// accepted episode that uses the set, a filmed one. The last two refuse a
// delete with a replacement and "delete anyway" alike. Then the writes, as
// they were. A lock conflict is tried again (three tries, a pause between
// them outside any transaction) and then answers the retryable 409; any
// other failure answers a fixed sentence, never the database's text.
const DELETE_FAILED = 'The scene set could not be deleted. Nothing was changed.';
const DELETE_REFUSED_BY_GENERATION_GUARD = 'This scene set, or one of its angles, has a generation that is in flight or whose outcome is not known yet: it cannot be deleted until that is settled. Nothing was changed.';
// The guard raises SQLSTATE 23514 with a message that begins with its name;
// an ordinary check constraint shares the SQLSTATE but not the prefix.
const isGenerationGuardRefusal = (err) => (err?.original?.code || err?.parent?.code || err?.code) === '23514'
  && /^scene generation guard: /.test(String(err?.original?.message || err?.message || ''));
router.delete('/:id', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  const uses = require('../services/sceneSetUsesService');
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const sequelize = SceneSet.sequelize;
    const replacementId = req.query.replacement_id || req.body?.replacement_id || null;
    const confirmOrphan = String(req.query.confirm_orphan || req.body?.confirm_orphan || '') === 'true';
    const reply = (status, body) => ({ status, body });
    const answer = await uses.withSetLocks(sequelize, { setId: set.id, replacementId }, async ({ transaction, refs }) => {
      // Deleted by another request while this one waited for its locks.
      const [[now]] = await sequelize.query('SELECT deleted_at FROM scene_sets WHERE id = :id', { replacements: { id: set.id }, transaction });
      if (!now || now.deleted_at) return reply(404, { success: false, error: 'Scene set not found' });
      // The location's approved base (S6) is un-approved before its set is
      // deleted: deleting it left the location pointing at a removed set, and
      // no other set there could be approved (audit, 2026-10-15).
      const base = await approvedBase.baseReplaceRefusal(sequelize, set.id, { transaction });
      if (base) return reply(base.status, { success: false, error: base.error, approved_base_of: base.approved_base_of });
      // An event whose episode is accepted keeps its Place: deleting its set,
      // or moving it to a replacement, changed a locked place (seventh audit).
      const locked = await uses.lockedEventsAt(sequelize, set.id, { transaction });
      if (locked.length) {
        const { PLACE_LOCKED_CODE } = require('../utils/placeLock');
        return reply(409, {
          success: false, code: PLACE_LOCKED_CODE, locked_events: locked,
          error: `${locked.map((e) => e.name).join(', ')} ${locked.length === 1 ? 'is' : 'are'} held here and ${locked.length === 1 ? 'its episode is' : 'their episodes are'} accepted: the place is locked, so this set stays.`,
        });
      }
      // An accepted or a filmed episode that uses the set keeps it (throws).
      await uses.assertNoAcceptedOrFilmedUses(sequelize, set.id, { refs, transaction });
      if (replacementId) {
        const moved = await uses.moveUses(sequelize, set.id, replacementId, { transaction });
        await set.destroy({ transaction });
        return reply(200, { success: true, message: 'Scene set deleted; its uses moved to the replacement', moved });
      }
      const count = await uses.countUses(sequelize, set.id, { transaction });
      if (count.total > 0 && !confirmOrphan) {
        return reply(409, {
          success: false, code: 'SET_IN_USE', uses: count,
          error: `This scene set is used ${count.total} time(s). Choose a replacement to move them to, or delete anyway and leave them pointing at a removed set.`,
        });
      }
      // Deleted anyway: its beats keep pointing at it (the Scenes tab names
      // them), but episode links no beat uses are dropped (Evoni, 2026-10-07).
      await set.destroy({ transaction });
      // Its event versions read as everyday sets again (seventh audit).
      await uses.releaseVersions(sequelize, set.id, { transaction });
      const linksDropped = await uses.dropRemovedSetLinks(sequelize, { setId: set.id, transaction });
      return reply(200, { success: true, message: 'Scene set deleted', uses_left: count, links_dropped: linksDropped });
    });
    return res.status(answer.status).json(answer.body);
  } catch (err) {
    if (err instanceof uses.SceneSetUsesError) {
      return res.status(err.status).json({ success: false, code: err.code, error: err.message, ...(err.episodes ? { episodes: err.episodes } : {}) });
    }
    const { isFrozenEpisodeError } = require('../utils/frozenEpisode');
    if (isFrozenEpisodeError(err)) return res.status(409).json(err.toJSON());
    const { asRetryable, RetryableConflictError } = require('../utils/episodeLocks');
    const retry = asRetryable(err);
    if (retry instanceof RetryableConflictError) return res.status(409).json({ success: false, code: retry.code, error: retry.message });
    // The scene generation guard (migration 20261108210100) is the database's
    // own refusal to remove a set, or a set with an angle, whose generation
    // outcome is uncertain or in flight. It stays the authority; its refusal
    // is known by its SQLSTATE and its prefix, and answered with this
    // route's own sentence at the status it always had (500). The trigger's
    // text, which names row ids, is not sent.
    if (isGenerationGuardRefusal(err)) return res.status(500).json({ success: false, error: DELETE_REFUSED_BY_GENERATION_GUARD });
    console.error(`Scene Sets DELETE /:id error: set=${req.params.id} error=${require('../services/sceneGenerationService').errorClassOf(err)}`);
    return res.status(500).json({ success: false, error: DELETE_FAILED });
  }
});

// ─── POST/DELETE /:id/venue-photo  — the venue's own photo ──────────────────
// Evoni, 2026-10-17: "the venue has its own photo", apart from the set's
// main photo. Kept on the set's World Location (venuePhotoService). No
// image model is called, so no rate limit or budget applies.
// One photo per request (fifth audit: the shared field took 20 files, each
// buffered, for one used).
const uploadVenuePhoto = uploadOrRefuse(upload.single('image'));

/** Removes a stored venue photo (best effort): replaced or removed ones stayed in the bucket (fifth audit). */
async function deleteStoredPhoto(url) {
  const host = `${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/`;
  const at = url ? url.indexOf(host) : -1;
  if (at === -1) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: decodeURIComponent(url.slice(at + host.length)) }));
  } catch (err) {
    console.warn('[SceneSets] old venue photo not deleted:', err.message);
  }
}

router.post('/:id/venue-photo', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), uploadVenuePhoto, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    if (!set.world_location_id) {
      return res.status(409).json({ success: false, code: 'NO_LOCATION', error: 'Link this set to its World Location first: the venue photo belongs to the venue.' });
    }
    // The location is checked before anything is stored (fifth audit).
    const [[location]] = await SceneSet.sequelize.query('SELECT id FROM world_locations WHERE id = :id AND deleted_at IS NULL',
      { replacements: { id: set.world_location_id } });
    if (!location) return res.status(404).json({ success: false, error: 'World Location not found' });
    const file = req.file;
    if (!file) return res.status(400).json({ success: false, error: 'No image file provided' });
    // Turned upright (EXIF) and kept whole, at most 1920 wide, as a JPEG: a
    // street photo is not cropped to the stills' 16:9.
    const sharp = require('sharp');
    let body;
    try {
      body = await sharp(file.buffer).rotate().resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
    } catch (err) {
      console.error('Scene Sets venue-photo: not a readable image:', err.message);
      return res.status(400).json({ success: false, error: `${file.originalname || 'The file'} is not a readable image` });
    }
    const key = `world-locations/${set.world_location_id}/venue-photo-${Date.now()}.jpg`;
    await s3.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: body, ContentType: 'image/jpeg', CacheControl: 'max-age=31536000' }));
    const url = `https://${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/${key}`;
    const { writeVenuePhoto } = require('../services/venuePhotoService');
    const written = await writeVenuePhoto(SceneSet.sequelize, set.world_location_id, url);
    if (!written.found) {
      await deleteStoredPhoto(url);
      return res.status(404).json({ success: false, error: 'World Location not found' });
    }
    if (written.previous && written.previous !== url) await deleteStoredPhoto(written.previous);
    res.json({ success: true, data: { world_location_id: set.world_location_id, venue_photo_url: url } });
  } catch (err) {
    console.error('Scene Sets POST /:id/venue-photo error:', err);
    sendFail(res, err);
  }
});

router.delete('/:id/venue-photo', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    if (!set.world_location_id) return res.status(409).json({ success: false, code: 'NO_LOCATION', error: 'This set has no World Location' });
    const { writeVenuePhoto } = require('../services/venuePhotoService');
    const written = await writeVenuePhoto(SceneSet.sequelize, set.world_location_id, null);
    if (!written.found) return res.status(404).json({ success: false, error: 'World Location not found' });
    if (written.previous) await deleteStoredPhoto(written.previous);
    res.json({ success: true, data: { world_location_id: set.world_location_id, venue_photo_url: null } });
  } catch (err) {
    console.error('Scene Sets DELETE /:id/venue-photo error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/upload-base  — upload a custom base image ─────────────────────

// Rate-limited: an upload runs the paid base analysis and style lock.
router.post('/:id/upload-base', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, uploadSceneSetImages, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    if (await refuseApprovedBase(res, set)) return;
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;
    const uploaded = [
      ...(req.files?.images || []),
      ...(req.files?.image || []),
    ].filter(Boolean);
    if (uploaded.length === 0) return res.status(400).json({ success: false, error: 'No image file provided' });

    // An uploaded base is made the shape every still is: turned upright
    // (EXIF), 16:9 at 1920x1080 around its most detailed part, as a JPEG.
    // Stored as given, a portrait photo became a base whose crops were thin
    // bands beside 16:9 angles (fourth audit, 2026-10-15). A picture under
    // 640x360 is too small to be a base.
    const sharp = require('sharp');
    const normalised = [];
    for (const file of uploaded) {
      let meta;
      try {
        meta = await sharp(file.buffer).rotate().metadata();
      } catch (err) {
        console.error('Scene Sets upload-base: not a readable image:', err.message);
        return res.status(400).json({ success: false, error: `${file.originalname || 'The file'} is not a readable image` });
      }
      if ((meta.width || 0) < 640 || (meta.height || 0) < 360) {
        return res.status(400).json({ success: false, error: `${file.originalname || 'The image'} is ${meta.width}x${meta.height}: a base needs at least 640x360` });
      }
      normalised.push(await sharp(file.buffer).rotate()
        .resize(1920, 1080, { fit: 'cover', position: sharp.strategy.attention })
        .jpeg({ quality: 92 })
        .toBuffer());
    }

    const uploadedUrls = [];
    for (let i = 0; i < uploaded.length; i += 1) {
      const file = uploaded[i];
      const ts = Date.now();
      const s3Key = `scene-sets/${set.id}/angles/base/still-${ts}-${i}.jpg`;

      await s3.send(new PutObjectCommand({
        Bucket: S3_BUCKET,
        Key: s3Key,
        Body: normalised[i],
        ContentType: 'image/jpeg',
        CacheControl: 'max-age=31536000',
      }));

      uploadedUrls.push({
        url: `https://${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/${s3Key}`,
        originalName: file.originalname || `Upload ${i + 1}`,
      });
    }

    const primaryUrl = uploadedUrls[0].url;

    const oldBaseUrl = set.base_still_url;
    await set.update({
      base_still_url: primaryUrl,
      base_runway_seed: `uploaded-${Date.now()}`,
      generation_status: 'complete',
      // The base is this upload now: its size is the crops' measure, not the
      // last generated base's (cropHasPixels).
      // Merged: a model comparison copy is found by its comparison_group.
      base_generation: {
        ...(typeof set.base_generation === 'object' && set.base_generation ? set.base_generation : {}),
        source: 'uploaded', width: 1920, height: 1080, uploaded_at: new Date().toISOString(),
      },
    });
    // The angles that are the base picture show the new one; then the old
    // image is deleted (best effort) unless an angle or an approved base
    // still shows it, after the new base is saved (fourth audit, 2026-10-15).
    await sceneGenService.repointBaseAngles(SceneSet.sequelize, set.id, oldBaseUrl, primaryUrl);
    if (oldBaseUrl) await sceneGenService.deleteOldBaseImage(oldBaseUrl, SceneSet.sequelize, { setId: set.id });
    // A description of the old base now drives every prompt: flag it, or
    // mark it for rewriting by the new base's analysis (baseDescriptionService).
    await noteBaseChanged(SceneSet.sequelize, set.id, { origin: 'uploaded', baseUrl: primaryUrl });

    res.json({
      success: true,
      data: {
        stillUrl: primaryUrl,
        seed: set.base_runway_seed,
        uploadedCount: uploadedUrls.length,
      },
    });

    // Background: analyze image and lock style (non-blocking, after response sent)
    if (process.env.ANTHROPIC_API_KEY) {
      try {
        const sceneGenService = require('../services/sceneGenerationService');
        const models = require('../models');
        const freshSet = await SceneSet.findByPk(set.id);
        await sceneGenService.analyzeBaseImage(freshSet, models.SceneSet);
      } catch (bgErr) {
        console.warn('[SceneSets] Background image analysis failed:', bgErr.message);
      }
      // Auto-lock style if not already locked
      const vl = (await SceneSet.findByPk(set.id))?.visual_language || {};
      if (!vl.locked) {
        try {
          const client = getAnthropicClient();
          const styleRes = await client.messages.create({
            model: 'claude-sonnet-4-6',
            max_tokens: 500,
            messages: [{
              role: 'user',
              content: [
                { type: 'image', source: { type: 'url', url: primaryUrl } },
                { type: 'text', text: `Extract the visual style DNA of this room. Return JSON:
{
  "color_palette": ["#hex1", "#hex2", "#hex3", "#hex4", "#hex5"],
  "materials": ["material1", "material2", "material3"],
  "lighting_type": "warm golden / cool daylight / dramatic / soft ambient",
  "design_style": "modern minimalist / art deco / bohemian / etc.",
  "key_textures": ["texture1", "texture2", "texture3"]
}
Return ONLY JSON.` },
              ],
            }],
          });
          const text = styleRes.content?.[0]?.text || '';
          const match = text.match(/\{[\s\S]*\}/);
          if (match) {
            const styleData = JSON.parse(match[0]);
            // Merged into the stored copy, not written back from the one
            // read before the style call (seventh audit: a description
            // review answered meanwhile came back).
            await sceneGenService.mergeVisualLanguage(SceneSet, set.id, { ...styleData, locked: true });
            console.log(`[SceneSets] Auto-locked style on upload: ${styleData.design_style}`);
          }
        } catch (styleErr) {
          console.warn('[SceneSets] Auto style lock on upload failed:', styleErr.message);
        }
      }
    }
  } catch (err) {
    console.error('Scene Sets POST /:id/upload-base error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/analyze-image — on-demand Vision analysis for existing scene sets ──

router.post('/:id/analyze-image', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    if (!set.base_still_url) return res.status(400).json({ error: 'No base image to analyze. Upload an image first.' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured' });

    const client = getAnthropicClient();
    const visionResponse = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1500,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'url', url: set.base_still_url } },
          { type: 'text', text: `Analyze this location image for a luxury fashion show called "Styling Adventures with Lala".

Return a JSON object with these fields:
{
  "description": "2-3 sentence description of the space — layout, key furniture/features, lighting, mood, color palette, materials.",
  "prompt": "A detailed scene generation prompt to recreate this space. Start with the space itself and everything furnishing it, then architectural style, lighting, colors, materials, atmosphere. End with 'No people present.' Under 400 characters.",
  "scene_type": "HOME_BASE | CLOSET | EVENT_LOCATION | TRANSITION | OTHER",
  "mood_tags": ["3-5", "mood", "words"],
  "suggested_angles": [
    {
      "label": "SHORT_UPPERCASE_LABEL",
      "name": "Human-readable name",
      "description": "What this angle shows — specific to THIS location",
      "camera_direction": "Detailed camera instruction. Include position, direction, what should be visible, how to extend the space."
    }
  ]
}

Suggest 4-6 angles that make sense for THIS SPECIFIC location. Do NOT include generic angles that don't fit.
Return ONLY the JSON object, no other text.` },
        ],
      }],
    });

    const text = visionResponse.content?.[0]?.text || '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return res.status(500).json({ error: 'Failed to parse Vision response' });

    const analysis = JSON.parse(jsonMatch[0]);

    // Update scene set with analysis results
    const updates = {};
    if (analysis.description) updates.canonical_description = analysis.description;
    if (analysis.prompt) updates.base_runway_prompt = analysis.prompt;
    // Only a type the database takes: "EXTERIOR" (once offered here) failed
    // the update after the paid call and lost the whole analysis.
    if (SCENE_TYPES.includes(analysis.scene_type)) updates.scene_type = analysis.scene_type;
    if (analysis.mood_tags) updates.mood_tags = analysis.mood_tags;
    if (Object.keys(updates).length > 0) await set.update(updates);
    if (updates.canonical_description) {
      // The description is now the analysis's of the current base.
      await writeReview(SceneSet.sequelize, set.id, null);
      await sceneGenService.mergeVisualLanguage(SceneSet, set.id, {
        description_source: { kind: 'image_analysis', source_url: set.base_still_url, text: String(updates.canonical_description).trim(), at: new Date().toISOString() },
      });
    }

    // The suggested angles replace only the ones still waiting with no
    // image: every angle, generated (paid) ones and the cover included, was
    // hard-deleted (audit, 2026-10-15). A label the set keeps is not added
    // again.
    let createdAngles = [];
    if (analysis.suggested_angles?.length > 0) {
      const { Op } = require('sequelize');
      await SceneAngle.destroy({
        where: { scene_set_id: set.id, still_image_url: null, generation_status: { [Op.in]: ['pending', 'failed'] } },
      });
      const kept = await SceneAngle.findAll({ where: { scene_set_id: set.id }, attributes: ['angle_label', 'sort_order'] });
      const have = new Set(kept.map((a) => a.angle_label));
      const start = kept.reduce((m, a) => Math.max(m, (a.sort_order ?? -1) + 1), 0);
      const fresh = analysis.suggested_angles
        .map((angle, idx) => ({
          scene_set_id: set.id,
          angle_label: (angle.label || 'OTHER').toUpperCase().replace(/[^A-Z_]/g, '').slice(0, 50) || 'OTHER',
          angle_name: angle.name || `Angle ${idx + 1}`,
          angle_description: angle.description || '',
          camera_direction: angle.camera_direction || '',
          generation_status: 'pending',
        }))
        .filter((a) => !have.has(a.angle_label) && have.add(a.angle_label))
        .map((a, i) => ({ ...a, sort_order: start + i }));
      if (fresh.length) createdAngles = await SceneAngle.bulkCreate(fresh, { returning: true });
    }

    res.json({
      success: true,
      analysis,
      updated_fields: Object.keys(updates),
      angles_created: createdAngles.length,
    });
  } catch (err) {
    console.error('Scene Sets POST /:id/analyze-image error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/generate-base  — generate the base scene ─────────────────────

router.post('/:id/generate-base', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    if (set.base_runway_seed && !req.body?.force) {
      return res.status(409).json({
        success: false,
        error: 'Base already generated. Pass { "force": true } to regenerate.',
        seed: set.base_runway_seed,
      });
    }
    if (await refuseApprovedBase(res, set)) return;

    const briefOverrides = readBriefOverrides(req.body?.overrides);
    if (briefOverrides.error) return res.status(400).json({ success: false, error: briefOverrides.error });
    const briefEvent = await readBriefEvent(req.body?.event_id, set);
    if (briefEvent.error) return res.status(briefEvent.status).json({ success: false, error: briefEvent.error });

    // The key the generation needs: the set's base model (Task #2396), or
    // Flux Kontext for an event-dressed version of an approved base (S6).
    const { prepareSceneBrief } = require('../services/sceneBriefService');
    const planned = await prepareSceneBrief(SceneSet.sequelize, set, {
      angleLabel: 'WIDE',
      eventId: briefEvent.value !== undefined ? briefEvent.value : (set.base_generation?.brief?.event_id || null),
      overrides: briefOverrides.value || set.base_generation?.brief?.overrides || {},
    });
    if (planned.mode === 'event_dressing' && !process.env.FAL_KEY) {
      return res.status(503).json({ success: false, error: 'An event-dressed version uses Flux Kontext, which needs FAL_KEY, which is not configured.' });
    }
    const baseModelKey = planned.mode === 'event_dressing' ? sceneGenService.SCENE_DRESSING_MODEL.key : sceneGenService.resolveBaseModel(set);
    const missingKeys = planned.mode === 'event_dressing' ? [] : modelComparison.missingProviderKeys([baseModelKey]);
    if (missingKeys.length) {
      return res.status(503).json({ success: false, error: `Base model ${baseModelKey} needs ${missingKeys.join(', ')}, which is not configured.` });
    }

    if (!(await claimGeneration(res, 'set', set.id, `The base of "${set.name}"`))) return;

    // Return immediately, generate in background
    res.status(202).json({ success: true, data: { status: 'generating', base_model: baseModelKey, message: 'Base generation started in background' } });

    // Background generation
    try {
      const sceneGenService = require('../services/sceneGenerationService');
      const models = require('../models');
      // S2: the overrides the person set on the brief they were shown; S3:
      // the event they chose on it (not given: the base's last choice).
      const genOptions = {};
      if (briefOverrides.value) genOptions.overrides = briefOverrides.value;
      if (briefEvent.value !== undefined) genOptions.eventId = briefEvent.value;
      await sceneGenService.generateBaseScene(set, models, genOptions);
      console.log(`[SceneGen] Base scene for "${set.name}" generation complete`);
    } catch (genErr) {
      console.error(`[SceneGen] Base scene for "${set.name}" failed:`, genErr.message);
      // Approved during the run: the set keeps its approved base. Generated
      // and not saved (PlaceFinalizeRefusal, Generation B1): the set already
      // has its earlier status back, and the reason is on it. Neither is a
      // failed generation.
      const notAFailure = genErr instanceof approvedBase.ApprovedBaseError
        || genErr instanceof sceneGenService.PlaceFinalizeRefusal;
      if (!notAFailure) await set.update({ generation_status: 'failed' });
    }
  } catch (err) {
    console.error('Scene Sets POST /:id/generate-base error:', err);
    if (!res.headersSent) sendFail(res, err);
  }
});

// ─── POST /:id/angles  — add an angle to a scene set ────────────────────────

// ─── POST /:id/suggest-angles  — AI suggests angles for a scene set ─────────

const VALID_ANGLE_LABELS = ['WIDE', 'CLOSET', 'VANITY', 'WINDOW', 'DOORWAY', 'ESTABLISHING', 'ACTION', 'CLOSE', 'OVERHEAD', 'OTHER'];

function buildFallbackAngleSuggestions(set, existingLabels = []) {
  const candidates = [
    {
      angle_label: 'ESTABLISHING',
      angle_name: `${set.name || 'Location'} Overview`,
      camera_direction: 'Wide establishing view from the room edge, framing key architectural landmarks and entrances.',
      description: 'Introduces layout, status cues, and immediate spatial context for scene transitions.',
      beat_affinity: [1, 2],
    },
    {
      angle_label: 'WIDE',
      angle_name: 'Primary Wide',
      camera_direction: 'Three-quarter wide shot covering the main action zone with headroom for movement.',
      description: 'Best for dialogue movement and scene geography while preserving room identity.',
      beat_affinity: [2, 3, 4],
    },
    {
      angle_label: 'DOORWAY',
      angle_name: 'Entrance Frame',
      camera_direction: 'Camera placed near the doorway to capture arrivals and exits with depth into the room.',
      description: 'Supports reveals, interruptions, and social power shifts through threshold staging.',
      beat_affinity: [1, 4],
    },
    {
      angle_label: 'WINDOW',
      angle_name: 'Window Side',
      camera_direction: 'Side angle near windows to use natural backlight and contour faces against the interior.',
      description: 'Useful for reflective beats and visual contrast between interior and exterior mood.',
      beat_affinity: [3, 5],
    },
    {
      angle_label: 'CLOSE',
      angle_name: 'Detail Close',
      camera_direction: 'Tight framing on a key decor plane or character position to emphasize texture and stakes.',
      description: 'Highlights emotional pressure and luxury detail without losing scene continuity.',
      beat_affinity: [4, 5],
    },
  ];

  const existingSet = new Set(existingLabels || []);
  const { KIND_FROM_LABEL } = require('../constants/beatLocations');
  return candidates
    .filter((c) => !existingSet.has(c.angle_label))
    .slice(0, 5)
    .map((c) => ({ ...c, angle_kind: KIND_FROM_LABEL[c.angle_label] || null }));
}

/**
 * Q5 (Evoni, 2026-10-02, §8(hh)): "named spaces (bar, runway, VIP); each can
 * become a suggested angle for the venue's set." The areas of the venue
 * looks of the events that use this set, less those an angle already names.
 */
async function eventAreasForSet(setId, existingNames = []) {
  const { readVenueLook } = require('../services/venueLookService');
  const [rows] = await SceneSet.sequelize.query(
    'SELECT venue_look FROM world_events WHERE scene_set_id = :setId AND venue_look IS NOT NULL AND deleted_at IS NULL',
    { replacements: { setId } });
  const taken = new Set(existingNames.map((n) => String(n || '').trim().toLowerCase()));
  const areas = [];
  for (const r of rows) {
    for (const area of readVenueLook(r.venue_look)?.areas || []) {
      const key = area.toLowerCase();
      if (!taken.has(key)) { taken.add(key); areas.push(area); }
    }
  }
  return areas;
}

const areaSuggestion = (area) => ({
  angle_label: 'OTHER',
  angle_name: area.slice(0, 100),
  camera_direction: `Framed on the ${area} as dressed for the event.`.slice(0, 300),
  description: `The event's ${area}.`.slice(0, 200),
  beat_affinity: [11, 12],
  angle_kind: 'area',
});

router.post('/:id/suggest-angles', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id, {
      include: [{ model: SceneAngle, as: 'angles' }],
    });
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const existingLabels = (set.angles || []).map(a => a.angle_label);
    const sceneType = set.scene_type || 'OTHER';
    const descriptionContext = [
      set.canonical_description,
      set.script_context,
      set.base_runway_prompt,
      set.name ? `Location name: ${set.name}` : null,
      set.scene_type ? `Location type: ${set.scene_type}` : null,
    ].filter(Boolean).join('\n');

    if (!descriptionContext) {
      return res.status(400).json({ success: false, error: 'Add a scene set name or description first' });
    }

    let eventAreas = [];
    try {
      eventAreas = await eventAreasForSet(set.id, (set.angles || []).map((a) => a.angle_name));
    } catch (areaErr) {
      console.error('Scene Sets suggest-angles: event areas load failed:', areaErr.message);
    }
    const { ANGLE_KINDS, KIND_FROM_LABEL } = require('../constants/beatLocations');
    const { CANONICAL_BEATS } = require('../constants/canonicalBeats');

    const prompt = `You are a cinematic director planning camera angles and room coverage for a scene location.

Scene name: ${set.name}
Scene type: ${sceneType}
Description: ${descriptionContext}
${set.mood_tags?.length ? `Mood: ${set.mood_tags.join(', ')}` : ''}
${set.aesthetic_tags?.length ? `Aesthetic: ${set.aesthetic_tags.join(', ')}` : ''}
${existingLabels.length ? `Already created angles: ${existingLabels.join(', ')} — do NOT suggest duplicates of these.` : ''}
${eventAreas.length ? `Event areas to cover, one angle each (angle_kind "area", angle_name the area's name): ${eventAreas.join(', ')}` : ''}

Suggest 4-6 distinct camera angles or room areas for this location. For event spaces, include BOTH different camera angles of the main space AND separate areas/rooms (entrance, outdoor area, interior rooms, etc.).

Valid angle_label values: ${VALID_ANGLE_LABELS.join(', ')}. Use OTHER for non-standard angles.
Valid angle_kind values: ${ANGLE_KINDS.join(', ')}.

The episode's 14 beats:
${CANONICAL_BEATS.map((b) => `${b.number}. ${b.name} (${b.typical_location})`).join('\n')}

Return ONLY a JSON array with objects containing:
- angle_label: one of the valid labels above
- angle_kind: one of the valid kinds above, a zone of the place (front: exterior, entrance, arrival; inside: the main room; back: backstage, private or quiet area; area: a named event area; zone: a named area of a home, e.g. bed area, vanity) or extra (a close-up or other framing)
- angle_name: a short descriptive name (2-4 words, e.g. "Glass Door Entrance")
- camera_direction: detailed camera placement and framing description (1-2 sentences)
- description: what this angle captures and why it matters for storytelling (1 sentence)
- beat_affinity: array of beat numbers 1-14 this angle works best for (e.g. [10, 11])

Return raw JSON only, no markdown or explanation.`;

    let suggestions;
    try {
      const client = getAnthropicClient();
      const message = await client.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: 1500,
        temperature: 0.7,
        messages: [{ role: 'user', content: prompt }],
      });

      const text = message.content[0].text.trim();
      try {
        suggestions = JSON.parse(text);
      } catch {
        // Try to extract JSON array from response
        const match = text.match(/\[[\s\S]*\]/);
        if (match) suggestions = JSON.parse(match[0]);
        else throw new Error('Could not parse AI suggestions');
      }
    } catch (aiErr) {
      console.warn('Scene Sets suggest-angles AI unavailable, using fallback suggestions:', aiErr?.message || aiErr);
      suggestions = [...buildFallbackAngleSuggestions(set, existingLabels), ...eventAreas.map(areaSuggestion)];
      return res.json({
        success: true,
        data: suggestions,
        meta: {
          source: 'fallback',
          warning: 'AI suggestions unavailable; returned default cinematic angle set.',
        },
      });
    }

    // Validate and sanitize
    suggestions = suggestions
      .filter(s => s.angle_label && s.angle_name)
      .map(s => ({
        angle_label: VALID_ANGLE_LABELS.includes(s.angle_label) ? s.angle_label : 'OTHER',
        angle_name: String(s.angle_name).slice(0, 100),
        camera_direction: String(s.camera_direction || '').slice(0, 300),
        description: String(s.description || '').slice(0, 200),
        // The 14 beats (the prompt said 1-5 and this kept 1-10).
        beat_affinity: Array.isArray(s.beat_affinity) ? s.beat_affinity.filter(b => Number.isInteger(b) && b >= 1 && b <= 14) : [],
        angle_kind: ANGLE_KINDS.includes(s.angle_kind) ? s.angle_kind : (KIND_FROM_LABEL[s.angle_label] || null),
      }));
    // Every event area is offered, whether or not the AI named it (Q5).
    const named = new Set(suggestions.map((x) => x.angle_name.trim().toLowerCase()));
    suggestions.push(...eventAreas.filter((a) => !named.has(a.toLowerCase())).map(areaSuggestion));

    res.json({ success: true, data: suggestions });
  } catch (err) {
    console.error('Scene Sets POST /:id/suggest-angles error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/ai-camera-direction  — AI generates camera direction for an angle

router.post('/:id/ai-camera-direction', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const { angle_label, angle_name } = req.body;
    if (!angle_label) return res.status(400).json({ success: false, error: 'angle_label is required' });

    const prompt = `You are a cinematic director. Generate a camera direction for this scene angle.

Scene: ${set.name}
Description: ${set.canonical_description || 'No description available'}
Angle label: ${angle_label}
${angle_name ? `Angle name: ${angle_name}` : ''}

Write a concise camera placement and framing direction (1-2 sentences). Describe where the camera is, what it's facing, and the composition. Return only the direction text, nothing else.`;

    const client = getAnthropicClient();
    const message = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 200,
      temperature: 0.5,
      messages: [{ role: 'user', content: prompt }],
    });

    const direction = message.content[0].text.trim();
    res.json({ success: true, data: { camera_direction: direction } });
  } catch (err) {
    console.error('Scene Sets POST /:id/ai-camera-direction error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles  — add an angle to a scene set ────────────────────────

/**
 * L14 (§8(hh)): an extra framing may name its zone (zone_angle_id): a live
 * zone angle of the same set. Returns an error message, or null.
 */
async function zoneAngleError(setId, kind, zoneAngleId) {
  if (zoneAngleId == null || zoneAngleId === '') return null;
  if (kind !== 'extra') return 'zone_angle_id is only for an extra framing (angle_kind "extra")';
  const { ZONE_KINDS } = require('../constants/beatLocations');
  const zone = await SceneAngle.findOne({ where: { id: zoneAngleId, scene_set_id: setId }, attributes: ['id', 'angle_kind'] })
    .catch((err) => { console.error('Scene Sets zone angle lookup failed:', err.message); return null; });
  if (!zone || !ZONE_KINDS.includes(zone.angle_kind)) return 'zone_angle_id must be a zone of this scene set';
  return null;
}

router.post('/:id/angles', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const {
      angle_name,
      angle_label,
      angle_description,
      beat_affinity,
      camera_direction,
      camera_motion,
      video_duration,
      style_reference_url,
      variation_count,
      angle_kind,
      zone_angle_id,
    } = req.body;

    if (!angle_label || !angle_name) {
      return res.status(400).json({ success: false, error: 'angle_name and angle_label are required' });
    }
    // Q18 (§8(hh)): the angle's kind, beside its free label; L14's zones.
    const { ANGLE_KINDS } = require('../constants/beatLocations');
    if (angle_kind != null && angle_kind !== '' && !ANGLE_KINDS.includes(angle_kind)) {
      return res.status(400).json({ success: false, error: `angle_kind must be one of ${ANGLE_KINDS.join(', ')}` });
    }
    const zoneError = await zoneAngleError(set.id, angle_kind, zone_angle_id);
    if (zoneError) return res.status(400).json({ success: false, error: zoneError });

    const angle = await SceneAngle.create({
      scene_set_id: set.id,
      angle_name,
      angle_label,
      angle_description: angle_description || null,
      beat_affinity: beat_affinity || [],
      camera_direction: camera_direction || null,
      camera_motion: camera_motion || null,
      video_duration: video_duration || null,
      style_reference_url: style_reference_url || null,
      variation_count: variation_count || 1,
      angle_kind: angle_kind || null,
      zone_angle_id: zone_angle_id || null,
      generation_status: 'pending',
    });

    res.status(201).json({ success: true, data: angle });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/generate  — generate a specific angle ────────

router.post('/:id/angles/:angleId/generate', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    // Not while the set's base is being made: the angle would be made from
    // the old base, then the base replaced (fourth audit, 2026-10-15).
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;

    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: set.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });

    const briefOverrides = readBriefOverrides(req.body?.overrides);
    if (briefOverrides.error) return res.status(400).json({ success: false, error: briefOverrides.error });

    if (!process.env.FAL_KEY && !process.env.RUNWAY_ML_API_KEY) {
      return res.status(503).json({ success: false, error: 'No image generation API key configured. Set FAL_KEY (Flux) or RUNWAY_ML_API_KEY (Runway).' });
    }

    // L14 (b): a zone is made from the set's approved base or its base;
    // without either, say so before anything is started.
    if (sceneGenService.needsBase(angle) && !(await sceneGenService.zoneReferenceImage(set, SceneSet.sequelize))) {
      return res.status(409).json({ success: false, code: 'NO_BASE', error: 'Generate or upload this set\'s base first: each zone is made from it, so the zones read as one place.' });
    }

    if (await refuseWhileVideoRuns(res, angle)) return;

    // Mark as generating: one generation of an angle at a time.
    if (!(await claimGeneration(res, 'angle', angle.id, `"${angle.angle_name || angle.angle_label}"`))) return;

    // Return immediately, generate in background
    res.status(202).json({ success: true, data: { status: 'generating', message: 'Generation started in background' } });

    // Background generation
    try {
      const sceneGenService = require('../services/sceneGenerationService');
      const models = require('../models');
      await sceneGenService.generateAngle(angle, set, models, briefOverrides.value ? { overrides: briefOverrides.value } : {});
      console.log(`[SceneGen] Angle ${angle.angle_name} generation complete`);
    } catch (genErr) {
      console.error(`[SceneGen] Angle ${angle.angle_name} generation failed:`, genErr.message);
      const review = angle.quality_review || {};
      review.last_error = genErr.message;
      review.failed_at = new Date().toISOString();
      await angle.update({ generation_status: 'failed', quality_review: review });
    }
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/generate error:', err);
    if (!res.headersSent) sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/generate-video  — on-demand video for an angle ─

router.post('/:id/angles/:angleId/generate-video', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: set.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });
    // Not while its picture (or the base it falls back to) is being made:
    // the clip would move the picture being replaced (fourth audit).
    if (refuseWhileGenerating(res, angle, `"${angle.angle_name || angle.angle_label}"`)) return;
    if (!angle.still_image_url && refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;

    if (!angle.still_image_url && !set.base_still_url) {
      return res.status(400).json({
        success: false,
        error: 'No source image available. Generate the angle still first.',
      });
    }

    // A second click while this angle's video is still queued or running
    // gets that job back, not another paid one.
    const running = await GenerationJob.findOne({
      where: { job_type: 'generate_angle_video', scene_angle_id: angle.id, status: ['queued', 'processing'] },
      order: [['created_at', 'DESC']],
    });
    if (running) {
      return res.status(202).json({ success: true, data: { jobId: running.id, status: running.status, existing: true } });
    }
    const job = await GenerationJob.create({
      job_type: 'generate_angle_video',
      scene_set_id: set.id,
      scene_angle_id: angle.id,
      payload: {},
      // One attempt: a retry after a billed Runway job (a poll timeout, a
      // failed S3 store) paid for the video again (audit, 2026-10-15).
      max_attempts: 1,
    });

    // Note: angle stays 'complete' (still visible) while video generates in background
    res.status(202).json({ success: true, data: { jobId: job.id, status: 'queued' } });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/generate-video error:', err);
    sendFail(res, err);
  }
});

// ─── DELETE /:id/angles/:angleId  — soft-delete a single angle ──────────────

router.delete('/:id/angles/:angleId', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: req.params.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });
    // Not while it is being made: the paid run wrote into a deleted angle
    // (seventh audit; DELETE /:id/angles already refused this).
    if (refuseWhileGenerating(res, angle, 'This angle')) return;
    await angle.destroy();
    res.json({ success: true, message: 'Angle deleted' });
  } catch (err) {
    console.error('Scene Sets DELETE /:id/angles/:angleId error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/upload  — upload image for an angle ───────────

router.post('/:id/angles/:angleId/upload', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('angleId'), uploadSceneSetImages, async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: req.params.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });
    if (refuseWhileGenerating(res, angle, `"${angle.angle_name || angle.angle_label}"`)) return;

    const uploaded = [
      ...(req.files?.images || []),
      ...(req.files?.image || []),
    ].filter(Boolean);
    if (uploaded.length === 0) return res.status(400).json({ success: false, error: 'No image file provided' });

    const file = uploaded[0];
    const ext = file.mimetype === 'image/png' ? 'png'
              : file.mimetype === 'image/webp' ? 'webp'
              : 'jpg';
    const ts = Date.now();
    const s3Key = `scene-sets/${req.params.id}/angles/${angle.id}/still-${ts}.${ext}`;

    await s3.send(new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: s3Key,
      Body: file.buffer,
      ContentType: file.mimetype,
      CacheControl: 'max-age=31536000',
    }));

    const imageUrl = `https://${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/${s3Key}`;
    await angle.update({
      still_image_url: imageUrl,
      generation_status: 'complete',
    });

    res.json({ success: true, data: angle });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/upload error:', err);
    sendFail(res, err);
  }
});

// ─── PATCH /:id/angles/reorder  — reorder angles by sort_order ───────────────

// Registered before PATCH /:id/angles/:angleId, which would otherwise take
// "reorder" as an angle id (every reorder failed).
router.patch('/:id/angles/reorder', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const { order } = req.body; // [{ id: 'uuid', sort_order: 0 }, ...]
    if (!Array.isArray(order) || order.some((item) => item?.id && !validateUUID(item.id))) {
      return res.status(400).json({ success: false, error: 'order must be an array of { id, sort_order } with angle ids' });
    }

    for (const item of order) {
      if (!item.id || typeof item.sort_order !== 'number') continue;
      await SceneAngle.update(
        { sort_order: item.sort_order },
        { where: { id: item.id, scene_set_id: set.id } }
      );
    }

    const angles = await SceneAngle.findAll({
      where: { scene_set_id: set.id },
      order: [['sort_order', 'ASC']],
    });

    res.json({ success: true, data: angles });
  } catch (err) {
    console.error('Scene Sets PATCH /:id/angles/reorder error:', err);
    sendFail(res, err);
  }
});

// ─── PATCH /:id/angles/:angleId  — rename / update angle fields ──────────────

router.patch('/:id/angles/:angleId', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: req.params.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });

    const allowed = ['angle_label', 'angle_name', 'angle_description', 'camera_direction', 'beat_affinity', 'generation_status', 'angle_kind', 'zone_angle_id'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    // An edit may reset an angle (pending) or mark it failed; generating and
    // complete are the generator's. "generating" by hand blocked every start
    // for 15 minutes, and an unknown value was a 500 (audit, 2026-10-15).
    if (updates.generation_status !== undefined && !['pending', 'failed'].includes(updates.generation_status)) {
      return res.status(400).json({ success: false, error: 'generation_status can only be set to pending or failed' });
    }
    // Not while it is being generated: resetting it freed the run's claim,
    // and a second paid generation could start.
    if (updates.generation_status !== undefined && refuseWhileGenerating(res, angle, `"${angle.angle_name || angle.angle_label}"`)) return;
    if (updates.angle_kind !== undefined) {
      const { ANGLE_KINDS } = require('../constants/beatLocations');
      if (updates.angle_kind === '') updates.angle_kind = null;
      if (updates.angle_kind !== null && !ANGLE_KINDS.includes(updates.angle_kind)) {
        return res.status(400).json({ success: false, error: `angle_kind must be one of ${ANGLE_KINDS.join(', ')}` });
      }
    }
    // L14: an extra's zone; an angle that is no longer an extra has none.
    if (updates.zone_angle_id === '') updates.zone_angle_id = null;
    const kindAfter = updates.angle_kind !== undefined ? updates.angle_kind : angle.angle_kind;
    if (kindAfter !== 'extra') {
      if (updates.zone_angle_id) return res.status(400).json({ success: false, error: 'zone_angle_id is only for an extra framing (angle_kind "extra")' });
      if (angle.zone_angle_id) updates.zone_angle_id = null;
    } else if (updates.zone_angle_id !== undefined) {
      if (updates.zone_angle_id === angle.id) return res.status(400).json({ success: false, error: 'An angle cannot be its own zone' });
      const zoneError = await zoneAngleError(req.params.id, 'extra', updates.zone_angle_id);
      if (zoneError) return res.status(400).json({ success: false, error: zoneError });
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: 'No updatable fields provided' });
    }

    // A label that names a different shot: the old camera direction was
    // written for the old shot and would outrank the new label, so it goes
    // (unless this request sets one); the still is the old shot until the
    // angle is regenerated.
    const { shotKey } = require('../services/sceneBriefService');
    const shotChanged = updates.angle_label !== undefined && shotKey(updates.angle_label) !== shotKey(angle.angle_label);
    if (shotChanged && updates.camera_direction === undefined) updates.camera_direction = null;

    // An edit to what the picture shows leaves the still behind it. The flag
    // is kept on the angle (the response alone was lost on reload) and is
    // cleared when the angle is generated again (fourth audit). A rename is
    // not a new picture.
    const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
    const staleFields = [];
    if (shotChanged) staleFields.push('angle_label');
    for (const key of ['angle_description', 'camera_direction', 'angle_kind', 'zone_angle_id']) {
      if (updates[key] !== undefined && !sameText(updates[key], angle[key])) staleFields.push(key);
    }
    const imageStale = Boolean(angle.still_image_url) && staleFields.length > 0;
    if (imageStale) {
      const review = { ...(angle.quality_review || {}) };
      delete review.from_base;
      updates.quality_review = { ...review, stale: { reason: 'edited', fields: staleFields, at: new Date().toISOString() } };
    }

    await angle.update(updates);
    res.json({ success: true, data: angle, image_stale: imageStale });
  } catch (err) {
    console.error('Scene Sets PATCH /:id/angles/:angleId error:', err);
    sendFail(res, err);
  }
});

// ─── DELETE /:id/angles  — delete all angles for a scene set ─────────────────

router.delete('/:id/angles', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    // Not while the base or an angle is being generated: the run would write
    // into angles that are gone, and its cost is spent (fourth audit).
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;
    const angles = await SceneAngle.findAll({ where: { scene_set_id: set.id } });
    const busy = angles.find((a) => generationClaim.isLiveGeneration(a));
    if (busy && refuseWhileGenerating(res, busy, `The angle "${busy.angle_name || busy.angle_label}"`)) return;
    const count = await SceneAngle.destroy({ where: { scene_set_id: set.id } });
    res.json({ success: true, message: `Deleted ${count} angles` });
  } catch (err) {
    console.error('Scene Sets DELETE /:id/angles error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/review  — submit manual quality review ───────

router.post('/:id/angles/:angleId/review', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: req.params.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });

    const { categories, notes } = req.body;
    if (!categories || !Array.isArray(categories)) {
      return res.status(400).json({ success: false, error: 'categories must be an array of artifact category keys' });
    }

    const review = artifactService.createManualReview(categories, notes || null);

    await angle.update({
      quality_review: review,
      quality_score: review.qualityScore,
      artifact_flags: review.flags,
    });

    res.json({ success: true, data: { review, refinedPromptSuffix: review.refinedPromptSuffix } });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/review error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/analyze  — run auto quality analysis ─────────

router.post('/:id/angles/:angleId/analyze', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: req.params.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });
    if (!angle.still_image_url) {
      return res.status(400).json({ success: false, error: 'No still image to analyze' });
    }

    const analysis = await artifactService.analyzeImageQuality(angle.still_image_url);

    await angle.update({
      quality_score: analysis.qualityScore,
      artifact_flags: analysis.flags,
    });

    res.json({ success: true, data: analysis });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/analyze error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/regenerate  — regenerate with refined prompt ──

router.post('/:id/angles/:angleId/regenerate', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), async (req, res) => {
  let claimed = null;
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    // Not while the set's base is being made: the angle would be made from
    // the old base, then the base replaced (fourth audit, 2026-10-15).
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;

    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: set.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });

    // Accept artifact categories to address, or use previously flagged ones
    const categories = refineCategories(req.body.categories, angle);

    if (categories.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No artifact categories specified. Submit a review first or pass categories in the request body.',
      });
    }

    const briefOverrides = readBriefOverrides(req.body?.overrides);
    if (briefOverrides.error) return res.status(400).json({ success: false, error: briefOverrides.error });

    // Nothing the prompt can fix: refused before anything is claimed or paid.
    if (require('../services/artifactDetectionService').refineFixes(categories).length === 0) {
      return res.status(400).json({ success: false, code: 'NO_FIXES', error: `No fix is known for ${categories.join(', ')}. Generate the angle again instead.` });
    }
    if (await refuseWhileVideoRuns(res, angle)) return;
    // One generation of an angle at a time (a double click paid twice).
    if (!(await claimGeneration(res, 'angle', angle.id, `"${angle.angle_name || angle.angle_label}"`))) return;
    claimed = angle.id;

    const result = await sceneGenService.regenerateAngleRefined(
      angle, set, categories, { SceneAngle, SceneSet }, briefOverrides.value ? { overrides: briefOverrides.value } : {}
    );

    res.json({ success: true, data: result });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/regenerate error:', err);
    // A refusal before the generation began leaves no angle generating.
    if (claimed) {
      await SceneAngle.update({ generation_status: 'failed' }, { where: { id: claimed, generation_status: 'generating' } })
        .catch((updateErr) => console.error('Scene Sets regenerate: could not release the angle:', updateErr.message));
    }
    res.status(err.status || (isBudgetError(err) ? 429 : 500)).json({ success: false, code: err.code, error: err.message });
  }
});

// ─── POST /:id/angles/:angleId/post-process  — run post-processing pipeline ─

// Rate-limited: it uploads to Cloudinary, a paid service (fourth audit).
router.post('/:id/angles/:angleId/post-process', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: set.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });

    if (!angle.still_image_url) {
      return res.status(400).json({ success: false, error: 'No generated assets to post-process' });
    }

    // Only the known options, each a number in its range or a boolean: the
    // FFmpeg values go into its filter graph (fourth audit, 2026-10-15).
    const { options, error: optionsError } = postProcessService.readPostProcessOptions(req.body);
    if (optionsError) return res.status(400).json({ success: false, error: optionsError });

    const result = await postProcessService.processAngleAssets(angle, set, { SceneAngle }, options);
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/post-process error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/angles/:angleId/auto-refine  — queue auto-refinement ─────────

router.post('/:id/angles/:angleId/auto-refine', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), async (req, res) => {
  if (refinementUnavailable(res)) return undefined;   // refuse before any state change
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    // Not while the set's base is being made: the angle would be made from
    // the old base, then the base replaced (fourth audit, 2026-10-15).
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;

    const angle = await SceneAngle.findOne({
      where: { id: req.params.angleId, scene_set_id: set.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });

    // The same categories as Refine (an array of names, else the flagged
    // ones): a non-array was taken as-is.
    const categories = refineCategories(req.body?.categories, angle);

    if (categories.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No artifact categories to refine against. Run analysis or submit a review first.',
      });
    }
    // Queued passes regenerate the angle: not while it is being generated.
    if (refuseWhileGenerating(res, angle, `"${angle.angle_name || angle.angle_label}"`)) return;

    const job = await refinementQueue.addRefinementJob({
      angleId: angle.id,
      sceneSetId: set.id,
      artifactCategories: categories,
      pass: 1,
      // The picture this chain refines (one chain per picture).
      attempt: angle.generation_attempt || 0,
      qualityThreshold: req.body.qualityThreshold || refinementQueue.QUALITY_THRESHOLD,
      runPostProcessing: req.body.runPostProcessing !== false,
    });

    res.json({ success: true, data: { jobId: job.id, pass: 1, maxPasses: refinementQueue.MAX_REFINEMENT_PASSES, ...(job.duplicate ? { existing: true } : {}) } });
  } catch (err) {
    console.error('Scene Sets POST /:id/angles/:angleId/auto-refine error:', err);
    sendFail(res, err);
  }
});

// ─── GET /refinement-queue/stats  — refinement queue statistics ──────────────

router.get('/refinement-queue/stats', requireAuth, async (req, res) => {
  if (refinementUnavailable(res)) return undefined;   // refuse before any state change
  try {
    const stats = await refinementQueue.getQueueStats();
    res.json({ success: true, data: stats });
  } catch (err) {
    console.error('Scene Sets GET /refinement-queue/stats error:', err);
    sendFail(res, err);
  }
});

// ─── GET /refinement-queue/jobs/:jobId  — get refinement job status ──────────

router.get('/refinement-queue/jobs/:jobId', requireAuth, async (req, res) => {
  if (refinementUnavailable(res)) return undefined;   // refuse before any state change
  try {
    const job = await refinementQueue.getRefinementJob(req.params.jobId);
    if (!job) return res.status(404).json({ success: false, error: 'Job not found' });

    const state = await job.getState();
    const progress = job.progress();

    res.json({
      success: true,
      data: {
        id: job.id,
        state,
        progress,
        data: job.data,
        result: job.returnvalue,
        failedReason: job.failedReason,
      },
    });
  } catch (err) {
    console.error('Scene Sets GET /refinement-queue/jobs/:jobId error:', err);
    sendFail(res, err);
  }
});

// ─── GET /by-type/:sceneType  — filter by scene_type ─────────────────────────

router.get('/by-type/:sceneType', requireAuth, async (req, res) => {
  try {
    const validTypes = ['HOME_BASE', 'CLOSET', 'EVENT_LOCATION', 'TRANSITION', 'OTHER'];
    const sceneType = req.params.sceneType.toUpperCase();

    if (!validTypes.includes(sceneType)) {
      return res.status(400).json({
        success: false,
        error: `Invalid scene_type. Must be one of: ${validTypes.join(', ')}`,
      });
    }

    const sets = await SceneSet.findAll({
      where: { scene_type: sceneType },
      include: [{ model: SceneAngle, as: 'angles' }],
      order: [['name', 'ASC']],
    });

    res.json({ success: true, count: sets.length, data: sets });
  } catch (err) {
    console.error('Scene Sets GET /by-type/:sceneType error:', err);
    sendFail(res, err);
  }
});

// ─── GET /for-beat/:beatNumber  — scene sets + angles for a given beat ───────

router.get('/for-beat/:beatNumber', requireAuth, async (req, res) => {
  try {
    const beatNumber = parseInt(req.params.beatNumber, 10);
    if (isNaN(beatNumber)) {
      return res.status(400).json({ success: false, error: 'beatNumber must be an integer' });
    }

    // Op.contains on JSONB array — requires Sequelize v5+
    // Fallback: sequelize.literal if Op.contains doesn't work with your setup
    let sets;
    try {
      sets = await SceneSet.findAll({
        where: {
          event_compatibility: { [Op.contains]: [beatNumber] },
        },
        include: [{
          model: SceneAngle,
          as: 'angles',
          where: {
            beat_affinity: { [Op.contains]: [beatNumber] },
          },
          required: false,
        }],
        order: [['name', 'ASC']],
      });
    } catch (opErr) {
      // Fallback: raw SQL literal for JSONB contains
      console.warn('Op.contains failed, using raw SQL fallback:', opErr.message);
      const { sequelize } = require('../models');
      sets = await SceneSet.findAll({
        where: sequelize.literal(`event_compatibility @> '${JSON.stringify([beatNumber])}'::jsonb`),
        include: [{
          model: SceneAngle,
          as: 'angles',
          where: sequelize.literal(`"angles"."beat_affinity" @> '${JSON.stringify([beatNumber])}'::jsonb`),
          required: false,
        }],
        order: [['name', 'ASC']],
      });
    }

    res.json({ success: true, beat: beatNumber, count: sets.length, data: sets });
  } catch (err) {
    console.error('Scene Sets GET /for-beat/:beatNumber error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/brief  — the Scene Brief shown before a paid generation (S2) ─
// "The Scene Brief is shown before any paid generation, each line labelled
// "From venue", "From event", or "Your override", with missing essentials
// flagged." (Evoni, 2026-09-30; EVENT_EPISODE_FLOW.md §8(dd).) Read-only: it
// builds the brief the generation would send, with the overrides the person
// is editing (body.overrides; without them, the base's saved overrides), for
// the base (no angle_id) or one angle (angle_id). The base's estimate comes
// from its model's rate; an angle's provider path is chosen at generation
// time, so it has none.
router.post('/:id/brief', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const briefOverrides = readBriefOverrides(req.body?.overrides);
    if (briefOverrides.error) return res.status(400).json({ success: false, error: briefOverrides.error });
    // S3: the base's event is chosen explicitly (event_id); an angle's is
    // its base's, so event_id is not taken for an angle.
    const briefEvent = req.body?.angle_id ? { value: undefined } : await readBriefEvent(req.body?.event_id, set);
    if (briefEvent.error) return res.status(briefEvent.status).json({ success: false, error: briefEvent.error });

    // A description edited and not yet saved (the regenerate-with-new-
    // description flow saves it with the generation): shown in the brief
    // as the place's description, never written here.
    const draft = typeof req.body?.canonical_description === 'string'
      ? { ...set.get({ plain: true }), canonical_description: req.body.canonical_description }
      : set;

    const { prepareSceneBrief, briefToPrompt } = require('../services/sceneBriefService');
    let options;
    let estimate = null;
    let angle = null;
    if (req.body?.angle_id) {
      angle = await SceneAngle.findOne({ where: { id: req.body.angle_id, scene_set_id: set.id } });
      if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });
      // refine: the artifact-review regenerate (regenerateAngleRefined), which
      // also adds the fixes for the flagged problems to this brief.
      options = req.body?.refine
        ? sceneGenService.refinedBriefOptions(angle, draft, { overrides: briefOverrides.value })
        : sceneGenService.angleBriefOptions(angle, draft, {
          overrides: briefOverrides.value, zoneAngle: await sceneGenService.extraZoneAngle(angle, SceneAngle),
        }).options;
    } else {
      const saved = set.base_generation?.brief || null;
      options = {
        angleLabel: 'WIDE',
        eventId: briefEvent.value !== undefined ? briefEvent.value : (saved?.event_id || null),
        overrides: briefOverrides.value || saved?.overrides || {},
      };
    }
    const brief = await prepareSceneBrief(SceneSet.sequelize, draft, options);
    // L14 (b): a zone is one Flux Kontext edit of the set's approved base (or
    // its base), priced like a dressing; reference null = no base yet.
    const zone = angle ? sceneGenService.zoneOf(angle) : null;
    let reference = null;
    if (zone) {
      reference = await sceneGenService.zoneReferenceImage(set, SceneSet.sequelize);
      const e = sceneGenService.estimateDressingCost();
      estimate = { usd: e.usd, priced: e.priced, model: e.model, base_model: sceneGenService.SCENE_DRESSING_MODEL.key };
    } else if (angle && !req.body?.refine) {
      // An angle: priced as generateAngle will make it (a crop is free).
      estimate = sceneGenService.estimateAngleCost(angle, set);
    }
    if (!angle) {
      // S6: an event-dressed version is priced as its Flux Kontext edit.
      if (brief.mode === 'event_dressing') {
        const e = sceneGenService.estimateDressingCost();
        estimate = { usd: e.usd, priced: e.priced, model: e.model, base_model: sceneGenService.SCENE_DRESSING_MODEL.key };
      } else {
        const modelKey = sceneGenService.resolveBaseModel(set);
        const e = sceneGenService.estimateBaseStillCost(modelKey);
        estimate = { usd: e.usd, priced: e.priced, model: e.model, base_model: modelKey };
      }
    }
    res.json({
      success: true,
      data: {
        target: zone
          ? { kind: 'zone', zone_kind: zone.kind, angle_id: angle.id, angle_label: angle.angle_label, angle_name: angle.angle_name, reference_image_url: reference?.url || null, reference_source: reference?.source || null }
          : (angle ? { kind: 'angle', angle_id: angle.id, angle_label: angle.angle_label, angle_name: angle.angle_name } : { kind: 'base' }),
        brief,
        // A refine's prompt carries the fixes for the angle's flagged problems.
        prompt: angle && req.body?.refine
          ? sceneGenService.refinePrompt(briefToPrompt(brief), refineCategories(req.body.categories, angle))
          : briefToPrompt(brief),
        estimate,
      },
    });
  } catch (err) {
    console.error('Scene Sets POST /:id/brief error:', err);
    sendFail(res, err);
  }
});

// ─── GET /:id/preview-prompt  — preview the AI prompt without generating ─────

router.get('/:id/preview-prompt', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const angleLabel = (req.query.angle || 'WIDE').toUpperCase();
    // The Scene Brief (S1): the place from the set and its World Location,
    // the event only when one is named (?event_id=), the shot, the environment.
    const { prepareSceneBrief, briefToPrompt } = require('../services/sceneBriefService');
    const brief = await prepareSceneBrief(SceneSet.sequelize, set, {
      angleLabel,
      continuity: angleLabel !== 'WIDE' && angleLabel !== 'OTHER',
      eventId: req.query.event_id || null,
    });
    const prompt = briefToPrompt(brief);
    const videoPrompt = sceneGenService.buildVideoPrompt(set, angleLabel);
    const negativePrompt = sceneGenService.NEGATIVE_PROMPT;

    res.json({
      success: true,
      data: {
        brief,
        prompt,
        videoPrompt,
        negativePrompt,
        promptLength: prompt.length,
        angleLabel,
      },
    });
  } catch (err) {
    console.error('Scene Sets GET /:id/preview-prompt error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/cascade-regenerate  — save + regen base + all angles ──────────

router.post('/:id/cascade-regenerate', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    if (await refuseApprovedBase(res, set)) return;

    const briefOverrides = readBriefOverrides(req.body?.overrides);
    if (briefOverrides.error) return res.status(400).json({ success: false, error: briefOverrides.error });
    const briefEvent = await readBriefEvent(req.body?.event_id, set);
    if (briefEvent.error) return res.status(briefEvent.status).json({ success: false, error: briefEvent.error });

    // Mark as generating: one regeneration of the set at a time. The claim
    // comes first: a refused regeneration (409) saved the new description
    // anyway, without the pictures made from it (fourth audit, 2026-10-15).
    const statusBefore = set.generation_status && set.generation_status !== 'generating' ? set.generation_status : (set.base_still_url ? 'complete' : 'pending');
    if (!(await claimGeneration(res, 'set', set.id, `"${set.name}"`))) return;

    let job;
    try {
      if (req.body.canonical_description !== undefined) {
        await set.update({ canonical_description: req.body.canonical_description });
      }
      // S2: the base takes the overrides; its angles inherit them from the
      // base's brief. S3: likewise the event chosen on the brief.
      const payload = { force: true };
      if (briefOverrides.value) payload.overrides = briefOverrides.value;
      if (briefEvent.value !== undefined) payload.event_id = briefEvent.value;
      job = await GenerationJob.create({
        job_type: 'cascade_regenerate',
        scene_set_id: set.id,
        payload,
        // One attempt: a retry (a failure after the paid base, or a worker
        // restart mid-run) paid for the base and every angle again (fourth
        // audit, 2026-10-15).
        max_attempts: 1,
      });
    } catch (queueErr) {
      // Nothing was queued: the set is not left generating.
      await SceneSet.update({ generation_status: statusBefore }, { where: { id: set.id, generation_status: 'generating' } })
        .catch((releaseErr) => console.error('Scene Sets cascade: could not release the set:', releaseErr.message));
      throw queueErr;
    }

    res.status(202).json({ success: true, data: { jobId: job.id, status: 'queued' } });
  } catch (err) {
    console.error('Scene Sets POST /:id/cascade-regenerate error:', err);
    sendFail(res, err);
  }
});

// ─── GET /jobs/set/:setId  — get all active jobs for a scene set ─────────────
// IMPORTANT: This must be defined BEFORE /jobs/:jobId to prevent "set" being
// captured as a :jobId parameter.

router.get('/jobs/set/:setId', requireAuth, validateUUIDParam('setId'), async (req, res) => {
  try {
    if (!GenerationJob) return res.json({ success: true, data: [] });
    const jobs = await GenerationJob.findAll({
      where: {
        scene_set_id: req.params.setId,
        status: ['queued', 'processing'],
      },
      order: [['created_at', 'ASC']],
    });

    res.json({ success: true, data: jobs });
  } catch (err) {
    if (err.message?.includes('does not exist')) return res.json({ success: true, data: [] });
    console.error('Scene Sets GET /jobs/set/:setId error:', err);
    sendFail(res, err);
  }
});

// ─── GET /jobs/:jobId  — poll a single job status ────────────────────────────

router.get('/jobs/:jobId', requireAuth, validateUUIDParam('jobId'), async (req, res) => {
  try {
    if (!GenerationJob) {
      return res.status(404).json({ success: false, error: 'Generation jobs not available' });
    }
    const job = await GenerationJob.findByPk(req.params.jobId);
    if (!job) return res.status(404).json({ success: false, error: 'Job not found' });

    res.json({
      success: true,
      data: {
        id: job.id,
        job_type: job.job_type,
        status: job.status,
        scene_set_id: job.scene_set_id,
        scene_angle_id: job.scene_angle_id,
        result: job.result,
        error: job.error,
        attempts: job.attempts,
        started_at: job.started_at,
        completed_at: job.completed_at,
        created_at: job.created_at,
      },
    });
  } catch (err) {
    // Return 404 instead of 500 to stop polling loops
    if (err.message?.includes('does not exist') || err.message?.includes('relation')) {
      return res.status(404).json({ success: false, error: 'Job not found — table may not exist' });
    }
    console.error('Scene Sets GET /jobs/:jobId error:', err);
    sendFail(res, err);
  }
});


// ─── PATCH /:id/cover-angle  — set persistent cover image ───────────────────

router.patch('/:id/cover-angle', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const { angle_id } = req.body;
    if (angle_id && !validateUUID(angle_id)) return res.status(400).json({ success: false, error: 'angle_id must be an angle id' });

    // Allow null to clear cover
    if (angle_id) {
      const angle = await SceneAngle.findOne({
        where: { id: angle_id, scene_set_id: set.id },
      });
      if (!angle) return res.status(400).json({ success: false, error: 'Angle does not belong to this set' });
    }

    await set.update({ cover_angle_id: angle_id || null });
    res.json({ success: true, data: set });
  } catch (err) {
    console.error('Scene Sets PATCH /:id/cover-angle error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/promote-to-base  — use an angle image as the new base ────────

// ─── POST/DELETE /:id/approve-base  — the location's approved base (S6) ─────
// Evoni approves a set's base as its World Location's permanent base from
// Scene Sets (answer 4); nothing is approved automatically. Event-dressed
// versions at that location are then made from it, and the base is not
// replaced until it is un-approved (answer 3).

router.post('/:id/approve-base', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const result = await approvedBase.approveBase(SceneSet.sequelize, set);
    if (result.error) return res.status(result.status).json({ success: false, error: result.error });
    res.json({ success: true, data: { approved_base: result.location } });
  } catch (err) {
    console.error('Scene Sets POST /:id/approve-base error:', err);
    sendFail(res, err);
  }
});

router.delete('/:id/approve-base', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const result = await approvedBase.unapproveBase(SceneSet.sequelize, set);
    if (result.error) return res.status(result.status).json({ success: false, error: result.error });
    res.json({ success: true, data: { unapproved: result.location } });
  } catch (err) {
    console.error('Scene Sets DELETE /:id/approve-base error:', err);
    sendFail(res, err);
  }
});

// ─── Time and season variants of the everyday look ───────────────────────────
// Evoni, 2026-10-15 (docs/VENUE_EVERYDAY_AND_EVENT_LOOKS_PLAN.md step 2):
// a venue's everyday look at each time of day (a re-light of it) and in each
// season (a re-season of its Front view). :id is the location's everyday set
// (its approved base); locationLookVariantService holds the rules.
const lookVariantError = (res, err, label) => {
  const { LookVariantError } = require('../services/locationLookVariantService');
  if (err instanceof LookVariantError) return res.status(err.status).json({ success: false, code: err.code, error: err.message });
  console.error(`Scene Sets ${label} error:`, err);
  return sendFail(res, err);
};
const variantUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPEG, PNG, and WebP images are allowed'));
  },
}).fields([{ name: 'image', maxCount: 1 }, { name: 'images', maxCount: 1 }]);
// A refused file (type, size) answers 400 with its reason, not a server error.
const variantUploadOr400 = (req, res, next) => variantUpload(req, res, (err) => {
  if (!err) return next();
  console.error('Scene Sets look variant upload refused:', err.message);
  const tooBig = err.code === 'LIMIT_FILE_SIZE';
  return res.status(400).json({ success: false, code: tooBig ? 'FILE_TOO_LARGE' : 'BAD_FILE', error: tooBig ? 'The image is larger than 10 MB' : err.message });
});

router.get('/:id/look-variants', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const { listVariants } = require('../services/locationLookVariantService');
    res.json({ success: true, data: await listVariants(SceneSet.sequelize, req.params.id) });
  } catch (err) {
    lookVariantError(res, err, 'GET /:id/look-variants');
  }
});

router.post('/:id/look-variants/:kind/:value/estimate', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const { planVariant } = require('../services/locationLookVariantService');
    res.json({ success: true, data: await planVariant(SceneSet.sequelize, { setId: req.params.id, kind: req.params.kind, value: req.params.value }) });
  } catch (err) {
    lookVariantError(res, err, 'POST /:id/look-variants/estimate');
  }
});

router.post('/:id/look-variants/:kind/:value/generate', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const { startVariant } = require('../services/locationLookVariantService');
    const { result, run } = await startVariant(SceneSet.sequelize, { setId: req.params.id, kind: req.params.kind, value: req.params.value });
    res.status(202).json({ success: true, data: result });
    await run();
  } catch (err) {
    if (!res.headersSent) return lookVariantError(res, err, 'POST /:id/look-variants/generate');
    console.error('Scene Sets look variant generate error after reply:', err);
  }
});

router.post('/:id/look-variants/:kind/:value/upload', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), variantUploadOr400, async (req, res) => {
  try {
    const file = [...(req.files?.images || []), ...(req.files?.image || [])][0];
    if (!file) return res.status(400).json({ success: false, error: 'No image file provided' });
    const { uploadVariant } = require('../services/locationLookVariantService');
    const { kind, value } = req.params;
    const storeImage = async (set) => {
      const ext = file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
      const key = `scene-sets/${set.id}/variants/${kind}-${value}-${Date.now()}.${ext}`;
      await s3.send(new PutObjectCommand({
        Bucket: S3_BUCKET, Key: key, Body: file.buffer, ContentType: file.mimetype, CacheControl: 'max-age=31536000',
      }));
      return `https://${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/${key}`;
    };
    res.json({ success: true, data: await uploadVariant(SceneSet.sequelize, { setId: req.params.id, kind, value, storeImage }) });
  } catch (err) {
    lookVariantError(res, err, 'POST /:id/look-variants/upload');
  }
});

router.delete('/:id/look-variants/:kind/:value', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { removeVariant } = require('../services/locationLookVariantService');
    res.json({ success: true, data: await removeVariant(SceneSet.sequelize, { setId: req.params.id, kind: req.params.kind, value: req.params.value }) });
  } catch (err) {
    lookVariantError(res, err, 'DELETE /:id/look-variants');
  }
});

router.post('/:id/promote-to-base', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    if (await refuseApprovedBase(res, set)) return;
    const { angle_id } = req.body;
    if (!angle_id || !validateUUID(angle_id)) return res.status(400).json({ success: false, error: 'angle_id must be an angle id' });

    const angle = await SceneAngle.findOne({
      where: { id: angle_id, scene_set_id: set.id },
    });
    if (!angle) return res.status(404).json({ success: false, error: 'Angle not found' });
    if (!angle.still_image_url) return res.status(400).json({ success: false, error: 'Angle has no image' });
    // A base run (generate-base, a cascade) would overwrite the promoted
    // base after the other angles were reset (fourth audit, 2026-10-15).
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;
    // Promoting resets the other angles: one being generated now would have
    // its claim freed and its result land on a reset angle (audit, 2026-10-15).
    const running = await SceneAngle.count({ where: { scene_set_id: set.id, generation_status: 'generating' } });
    if (running > 0) {
      return res.status(409).json({ success: false, code: 'ALREADY_GENERATING', error: `${running} angle(s) of this set are being generated. Wait for them to finish.` });
    }

    // Promote angle image to base
    await set.update({
      base_still_url: angle.still_image_url,
      base_runway_seed: `promoted-${Date.now()}`,
    });
    // The cached image analysis is kept: it is keyed by the image it read
    // (analyzeBaseImage re-analyses a new base_still_url), and its text tells
    // a description the analysis wrote from one the person wrote.
    await noteBaseChanged(SceneSet.sequelize, set.id, { origin: 'promoted', baseUrl: angle.still_image_url });

    // Reset all OTHER angles to pending (they need to regenerate from new
    // base). Each picture goes into its generation history first, as a
    // reject keeps it: the paid stills were dropped with no trace (fourth
    // audit, 2026-10-15). Their enhanced copies and checks go with them.
    const { Op } = require('sequelize');
    const others = await SceneAngle.findAll({ where: { scene_set_id: set.id, id: { [Op.ne]: angle_id } } });
    for (const other of others) {
      const review = { ...(other.quality_review || {}) };
      const history = Array.isArray(review.generation_history) ? [...review.generation_history] : [];
      if (other.still_image_url) {
        history.push({ url: other.still_image_url, replaced_at: new Date(), reason: `Base replaced by promoting ${angle.angle_label}`, attempt: other.generation_attempt });
      }
      review.generation_history = history;
      await other.update({
        generation_status: 'pending', still_image_url: null, video_clip_url: null,
        quality_score: null, artifact_flags: [], enhanced_still_url: null, enhanced_video_url: null, post_processing_status: null,
        quality_review: review,
      });
    }

    console.log(`[SceneSets] Promoted angle ${angle.angle_label} to base for ${set.name}`);

    // Trigger re-analysis in background
    if (process.env.ANTHROPIC_API_KEY) {
      try {
        const sceneGenService = require('../services/sceneGenerationService');
        const models = require('../models');
        const freshSet = await SceneSet.findByPk(set.id);
        sceneGenService.analyzeBaseImage(freshSet, models.SceneSet).catch(err => console.warn('[SceneSets] Background image analysis failed:', err?.message));
      } catch (analysisErr) {
        console.warn('[SceneSets] Background image analysis could not start:', analysisErr.message);
      }
    }

    res.json({
      success: true,
      message: `${angle.angle_label} promoted to base. Other angles reset to pending.`,
      new_base: angle.still_image_url,
    });
  } catch (err) {
    console.error('Scene Sets POST /:id/promote-to-base error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/episodes  — link episodes to a scene set ────────────────────

router.post('/:id/episodes', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const { episode_ids } = req.body;
    if (!Array.isArray(episode_ids) || episode_ids.length === 0) {
      return res.status(400).json({ success: false, error: 'episode_ids array is required' });
    }
    if (idListError('episode_ids', episode_ids)) return res.status(400).json({ success: false, error: idListError('episode_ids', episode_ids) });
    // Each episode exists and, for a set of a show, is that show's (audit,
    // 2026-10-15: any show's episode was linked; a bad id was a 500).
    const badEpisodes = await episodesError(episode_ids, set.show_id);
    if (badEpisodes) return res.status(400).json({ success: false, error: badEpisodes });

    // C2 PR 3: the episodes first, in one ascending statement, then the
    // set's row, live only and never waited for while an episode row is
    // held. The set was read above without a lock, so it could be removed
    // between that read and these links.
    const { inEpisodeFirstTransaction, holdLiveSet } = require('../services/eventPlaceSync');
    const { lockEpisodes, RetryableConflictError } = require('../utils/episodeLocks');
    let setGone = false;
    try {
      await inEpisodeFirstTransaction(SceneSet.sequelize, async (transaction) => {
        setGone = false;
        await lockEpisodes(SceneSet.sequelize, episode_ids, { transaction, mode: 'share' });
        if (!await holdLiveSet(SceneSet.sequelize, set.id, { transaction, nowait: true })) { setGone = true; return; }
        for (const episodeId of episode_ids) {
          await SceneSetEpisode.findOrCreate({
            where: { scene_set_id: set.id, episode_id: episodeId },
            defaults: { scene_set_id: set.id, episode_id: episodeId },
            transaction,
          });
        }
      });
    } catch (err) {
      if (err instanceof RetryableConflictError) {
        console.error(`Scene Sets POST /${req.params.id}/episodes gave up after retries:`, err.name);
        return res.status(409).json({ success: false, code: err.code, error: err.message });
      }
      throw err;
    }
    if (setGone) return res.status(404).json({ success: false, error: 'Scene set not found' });

    // Return updated episodes list
    const episodes = await Episode.findAll({
      include: [{
        model: SceneSet,
        as: 'sceneSets',
        where: { id: set.id },
        attributes: [],
        through: { attributes: [] },
      }],
      attributes: ['id', 'title', 'episode_number', 'season_number'],
    });

    res.json({ success: true, data: episodes });
  } catch (err) {
    console.error('Scene Sets POST /:id/episodes error:', err);
    sendFail(res, err);
  }
});

// ─── DELETE /:id/episodes/:episodeId  — unlink an episode ───────────────────

router.delete('/:id/episodes/:episodeId', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('episodeId'), async (req, res) => {
  try {
    const destroyed = await SceneSetEpisode.destroy({
      where: {
        scene_set_id: req.params.id,
        episode_id: req.params.episodeId,
      },
    });
    if (!destroyed) return res.status(404).json({ success: false, error: 'Link not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('Scene Sets DELETE /:id/episodes/:episodeId error:', err);
    sendFail(res, err);
  }
});

// ══════════════════════════════════════════════════════════════════════
// SCENE SPEC routes — room layout, zones, objects, camera contracts
// ══════════════════════════════════════════════════════════════════════

const sceneSpecService = require('../services/sceneSpecService');

// GET /api/v1/scene-sets/:id/spec - Get scene spec
router.get('/:id/spec', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    // Read from scene_spec column, fall back to visual_language.scene_spec (pre-migration)
    const spec = set.scene_spec || set.visual_language?.scene_spec || null;
    res.json({ success: true, data: spec });
  } catch (err) {
    console.error('GET /:id/spec error:', err);
    sendFail(res, err);
  }
});

// POST /api/v1/scene-sets/:id/spec/generate - Build spec from base image via AI
router.post('/:id/spec/generate', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    if (!set.base_still_url) return res.status(400).json({ success: false, error: 'No base image — upload a base still first' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ success: false, error: 'ANTHROPIC_API_KEY not configured on server' });

    // A forced rebuild bypasses the cached spec; the saved one is never
    // cleared first (audit SCENE-03): the service replaces it only once a
    // usable candidate exists, keeping the old one as scene_spec_previous.
    const force = Boolean(req.body?.force);
    const previous = set.scene_spec || set.visual_language?.scene_spec || null;

    console.log(`[SceneSpec] Starting spec generation for ${set.name} (${set.id}), base_still_url: ${set.base_still_url?.slice(0, 80)}`);
    const spec = await sceneSpecService.buildSceneSpec(set, SceneSet, { force });

    res.json({
      success: true,
      data: spec,
      // Whether this call built a spec (else the cached one came back).
      rebuilt: !previous || spec !== previous,
      replaced_previous: Boolean(previous) && spec !== previous,
    });
  } catch (err) {
    console.error('POST /:id/spec/generate error:', err.message, err.stack?.slice(0, 500));
    if (isBudgetError(err)) return sendFail(res, err);
    res.status(500).json({ success: false, error: `Spec generation failed: ${err.message}` });
  }
});

// PUT /api/v1/scene-sets/:id/spec - Replace entire scene spec
router.put('/:id/spec', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const spec = req.body.spec || req.body;
    if (!spec || typeof spec !== 'object') {
      return res.status(400).json({ success: false, error: 'spec must be a JSON object' });
    }

    // A whole spec must still be usable by the angles it drives.
    const check = sceneSpecService.validateSpecCandidate(spec);
    if (!check.ok) return res.status(400).json({ success: false, error: `The spec is not usable: ${check.problems.join('; ')}` });
    const existing = set.scene_spec || set.visual_language?.scene_spec || null;
    const saved = sceneSpecService.bindEditedSpec(spec, existing, set.base_still_url);

    await SceneSet.update({ scene_spec: saved }, { where: { id: set.id } });
    res.json({ success: true, data: saved });
  } catch (err) {
    console.error('PUT /:id/spec error:', err);
    sendFail(res, err);
  }
});

// PATCH /api/v1/scene-sets/:id/spec - Merge edits into existing spec
router.patch('/:id/spec', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });

    const edits = req.body;
    if (!edits || typeof edits !== 'object') {
      return res.status(400).json({ success: false, error: 'Request body must be a JSON object with spec fields to merge' });
    }

    const existing = set.scene_spec || set.visual_language?.scene_spec || null;
    const merged = sceneSpecService.bindEditedSpec(sceneSpecService.mergeSpecEdits(existing, edits), existing, set.base_still_url);
    await SceneSet.update({ scene_spec: merged }, { where: { id: set.id } });
    res.json({ success: true, data: merged });
  } catch (err) {
    console.error('PATCH /:id/spec error:', err);
    sendFail(res, err);
  }
});

// POST /api/v1/scene-sets/:id/spec/validate-angle - Validate a generated angle against spec
// A paid Claude Vision call: rate-limited (fourth audit).
router.post('/:id/spec/validate-angle', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const spec = set.scene_spec || set.visual_language?.scene_spec || null;
    if (!spec) return res.status(400).json({ success: false, error: 'No scene spec — generate one first' });

    const { image_url, angle_label } = req.body;
    if (!image_url || !angle_label || typeof image_url !== 'string' || typeof angle_label !== 'string') {
      return res.status(400).json({ success: false, error: 'image_url and angle_label are required' });
    }
    // One of this set's own pictures: any URL was sent to Claude Vision,
    // paid for on this set's behalf (fourth audit, 2026-10-15).
    const angles = await SceneAngle.findAll({ where: { scene_set_id: set.id }, attributes: ['still_image_url', 'enhanced_still_url'] });
    const own = new Set([set.base_still_url, ...angles.flatMap((a) => [a.still_image_url, a.enhanced_still_url])].filter(Boolean));
    if (!own.has(image_url)) {
      return res.status(400).json({ success: false, error: "image_url must be one of this set's pictures" });
    }

    const result = await sceneSpecService.validateAngleAgainstSpec(image_url, spec, angle_label);
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('POST /:id/spec/validate-angle error:', err);
    sendFail(res, err);
  }
});

/**
 * The angles a spec's camera contracts ask for (audit SCENE-01/02,
 * 2026-10-03): one row per contract whose label the set does not have yet,
 * with its zone kind. The kind is the contract's own (front, inside, back,
 * area, zone, extra) when it names one, else the one its label implies
 * (ESTABLISHING/DOORWAY: front, WIDE: inside), else null, so the beat
 * planner can resolve "Front" from a spec-made angle. `only` retries a
 * chosen subset of labels. The label is the idempotent key: the same
 * request twice creates nothing the second time.
 */
/** VANITY_CLOSE_UP → "Vanity close up". */
function labelName(label) {
  const words = String(label || '').toLowerCase().replace(/_+/g, ' ').trim();
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 60) || 'Angle';
}

function contractAngleRows(contracts, existingLabels, { only = null } = {}) {
  const { ANGLE_KINDS, KIND_FROM_LABEL } = require('../constants/beatLocations');
  const have = new Set([...existingLabels].map((l) => String(l || '').toUpperCase()));
  const wanted = only ? new Set(only.map((l) => String(l || '').toUpperCase())) : null;
  const rows = [];
  const existing = [];
  contracts.forEach((c, i) => {
    const rawLabel = (c.angle || `ANGLE_${i + 1}`).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const label = rawLabel.slice(0, 50); // angle_label is STRING(50)
    if (wanted && !wanted.has(label)) return;
    if (have.has(label)) { existing.push(label); return; }
    have.add(label);
    let kind = String(c.kind || c.zone_kind || '').toLowerCase();
    // A shot that is a part of this picture (a usable frame) is a framing
    // of the base room (an extra with no zone: Inside), cropped from it;
    // as a zone it was regenerated as "a different part of the place" and
    // lost its crop and checks (audit, 2026-10-15). Front and Back keep
    // their kind: the beats ask for them.
    const inPicture = Boolean(sceneSpecService.contractFrame({ camera_contracts: [{ ...c, angle: label }] }, label));
    if (inPicture && !['front', 'back'].includes(kind)) kind = 'extra';
    rows.push({
      angle_label: label,
      // A short name (the label in words); the contract's sentence is the
      // description, never the name a zone's camera line is built from.
      angle_name: labelName(label),
      angle_description: c.validation || c.description || '',
      camera_direction: c.description || '',
      angle_kind: ANGLE_KINDS.includes(kind) ? kind : (KIND_FROM_LABEL[label] || null),
      generation_status: 'pending',
    });
  });
  return { rows, existing };
}

// POST /api/v1/scene-sets/:id/spec/create-angles - Create angles from spec camera contracts
// Body: { labels?: string[] } to create (retry) only those contracts.
router.post('/:id/spec/create-angles', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ success: false, error: 'Scene set not found' });
    const spec = set.scene_spec || set.visual_language?.scene_spec || null;
    if (!spec?.camera_contracts?.length) {
      return res.status(400).json({ success: false, error: 'No camera contracts in scene spec' });
    }
    const only = Array.isArray(req.body?.labels) ? req.body.labels : null;

    const existingAngles = await SceneAngle.findAll({ where: { scene_set_id: set.id }, attributes: ['angle_label'] });
    const { rows, existing } = contractAngleRows(spec.camera_contracts, existingAngles.map((a) => a.angle_label), { only });

    // Every view is tried; the ones that fail are named with their reason,
    // and the ones that succeed stay (audit SCENE-02). A retry with
    // `labels` creates only the named views.
    const created = [];
    const failed = [];
    for (const [i, row] of rows.entries()) {
      try {
        const angle = await SceneAngle.create({ ...row, scene_set_id: set.id, sort_order: existingAngles.length + i });
        created.push({ id: angle.id, angle_label: angle.angle_label, angle_kind: angle.angle_kind });
      } catch (angleErr) {
        console.error(`[CreateAngles] Failed to create angle "${row.angle_label}":`, angleErr.message);
        failed.push({ angle_label: row.angle_label, reason: angleErr.message });
      }
    }

    res.json({
      success: failed.length === 0,
      ...(failed.length ? { error: `${failed.length} of ${rows.length} view${rows.length !== 1 ? 's' : ''} could not be created`, code: 'ANGLES_PARTIAL' } : {}),
      data: {
        created,
        existing,
        failed,
        angles_created: created.length,
        total: existingAngles.length + created.length,
      },
    });
  } catch (err) {
    console.error('POST /:id/spec/create-angles error:', err);
    sendFail(res, err);
  }
});

// ══════════════════════════════════════════════════════════════════════
// SCENE STUDIO routes for scene sets
// ══════════════════════════════════════════════════════════════════════

const sceneStudioController = require('../controllers/sceneStudioController');
const { asyncHandler } = require('../middleware/errorHandler');

// GET /api/v1/scene-sets/:id/canvas - Load canvas state for scene set
router.get('/:id/canvas', validateUUIDParam('id'), requireAuth, asyncHandler(sceneStudioController.getSceneSetCanvas));

// PUT /api/v1/scene-sets/:id/canvas - Bulk save canvas for scene set
router.put('/:id/canvas', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), asyncHandler(sceneStudioController.saveSceneSetCanvas));

// POST /api/v1/scene-sets/:id/generate-object - AI object generation (DALL-E 3) for scene sets
router.post('/:id/generate-object', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, asyncHandler(sceneStudioController.generateSceneSetObject));

// POST /api/v1/scene-sets/:id/transform-object - AI image transform (img2img) for scene sets
// (Scene Studio's Transform on a set; show side check, 2026-10-20, F2)
router.post('/:id/transform-object', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, asyncHandler(sceneStudioController.transformSceneSetObject));

// POST /api/v1/scene-sets/:id/regenerate-background - AI background variation for scene sets
router.post('/:id/regenerate-background', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, asyncHandler(sceneStudioController.regenerateSceneSetBackground));

// POST /api/v1/scene-sets/:id/angles/:angleId/generate-depth - Depth map estimation for angle
router.post('/:id/angles/:angleId/generate-depth', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, validateUUIDParam('angleId'), asyncHandler(sceneStudioController.generateAngleDepth));

// GET /api/v1/scene-sets/:id/angles/:angleId/depth-map - Proxy depth map image (avoids S3 CORS)
router.get('/:id/angles/:angleId/depth-map', validateUUIDParam('id'), requireAuth, validateUUIDParam('angleId'), asyncHandler(sceneStudioController.proxyAngleDepthMap));

// POST /api/v1/scene-sets/:id/objects - Add object to scene set canvas
router.post('/:id/objects', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), asyncHandler(sceneStudioController.addSceneSetObject));

// PATCH /api/v1/scene-sets/:id/objects/:objectId - Update object on scene set
router.patch('/:id/objects/:objectId', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('objectId'), asyncHandler(sceneStudioController.updateObject));

// DELETE /api/v1/scene-sets/:id/objects/:objectId - Remove object from scene set
router.delete('/:id/objects/:objectId', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('objectId'), asyncHandler(sceneStudioController.deleteObject));

// POST /api/v1/scene-sets/:id/objects/:objectId/duplicate - Duplicate object
router.post('/:id/objects/:objectId/duplicate', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('objectId'), asyncHandler(sceneStudioController.duplicateObject));

// ═══════════════════════════════════════════════════════════════════════════════
// SUGGEST ANGLES FROM IMAGE — fast, only regenerates angles (no description/prompt)
// ═══════════════════════════════════════════════════════════════════════════════

router.post('/:id/suggest-angles-from-image', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    if (!set.base_still_url) return res.status(400).json({ error: 'No base image' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured' });

    // Get existing angles so we don't suggest duplicates
    const existingAngles = await SceneAngle.findAll({ where: { scene_set_id: set.id } });
    const existingLabels = existingAngles.map(a => a.angle_label);
    const existingCount = existingAngles.length;
    const keepExisting = existingCount > 0;

    const client = getAnthropicClient();
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 800,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'url', url: set.base_still_url } },
          { type: 'text', text: `Suggest ${keepExisting ? '3-4 additional' : '4-6'} camera angles for this location. Return ONLY a JSON array:
[{"label":"UPPERCASE_LABEL","name":"Name","description":"What this shows","camera_direction":"Camera instruction — position, direction, how to extend the space beyond the reference image"}]
Pick angles that make sense for THIS location. No generic angles that don't fit.
${existingLabels.length > 0 ? `ALREADY HAVE these angles — do NOT suggest duplicates: ${existingLabels.join(', ')}` : ''}` },
        ],
      }],
    });

    const text = response.content?.[0]?.text || '';
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return res.status(500).json({ error: 'Failed to parse angles' });

    const suggestedAngles = JSON.parse(match[0]);

    // A label the column holds (STRING(50)), never empty (an all-digit
    // label was saved empty; a long one threw after the paid call), and no
    // label twice: not one the set has, nor one this reply repeats.
    const cleanLabel = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z_]/g, '').slice(0, 50) || 'OTHER';
    const seen = new Set(existingLabels);
    const newAngles = (Array.isArray(suggestedAngles) ? suggestedAngles : []).filter((a) => {
      const label = cleanLabel(a?.label);
      if (seen.has(label)) return false;
      seen.add(label);
      return true;
    });

    const created = await SceneAngle.bulkCreate(
      newAngles.map((a, idx) => ({
        scene_set_id: set.id,
        angle_label: cleanLabel(a.label),
        angle_name: String(a.name || `Angle ${existingCount + idx + 1}`).slice(0, 255),
        angle_description: a.description || '',
        camera_direction: a.camera_direction || '',
        generation_status: 'pending',
        sort_order: existingCount + idx,
      })),
      { returning: true }
    );

    res.json({ success: true, angles_created: created.length, angles: created });
  } catch (err) {
    console.error('Suggest angles error:', err?.message || err);

    // No fallback: bedroom angles (BED, VANITY …) were added to any set,
    // a venue's or an exterior's included, again on every click, and
    // reported as a success (audit, 2026-10-15). The failure is said.
    if (isBudgetError(err)) return sendFail(res, err);
    res.status(500).json({ success: false, error: `Could not suggest angles: ${err?.message || 'unknown error'}` });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// STYLE LOCK — extract and save color palette/materials from base image
// ═══════════════════════════════════════════════════════════════════════════════

router.post('/:id/lock-style', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    if (!set.base_still_url) return res.status(400).json({ error: 'No base image to analyze' });
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured' });

    const client = getAnthropicClient();
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 500,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'url', url: set.base_still_url } },
          { type: 'text', text: `Extract the visual style DNA of this room. Return JSON:
{
  "color_palette": ["#hex1", "#hex2", "#hex3", "#hex4", "#hex5"],
  "materials": ["material1", "material2", "material3"],
  "lighting_type": "string — warm golden / cool daylight / dramatic / soft ambient",
  "design_style": "string — modern minimalist / art deco / bohemian / etc.",
  "key_textures": ["texture1", "texture2", "texture3"]
}
Return ONLY JSON.` },
        ],
      }],
    });

    const text = response.content?.[0]?.text || '';
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return res.status(500).json({ error: 'Failed to parse style data' });

    const styleData = JSON.parse(match[0]);
    // Merged into the stored visual_language: a whole-object write from this
    // copy dropped keys written meanwhile (the image analysis, DJ bug 2).
    await sceneGenService.mergeVisualLanguage(SceneSet, set.id, { ...styleData, locked: true });

    res.json({ success: true, data: styleData });
  } catch (err) {
    console.error('Style lock error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// BATCH GENERATE ALL ANGLES
// ═══════════════════════════════════════════════════════════════════════════════

router.post('/:id/generate-all-angles', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), aiRateLimiter, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    // Not while the set's base is being made: the angle would be made from
    // the old base, then the base replaced (fourth audit, 2026-10-15).
    if (refuseWhileGenerating(res, set, `The base of "${set.name}"`)) return;

    const briefOverrides = readBriefOverrides(req.body?.overrides);
    if (briefOverrides.error) return res.status(400).json({ success: false, error: briefOverrides.error });

    // angle_ids: the angles the page asked for, pending or failed (a failed
    // one is retried); none named: the set's pending angles, as before. At
    // most MAX_BATCH per request; the reply names the ones queued and how
    // many eligible angles are left for the next request.
    const MAX_BATCH = parseInt(process.env.IMAGE_CALLS_PER_OPERATION) || 3;
    const rawIds = req.body?.angle_ids;
    if (rawIds !== undefined && (!Array.isArray(rawIds) || rawIds.some((id) => typeof id !== 'string' || !validateUUID(id)))) {
      return res.status(400).json({ success: false, error: 'angle_ids must be an array of angle ids' });
    }
    const where = rawIds
      ? { scene_set_id: set.id, id: rawIds, generation_status: ['pending', 'failed'] }
      : { scene_set_id: set.id, generation_status: 'pending' };
    // Zones before the extras made from their pictures (generationOrder).
    const eligible = require('../services/sceneGenerationService').generationOrder(
      await SceneAngle.findAll({ where, order: [['sort_order', 'ASC']] }));
    let pendingAngles = eligible.slice(0, MAX_BATCH);
    const remaining = eligible.length - pendingAngles.length;

    if (pendingAngles.length === 0) {
      return res.json({ success: true, message: 'No pending angles to generate', queued: 0, angle_ids: [], remaining: 0 });
    }

    // Claim the batch in one statement: a second request (a double click)
    // finds these generating and starts none of them again.
    const [claimedRows] = await SceneSet.sequelize.query(
      `UPDATE scene_angles SET generation_status = 'generating', updated_at = NOW()
        WHERE id IN (:ids) AND scene_set_id = :setId AND generation_status IN ('pending', 'failed')
        RETURNING id`,
      { replacements: { ids: pendingAngles.map((a) => a.id), setId: set.id } });
    const claimed = new Set(claimedRows.map((r) => r.id));
    pendingAngles = pendingAngles.filter((a) => claimed.has(a.id));
    if (pendingAngles.length === 0) {
      return res.json({ success: true, message: 'No pending angles to generate', queued: 0, angle_ids: [], remaining });
    }

    // Return immediately, generate in background
    res.json({
      success: true,
      queued: pendingAngles.length,
      angle_ids: pendingAngles.map((a) => a.id),
      remaining,
      message: `Generating ${pendingAngles.length} angles in background`,
    });

    // Background generation
    const sceneGenService = require('../services/sceneGenerationService');
    const models = require('../models');
    for (let i = 0; i < pendingAngles.length; i += 1) {
      const angle = pendingAngles[i];
      try {
        await sceneGenService.generateAngle(angle, set, models, briefOverrides.value ? { overrides: briefOverrides.value } : {});
      } catch (err) {
        console.error(`[BatchGen] Angle ${angle.angle_name} failed:`, err.message);
        // Claimed above: an angle refused before its generation began (no
        // zone picture, no base) is not left generating.
        await SceneAngle.update({ generation_status: 'failed' }, { where: { id: angle.id, generation_status: 'generating' } });
        if (isBudgetError(err)) {
          // Budget reached: the rest would be refused too; they go back to
          // waiting, so the next Generate All picks them up.
          const rest = pendingAngles.slice(i + 1).map((a) => a.id);
          if (rest.length) await SceneAngle.update({ generation_status: 'pending' }, { where: { id: rest, generation_status: 'generating' } });
          break;
        }
      }
    }
    console.log(`[BatchGen] Completed batch generation for scene set: ${set.name}`);
  } catch (err) {
    console.error('Batch generate error:', err);
    if (!res.headersSent) sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// TIME-OF-DAY VARIANTS — generate morning/afternoon/evening/night
// ═══════════════════════════════════════════════════════════════════════════════

router.post('/:id/time-variants', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    if (!set.canonical_description && !set.base_runway_prompt) {
      return res.status(400).json({ error: 'Scene needs a description or prompt first' });
    }

    const timeVariants = [
      { suffix: 'Morning', lighting: 'Soft golden morning light streaming through windows. Warm sunrise glow. Fresh, calm, beginning-of-day atmosphere.' },
      { suffix: 'Afternoon', lighting: 'Bright natural daylight. Clear, even illumination. Productive, alert, fully-lit atmosphere.' },
      { suffix: 'Evening', lighting: 'Warm amber evening light. Table lamps and soft overhead glow. Intimate, relaxed, golden-hour warmth.' },
      { suffix: 'Night', lighting: 'Moody nighttime lighting. Accent lamps, candlelight, city glow through windows. Dramatic shadows, intimate atmosphere.' },
    ];

    const createdAngles = await SceneAngle.bulkCreate(
      timeVariants.map((v, idx) => ({
        scene_set_id: set.id,
        angle_label: 'WIDE',
        angle_name: `${set.name} — ${v.suffix}`,
        angle_description: `${v.suffix} lighting variant of the base scene`,
        camera_direction: `Wide establishing shot. ${v.lighting} Maintain the same room layout, furniture, and design — only change the lighting and time of day.`,
        generation_status: 'pending',
        sort_order: 100 + idx,
      })),
      { returning: true }
    );

    res.json({ success: true, created: createdAngles.length, angles: createdAngles });
  } catch (err) {
    console.error('Time variants error:', err);
    sendFail(res, err);
  }
});

// ─── POST /:id/mood-variants  — generate mood/lighting variants ──────────────

router.post('/:id/mood-variants', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });
    if (!set.base_still_url) return res.status(400).json({ error: 'No base image. Upload one first.' });

    const { moods, angle_id } = req.body;
    const sceneGenService = require('../services/sceneGenerationService');

    // Generate mood variants for base image or a specific angle
    let sourceUrl = set.base_still_url;
    let sourceLabel = 'base';
    if (angle_id) {
      const angle = await SceneAngle.findOne({ where: { id: angle_id, scene_set_id: set.id } });
      if (angle?.still_image_url) {
        sourceUrl = angle.still_image_url;
        sourceLabel = angle.angle_label || angle.id;
      }
    }

    const variants = await sceneGenService.generateMoodVariants(sourceUrl, set.id, sourceLabel, moods || null);
    if (Object.keys(variants).length === 0) {
      return res.status(400).json({ success: false, error: 'No mood variant could be made from this image.' });
    }

    // Store mood variants in visual_language. A new object: the stored one
    // changed in place compared equal to itself, so nothing was saved
    // (audit, 2026-10-15). The variants of each source are merged, so one
    // mood made after another keeps the first.
    const vl = { ...(set.visual_language || {}) };
    const before = vl.mood_variants || {};
    vl.mood_variants = { ...before, [sourceLabel]: { ...(before[sourceLabel] || {}), ...variants } };
    await set.update({ visual_language: vl });

    res.json({
      success: true,
      source: sourceLabel,
      variants,
      count: Object.keys(variants).length,
    });
  } catch (err) {
    console.error('Mood variants error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// SCENE SET TEMPLATES — pre-built templates for common locations
// ═══════════════════════════════════════════════════════════════════════════════

router.get('/templates/list', requireAuth, async (req, res) => {
  const templates = [
    { id: 'luxury_bedroom', name: 'Luxury Bedroom', scene_type: 'HOME_BASE',
      description: 'Elegant master bedroom with king bed, soft textiles, warm lighting, vanity area',
      angles: ['WIDE', 'BED', 'VANITY', 'WINDOW', 'CLOSET', 'DOORWAY'] },
    { id: 'walk_in_closet', name: 'Walk-in Closet', scene_type: 'CLOSET',
      description: 'Spacious walk-in with organized racks, island dresser, full-length mirrors, soft lighting',
      angles: ['WIDE', 'RACKS', 'MIRROR', 'ISLAND', 'SHOES', 'DETAIL'] },
    { id: 'gala_venue', name: 'Gala Venue', scene_type: 'EVENT_LOCATION',
      description: 'Grand ballroom with chandeliers, round tables, stage, gold accents',
      angles: ['ESTABLISHING', 'STAGE', 'SEATING', 'BAR', 'ENTRANCE', 'OVERHEAD'] },
    { id: 'fashion_runway', name: 'Fashion Runway', scene_type: 'EVENT_LOCATION',
      description: 'Sleek runway with front row seating, dramatic lighting, backstage area',
      angles: ['ESTABLISHING', 'RUNWAY', 'FRONT_ROW', 'BACKSTAGE', 'ENTRANCE', 'DETAIL'] },
    { id: 'rooftop_bar', name: 'Rooftop Bar', scene_type: 'EVENT_LOCATION',
      description: 'Upscale rooftop with city skyline, lounge seating, ambient string lights',
      angles: ['ESTABLISHING', 'BAR', 'LOUNGE', 'SKYLINE', 'ENTRANCE', 'DETAIL'] },
    { id: 'luxury_restaurant', name: 'Luxury Restaurant', scene_type: 'EVENT_LOCATION',
      description: 'Fine dining with intimate table settings, wine display, warm ambiance',
      angles: ['ESTABLISHING', 'TABLE', 'BAR', 'WINDOW', 'ENTRANCE', 'DETAIL'] },
    { id: 'studio_apartment', name: 'Studio / Content Space', scene_type: 'HOME_BASE',
      description: 'Modern content creation studio with ring light, backdrop, desk setup',
      angles: ['WIDE', 'DESK', 'BACKDROP', 'WINDOW', 'SHELF', 'DOORWAY'] },
    { id: 'city_street', name: 'City Street', scene_type: 'TRANSITION',
      description: 'Upscale city sidewalk with boutiques, cafe terraces, golden hour light',
      angles: ['ESTABLISHING', 'STOREFRONT', 'CAFE', 'CROSSWALK', 'ALLEY', 'DETAIL'] },
    { id: 'press_room', name: 'Press Room / Interview Set', scene_type: 'EVENT_LOCATION',
      description: 'Professional press backdrop, interview chairs, camera setup, branded wall',
      angles: ['WIDE', 'STAGE', 'AUDIENCE', 'BACKSTAGE', 'DETAIL', 'ENTRANCE'] },
    { id: 'garden_terrace', name: 'Garden Terrace', scene_type: 'EVENT_LOCATION',
      description: 'Elegant outdoor terrace with floral arrangements, fairy lights, fountain',
      angles: ['ESTABLISHING', 'SEATING', 'GARDEN', 'FOUNTAIN', 'ENTRANCE', 'OVERHEAD'] },
  ];
  res.json({ success: true, templates });
});

router.post('/:id/apply-template', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const { template_id } = req.body;
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });

    // The templates' angles. (A mock dispatch to GET /templates/list here,
    // with no headers, failed the auth check into a no-op next(), so the request
    // never answered (audit, 2026-10-15).)
    const templateMap = {
      luxury_bedroom: { angles: ['WIDE', 'BED', 'VANITY', 'WINDOW', 'CLOSET', 'DOORWAY'] },
      walk_in_closet: { angles: ['WIDE', 'RACKS', 'MIRROR', 'ISLAND', 'SHOES', 'DETAIL'] },
      gala_venue: { angles: ['ESTABLISHING', 'STAGE', 'SEATING', 'BAR', 'ENTRANCE', 'OVERHEAD'] },
      fashion_runway: { angles: ['ESTABLISHING', 'RUNWAY', 'FRONT_ROW', 'BACKSTAGE', 'ENTRANCE', 'DETAIL'] },
      rooftop_bar: { angles: ['ESTABLISHING', 'BAR', 'LOUNGE', 'SKYLINE', 'ENTRANCE', 'DETAIL'] },
      luxury_restaurant: { angles: ['ESTABLISHING', 'TABLE', 'BAR', 'WINDOW', 'ENTRANCE', 'DETAIL'] },
      studio_apartment: { angles: ['WIDE', 'DESK', 'BACKDROP', 'WINDOW', 'SHELF', 'DOORWAY'] },
      city_street: { angles: ['ESTABLISHING', 'STOREFRONT', 'CAFE', 'CROSSWALK', 'ALLEY', 'DETAIL'] },
      press_room: { angles: ['WIDE', 'STAGE', 'AUDIENCE', 'BACKSTAGE', 'DETAIL', 'ENTRANCE'] },
      garden_terrace: { angles: ['ESTABLISHING', 'SEATING', 'GARDEN', 'FOUNTAIN', 'ENTRANCE', 'OVERHEAD'] },
    };

    const tpl = templateMap[template_id];
    if (!tpl) return res.status(400).json({ error: 'Unknown template' });

    // Template angles replace only the ones still waiting with no image;
    // generated (paid) angles stay, and a label the set keeps is not added
    // again (audit, 2026-10-15: every angle was hard-deleted).
    const { Op } = require('sequelize');
    await SceneAngle.destroy({
      where: { scene_set_id: set.id, still_image_url: null, generation_status: { [Op.in]: ['pending', 'failed'] } },
    });
    const kept = await SceneAngle.findAll({ where: { scene_set_id: set.id }, attributes: ['angle_label', 'sort_order'] });
    const have = new Set(kept.map((a) => a.angle_label));
    const start = kept.reduce((m, a) => Math.max(m, (a.sort_order ?? -1) + 1), 0);
    const createdAngles = await SceneAngle.bulkCreate(
      tpl.angles.filter((label) => !have.has(label)).map((label, idx) => ({
        scene_set_id: set.id,
        angle_label: label,
        angle_name: label.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()),
        angle_description: `${label} view of ${set.name}`,
        generation_status: 'pending',
        sort_order: start + idx,
      })),
      { returning: true }
    );

    res.json({ success: true, created: createdAngles.length, angles: createdAngles });
  } catch (err) {
    console.error('Apply template error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// WARDROBE × SCENE MATCHING — find wardrobe items matching event dress code
// ═══════════════════════════════════════════════════════════════════════════════

router.get('/:id/wardrobe-match', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });

    const sequelize = require('../models').sequelize;

    // Find events linked to this scene set
    const [events] = await sequelize.query(
      `SELECT dress_code, dress_code_keywords, name FROM world_events
       WHERE scene_set_id = :setId AND deleted_at IS NULL LIMIT 1`,
      { replacements: { setId: set.id } }
    );

    if (!events.length) {
      return res.json({ success: true, event: null, matches: [], message: 'No event linked to this scene set' });
    }

    const event = events[0];
    const keywords = typeof event.dress_code_keywords === 'string'
      ? JSON.parse(event.dress_code_keywords || '[]')
      : (event.dress_code_keywords || []);

    // Search wardrobe library for matching items
    let matches = [];
    if (keywords.length > 0) {
      matches = await sequelize.query(
        `SELECT id, name, image_url, thumbnail_url, item_type, color, tags
         FROM wardrobe_library
         WHERE deleted_at IS NULL
           AND (tags::text ILIKE ANY(ARRAY[:keywords])
                OR name ILIKE ANY(ARRAY[:keywords])
                OR color ILIKE ANY(ARRAY[:keywords]))
         LIMIT 12`,
        {
          replacements: { keywords: keywords.map(k => `%${k}%`) },
          type: sequelize.QueryTypes.SELECT,
        }
      );
    }

    res.json({ success: true, event: { name: event.name, dress_code: event.dress_code, keywords }, matches });
  } catch (err) {
    console.error('Wardrobe match error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// SEASON VARIANTS — generate spring/summer/fall/winter versions
// ═══════════════════════════════════════════════════════════════════════════════

router.post('/:id/season-variants', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id);
    if (!set) return res.status(404).json({ error: 'Scene set not found' });

    const seasonVariants = [
      { suffix: 'Spring', desc: 'Fresh spring atmosphere. Pastel accents, blooming flowers visible through windows, light fabrics, bright natural light, airy feeling.' },
      { suffix: 'Summer', desc: 'Warm summer atmosphere. Golden light, open windows, tropical plants, lightweight materials, vibrant energy.' },
      { suffix: 'Fall', desc: 'Cozy autumn atmosphere. Warm amber tones, rich textures (velvet, wool), candles, falling leaves visible outside, harvest colors.' },
      { suffix: 'Winter', desc: 'Elegant winter atmosphere. Cool blue-white light, frosty windows, plush throws, metallic accents, snow visible outside, warm interior contrast.' },
    ];

    const createdAngles = await SceneAngle.bulkCreate(
      seasonVariants.map((v, idx) => ({
        scene_set_id: set.id,
        angle_label: 'WIDE',
        angle_name: `${set.name} — ${v.suffix}`,
        angle_description: `${v.suffix} seasonal variant`,
        camera_direction: `Wide establishing shot. ${v.desc} Maintain the same room layout and furniture — only change seasonal decor, lighting, and atmosphere.`,
        generation_status: 'pending',
        sort_order: 200 + idx,
      })),
      { returning: true }
    );

    res.json({ success: true, created: createdAngles.length, angles: createdAngles });
  } catch (err) {
    console.error('Season variants error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// FAVORITE / REJECT ANGLE — star or reject a generated angle
// ═══════════════════════════════════════════════════════════════════════════════

router.patch('/:id/angles/:angleId/favorite', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({ where: { id: req.params.angleId, scene_set_id: req.params.id } });
    if (!angle) return res.status(404).json({ error: 'Angle not found' });

    const review = angle.quality_review || {};
    review.favorited = !review.favorited;
    review.reviewed_at = new Date();
    await angle.update({ quality_review: review });

    res.json({ success: true, favorited: review.favorited });
  } catch (err) {
    console.error('Scene Sets PATCH /:id/angles/:angleId/favorite error:', err);
    sendFail(res, err);
  }
});

router.patch('/:id/angles/:angleId/reject', validateUUIDParam('id'), requireAuth, authorize(['ADMIN']), validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({ where: { id: req.params.angleId, scene_set_id: req.params.id } });
    if (!angle) return res.status(404).json({ error: 'Angle not found' });
    // Rejecting resets the angle to pending: not under a running generation
    // (it freed the run's claim for a second paid one).
    if (refuseWhileGenerating(res, angle, `"${angle.angle_name || angle.angle_label}"`)) return;

    const review = angle.quality_review || {};
    review.rejected = true;
    review.reject_reason = req.body.reason || 'Rejected by user';
    review.reviewed_at = new Date();

    // Save current image to history before resetting
    const history = review.generation_history || [];
    if (angle.still_image_url) {
      history.push({
        url: angle.still_image_url,
        rejected_at: new Date(),
        reason: review.reject_reason,
        attempt: angle.generation_attempt,
      });
    }
    review.generation_history = history;

    await angle.update({
      quality_review: review,
      generation_status: 'pending',
      generation_attempt: (angle.generation_attempt || 1) + 1,
    });

    res.json({ success: true, message: 'Angle rejected — ready to regenerate', history_count: history.length });
  } catch (err) {
    console.error('Scene Sets PATCH /:id/angles/:angleId/reject error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// GENERATION HISTORY — view previous generations for an angle
// ═══════════════════════════════════════════════════════════════════════════════

router.get('/:id/angles/:angleId/history', validateUUIDParam('id'), requireAuth, validateUUIDParam('angleId'), async (req, res) => {
  try {
    const angle = await SceneAngle.findOne({ where: { id: req.params.angleId, scene_set_id: req.params.id } });
    if (!angle) return res.status(404).json({ error: 'Angle not found' });

    const review = angle.quality_review || {};
    const history = review.generation_history || [];

    // Add current image as the latest entry
    const current = angle.still_image_url ? {
      url: angle.still_image_url,
      current: true,
      attempt: angle.generation_attempt,
      quality_score: angle.quality_score,
      favorited: review.favorited || false,
    } : null;

    res.json({ success: true, current, history, total: history.length + (current ? 1 : 0) });
  } catch (err) {
    console.error('Scene Sets GET /:id/angles/:angleId/history error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// EPISODE TIMELINE FILMSTRIP — visual preview of all beats with scenes
// ═══════════════════════════════════════════════════════════════════════════════

router.get('/episode/:episodeId/filmstrip', requireAuth, validateUUIDParam('episodeId'), async (req, res) => {
  try {
    const { episodeId } = req.params;
    const sequelize = require('../models').sequelize;

    // Load scene plan beats for this episode
    const [beats] = await sequelize.query(
      `SELECT sp.beat_number, sp.beat_name, sp.scene_set_id, sp.angle_label, sp.shot_type, sp.emotional_intent,
              ss.name as scene_name, ss.base_still_url,
              sa.still_image_url as angle_image_url
       FROM scene_plans sp
       LEFT JOIN scene_sets ss ON ss.id = sp.scene_set_id AND ss.deleted_at IS NULL
       LEFT JOIN scene_angles sa ON sa.scene_set_id = sp.scene_set_id AND sa.angle_label = sp.angle_label AND sa.deleted_at IS NULL AND sa.generation_status = 'complete'
       WHERE sp.episode_id = :episodeId AND sp.deleted_at IS NULL
       ORDER BY sp.beat_number ASC`,
      { replacements: { episodeId } }
    );

    // Fill in missing beats with empty slots (14-beat structure)
    const filmstrip = [];
    for (let i = 1; i <= 14; i++) {
      const beat = beats.find(b => b.beat_number === i);
      filmstrip.push({
        beat_number: i,
        beat_name: beat?.beat_name || `Beat ${i}`,
        scene_name: beat?.scene_name || null,
        image_url: beat?.angle_image_url || beat?.base_still_url || null,
        shot_type: beat?.shot_type || null,
        emotional_intent: beat?.emotional_intent || null,
        has_scene: !!beat?.scene_set_id,
      });
    }

    res.json({ success: true, filmstrip, covered: filmstrip.filter(f => f.has_scene).length });
  } catch (err) {
    console.error('Filmstrip error:', err);
    sendFail(res, err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// SIDE-BY-SIDE COMPARISON — original upload vs generated angles
// ═══════════════════════════════════════════════════════════════════════════════

router.get('/:id/comparison', validateUUIDParam('id'), requireAuth, async (req, res) => {
  try {
    const set = await SceneSet.findByPk(req.params.id, {
      include: [{ model: SceneAngle, as: 'angles', order: [['sort_order', 'ASC']] }],
    });
    if (!set) return res.status(404).json({ error: 'Scene set not found' });

    const comparisons = (set.angles || [])
      .filter(a => a.still_image_url && a.generation_status === 'complete')
      .map(a => ({
        angle_id: a.id,
        angle_name: a.angle_name,
        angle_label: a.angle_label,
        original: set.base_still_url,
        generated: a.still_image_url,
        quality_score: a.quality_score,
        favorited: a.quality_review?.favorited || false,
      }));

    res.json({ success: true, base_image: set.base_still_url, comparisons });
  } catch (err) {
    console.error('Scene Sets GET /:id/comparison error:', err);
    sendFail(res, err);
  }
});

module.exports = router;
module.exports.sceneSetListScope = sceneSetListScope;
module.exports.contractAngleRows = contractAngleRows;
