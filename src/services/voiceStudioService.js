'use strict';

/**
 * Voice Studio B1 (Evoni, 2026-10-27; design read
 * docs/reads/2026-10-27-voice-studio-timeline-design.md, Revision 5): the
 * service under the line-based dialogue takes. Raw SQL, like
 * scriptVoiceClipsService and rawClipsService. Server-side only in B1: no
 * page uses it yet, and nothing here reads or writes the script
 * (episodes.script_content is read, never written; scriptSave is untouched)
 * or the legacy script_voice_clips (read only, by the legacy import).
 *
 * The rules it keeps:
 * - Sources are immutable: a file is probed (ffprobe) and hashed on the
 *   server, stored once at a content address and never edited.
 * - A new take, re-trim or re-gain adds a row; nothing replaces another take.
 * - A take is tied to a line only against the current saved script (its
 *   revision), checked by utils/voiceLineContext from the saved text, never
 *   from the page's words. Prime's lines take no voice take.
 * - An approval names one candidate revision and one association, and is
 *   current only while (1) in force, (2) for the take's latest revision,
 *   (3) the script is as it was approved or re-confirmed, and (4) the line
 *   still resolves bound with the approved or re-confirmed context (design
 *   E1, R4.1). Only a current approval may be played or exported
 *   (playableApprovals); every other state is shown, never used.
 * - A speaker's character is recorded on the association as an immutable
 *   Registry Character UUID, matched by exact key within the episode's show,
 *   or chosen by an admin. It never blocks tying a take to a line, and it is
 *   separate from whether that character has a speech voice.
 * - Nothing approves or re-confirms by itself. A write that finds the take
 *   changed or the line gone (words, speaker, note, beat) records the
 *   approval invalid; it is never current again. A line that only moved, or
 *   that has identical twins, or whose neighbours changed, is not
 *   invalidated: it waits for a person (Evoni, 2026-10-27).
 * - Approvals are history: superseded, invalidated and revoked rows stay.
 *
 * Condition (3) is held by two pins taken when an approval or a
 * re-confirmation is written: the script revision and the episode's script
 * save number (episodes.script_seq, kept by scriptSave). The revision alone
 * is a hash of the text, so a script put back to the approved words
 * (A -> B -> A, an empty B included) has the approved revision again; the
 * save number went up with each of those saves and never comes back.
 * Episode edits that are not the script (title, air date, coins) and a save
 * of the locks alone change neither pin (Evoni, 2026-10-27). No script
 * version is named or kept for an approval (Evoni, 2026-10-28): its row holds
 * what it approved, so it reads the same once old versions are pruned. The
 * save number is a BIGINT, read and compared as a decimal string.
 *
 * Locks, always in this order: the episode row FOR SHARE (scriptSave holds
 * FOR UPDATE), the take FOR UPDATE, the line (an advisory lock per beat and
 * index, in index order), then approval rows.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { scriptRevision, isRevision } = require('../utils/scriptRevision');
const lc = require('../utils/voiceLineContext');
const ident = require('../utils/speechVoiceIdentity');
const { NO_BUCKET_MESSAGE } = require('./assetBucket');

const MAX_SECONDS = Number(process.env.VOICE_SOURCE_MAX_SECONDS) || 600;
const AUDIO_EXTS = ['.webm', '.ogg', '.oga', '.opus', '.m4a', '.mp4', '.mp3', '.wav', '.aac'];
const SOURCE_KINDS = ['uploaded', 'recorded'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATE_REASONS = Object.freeze({
  ...lc.REASONS,
  take_changed: 'The take was re-trimmed or re-gained after it was approved. Approve the new version.',
  take_reassigned: 'The take was tied to another line after it was approved.',
  take_removed: 'The take was removed.',
  script_saved: 'The script was saved since this take was approved or re-confirmed. Check it still fits.',
  revoked: 'The approval was withdrawn.',
});

// What an approval can be now. Only 'current' plays or exports.
const STATES = Object.freeze(['current', 'needs_review', 'moved', 'ambiguous', 'unbound', 'outdated_take', 'invalid', 'revoked', 'superseded']);
const isPlayable = (state) => state === 'current';
const IN_FORCE = 'superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL';
const IN_FORCE_A = IN_FORCE.replace(/(\w+_at) IS/g, 'a.$1 IS');

class VoiceStudioError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
const fail = (status, code, message, extra) => { throw new VoiceStudioError(status, code, message, extra); };
const checkId = (id, what) => { if (!UUID_RE.test(String(id || ''))) fail(404, 'NOT_FOUND', `${what} not found`); };

// ── Media (ffprobe, sha256, S3), replaceable in tests ─────────────────────────

function defaultMedia() {
  const media = require('./rawClipMedia');
  const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
  return {
    async probe(localPath) {
      const { stdout } = await media.run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', localPath], { timeoutMs: 60 * 1000 });
      return readAudioProbe(stdout.toString());
    },
    sha256File: (localPath) => new Promise((resolve, reject) => {
      const h = crypto.createHash('sha256');
      fs.createReadStream(localPath).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
    }),
    upload: (localPath, key, contentType) => media.uploadFile(localPath, key, contentType),
    // Where a stored source is played from: a short-lived signed GET, so the
    // bucket needs no public read. Returns a promise; sourceUrl's callers await.
    url: (key) => media.signedUrl(key),
    download: (key, localPath) => media.downloadFile(key, localPath),
    tmpPath: (name) => media.tmpPath(name),
    removeFile: (p) => media.removeFile(p),
  };
}
let mediaImpl = null;
const media = () => (mediaImpl ||= defaultMedia());
/** For tests: replace the media functions (probe, sha256File, upload, download, tmpPath, removeFile, url). */
function setMedia(m) { mediaImpl = m; }

/** { hasAudio, duration_ms, sample_rate, channels } from ffprobe's JSON. */
function readAudioProbe(json) {
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch (err) {
      console.error('[voiceStudio] ffprobe output is not JSON:', err.message);
      return { hasAudio: false, duration_ms: null, sample_rate: null, channels: null };
    }
  }
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const audio = streams.find((s) => s.codec_type === 'audio');
  const seconds = Number(data?.format?.duration ?? audio?.duration);
  return {
    hasAudio: Boolean(audio),
    duration_ms: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null,
    sample_rate: audio && Number(audio.sample_rate) > 0 ? Number(audio.sample_rate) : null,
    channels: audio && Number(audio.channels) > 0 ? Number(audio.channels) : null,
  };
}

// ── Reads ────────────────────────────────────────────────────────────────────

const q = (sequelize, sql, replacements, t) => sequelize.query(sql, { replacements, transaction: t });
const rows = async (sequelize, sql, replacements, t) => (await q(sequelize, sql, replacements, t))[0];
const one = async (sequelize, sql, replacements, t) => (await rows(sequelize, sql, replacements, t))[0] || null;

/**
 * The episode's saved script as the service reads it: { script, revision,
 * seq (the script save number, a decimal string) }. lock: 'share' (a voice
 * write checks the script against a save in flight; scriptSave holds FOR
 * UPDATE) or none.
 */
async function episodeState(sequelize, episodeId, t, { lock = null } = {}) {
  checkId(episodeId, 'Episode');
  // show_id (Voice Identity Phase 1): the boundary a speaker's character is
  // looked up within. Nullable in episodes, and a null one is a refusal to
  // look anything up, never a wider search.
  const row = await one(sequelize, `SELECT id, show_id, script_content, script_line_keys, script_seq::text AS script_seq, deleted_at
    FROM episodes WHERE id = :episodeId${lock === 'share' ? ' FOR SHARE' : ''}`, { episodeId }, t);
  if (!row || row.deleted_at) fail(404, 'NOT_FOUND', 'Episode not found');
  const script = typeof row.script_content === 'string' ? row.script_content : '';
  return {
    script, revision: scriptRevision(script, row.script_line_keys ?? null), seq: row.script_seq, showId: row.show_id || null,
  };
}

function requireCurrent(state, sent) {
  if (!isRevision(sent)) fail(409, 'SCRIPT_REVISION_REQUIRED', 'This page is out of date. Reload the script, then try again.', { current_revision: state.revision });
  if (sent !== state.revision) fail(409, 'SCRIPT_CHANGED', 'The script changed since this page read it. Nothing was saved.', { current_revision: state.revision });
}

async function candidateRow(sequelize, episodeId, candidateId, t, { lock = false } = {}) {
  checkId(candidateId, 'Take');
  const c = await one(sequelize, `SELECT c.*, s.duration_ms AS source_duration_ms, s.deleted_at AS source_deleted_at
    FROM line_voice_candidates c JOIN voice_source_assets s ON s.id = c.source_asset_id
    WHERE c.id = :candidateId${lock ? ' FOR UPDATE OF c' : ''}`, { candidateId }, t);
  if (!c || c.deleted_at || c.episode_id !== episodeId) fail(404, 'NOT_FOUND', 'Take not found');
  return c;
}

const latestRevision = (sequelize, candidateId, t) => one(sequelize,
  'SELECT * FROM line_voice_candidate_revisions WHERE candidate_id = :candidateId AND deleted_at IS NULL ORDER BY revision_no DESC LIMIT 1',
  { candidateId }, t);

const currentAssociation = (sequelize, candidateId, t) => one(sequelize,
  'SELECT * FROM line_voice_associations WHERE candidate_id = :candidateId AND superseded_at IS NULL AND deleted_at IS NULL',
  { candidateId }, t);

/**
 * The same row, held FOR UPDATE: only the identity write takes it, so two
 * admins confirming at once, or a confirmation racing a re-association,
 * take turns instead of both reading NULL.
 */
