'use strict';

/**
 * Timeline C1 (Evoni, 2026-10-28; design read
 * docs/reads/2026-10-27-voice-studio-timeline-design.md, Revision 6, R5.6):
 * the episode's edit. Mounted at /api/v1/episodes/:episodeId/edit. The
 * episode editor (/episodes/:id/editor, Timeline Editor redesign P1–P4)
 * calls them; the legacy Timeline Editor's routes and data are untouched.
 *
 *   GET    /                         the live edit: edit_revision and every live row
 *   GET    /layout?t=ms              layoutAt: the scene and the PIP at t
 *   GET    /mix                      mixPlan: commentary, dialogue, music and SFX events
 *   GET    /findings                 review readiness: blocking findings and warnings
 *   GET    /versions                 named versions;  GET /versions/:versionId  one, with its snapshot
 *   GET    /versions/:versionId/manifest?purpose=preview|final&from=ms&to=ms   the render manifest of a saved version (reads only)
 *   POST   /beats/:beat/mode         { prime_mode: required | gameplay_only, note, visual_mode (C1b): gameplay | cinematic | null }
 *   POST   /beats/:beat/duration     { duration_ms (null: draft timing), dry_run } (dry_run: what would move; no write)
 *   POST   /beats/lock               { durations?: { beat: ms } } all 14 beats' lengths, in one write
 *   POST   /dialogue                 { approval_id, association_id, anchor_kind: beat_start | edit_start, anchor_beat, offset_ms }
 *   POST   /dialogue/:itemId/move    { anchor_kind, anchor_beat, offset_ms }
 *   POST   /scene-clips              { beat_number, source_kind, source_id, source_in_ms, source_out_ms, duration_ms, position }
 *   PATCH  /scene-clips/:clipId      { source_in_ms, source_out_ms, duration_ms, position }
 *   POST   /segments                 { raw_clip_id, source_in_ms, source_out_ms, anchor_*, audio_*, layout }
 *   POST   /segments/:segmentId/move | trim-video | trim-audio | audio | layout | split | replace
 *   PUT    /pip                      { default_layout, default_visible, use_cutout }
 *   POST   /visibility               { scope: beat | range, beat_number | anchor_* and end_anchor_*, visible }
 *   POST   /items, /audio-items      timeline items and music/SFX items
 *   DELETE /scene-clips|segments|visibility|items|audio-items|dialogue/:id   (soft delete)
 *   P4 (2026-11-02), changes in place and as one:
 *   POST   /scene-clips/:clipId/split    { at_ms }  two clips whose lengths add up to the old one
 *   POST   /scene-clips/:clipId/reorder  { index }  its place among its beat's clips
 *   PATCH  /items/:itemId                { anchor_*, values }  (not dialogue: /dialogue/:itemId/move)
 *   PATCH  /audio-items/:audioItemId     { anchor_*, source_in_ms, source_out_ms, gain_db, fade_*, duck_under_dialogue_db }
 *   PATCH  /visibility/:ruleId           { visible, anchor_*, end_anchor_* (range rules) }
 *   POST   /ops                          { steps: [{ op, id?, body? }] }  one transaction, one revision
 *   C1b (Gate 2a, migration 20261102120000): POST /items also takes kind visual_mode { mode },
 *   performer_clip { raw_clip_id, source_in_ms, source_out_ms, layout, layer } and caption
 *   { text, style_key, layout } with duration_ms; PATCH /items/:itemId changes them, checked again.
 *   POST   /versions                 { name };  POST /versions/:versionId/restore
 *
 * Every write sends edit_revision (409 EDIT_CHANGED when stale) and is
 * requireAuth + authorize(['ADMIN']). Reads are an ADMIN's too (Evoni,
 * 2026-11-16): the edit, its mix plan, findings, sources and versions are
 * production material, and carry voice storage keys. Switched off unless
 * EPISODE_EDIT=on (every route then answers 404).
 */

const express = require('express');
const { requireAuth, authorize } = require('../middleware/auth');
const { noStoreProtectedReads } = require('../middleware/noStoreProtected');
const models = require('../models');
const edit = require('../services/episodeEditService');
const { NO_BUCKET_MESSAGE } = require('../services/assetBucket');