const currentAssociationForUpdate = (sequelize, candidateId, t) => one(sequelize,
  `SELECT * FROM line_voice_associations WHERE candidate_id = :candidateId
    AND superseded_at IS NULL AND deleted_at IS NULL FOR UPDATE`, { candidateId }, t);

// ── Who a speaker is (Voice Identity Phase 1; Evoni, 2026-12-05) ─────────────

// Every field utils/speechVoiceIdentity judges a character by. deleted_at is
// read, not filtered, wherever that module decides what a deletion means.
const IDENTITY_COLUMNS = `rc.id, rc.character_key, rc.display_name, rc.speech_voice, rc.registry_id,
  cr.title AS registry_title, cr.show_id AS registry_show_id,
  rc.deleted_at AS character_deleted_at, cr.deleted_at AS registry_deleted_at`;

/**
 * A read that is allowed to fail without taking the caller's write down with
 * it (Evoni's review of PR #4017, finding 3).
 *
 * Catching the error in JavaScript is NOT enough: a failed statement ABORTS
 * a PostgreSQL transaction, so every later statement in it fails too --
 * which would make "an unresolved speaker never stops the take being tied"
 * false exactly when the registry is unreachable. So inside a transaction
 * the read runs in a SAVEPOINT (Sequelize nests a transaction as one) and a
 * failure rolls back only that savepoint, leaving the write to carry on.
 *
 * Returns { ok, value }. `ok: false` is a FAILED read, never an empty
 * answer: the caller reports lookup_failed and records nothing.
 */
async function guardedRead(sequelize, t, label, fn) {
  try {
    const value = t
      ? await sequelize.transaction({ transaction: t }, (sp) => fn(sp))
      : await fn(null);
    return { ok: true, value };
  } catch (err) {
    console.error(`[voiceStudio] ${label} could not be read:`, err.message);
    return { ok: false, value: null };
  }
}

/**
 * The show's live characters, as candidates. Scoped to the show in SQL: a
 * registry of another show, or of no show, is never loaded.
 *
 * { ok, characters }. `ok: false` means the query FAILED (logged), which is
 * not the same answer as an empty list and must never be reported as one
 * (Evoni's review of PR #4017, finding 3): the caller then reports
 * `lookup_failed` rather than "no character answers to this name", records
 * nothing, and resolves nothing. An episode with no show is `ok: true` with
 * no characters -- that is an answer, not a failure.
 */
async function showCharacters(sequelize, showId, t) {
  if (!ident.isUuid(showId)) return { ok: true, characters: [] };
  const read = await guardedRead(sequelize, t, "the show's characters", (sp) => rows(sequelize, `SELECT ${IDENTITY_COLUMNS}
        FROM registry_characters rc
        JOIN character_registries cr ON cr.id = rc.registry_id
       WHERE rc.deleted_at IS NULL AND cr.deleted_at IS NULL AND cr.show_id = :showId
       ORDER BY rc.character_key, rc.id`, { showId }, sp));
  return { ok: read.ok, characters: read.value || [] };
}

/**
 * One character by id, whatever show it is in and whether or not it is
 * deleted: speechVoiceIdentity decides what that means. LEFT JOIN so a
 * character whose registry has gone still comes back (with no show, which
 * reads as out of this show).
 *
 * { ok, character }. `character: null` with `ok: true` means there is no
 * such row; `ok: false` means the read FAILED, which refuses the selection
 * as IDENTITY_LOOKUP_FAILED rather than claiming the character is not there
 * (finding 3). Either way nothing is stored unchecked.
 */
async function characterById(sequelize, id, t) {
  // Not an id: an answer, with no query and no failure. checkSelection
  // refuses it as BAD_CHARACTER_ID.
  if (!ident.isUuid(id)) return { ok: true, character: null };
  const read = await guardedRead(sequelize, t, 'a character', (sp) => one(sequelize, `SELECT ${IDENTITY_COLUMNS}
        FROM registry_characters rc
        LEFT JOIN character_registries cr ON cr.id = rc.registry_id
       WHERE rc.id = :id`, { id }, sp));
  return { ok: read.ok, character: read.value || null };
}

/**
 * Several characters by id, for a read path that has a handful of stored
 * identities. { ok, characters: Map }. `ok: false` is a failed read, which a
 * stored identity reports as `lookup_failed`, never as a missing character
 * (finding 3). With no stored identity anywhere no query is made at all.
 */
async function charactersByIds(sequelize, ids, t) {
  const wanted = [...new Set((ids || []).filter(ident.isUuid))];
  // No stored identity to look up: an answer, and no query at all.
  if (!wanted.length) return { ok: true, characters: new Map() };
  const read = await guardedRead(sequelize, t, 'the recorded characters', (sp) => rows(sequelize, `SELECT ${IDENTITY_COLUMNS}
        FROM registry_characters rc
        LEFT JOIN character_registries cr ON cr.id = rc.registry_id
       WHERE rc.id IN (:wanted)`, { wanted }, sp));
  return { ok: read.ok, characters: new Map((read.value || []).map((c) => [String(c.id), c])) };
}

/** How a refused selection is reported. The codes come from speechVoiceIdentity. */
const SELECTION_FAILURES = Object.freeze({
  // Not 404: the character was not read, so nothing is known about it.
  IDENTITY_LOOKUP_FAILED: [503, 'The character could not be read just now, so nothing was recorded. Try again.'],
  BAD_CHARACTER_ID: [400, 'That is not a character id'],
  CHARACTER_NOT_FOUND: [404, 'That character could not be found'],
  CHARACTER_DELETED: [409, 'That character has been deleted'],
  CHARACTER_OUT_OF_SHOW: [409, "That character is not in this episode's show"],
  IDENTITY_KEY_MISMATCH: [409, 'The script does not use that character\'s key. Confirm the choice to record it anyway.'],
});

const sameId = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

const settingsHash = (r) => crypto.createHash('sha256')
  .update(JSON.stringify([r.in_ms, r.out_ms, Number(r.gain_db), r.fade_in_ms, r.fade_out_ms, Boolean(r.normalise)])).digest('hex');

// ── Sources ──────────────────────────────────────────────────────────────────

/**
 * An uploaded or recorded file as a source: checked, probed and hashed here,
 * then stored once at episodes/<id>/voice/sources/<sha256><ext>. The same
 * file twice for one episode is the same source (returned, not stored again).
 * file: { path, originalname, mimetype, size }.
 */
async function createSource(sequelize, { episodeId, kind, file, userId = null }) {
  if (!SOURCE_KINDS.includes(kind)) fail(400, 'BAD_KIND', 'A source is "uploaded" or "recorded"');
  if (!file || !file.path) fail(400, 'NO_FILE', 'No audio was sent (field "audio")');
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!AUDIO_EXTS.includes(ext)) fail(400, 'BAD_TYPE', `Only these audio files can be used: ${AUDIO_EXTS.join(' ')}`);
  await episodeState(sequelize, episodeId);

  let probe;
  try {
    probe = await media().probe(file.path);
  } catch (err) {
    console.error('[voiceStudio] ffprobe could not read the upload:', err.message);
    fail(400, 'UNREADABLE', 'That file is not audio we can read');
  }
  if (!probe.hasAudio) fail(400, 'NO_AUDIO', 'That file has no audio in it');
  if (!probe.duration_ms) fail(400, 'NO_DURATION', 'That file has no length we can read');
  if (probe.duration_ms > MAX_SECONDS * 1000) fail(400, 'TOO_LONG', `A take can be at most ${MAX_SECONDS / 60} minutes`);
  const sha = await media().sha256File(file.path);
  const { size } = await fs.promises.stat(file.path);
  const key = `episodes/${episodeId}/voice/sources/${sha}${ext}`;

  const existing = await one(sequelize, 'SELECT * FROM voice_source_assets WHERE s3_key = :key', { key });
  if (existing) return { source: existing, existed: true };

  await media().upload(file.path, key, file.mimetype || 'application/octet-stream');
  try {
    const [created] = await rows(sequelize, `INSERT INTO voice_source_assets
      (episode_id, source_kind, s3_key, sha256, content_type, file_size_bytes, duration_ms, sample_rate, channels, original_filename, created_by)
      VALUES (:episodeId, :kind, :key, :sha, :type, :size, :duration, :rate, :channels, :name, :userId) RETURNING *`, {
      episodeId, kind, key, sha, type: file.mimetype || 'application/octet-stream', size, duration: probe.duration_ms,
      rate: probe.sample_rate, channels: probe.channels, name: file.originalname || null, userId,
    });
    return { source: created, existed: false };
  } catch (err) {
    // The file is in S3 and no row names it; it is left there (sources are never deleted), and logged.
    console.error(`[voiceStudio] source row not written; ${key} is in S3 without a row:`, err.message);
    throw err;
  }
}

/**
 * A clip's sound as a Voice Studio source (Voice plan V2; Evoni,
 * 2026-10-30): kind 'extracted', tied to the raw clip with its range (0
 * to the sound's length), never offered by the upload route (createSource
 * takes only uploaded and recorded). Written by the footage-only worker.
 *
 * localPath: the extracted audio file on this machine. Resolves
 * { source, existed }: a clip already extracted keeps its source (one per
 * clip and original; sources are never replaced or deleted).
 */
async function createExtractedSource(sequelize, { episodeId, rawClipId, localPath, contentType = 'audio/flac', ext = '.flac', userId = null }) {
  checkId(rawClipId, 'Clip');
  if (!localPath) fail(400, 'NO_FILE', 'No extracted audio was given');
  await episodeState(sequelize, episodeId);
  const clip = await one(sequelize, `SELECT id, episode_id, deleted_at FROM episode_raw_clips WHERE id = :rawClipId`, { rawClipId });
  if (!clip || clip.deleted_at || String(clip.episode_id) !== String(episodeId)) fail(404, 'NOT_FOUND', 'Clip not found');

  const already = await one(sequelize, `SELECT * FROM voice_source_assets
    WHERE source_kind = 'extracted' AND source_raw_clip_id = :rawClipId AND deleted_at IS NULL
    ORDER BY created_at ASC LIMIT 1`, { rawClipId });
  if (already) return { source: already, existed: true };

  const probe = await media().probe(localPath);
  if (!probe.hasAudio || !probe.duration_ms) fail(400, 'NO_AUDIO', 'The extracted file has no sound');
  const sha = await media().sha256File(localPath);
  const { size } = await fs.promises.stat(localPath);
  const key = `episodes/${episodeId}/voice/sources/${sha}${ext}`;
  // The same bytes already stored for this episode. Only an 'extracted' row
  // of THIS clip may be reused (Evoni, 2026-12-09): the key is the content
  // address, so a byte-identical take an admin had uploaded would otherwise
  // be handed back as this clip's extracted audio — a source with no
  // raw-clip lineage, which the render's dialogue_not_placed_on_source check
  // silently skips. Anything else that holds the key is left alone, and the
  // row below is written. The key is UNIQUE, so a row of another kind holding
  // it is refused in plain words here rather than as a raw constraint error.
  const sameKey = await one(sequelize, 'SELECT * FROM voice_source_assets WHERE s3_key = :key', { key });
  const reusable = sameKey
    && sameKey.source_kind === 'extracted'
    && String(sameKey.source_raw_clip_id || '') === String(rawClipId)
    && sameKey.deleted_at == null;
  if (reusable) return { source: sameKey, existed: true };
  if (sameKey) {
    fail(409, 'SOURCE_KEY_TAKEN',
      "This clip's sound is already stored for this episode as another kind of voice source, so it was not prepared again. Nothing was changed.");
  }

  await media().upload(localPath, key, contentType);
  try {
    // The take is read again, held FOR SHARE, as the row is written (Evoni,
    // 2026-11-12): the file took time to probe and upload, and a take
    // removed meanwhile gets no source. Its removal (rawClipsService
    // .removeClip) holds the take FOR UPDATE and asks for this row, so the
    // two take turns: the source is there and holds the take, or the take is
    // gone and this stops.
    const created = await sequelize.transaction(async (t) => {
      const still = await one(sequelize, 'SELECT id, deleted_at FROM episode_raw_clips WHERE id = :rawClipId AND episode_id = :episodeId FOR SHARE', { rawClipId, episodeId }, t);
      if (!still || still.deleted_at) fail(404, 'NOT_FOUND', 'Clip not found');
      const [row] = await rows(sequelize, `INSERT INTO voice_source_assets
        (episode_id, source_kind, s3_key, sha256, content_type, file_size_bytes, duration_ms, sample_rate, channels,
         source_raw_clip_id, source_in_ms, source_out_ms, created_by)
        VALUES (:episodeId, 'extracted', :key, :sha, :type, :size, :duration, :rate, :channels, :rawClipId, 0, :duration, :userId) RETURNING *`, {
        episodeId, key, sha, type: contentType, size, duration: probe.duration_ms, rate: probe.sample_rate, channels: probe.channels, rawClipId, userId,
      }, t);
      return row;
    });
    return { source: created, existed: false };
  } catch (err) {
    // The file is in S3 and no row names it; it is left there (sources are never deleted), and logged.
    console.error(`[voiceStudio] extracted source row not written; ${key} is in S3 without a row:`, err.message);
    throw err;
  }
}

/**
 * What in Voice Studio was made from one take (Evoni, 2026-11-12), for the
 * take's removal to ask: its live extracted sources, with how many live
 * takes of a line were cut from each and how many approvals of those are in
 * force. Resolves [{ source_id, takes, approved }], empty when none.
 */
async function rawClipVoiceUses(sequelize, { episodeId, clipId }, t) {
  const found = await rows(sequelize, `SELECT s.id AS source_id,
      (SELECT COUNT(*) FROM line_voice_candidates c WHERE c.source_asset_id = s.id AND c.deleted_at IS NULL)::int AS takes,
      (SELECT COUNT(*) FROM line_voice_approvals a JOIN line_voice_candidates c ON c.id = a.candidate_id
        WHERE c.source_asset_id = s.id AND c.deleted_at IS NULL AND a.deleted_at IS NULL
          AND a.superseded_at IS NULL AND a.invalidated_at IS NULL AND a.revoked_at IS NULL)::int AS approved
    FROM voice_source_assets s
    WHERE s.episode_id = :episodeId AND s.source_raw_clip_id = :clipId AND s.deleted_at IS NULL ORDER BY s.created_at, s.id`, { episodeId, clipId }, t);
  return found.map((r) => ({ source_id: r.source_id, takes: Number(r.takes), approved: Number(r.approved) }));
}

/**
 * The lineage of these sources, read only (Evoni, 2026-12-09). For a caller
 * that holds source ids but must not name the Voice Studio tables itself:
 * design R5.5 B1-12 keeps those table names inside this service, and the
 * footage jobs service is allowed the source as a FOREIGN KEY only (its
 * guard, tests/unit/guards/voiceStudioGuard.test.js). So it asks here
 * instead of joining, and this stays the one place those tables are named.
 *
 * ids: source ids, in any order, duplicates and nulls allowed. Resolves a Map
 * of id (as text) -> { source_kind, source_raw_clip_id, episode_id,
 * source_in_ms, source_out_ms, duration_ms, deleted_at }. A soft-deleted
 * source IS returned, with its deleted_at, so the caller can tell "deleted"
 * from "not there at all"; an id with no row is simply absent from the Map.
 * Nothing is written, and no episode is assumed: the caller checks that the
 * source belongs where it is about to be used.
 */
async function sourceLineage(sequelize, ids, t) {
  const want = [...new Set((ids || []).filter((id) => id != null).map(String))];
  if (!want.length) return new Map();
  for (const id of want) checkId(id, 'Source');
  const found = await rows(sequelize, `SELECT id, source_kind, source_raw_clip_id, episode_id,
      source_in_ms, source_out_ms, duration_ms, deleted_at
    FROM voice_source_assets WHERE id IN (:want)`, { want }, t);
  return new Map(found.map((r) => [String(r.id), r]));
}

// ── Candidates and their revisions ───────────────────────────────────────────

function readSettings(body, durationMs, base = null) {
  const num = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v));
  const r = {
    in_ms: num(body.in_ms, base ? base.in_ms : 0),
    out_ms: num(body.out_ms, base ? base.out_ms : durationMs),
    gain_db: num(body.gain_db, base ? Number(base.gain_db) : 0),
    fade_in_ms: num(body.fade_in_ms, base ? base.fade_in_ms : 0),
    fade_out_ms: num(body.fade_out_ms, base ? base.fade_out_ms : 0),
    normalise: body.normalise === undefined ? Boolean(base && base.normalise) : body.normalise === true || body.normalise === 'true',
  };
  const ints = ['in_ms', 'out_ms', 'fade_in_ms', 'fade_out_ms'];
  if (ints.some((k) => !Number.isInteger(r[k]))) fail(400, 'BAD_RANGE', 'Times are whole milliseconds');
  if (!(r.in_ms >= 0 && r.in_ms < r.out_ms && r.out_ms <= durationMs)) fail(400, 'BAD_RANGE', `In and out must be within the take (0–${durationMs} ms), with in before out`);
  if (!(Number.isFinite(r.gain_db) && r.gain_db >= -24 && r.gain_db <= 12) || Math.abs(Math.round(r.gain_db * 10) - r.gain_db * 10) > 1e-9) fail(400, 'BAD_GAIN', 'Gain is −24 to +12 dB, in tenths');
  if (!(r.fade_in_ms >= 0 && r.fade_in_ms <= 2000 && r.fade_out_ms >= 0 && r.fade_out_ms <= 2000)) fail(400, 'BAD_FADE', 'Fades are 0 to 2000 ms');
  if (r.fade_in_ms + r.fade_out_ms > r.out_ms - r.in_ms) fail(400, 'BAD_FADE', 'The fades are longer than the take');
  return r;
}

async function insertRevision(sequelize, candidateId, revisionNo, s, userId, t) {
  const [row] = await rows(sequelize, `INSERT INTO line_voice_candidate_revisions
    (candidate_id, revision_no, in_ms, out_ms, gain_db, fade_in_ms, fade_out_ms, normalise, settings_hash, created_by)
    VALUES (:candidateId, :revisionNo, :in_ms, :out_ms, :gain_db, :fade_in_ms, :fade_out_ms, :normalise, :hash, :userId) RETURNING *`,
  { candidateId, revisionNo, ...s, hash: settingsHash(s), userId }, t);
  return row;
}

/** A new take for a source: the candidate and its first revision (the whole source unless in/out are given). */
async function createCandidate(sequelize, { episodeId, sourceAssetId, label = null, settings = {}, userId = null }) {
  checkId(sourceAssetId, 'Source');
  return sequelize.transaction(async (t) => {
    await episodeState(sequelize, episodeId, t);
    const source = await one(sequelize, 'SELECT * FROM voice_source_assets WHERE id = :sourceAssetId FOR SHARE', { sourceAssetId }, t);
    if (!source || source.deleted_at || source.episode_id !== episodeId) fail(404, 'NOT_FOUND', 'Source not found');
    const s = readSettings(settings, source.duration_ms);
    const [candidate] = await rows(sequelize, `INSERT INTO line_voice_candidates (episode_id, source_asset_id, label, created_by)
      VALUES (:episodeId, :sourceAssetId, :label, :userId) RETURNING *`, { episodeId, sourceAssetId, label, userId }, t);
    const revision = await insertRevision(sequelize, candidate.id, 1, s, userId, t);
    return { candidate, revision };
  });
}