const router = express.Router({ mergeParams: true });
const admin = [requireAuth, authorize(['ADMIN'])];

// Protected production reads are never written down by a cache. First in
// this router, so the header is on the feature gate's 404, an
// authentication or authorization refusal, a validation failure and a
// handler error as much as on a success. This router is mounted on its own
// exact prefix, so nothing else passes through here.
router.use(noStoreProtectedReads);

const enabled = () => String(process.env.EPISODE_EDIT || '').toLowerCase() === 'on';
router.use((req, res, next) => {
  if (enabled()) return next();
  return res.status(404).json({ success: false, error: 'The episode edit is not switched on', code: 'EPISODE_EDIT_OFF' });
});

const userOf = (req) => (req.user?.id ? String(req.user.id).slice(0, 255) : null);

function sendError(res, err, what) {
  if (err instanceof edit.EditError) {
    return res.status(err.status).json({ success: false, error: err.message, code: err.code, ...err.extra });
  }
  // See voiceStudioRoutes.sendError: the status the service set is kept, but a
  // 5xx message is internal unless it is the one that names a missing setting.
  console.error(`[EpisodeEdit] ${what} failed:`, err.message);
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599) {
    const tellable = err.status < 500 || err.message === NO_BUCKET_MESSAGE;
    // No `code` here. The typed branches above carry codes the client is meant
    // to read; an untyped error's `code` is whatever threw it -- a Node errno, a
    // Postgres SQLSTATE, an SDK name -- and that is an internal detail. Nothing
    // reachable sets one today; this keeps it that way (Evoni, 2026-12-07).
    return res.status(err.status).json({
      success: false,
      error: tellable ? err.message : 'Something went wrong. Nothing was changed.',
    });
  }
  return res.status(500).json({ success: false, error: 'Something went wrong. Nothing was changed.' });
}

const handle = (what, fn) => async (req, res) => {
  try {
    return res.json({ success: true, data: await fn(req) });
  } catch (err) {
    return sendError(res, err, what);
  }
};

const s = () => models.sequelize;
const base = (req) => ({ episodeId: req.params.episodeId, editRevision: req.body?.edit_revision, userId: userOf(req), body: req.body || {} });

router.get('/', ...admin, handle('read the edit', (req) => edit.loadEdit(s(), { episodeId: req.params.episodeId })));
router.get('/layout', ...admin, handle('layout', (req) => edit.layoutAtTime(s(), { episodeId: req.params.episodeId, t: req.query.t })));
router.get('/mix', ...admin, handle('mix plan', (req) => edit.mixPlanOf(s(), { episodeId: req.params.episodeId })));
router.get('/findings', ...admin, handle('findings', (req) => edit.reviewReadiness(s(), { episodeId: req.params.episodeId })));
// Prepare From Existing Work, B1 (2026-11-03): the episode's scene plan, each beat's angle and
// whether the editor can place it. Reads only (services/editSourcesService).
router.get('/sources', ...admin, handle('existing work', (req) => require('../services/editSourcesService').existingWork(s(), { episodeId: req.params.episodeId })));
router.get('/versions', ...admin, handle('list versions', (req) => edit.listVersions(s(), { episodeId: req.params.episodeId })));
router.get('/versions/:versionId', ...admin, handle('read version', (req) => edit.getVersion(s(), { episodeId: req.params.episodeId, versionId: req.params.versionId })));

// The render manifest (Evoni, 2026-11-16): what to draw and play for a saved version. Reads only.
router.get('/versions/:versionId/manifest', ...admin, handle('render manifest', (req) => require('../services/renderManifestService').manifestOf(s(), { episodeId: req.params.episodeId, versionId: req.params.versionId, purpose: req.query.purpose === 'final' ? 'final' : 'preview', range: { start_ms: req.query.from, end_ms: req.query.to } })));

router.post('/beats/:beat/mode', ...admin, handle('beat mode', (req) => edit.setBeatMode(s(), {
  ...base(req), beatNumber: req.params.beat, primeMode: req.body?.prime_mode, visualMode: req.body?.visual_mode, note: req.body?.note,
})));