/** A new revision of a take's trim, gain, fades and normalise. Earlier revisions stay. */
async function reviseCandidate(sequelize, { episodeId, candidateId, settings = {}, userId = null }) {
  return sequelize.transaction(async (t) => {
    await episodeState(sequelize, episodeId, t);
    const c = await candidateRow(sequelize, episodeId, candidateId, t, { lock: true });
    const latest = await latestRevision(sequelize, candidateId, t);
    const s = readSettings(settings, c.source_duration_ms, latest);
    return { revision: await insertRevision(sequelize, candidateId, (latest ? latest.revision_no : 0) + 1, s, userId, t) };
  });
}

// ── Associations ─────────────────────────────────────────────────────────────

/**
 * Ties a take to the line at (beat, index) of the saved script at `scriptRevision`
 * (the current one, or 409). Re-derived from the saved text; Prime's lines
 * and beats outside 1-14 are refused. The take's earlier association is
 * superseded (kept). Confirming a move is this, at the suggested index.
 */
async function associate(sequelize, {
  episodeId, candidateId, scriptRevision: sent, beatNumber, lineIndex,
  registryCharacterId = null, identityMismatchAck = null, userId = null,
}) {
  const beat = Number(beatNumber);
  const index = Number(lineIndex);
  if (!Number.isInteger(beat) || beat < 1 || beat > 14) fail(400, 'BAD_BEAT', 'Takes are tied to lines in beats 1 to 14');
  if (!Number.isInteger(index) || index < 0) fail(400, 'BAD_LINE', 'No such line');
  const chosen = registryCharacterId === null || registryCharacterId === undefined || registryCharacterId === ''
    ? null : String(registryCharacterId);
  return sequelize.transaction(async (t) => {
    const state = await episodeState(sequelize, episodeId, t, { lock: 'share' });
    requireCurrent(state, sent);
    await candidateRow(sequelize, episodeId, candidateId, t, { lock: true });
    const { ctx, reason } = lc.lineAt(lc.lineContexts(state.script), beat, index);
    if (!ctx) fail(409, reason === 'duplicate_beat' ? 'DUPLICATE_BEAT' : 'NO_SUCH_LINE', lc.REASONS[reason] || 'No such line', { reason });
    if (ctx.prime) fail(409, 'PRIME_LINE', "Prime's lines use her own take, not a voice take");
    if (!ctx.speaker_key) fail(409, 'NOT_DIALOGUE', 'Only spoken lines take a voice take');

    // Who the speaker is. An admin's explicit choice is checked against live
    // data inside this transaction and refused if it is not a live character
    // of this episode's show. Without a choice, the speaker is matched by
    // exact key within the show: no match and more than one match both
    // record nothing, and neither stops the take being tied to the line.
    let identityId = null;
    // Whether the speaker was looked up at all. A failed read is reported as
    // itself, never as "no character answers to this name" and never as a
    // resolution (Evoni's review of PR #4017, finding 3).
    let identityLookup = 'ok';
    if (chosen) {
      const found = await characterById(sequelize, chosen, t);
      const check = ident.checkSelection({
        registryCharacterId: chosen,
        ack: identityMismatchAck,
        speakerKey: ctx.speaker_key,
        showId: state.showId,
        character: found.character,
        lookupFailed: !found.ok,
      });
      if (!check.ok) {
        const [status, message] = SELECTION_FAILURES[check.code] || [409, 'That character cannot be recorded here'];
        fail(status, check.code, message, check.detail || undefined);
      }
      identityId = found.character.id;
    } else {
      const found = await showCharacters(sequelize, state.showId, t);
      const match = ident.matchSpeaker({
        speakerKey: ctx.speaker_key,
        showId: state.showId,
        candidates: found.characters,
        candidatesAvailable: found.ok,
      });
      if (match.status === 'lookup_failed') identityLookup = 'failed';
      identityId = match.status === 'resolved' ? match.resolved.registry_character_id : null;
    }

    const previous = await currentAssociationForUpdate(sequelize, candidateId, t);

    // Recording the character of a take that is already tied to this very
    // line is not a re-association: it fills one column on the row that is
    // already there. The line, every hash and the script revision stay as
    // they are, so nothing is superseded and no approval is invalidated
    // (none of the approval's fields derives from this row, and evaluate()
    // compares the association by id). Only NULL -> a value, once.
    if (chosen && previous
      && Number(previous.beat_number) === beat
      && Number(previous.line_index) === index
      && Number(previous.occurrence) === Number(ctx.occurrence)
      && previous.context_hash === ctx.context_hash) {
      if (previous.registry_character_id) {
        if (!sameId(previous.registry_character_id, identityId)) {
          fail(409, 'IDENTITY_ALREADY_SET', "This take's speaker is already recorded. Tie the take to the line again to change it.", {
            registry_character_id: previous.registry_character_id,
          });
        }
        return { association: previous, identity_set: false, identity_lookup: identityLookup };
      }
      const filled = await one(sequelize, `UPDATE line_voice_associations
          SET registry_character_id = :identityId, updated_at = NOW()
        WHERE id = :id AND registry_character_id IS NULL RETURNING *`, { id: previous.id, identityId }, t);
      if (!filled) {
        fail(409, 'IDENTITY_ALREADY_SET', "This take's speaker is already recorded. Tie the take to the line again to change it.");
      }
      return { association: filled, identity_set: true, identity_lookup: identityLookup };
    }

    if (previous) await q(sequelize, 'UPDATE line_voice_associations SET superseded_at = NOW(), updated_at = NOW() WHERE id = :id', { id: previous.id }, t);
    const a = lc.associationOf(ctx);
    const [row] = await rows(sequelize, `INSERT INTO line_voice_associations
      (candidate_id, episode_id, beat_number, line_index, occurrence, speaker_key, speaker_written, delivery_note, words,
       row_hash, prev_hash, next_hash, context_hash, script_revision, registry_character_id, created_by)
      VALUES (:candidateId, :episodeId, :beat_number, :line_index, :occurrence, :speaker_key, :speaker_written, :delivery_note, :words,
       :row_hash, :prev_hash, :next_hash, :context_hash, :rev, :identityId, :userId) RETURNING *`,
    { candidateId, episodeId, ...a, rev: state.revision, identityId, userId }, t);
    if (previous) {
      await q(sequelize, 'UPDATE line_voice_associations SET superseded_by = :to WHERE id = :id', { id: previous.id, to: row.id }, t);
      // The take's approval was for the line it was tied to before: it is not valid for this one, ever.
      const approvals = await rows(sequelize, `SELECT id FROM line_voice_approvals WHERE candidate_id = :candidateId AND ${IN_FORCE}`, { candidateId }, t);
      for (const a of approvals) await invalidate(sequelize, a.id, 'take_reassigned', t);
    }
    // identity_lookup says whether the speaker could be looked up at all:
    // 'failed' means the take was tied (that never blocks) but who the
    // speaker is was NOT established, so the page must not read the stored
    // NULL as "no such character" (finding 3).
    return { association: row, identity_lookup: identityLookup };
  });
}

// ── Approval state (design E1) ───────────────────────────────────────────────

// The script is as pinned: the same text and no save since. Both, always: the save number alone would
// pass a script written around the save (never done: guard 1), the revision alone passes A -> B -> A.
const pinsMatch = (pin, state) => Boolean(pin)
  && pin.pinned_script_revision === state.revision
  && pin.pinned_script_seq === state.seq;

/**
 * An approval's state now: { state, reason, resolution }. `contexts` is
 * lineContexts of the current script; `state` the episode state. States
 * (STATES): current | needs_review (bound, but the script was saved or the
 * neighbours changed since it was approved or re-confirmed) | moved |
 * ambiguous | unbound (the line is gone; recorded invalid when a write sees
 * it) | outdated_take | invalid (recorded) | revoked | superseded.
 */
async function evaluate(sequelize, approval, contexts, state, t) {
  if (approval.revoked_at) return { state: 'revoked', reason: 'revoked' };
  if (approval.invalidated_at) return { state: 'invalid', reason: approval.invalidated_reason };
  if (approval.superseded_at) return { state: 'superseded', reason: null };
  const candidate = await one(sequelize, 'SELECT deleted_at FROM line_voice_candidates WHERE id = :id', { id: approval.candidate_id }, t);
  if (!candidate || candidate.deleted_at) return { state: 'invalid', reason: 'take_removed' };
  const latest = await latestRevision(sequelize, approval.candidate_id, t);
  if (!latest || latest.id !== approval.candidate_revision_id) return { state: 'outdated_take', reason: 'take_changed' };
  const assoc = await currentAssociation(sequelize, approval.candidate_id, t);
  if (!assoc || assoc.id !== approval.association_id) return { state: 'invalid', reason: 'take_reassigned' };
  const resolution = lc.resolve(approval.approved_context, contexts);
  if (resolution.status === 'unbound') return { state: 'unbound', reason: resolution.reason, resolution };
  if (resolution.status !== 'bound') return { state: resolution.status, reason: resolution.reason, resolution };
  const now = resolution.ctx.context_hash;
  if (pinsMatch(approval, state) && now === approval.approved_context_hash) return { state: 'current', reason: null, resolution };
  const confirmation = await one(sequelize, `SELECT pinned_script_revision, pinned_script_seq::text AS pinned_script_seq, context_hash
    FROM line_voice_reconfirmations WHERE approval_id = :id AND deleted_at IS NULL
    ORDER BY confirmed_at DESC, created_at DESC, id DESC LIMIT 1`, { id: approval.id }, t);
  if (pinsMatch(confirmation, state) && now === confirmation.context_hash) return { state: 'current', reason: null, resolution };
  return { state: 'needs_review', reason: resolution.reason === 'neighbours_changed' ? 'neighbours_changed' : 'script_saved', resolution };
}

// Every column the state needs.
const APPROVAL_COLUMNS = `a.id, a.episode_id, a.candidate_id, a.candidate_revision_id, a.association_id, a.beat_number, a.line_index,
  a.occurrence, a.approved_context, a.approved_context_hash, a.pinned_script_revision,
  a.pinned_script_seq::text AS pinned_script_seq, a.approved_by, a.approved_at, a.superseded_at, a.superseded_by,
  a.invalidated_at, a.invalidated_reason, a.revoked_at, a.revoked_by, a.deleted_at`;

async function invalidate(sequelize, approvalId, reason, t) {
  await q(sequelize, `UPDATE line_voice_approvals SET invalidated_at = NOW(), invalidated_reason = :reason, updated_at = NOW()
    WHERE id = :approvalId AND invalidated_at IS NULL`, { approvalId, reason: String(reason || 'line_removed').slice(0, 40) }, t);
}

/** Records invalid what a write found can never be current again: the take changed, or the line is gone. */
async function recordIfBroken(sequelize, approvalId, e, t) {
  if (e.state === 'unbound') await invalidate(sequelize, approvalId, e.reason, t);
  else if (e.state === 'outdated_take') await invalidate(sequelize, approvalId, 'take_changed', t);
  else return false;
  return true;
}

/** Serialises writes to the episode's lines (beat, index), in index order so two writers never wait on each other. */
async function lockLines(sequelize, episodeId, beatNumber, indexes, t) {
  for (const index of [...new Set(indexes)].sort((x, y) => x - y)) {
    await q(sequelize, 'SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))', { key: `voice-line:${episodeId}:${beatNumber}:${index}` }, t);
  }
}

/** The approval in force at (beat, index), locked, or null. */
const inForceAt = (sequelize, episodeId, beatNumber, lineIndex, t) => one(sequelize, `SELECT ${APPROVAL_COLUMNS} FROM line_voice_approvals a
  WHERE a.episode_id = :episodeId AND a.beat_number = :beatNumber AND a.line_index = :lineIndex AND ${IN_FORCE_A}
  FOR UPDATE`, { episodeId, beatNumber, lineIndex }, t);

/** The expected-approval token a write sends: the id of the approval it saw in force at the line, or null for none. */
function readExpected(value) {
  if (value === undefined) fail(400, 'EXPECTED_APPROVAL_REQUIRED', 'Say which approval this line had when the page read it (expected_approval_id, or null for none)');
  if (value === null || value === '') return null;
  if (!UUID_RE.test(String(value))) fail(400, 'BAD_EXPECTED_APPROVAL', 'expected_approval_id is not an approval id');
  return String(value);
}

function checkExpected(found, expected) {
  const current = found ? found.id : null;
  if (current !== expected) {
    fail(409, 'APPROVAL_CHANGED', 'The approval for this line changed since the page read it. Nothing was saved. Reload and try again.', { current_approval_id: current });
  }
}

async function insertApproval(sequelize, { episodeId, candidateId, revisionId, assocId, ctx, state, userId }, t) {
  const [row] = await rows(sequelize, `INSERT INTO line_voice_approvals
    (episode_id, candidate_id, candidate_revision_id, association_id, beat_number, line_index, occurrence,
     approved_context, approved_context_hash, pinned_script_revision, pinned_script_seq, approved_by)
    VALUES (:episodeId, :candidateId, :revisionId, :assocId, :beat, :index, :occurrence,
     CAST(:context AS jsonb), :contextHash, :rev, CAST(:seq AS bigint), :userId) RETURNING id`, {
    episodeId, candidateId, revisionId, assocId, beat: ctx.beat_number, index: ctx.line_index, occurrence: ctx.occurrence,
    context: JSON.stringify(lc.associationOf(ctx)), contextHash: ctx.context_hash, rev: state.revision, seq: state.seq, userId,
  }, t);
  return row;
}

async function supersede(sequelize, ids, byId, t) {
  if (!ids.length) return;
  await q(sequelize, 'UPDATE line_voice_approvals SET superseded_at = NOW(), superseded_by = :byId, updated_at = NOW() WHERE id IN (:ids)', { ids, byId }, t);
}

// Approvals no longer in force but not yet superseded at a line (invalid or revoked): the new approval
// supersedes them too, so the line lists once while they stay in its history.
const settledAt = (sequelize, episodeId, beatNumber, lineIndex, t) => rows(sequelize, `SELECT id FROM line_voice_approvals
  WHERE episode_id = :episodeId AND beat_number = :beatNumber AND line_index = :lineIndex AND superseded_at IS NULL AND deleted_at IS NULL
    AND (invalidated_at IS NOT NULL OR revoked_at IS NOT NULL) FOR UPDATE`, { episodeId, beatNumber, lineIndex }, t);

const mapRace = (err) => {
  if ((err?.original?.code || err?.parent?.code) === '23505') {
    console.error('[voiceStudio] two approvals for one line or take at once:', err.message);
    fail(409, 'APPROVAL_CHANGED', 'Another approval for this line was saved at the same moment. Nothing was saved. Reload and try again.');
  }
  throw err;
};

/**
 * Approves a take's revision for the line it is tied to, against the current
 * saved script. The revision must be the take's latest and its association
 * current and bound now. `expectedApprovalId` is the approval the page saw
 * in force at the line (null for none); another one there now is a 409, so
 * of two approvals sent from the same view only one is saved. The one in
 * force at the line, and the take's own, are superseded (recorded invalid
 * first when broken); one that moved or is ambiguous is resolved first.
 */
async function approve(sequelize, { episodeId, candidateId, candidateRevisionId, scriptRevision: sent, expectedApprovalId, userId }) {
  if (!userId) fail(401, 'AUTH_REQUIRED', 'Sign in to approve');
  checkId(candidateRevisionId, 'Take revision');
  const expected = readExpected(expectedApprovalId);
  try {
    return await sequelize.transaction(async (t) => {
      const state = await episodeState(sequelize, episodeId, t, { lock: 'share' });
      requireCurrent(state, sent);
      await candidateRow(sequelize, episodeId, candidateId, t, { lock: true });
      const latest = await latestRevision(sequelize, candidateId, t);
      if (!latest || latest.id !== candidateRevisionId) fail(409, 'NOT_LATEST_REVISION', 'This is not the take\'s latest version. Reload and approve the current one.');
      const assoc = await currentAssociation(sequelize, candidateId, t);
      if (!assoc) fail(409, 'NOT_ASSOCIATED', 'Tie the take to its line before approving it');
      const contexts = lc.lineContexts(state.script);
      const resolution = lc.resolve(assoc, contexts);
      if (resolution.status !== 'bound') fail(409, 'NOT_BOUND', lc.REASONS[resolution.reason] || 'The line changed', { reason: resolution.reason, resolution });
      const ctx = resolution.ctx;

      await lockLines(sequelize, episodeId, ctx.beat_number, [ctx.line_index], t);
      const atLine = await inForceAt(sequelize, episodeId, ctx.beat_number, ctx.line_index, t);
      checkExpected(atLine, expected);
      const replaced = [];
      if (atLine) {
        const e = await evaluate(sequelize, atLine, contexts, state, t);
        if (e.state === 'moved' || e.state === 'ambiguous') {
          fail(409, 'LINE_HAS_UNRESOLVED_APPROVAL', 'This place holds an approval whose line moved or is ambiguous. Confirm where it belongs, or withdraw it, first.', { approval_id: atLine.id, state: e.state, resolution: e.resolution });
        }
        await recordIfBroken(sequelize, atLine.id, e, t);
        replaced.push(atLine.id);
      }
      const own = await one(sequelize, `SELECT ${APPROVAL_COLUMNS} FROM line_voice_approvals a
        WHERE a.candidate_id = :candidateId AND ${IN_FORCE_A} FOR UPDATE`, { candidateId }, t);
      if (own && own.id !== atLine?.id) {
        await recordIfBroken(sequelize, own.id, await evaluate(sequelize, own, contexts, state, t), t);
        replaced.push(own.id);
      }
      const settled = (await settledAt(sequelize, episodeId, ctx.beat_number, ctx.line_index, t)).map((r) => r.id);
      // Out of force before the insert, so the one-in-force indexes hold; then pointed at the new row.
      const toSupersede = [...new Set([...replaced, ...settled])];
      if (toSupersede.length) await q(sequelize, 'UPDATE line_voice_approvals SET superseded_at = NOW(), updated_at = NOW() WHERE id IN (:ids)', { ids: toSupersede }, t);
      const row = await insertApproval(sequelize, { episodeId, candidateId, revisionId: latest.id, assocId: assoc.id, ctx, state, userId }, t);
      await supersede(sequelize, toSupersede, row.id, t);
      return { approval_id: row.id, superseded: replaced };
    });
  } catch (err) {
    return mapRace(err);
  }
}

/**
 * A person's answer for an approval whose line moved or is ambiguous: the
 * take is for the line now at `lineIndex` (one of the resolution's
 * candidates). The take is tied there and approved there, same revision;
 * the old approval is superseded by the new one (kept). `expectedApprovalId`
 * is the approval the page saw in force at the target line (null for none).
 */