router.post('/beats/lock', ...admin, handle('lock beat timing', (req) => edit.lockBeatTiming(s(), { ...base(req), durations: req.body?.durations ?? null })));
router.post('/beats/:beat/duration', ...admin, handle('beat duration', (req) => edit.setBeatDuration(s(), {
  ...base(req), beatNumber: req.params.beat, durationMs: req.body?.duration_ms === undefined ? undefined : req.body.duration_ms, dryRun: req.body?.dry_run,
})));

router.post('/dialogue', ...admin, handle('place dialogue', (req) => edit.placeDialogue(s(), base(req))));
router.post('/dialogue/:itemId/move', ...admin, handle('move dialogue', (req) => edit.moveDialogue(s(), { ...base(req), itemId: req.params.itemId })));

router.post('/scene-clips', ...admin, handle('place scene clip', (req) => edit.placeSceneClip(s(), base(req))));
router.patch('/scene-clips/:clipId', ...admin, handle('update scene clip', (req) => edit.updateSceneClip(s(), { ...base(req), clipId: req.params.clipId })));

router.post('/segments', ...admin, handle('place segment', (req) => edit.placeSegment(s(), base(req))));
const SEGMENT_ACTIONS = {
  move: edit.moveSegment,
  'trim-video': edit.trimSegmentVideo,
  'trim-audio': edit.trimSegmentAudio,
  audio: edit.setSegmentAudio,
  layout: edit.setSegmentLayout,
  split: edit.splitSegment,
  replace: edit.replaceTake,
};
for (const [action, fn] of Object.entries(SEGMENT_ACTIONS)) {
  router.post(`/segments/:segmentId/${action}`, ...admin, handle(`segment ${action}`, (req) => fn(s(), { ...base(req), segmentId: req.params.segmentId })));
}

router.put('/pip', ...admin, handle('PIP settings', (req) => edit.setPipSettings(s(), base(req))));
router.post('/visibility', ...admin, handle('visibility rule', (req) => edit.addVisibilityRule(s(), base(req))));
router.post('/items', ...admin, handle('timeline item', (req) => edit.addItem(s(), base(req))));
router.post('/audio-items', ...admin, handle('audio item', (req) => edit.addAudioItem(s(), base(req))));

const REMOVE = { 'scene-clips': 'scene_clip', segments: 'segment', visibility: 'visibility', items: 'item', 'audio-items': 'audio_item', dialogue: 'dialogue' };
for (const [path, what] of Object.entries(REMOVE)) {
  router.delete(`/${path}/:id`, ...admin, handle(`remove ${what}`, (req) => edit.removeRow(s(), { ...base(req), what, id: req.params.id })));
}

router.post('/scene-clips/:clipId/split', ...admin, handle('split scene clip', (req) => edit.splitSceneClip(s(), { ...base(req), clipId: req.params.clipId })));
router.post('/scene-clips/:clipId/reorder', ...admin, handle('reorder scene clip', (req) => edit.reorderSceneClip(s(), { ...base(req), clipId: req.params.clipId })));
router.patch('/items/:itemId', ...admin, handle('update timeline item', (req) => edit.updateItem(s(), { ...base(req), itemId: req.params.itemId })));
router.patch('/audio-items/:audioItemId', ...admin, handle('update audio item', (req) => edit.updateAudioItem(s(), { ...base(req), audioItemId: req.params.audioItemId })));
router.patch('/visibility/:ruleId', ...admin, handle('update visibility rule', (req) => edit.updateVisibility(s(), { ...base(req), ruleId: req.params.ruleId })));
router.post('/ops', ...admin, handle('batch', (req) => edit.batchOps(s(), { ...base(req), steps: req.body?.steps })));

router.post('/versions', ...admin, handle('save version', (req) => edit.createVersion(s(), { ...base(req), name: req.body?.name })));
router.post('/versions/:versionId/restore', ...admin, handle('restore version', (req) => edit.restoreVersion(s(), { ...base(req), versionId: req.params.versionId })));

module.exports = router;