async function resolveApproval(sequelize, { episodeId, approvalId, scriptRevision: sent, lineIndex, expectedApprovalId, userId }) {
  if (!userId) fail(401, 'AUTH_REQUIRED', 'Sign in to confirm a take');
  checkId(approvalId, 'Approval');
  const expected = readExpected(expectedApprovalId);
  const target = Number(lineIndex);
  if (!Number.isInteger(target) || target < 0) fail(400, 'BAD_LINE', 'No such line');
  try {
    return await sequelize.transaction(async (t) => {
      const state = await episodeState(sequelize, episodeId, t, { lock: 'share' });
      requireCurrent(state, sent);
      const seen = await one(sequelize, 'SELECT candidate_id, beat_number, line_index FROM line_voice_approvals WHERE id = :approvalId AND episode_id = :episodeId', { approvalId, episodeId }, t);
      if (!seen) fail(404, 'NOT_FOUND', 'Approval not found');
      await candidateRow(sequelize, episodeId, seen.candidate_id, t, { lock: true });
      await lockLines(sequelize, episodeId, seen.beat_number, [seen.line_index, target], t);
      const a = await one(sequelize, `SELECT ${APPROVAL_COLUMNS} FROM line_voice_approvals a WHERE a.id = :approvalId FOR UPDATE`, { approvalId }, t);
      const contexts = lc.lineContexts(state.script);
      const e = await evaluate(sequelize, a, contexts, state, t);
      if (e.state !== 'moved' && e.state !== 'ambiguous') {
        await recordIfBroken(sequelize, a.id, e, t);
        fail(409, 'NOT_MOVED', 'This approval is not waiting for its line to be confirmed.', { state: e.state, reason: e.reason });
      }
      if (!e.resolution.candidates.includes(target)) fail(409, 'NOT_A_CANDIDATE', 'That line is not one this take could be for.', { candidates: e.resolution.candidates });
      const { ctx } = lc.lineAt(contexts, a.beat_number, target);

      const atTarget = await inForceAt(sequelize, episodeId, a.beat_number, target, t);
      const other = atTarget && atTarget.id !== a.id ? atTarget : null;
      checkExpected(other, expected);
      const replaced = [a.id];
      if (other) {
        const e2 = await evaluate(sequelize, other, contexts, state, t);
        if (!(await recordIfBroken(sequelize, other.id, e2, t))) {
          fail(409, 'LINE_ALREADY_APPROVED', 'That line already has an approved take. Withdraw it first.', { approval_id: other.id, state: e2.state });
        }
        replaced.push(other.id);
      }
      const settled = (await settledAt(sequelize, episodeId, a.beat_number, target, t)).map((r) => r.id);
      const toSupersede = [...new Set([...replaced, ...settled])];
      await q(sequelize, 'UPDATE line_voice_approvals SET superseded_at = NOW(), updated_at = NOW() WHERE id IN (:ids)', { ids: toSupersede }, t);

      // The take tied to the confirmed line: a new association row, the old one superseded (kept).
      const previous = await currentAssociation(sequelize, a.candidate_id, t);
      await q(sequelize, 'UPDATE line_voice_associations SET superseded_at = NOW(), updated_at = NOW() WHERE id = :id', { id: previous.id }, t);
      const [assoc] = await rows(sequelize, `INSERT INTO line_voice_associations
        (candidate_id, episode_id, beat_number, line_index, occurrence, speaker_key, speaker_written, delivery_note, words,
         row_hash, prev_hash, next_hash, context_hash, script_revision, created_by)
        VALUES (:candidateId, :episodeId, :beat_number, :line_index, :occurrence, :speaker_key, :speaker_written, :delivery_note, :words,
         :row_hash, :prev_hash, :next_hash, :context_hash, :rev, :userId) RETURNING id`,
      { candidateId: a.candidate_id, episodeId, ...lc.associationOf(ctx), rev: state.revision, userId }, t);
      await q(sequelize, 'UPDATE line_voice_associations SET superseded_by = :to WHERE id = :id', { id: previous.id, to: assoc.id }, t);

      const row = await insertApproval(sequelize, { episodeId, candidateId: a.candidate_id, revisionId: a.candidate_revision_id, assocId: assoc.id, ctx, state, userId }, t);
      await supersede(sequelize, toSupersede, row.id, t);
      return { approval_id: row.id, superseded: replaced };
    });
  } catch (err) {
    return mapRace(err);
  }
}

/** Withdraws an approval in force (kept, marked revoked). A second withdrawal, or one of a replaced approval, is a 409. */
async function revokeApproval(sequelize, { episodeId, approvalId, userId }) {
  if (!userId) fail(401, 'AUTH_REQUIRED', 'Sign in to withdraw an approval');
  checkId(approvalId, 'Approval');
  return sequelize.transaction(async (t) => {
    await episodeState(sequelize, episodeId, t);
    const a = await one(sequelize, `SELECT ${APPROVAL_COLUMNS} FROM line_voice_approvals a WHERE a.id = :approvalId AND a.episode_id = :episodeId FOR UPDATE`, { approvalId, episodeId }, t);
    if (!a || a.deleted_at) fail(404, 'NOT_FOUND', 'Approval not found');
    if (a.superseded_at || a.invalidated_at || a.revoked_at) fail(409, 'APPROVAL_CHANGED', 'This approval is no longer in force. Reload.', { state: a.revoked_at ? 'revoked' : a.invalidated_at ? 'invalid' : 'superseded' });
    await q(sequelize, 'UPDATE line_voice_approvals SET revoked_at = NOW(), revoked_by = :userId, updated_at = NOW() WHERE id = :approvalId', { approvalId, userId: String(userId).slice(0, 255) }, t);
    return { revoked: approvalId };
  });
}

/** One approval as the summary lists it. */
function listed(a, e) {
  const ctx = e.resolution?.ctx || null;
  return {
    approval_id: a.id, candidate_id: a.candidate_id, candidate_revision_id: a.candidate_revision_id,
    beat_number: a.beat_number, line_index: a.line_index, occurrence: a.occurrence,
    words: a.approved_context?.words || null, speaker: a.approved_context?.speaker_written || null,
    approved_context_hash: a.approved_context_hash,
    // What a person reviews and re-confirms: the line's context now (bound only).
    context_hash: e.resolution?.status === 'bound' && ctx ? ctx.context_hash : null,
    state: e.state, playable: isPlayable(e.state), reason: e.reason, reason_text: e.reason ? STATE_REASONS[e.reason] || e.reason : null,
    resolution: e.resolution ? { status: e.resolution.status, line_index: e.resolution.line_index, candidates: e.resolution.candidates, hint_beat: e.resolution.hint_beat } : null,
    approved_by: a.approved_by, approved_at: a.approved_at, revoked_by: a.revoked_by, revoked_at: a.revoked_at,
  };
}

/** Every approval not superseded, with its state now, and counts by episode and beat. In `t` when given (studioView). */
async function summary(sequelize, { episodeId }, outer = null) {
  const inTx = (fn) => (outer ? fn(outer) : sequelize.transaction(fn));
  return inTx(async (t) => {
    const state = await episodeState(sequelize, episodeId, t);
    const contexts = lc.lineContexts(state.script);
    const approvals = await rows(sequelize, `SELECT ${APPROVAL_COLUMNS} FROM line_voice_approvals a
      WHERE a.episode_id = :episodeId AND a.superseded_at IS NULL AND a.deleted_at IS NULL ORDER BY a.beat_number, a.line_index, a.approved_at`, { episodeId }, t);
    const items = [];
    for (const a of approvals) items.push(listed(a, await evaluate(sequelize, a, contexts, state, t)));
    const unassigned = await one(sequelize, `SELECT count(*)::int AS n FROM line_voice_candidates c
      WHERE c.episode_id = :episodeId AND c.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM line_voice_associations s WHERE s.candidate_id = c.id AND s.superseded_at IS NULL AND s.deleted_at IS NULL)`, { episodeId }, t);
    const count = (list) => list.reduce((acc, i) => ({ ...acc, [i.state]: (acc[i.state] || 0) + 1 }), {});
    const beats = {};
    for (const i of items) (beats[i.beat_number] ||= []).push(i);
    return {
      script_revision: state.revision,
      counts: count(items),
      beats: Object.fromEntries(Object.entries(beats).map(([b, list]) => [b, count(list)])),
      takes_unassigned: unassigned.n,
      approvals: items,
    };
  });
}

/**
 * The takes that may be played or exported now: current approvals only,
 * with the revision's settings and the source. Every later reader (the
 * teleprompter's Voice Studio playback, an export) reads this and nothing
 * looser; an approval that moved, is ambiguous, needs review or is not in
 * force is never in it.
 *
 * B2b: each take carries audio_url, the URL its source plays from (null
 * when the source has no key). `held` lists the approvals that are not
 * playable, with their state and why, so a player can say why a line is
 * silent; it has no audio and nothing in it may be played. All of it is
 * read in one snapshot.
 */
async function playableApprovals(sequelize, { episodeId }) {
  const { Transaction } = require('sequelize');
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async (t) => {
    const sum = await summary(sequelize, { episodeId }, t);
    const held = sum.approvals.filter((a) => !a.playable).map((a) => ({
      approval_id: a.approval_id, beat_number: a.beat_number, line_index: a.line_index, state: a.state, reason_text: a.reason_text,
    }));
    const ids = sum.approvals.filter((a) => a.playable).map((a) => a.approval_id);
    if (!ids.length) return { script_revision: sum.script_revision, takes: [], held };
    const takes = await rows(sequelize, `SELECT a.id AS approval_id, a.beat_number, a.line_index, a.candidate_id, r.id AS revision_id,
        r.in_ms, r.out_ms, r.gain_db, r.fade_in_ms, r.fade_out_ms, r.normalise, s.id AS source_id, s.s3_key, s.sha256, s.content_type
      FROM line_voice_approvals a
      JOIN line_voice_candidate_revisions r ON r.id = a.candidate_revision_id
      JOIN line_voice_candidates c ON c.id = a.candidate_id
      JOIN voice_source_assets s ON s.id = c.source_asset_id
      WHERE a.id IN (:ids) ORDER BY a.beat_number, a.line_index`, { ids }, t);
    const sign = takeSigner();
    // s3_key stays in this payload: editTimeline's cut events carry it into the
    // render manifest (frontend/src/lib/editTimeline.js:395). listTakes below
    // strips it because the Voice Studio page has no use for it.
    return {
      script_revision: sum.script_revision,
      takes: await Promise.all(takes.map(async (take) => ({
        ...take, ...(take.s3_key ? await sign(take.s3_key) : { audio_url: null }),
      }))),
      held,
    };
  });
}

/** Every approval the episode has had, newest first, as stored (history: superseded, invalid and revoked included). */
async function approvalHistory(sequelize, { episodeId }) {
  await episodeState(sequelize, episodeId);
  return rows(sequelize, `SELECT a.id, a.candidate_id, a.candidate_revision_id, a.beat_number, a.line_index, a.occurrence,
      a.approved_context->>'words' AS words, a.approved_context->>'speaker_written' AS speaker, a.approved_context_hash,
      a.approved_by, a.approved_at, a.pinned_script_revision, a.pinned_script_seq::text AS pinned_script_seq,
      a.superseded_at, a.superseded_by, a.invalidated_at, a.invalidated_reason, a.revoked_at, a.revoked_by
    FROM line_voice_approvals a WHERE a.episode_id = :episodeId AND a.deleted_at IS NULL
    ORDER BY a.approved_at DESC, a.created_at DESC`, { episodeId });
}

/**
 * A person's re-confirmation of approvals that still match their lines
 * (design R5.2). One transaction: the script revision must be current
 * (else 409, nothing written); each item is re-checked and confirmed only
 * when it needs review and its context hash is the line's context as the
 * page showed it now. items: [{ approval_id, context_hash }].
 */
async function reconfirm(sequelize, { episodeId, scriptRevision: sent, items, userId }) {
  if (!userId) fail(401, 'AUTH_REQUIRED', 'Sign in to re-confirm');
  if (!Array.isArray(items) || !items.length || items.length > 500) fail(400, 'NO_ITEMS', 'Choose the takes to re-confirm');
  return sequelize.transaction(async (t) => {
    const state = await episodeState(sequelize, episodeId, t, { lock: 'share' });
    requireCurrent(state, sent);
    const contexts = lc.lineContexts(state.script);
    const confirmed = [];
    const refused = [];
    for (const item of items) {
      const id = String(item?.approval_id || '');
      if (!UUID_RE.test(id)) { refused.push({ approval_id: id, reason: 'not_found' }); continue; }
      const seen = await one(sequelize, 'SELECT candidate_id FROM line_voice_approvals WHERE id = :id AND episode_id = :episodeId', { id, episodeId }, t);
      if (!seen) { refused.push({ approval_id: id, reason: 'not_found' }); continue; }
      // The take first (a re-trim cannot land between the check and the write), then the approval.
      await q(sequelize, 'SELECT id FROM line_voice_candidates WHERE id = :cid FOR UPDATE', { cid: seen.candidate_id }, t);
      const a = await one(sequelize, `SELECT ${APPROVAL_COLUMNS} FROM line_voice_approvals a WHERE a.id = :id FOR UPDATE`, { id }, t);
      if (a.deleted_at || a.superseded_at) { refused.push({ approval_id: id, reason: 'not_found' }); continue; }
      const e = await evaluate(sequelize, a, contexts, state, t);
      if (e.state === 'current') { refused.push({ approval_id: id, reason: 'already_current' }); continue; }
      if (e.state !== 'needs_review') {
        await recordIfBroken(sequelize, a.id, e, t);
        refused.push({ approval_id: id, state: e.state, reason: e.reason, reason_text: STATE_REASONS[e.reason] || e.reason });
        continue;
      }
      const now = e.resolution.ctx.context_hash;
      if (item.context_hash !== now) { refused.push({ approval_id: id, reason: 'context_mismatch' }); continue; }
      await q(sequelize, `INSERT INTO line_voice_reconfirmations (approval_id, pinned_script_revision, pinned_script_seq, context_hash, confirmed_by)
        VALUES (:id, :rev, CAST(:seq AS bigint), :hash, :userId)`, { id, rev: state.revision, seq: state.seq, hash: now, userId }, t);
      confirmed.push(id);
    }
    return { script_revision: state.revision, confirmed, refused };
  });
}



/** Removes a take (soft delete). Its source stays; a current approval of it is recorded invalid. */
async function removeCandidate(sequelize, { episodeId, candidateId }) {
  return sequelize.transaction(async (t) => {
    await episodeState(sequelize, episodeId, t);
    await candidateRow(sequelize, episodeId, candidateId, t, { lock: true });
    await q(sequelize, 'UPDATE line_voice_candidates SET deleted_at = NOW(), updated_at = NOW() WHERE id = :candidateId', { candidateId }, t);
    const current = await rows(sequelize, `SELECT id FROM line_voice_approvals WHERE candidate_id = :candidateId AND ${IN_FORCE}`, { candidateId }, t);
    for (const a of current) await invalidate(sequelize, a.id, 'take_removed', t);
    return { removed: candidateId, approvals_invalidated: current.map((a) => a.id) };
  });
}

// Where a take's source is played from: a signed link. The fallback signs as
// well, so no voice response can carry an unsigned URL.
//
// ONE recognised failure: the server has no asset bucket configured, which
// assetBucket reports with this exact message and status 503. Nothing else --
// a credentials failure, an S3 error, a TypeError in our own code -- matches,
// so nothing else is softened: it is rethrown and still reaches the client as
// an error. A missing setting must not cost the operator her beats, lines and
// approvals, which are hers to read and have nothing to do with S3.
const isNotConfigured = (err) => err?.status === 503 && err?.message === NO_BUCKET_MESSAGE;

/**
 * A signer for ONE request. Returns the audio fields to spread onto a take:
 * `{ audio_url }` when the link was signed -- byte for byte what these payloads
 * carried before -- and `{ audio_url: null, audio_unavailable:
 * 'BUCKET_NOT_CONFIGURED' }` for the recognised failure only.
 *
 * It logs once per request, not once per take: a 40-take episode would
 * otherwise bury the single fact worth knowing 40 times over. The line carries
 * no key, no URL and no credential.
 */
function takeSigner() {
  let told = false;
  return async (key) => {
    const sign = media().url || ((k) => require('./rawClipMedia').signedUrl(k));
    try {
      return { audio_url: await sign(key) };
    } catch (err) {
      if (!isNotConfigured(err)) throw err;
      if (!told) {
        told = true;
        console.error('[VoiceStudio] take audio cannot be served:', NO_BUCKET_MESSAGE);
      }
      return { audio_url: null, audio_unavailable: 'BUCKET_NOT_CONFIGURED' };
    }
  };
}

/** The episode's takes: candidate, source (with the URL it plays from), latest revision and current association. */
async function listTakes(sequelize, { episodeId }, t = null) {
  await episodeState(sequelize, episodeId, t);
  const found = await rows(sequelize, `SELECT c.id, c.label, c.created_at, c.created_by,
      s.id AS source_id, s.source_kind, s.duration_ms AS source_duration_ms, s.original_filename, s.s3_key, s.content_type,
      r.id AS revision_id, r.revision_no, r.in_ms, r.out_ms, r.gain_db, r.fade_in_ms, r.fade_out_ms, r.normalise,
      a.id AS association_id, a.beat_number, a.line_index, a.speaker_written, a.words, a.script_revision AS associated_at_revision
    FROM line_voice_candidates c
    JOIN voice_source_assets s ON s.id = c.source_asset_id
    LEFT JOIN LATERAL (SELECT * FROM line_voice_candidate_revisions x WHERE x.candidate_id = c.id AND x.deleted_at IS NULL ORDER BY x.revision_no DESC LIMIT 1) r ON TRUE
    LEFT JOIN line_voice_associations a ON a.candidate_id = c.id AND a.superseded_at IS NULL AND a.deleted_at IS NULL
    WHERE c.episode_id = :episodeId AND c.deleted_at IS NULL
    ORDER BY a.beat_number NULLS LAST, a.line_index NULLS LAST, c.created_at, c.id`, { episodeId }, t);
  const sign = takeSigner();
  return Promise.all(found.map(async ({ s3_key: key, ...take }) => ({ ...take, ...(await sign(key)) })));
}

/** listTakes, each with where its current tie stands in the script now (null when untied). */
async function boundTakes(sequelize, episodeId, contexts, t, { showId = null } = {}) {
  const takes = await listTakes(sequelize, { episodeId }, t);
  const assocs = await rows(sequelize, `SELECT * FROM line_voice_associations
    WHERE episode_id = :episodeId AND superseded_at IS NULL AND deleted_at IS NULL`, { episodeId }, t);
  const byCandidate = new Map(assocs.map((a) => [a.candidate_id, a]));
  // The characters these associations recorded, read live. Nothing stored is
  // trusted to still be true, and nothing stored is replaced by a read: a
  // recorded id that has gone invalid says so and stays as it is.
  const found = await charactersByIds(sequelize, assocs.map((a) => a.registry_character_id), t);
  return takes.map((take) => {
    const assoc = byCandidate.get(take.id);
    if (!assoc) return { ...take, binding: null, speaker_identity: null };
    const r = lc.resolve(assoc, contexts);
    return {
      ...take,
      binding: { status: r.status, reason: r.reason, reason_text: r.reason ? STATE_REASONS[r.reason] || r.reason : null, line_index: r.line_index, candidates: r.candidates },
      speaker_identity: ident.storedIdentityState({
        registryCharacterId: assoc.registry_character_id || null,
        speakerKey: assoc.speaker_key,
        showId,
        character: found.characters.get(String(assoc.registry_character_id)) || null,
        lookupFailed: !found.ok,
      }),
    };
  });
}

/**
 * What each of the script's speakers resolves to in this episode's show,
 * worked out fresh on every read from live registry data (Voice Identity
 * Phase 1): { [speaker_key]: { status, reason_text, resolved, options } }.
 * Nothing is stored, so nothing here can be stale — fix a character's key
 * and the next read of this page says so.
 *
 * `candidatesAvailable` false (the characters could not be read) makes every
 * speaker `lookup_failed`, not `not_found` (finding 3).
 */
function identityBySpeaker(showId, beats, candidates, candidatesAvailable = true) {
  const keys = [...new Set(beats.flatMap((b) => b.lines.filter((l) => l.spoken).map((l) => l.speaker_key)).filter(Boolean))];
  const out = {};
  for (const key of keys) out[key] = ident.matchSpeaker({ speakerKey: key, showId, candidates, candidatesAvailable });
  return out;
}

/** The show's live characters, as the page's picker lists them. Hints only; the UUID is the reference. */
const shownCharacters = (candidates) => candidates.map((c) => ({
  registry_character_id: c.id,
  character_key: c.character_key,
  display_name: c.display_name,
  registry_title: c.registry_title ?? null,
  voice_configured: ident.voiceConfigured(c),
}));

/**
 * Everything the Voice Studio page shows, read in one snapshot (REPEATABLE
 * READ, read only), so its lines, takes and approval states all belong to
 * the same saved script (Voice Studio B2, Evoni, 2026-10-28):
 *   episode          { id, title, episode_number }
 *   script_revision  the revision every write from this page sends back
 *   script_seq       the script save number (a decimal string)
 *   beats            [{ beat_number, duplicate, usable, lines: [line] }], in
 *                    script order; a line is its context from
 *                    utils/voiceLineContext (the one rule), with `spoken`
 *                    (a voice take can be tied to it: a speaker, not Prime)
 *   takes            listTakes, each with `binding`: where its tie stands in
 *                    this script (lc.resolve: bound, moved, ambiguous or
 *                    unbound, with the line index and candidates), so a take
 *                    is shown at the line it is for, never at whatever line
 *                    now sits at its old place
 *   summary          summary (approvals with their states, counts)
 *   show_id          the episode's show: the boundary a speaker's character
 *                    is looked up within (null when it has none)
 *   identity_by_speaker  { [speaker_key]: matchSpeaker(...) }: what each
 *                    speaker resolves to in this show, worked out fresh from
 *                    live registry data on every read, so no diagnosis is
 *                    stored and none can be stale
 *   show_characters  the show's live characters, for the page's picker
 *                    (hints; the UUID is the only reference)
 *   show_characters_available  false when that list could not be READ, which
 *                    is not the same as a show with no characters: the page
 *                    then offers no choice and says to reload (finding 3)
 * Each take also carries `speaker_identity`: the character its association
 * recorded, read against live data (storedIdentityState). A recorded id is
 * never replaced by a read: one that has gone invalid says so and stays.
 * Nothing here is computed from the page's words; the page only shows it.
 *
 * READ COUNT, measured on PostgreSQL 16 at this basis (Evoni's review of PR
 * #4017): 11 statements between START TRANSACTION and COMMIT before Voice
 * Identity; 12 with it when no association carries a recorded identity, and
 * 13 when any does. The two added statements are:
 *   - the show's live characters, once, for BOTH the per-speaker match and
 *     the picker (one read, not one per speaker);
 *   - in boundTakes, the recorded characters by id, once, for every
 *     association at once -- and not at all when none has an identity
 *     (charactersByIds returns early on an empty id list).
 * Both are inside this snapshot, so they see the same instant as the rest.
 */
async function studioView(sequelize, { episodeId }) {
  const { Transaction } = require('sequelize');
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async (t) => {
    const state = await episodeState(sequelize, episodeId, t);
    const ep = await one(sequelize, 'SELECT id, title, episode_number FROM episodes WHERE id = :episodeId', { episodeId }, t);
    const contexts = lc.lineContexts(state.script);
    // One read of the show's live characters, inside this snapshot, for both
    // the per-speaker match and the page's picker. (The identities already
    // recorded on associations are read separately, by id, in boundTakes:
    // see the query count in this function's comment.)
    const roster = await showCharacters(sequelize, state.showId, t);
    const beats = [];
    const seen = new Set();
    for (const [number, beat] of contexts.beats) {
      if (seen.has(number)) continue;
      seen.add(number);
      const usable = Number.isInteger(number) && number >= 1 && number <= 14 && beat.count === 1;
      beats.push({
        beat_number: number,
        duplicate: beat.count > 1,
        usable,
        lines: beat.lines.map((c) => ({
          beat_number: c.beat_number, line_index: c.line_index, occurrence: c.occurrence,
          speaker_key: c.speaker_key, speaker_written: c.speaker_written, delivery_note: c.delivery_note,
          words: c.words, prime: c.prime, context_hash: c.context_hash, spoken: Boolean(c.speaker_key) && !c.prime,
        })),
      });
    }
    return {
      episode: { id: ep.id, title: ep.title, episode_number: ep.episode_number },
      script_revision: state.revision,
      script_seq: state.seq,
      beats,
      show_id: state.showId,
      identity_by_speaker: identityBySpeaker(state.showId, beats, roster.characters, roster.ok),
      // The picker's list, and whether it IS the list: an empty list because
      // the read failed must not look like a show with no characters
      // (finding 3), so the page offers no choice and says to reload.
      show_characters: shownCharacters(roster.characters),
      show_characters_available: roster.ok,
      takes: await boundTakes(sequelize, episodeId, contexts, t, { showId: state.showId }),
      summary: await summary(sequelize, { episodeId }, t),
    };
  });
}

// ── Legacy import ────────────────────────────────────────────────────────────

/**
 * Brings the episode's old voice clips (script_voice_clips, live and removed)
 * in as sources with one take each: unassociated and unapproved, so no line
 * is guessed (design Q2, R4.3). Idempotent: a clip already brought in is
 * skipped. The old rows are read, never changed.
 */
async function importLegacy(sequelize, { episodeId, userId = null }) {
  await episodeState(sequelize, episodeId);
  const clips = await rows(sequelize, `SELECT v.* FROM script_voice_clips v
    WHERE v.episode_id = :episodeId
      AND NOT EXISTS (SELECT 1 FROM voice_source_assets s WHERE s.legacy_voice_clip_id = v.id)
    ORDER BY v.created_at`, { episodeId });
  const imported = [];
  const failed = [];
  for (const clip of clips) {
    const local = await media().tmpPath(`legacy-${clip.id}`);
    try {
      await media().download(clip.s3_key, local);
      const probe = await media().probe(local);
      if (!probe.hasAudio || !probe.duration_ms) { failed.push({ clip_id: clip.id, reason: 'no_audio' }); continue; }
      const sha = await media().sha256File(local);
      const { size } = await fs.promises.stat(local);
      const out = await sequelize.transaction(async (t) => {
        const [source] = await rows(sequelize, `INSERT INTO voice_source_assets
          (episode_id, source_kind, s3_key, sha256, content_type, file_size_bytes, duration_ms, sample_rate, channels, original_filename, legacy_voice_clip_id, created_by)
          VALUES (:episodeId, 'legacy', :key, :sha, :type, :size, :duration, :rate, :channels, :name, :clipId, :userId)
          ON CONFLICT DO NOTHING RETURNING *`, {
          episodeId, key: clip.s3_key, sha, type: clip.content_type || 'application/octet-stream', size, duration: probe.duration_ms,
          rate: probe.sample_rate, channels: probe.channels, name: `voice-beat-${clip.beat_number}-line-${clip.line_index}`, clipId: clip.id, userId,
        }, t);
        if (!source) return null;
        const label = `Old clip: beat ${clip.beat_number}, line ${clip.line_index + 1} (${clip.speaker})`;
        const [candidate] = await rows(sequelize, `INSERT INTO line_voice_candidates (episode_id, source_asset_id, label, created_by)
          VALUES (:episodeId, :sourceId, :label, :userId) RETURNING id`, { episodeId, sourceId: source.id, label, userId }, t);
        await insertRevision(sequelize, candidate.id, 1, readSettings({}, probe.duration_ms), userId, t);
        return { clip_id: clip.id, source_id: source.id, candidate_id: candidate.id };
      });
      if (out) imported.push(out);
    } catch (err) {
      console.error(`[voiceStudio] legacy clip ${clip.id} not brought in:`, err.message);
      failed.push({ clip_id: clip.id, reason: 'error', message: err.message });
    } finally {
      await media().removeFile(local);
    }
  }
  const already = await one(sequelize, `SELECT count(*)::int AS n FROM voice_source_assets
    WHERE episode_id = :episodeId AND source_kind = 'legacy'`, { episodeId });
  return { imported, failed, legacy_sources: already.n };
}

module.exports = {
  VoiceStudioError, STATE_REASONS, STATES, AUDIO_EXTS, MAX_SECONDS, isPlayable,
  setMedia, readAudioProbe, readSettings, settingsHash, episodeState,
  createSource, createExtractedSource, rawClipVoiceUses, sourceLineage, createCandidate, reviseCandidate, associate, approve, resolveApproval, revokeApproval,
  summary, playableApprovals, approvalHistory, reconfirm, removeCandidate, listTakes, importLegacy, studioView,
  showCharacters, characterById, charactersByIds, identityBySpeaker, shownCharacters, SELECTION_FAILURES,
};
