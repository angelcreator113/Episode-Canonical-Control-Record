'use strict';

/**
 * The stats panel: an overlay the audience sees on the episode video, not
 * part of Lala's Phone (Task #3164; Evoni, 2026-10-14: "keep the stats panel
 * separate from Lala's Phone UI. The stats overlay is something the audience
 * sees, not something Lala necessarily sees in her world").
 *
 * The master art is one of the show's overlays (Assets → Overlays), a PNG
 * of 1920 × 220 with a transparent background and the 1600 × 180 design
 * centred inside it. Its image's metadata holds the panel:
 *
 *   metadata.stats_panel = { spots: [{ id, stat, x, y, w, h, icon, color }] }
 *     stat        'coins' | 'reputation' | 'influence' | 'followers' | 'stress'
 *     x, y, w, h  the number's box, in percent of the master
 *     icon        an overlay's key (an icon she uploaded to Overlays), drawn
 *                 beside the number; null draws none
 *     color       '#rrggbb' for the number; null is white
 *
 * Each number is "before → after" for the episode (Evoni, 2026-10-14):
 * before is Lala's stats going in (during the episode, beatOrder), after is
 * with the episode's own changes (its "after" moment, n × 10 + 7), both from
 * lalaStats.statsAt. Followers are left out until The Pulse has her numbers.
 *
 * The PNG is drawn with node-canvas: 1920 × 220 for YouTube 1080p, 3840 ×
 * 440 for 4K (the design at 3200 × 360). A downloadable PNG per episode
 * for now; editing inside the app's video comes later. Vertical Shorts and
 * Reels get a second master later.
 */

const STATS = ['coins', 'reputation', 'influence', 'followers', 'stress'];
// Stats where lower is better (Evoni, 2026-10-25: stress on the stats card).
const LOWER_IS_BETTER = new Set(['stress']);
// A stress number with no colour of its own shows which way it went:
// green when it fell, rose when it rose; white when it held.
const TREND_COLORS = { better: '#7BD389', worse: '#F28B82' };
const SPOTS_MAX = 8;
const SIZES = { '1080p': { width: 1920, height: 220 }, '4k': { width: 3840, height: 440 } };
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ICON_KEY_RE = /^[a-z0-9_-]{1,80}$/i;

class StatsPanelError extends Error {
  constructor(message, status = 400, code = 'STATS_PANEL') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The first problem with the spots, in plain words; null when they are fine. */
function spotsProblem(spots) {
  if (!Array.isArray(spots)) return 'spots must be a list.';
  if (spots.length > SPOTS_MAX) return `A stats panel holds at most ${SPOTS_MAX} numbers.`;
  for (let i = 0; i < spots.length; i += 1) {
    const s = spots[i];
    const n = i + 1;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return `Number ${n} is not a box.`;
    if (typeof s.id !== 'string' || !s.id || s.id.length > 80) return `Number ${n} has no id.`;
    if (!STATS.includes(s.stat)) return `Number ${n}: the stat must be one of ${STATS.join(', ')}.`;
    for (const k of ['x', 'y', 'w', 'h']) {
      if (typeof s[k] !== 'number' || !Number.isFinite(s[k]) || s[k] < 0 || s[k] > 100) return `Number ${n}: ${k} must be a number from 0 to 100.`;
    }
    if (s.w < 1 || s.h < 1) return `Number ${n} is too small.`;
    if (s.icon != null && (typeof s.icon !== 'string' || !ICON_KEY_RE.test(s.icon))) return `Number ${n}: the icon is not one of the show's overlays.`;
    if (s.color != null && (typeof s.color !== 'string' || !COLOR_RE.test(s.color))) return `Number ${n}: the colour must be like #FFFFFF.`;
  }
  return null;
}

const fmt = (v) => Number(v).toLocaleString('en-US');

/** One stat's value as text: coins as a count, reputation, influence and stress out of the scale. */
function valueText(stats, stat) {
  if (!stats) return '—';
  if (stat === 'followers') return stats.followers ? fmt(stats.followers.count) : '—';
  const v = stats[stat];
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return stat === 'coins' ? fmt(v) : `${fmt(v)}/${stats.scale || 10}`;
}

/** 'better' | 'worse' | 'same' | null: which way the stat went, lower being better for stress. */
function trendOf(stat, before, after) {
  const value = (stats) => (stat === 'followers' ? stats?.followers?.count : stats?.[stat]);
  const a = Number(value(before));
  const b = Number(value(after));
  if (value(before) == null || value(after) == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a === b) return 'same';
  const up = b > a;
  return (LOWER_IS_BETTER.has(stat) ? !up : up) ? 'better' : 'worse';
}

/**
 * Each spot's text, "before → after", and its trend; a followers spot is
 * left out while neither side has her numbers. A stress spot with no colour
 * of its own is drawn in its trend's colour (lower is better). Pure, so the
 * preview and the PNG agree.
 */
function spotTexts(spots, before, after) {
  return (spots || [])
    .filter((s) => s.stat !== 'followers' || before?.followers || after?.followers)
    .map((s) => {
      const trend = trendOf(s.stat, before, after);
      const color = !s.color && LOWER_IS_BETTER.has(s.stat) && TREND_COLORS[trend] ? TREND_COLORS[trend] : s.color;
      return { ...s, color: color ?? null, trend, text: `${valueText(before, s.stat)} → ${valueText(after, s.stat)}` };
    });
}

/** Lala's stats going into episode n and with its changes (storyClock orders). */
async function episodeStats(models, showId, episodeNumber, transaction = undefined) {
  const { statsAt } = require('./lalaStats');
  const { orderOf } = require('./storyClock');
  const n = Number.isInteger(Number(episodeNumber)) ? Number(episodeNumber) : 0;
  // Sequential in a transaction (one connection, one statement at a time);
  // concurrent without one, exactly as before.
  if (transaction) {
    const before = await statsAt(models, showId, orderOf(n, 'during_episode'), { transaction });
    const after = await statsAt(models, showId, orderOf(n, 'after_episode'), { transaction });
    return { before, after };
  }
  const [before, after] = await Promise.all([
    statsAt(models, showId, orderOf(n, 'during_episode')),
    statsAt(models, showId, orderOf(n, 'after_episode')),
  ]);
  return { before, after };
}

const parse = (text) => {
  try { return text ? JSON.parse(text) : {}; } catch (err) {
    console.error('[StatsPanel] unreadable overlay metadata:', err.message);
    return {};
  }
};

/** The show's stats panel: its master image and spots, or null when none is set up. */
async function findPanel(sequelize, showId, transaction = undefined) {
  const [rows] = await sequelize.query(
    `SELECT id, name, metadata::text AS metadata_text, file_hash, updated_at,
            COALESCE(s3_url_processed, s3_url_raw) AS url,
            -- How many live show-level designations this show has, from the
            -- SAME query (#3992 part C). A window function is evaluated
            -- before LIMIT, so this is the full count of rows the predicate
            -- below matches, not 1. One round trip, same predicate, same
            -- order, same row wins -- the count rides along.
            count(*) OVER () AS designation_count
       FROM assets
      WHERE asset_type = 'UI_OVERLAY' AND show_id = :showId AND episode_id IS NULL AND deleted_at IS NULL
        AND jsonb_exists(metadata, 'stats_panel')
      -- id DESC is the tiebreaker, not decoration (#3992): without it two
      -- designations sharing an exact updated_at are returned in whatever
      -- order PostgreSQL happens to produce, so which master an episode is
      -- generated from is undetermined rather than merely hard to predict.
      -- It changes nothing when the timestamps differ, which is every show
      -- with one designation. Producer Mode's inventory sorts the same way,
      -- so the master it names is the one resolved here.
      ORDER BY updated_at DESC, id DESC
      LIMIT 1`,
    { replacements: { showId }, transaction });
  const row = rows?.[0];
  if (!row) return null;
  const meta = parse(row.metadata_text);
  return {
    asset_id: row.id,
    // The artwork's own name, so a conflict warning can say WHICH picture an
    // episode is using instead of an asset id (#3992 part C). One more
    // column on the same query; sourceFingerprint picks its master fields by
    // name (asset_id, url, updated_at), so this is not one of its inputs.
    name: row.name || null,
    overlay_type: meta.overlay_type || null,
    url: row.url,
    // The row's own identity of the file, for Phase 2's revalidation: it
    // compares these without fetching bytes. See captureInputs.
    file_hash: row.file_hash || null,
    updated_at: row.updated_at ? String(row.updated_at) : null,
    spots: Array.isArray(meta.stats_panel?.spots) ? meta.stats_panel.spots : [],
    // Set when the art was replaced under the boxes (#3983,
    // uiOverlayAssetReplace): the positions were kept but not checked against
    // the new picture. Reported so the producer is asked rather than told the
    // layout is fine; saving the spots again clears it.
    needs_position_review: meta.stats_panel?.needs_position_review === true,
    // Reported, never acted on. Only legacy data can hold more than one
    // (saveSpots has refused a second since #3982), and refusing the read
    // would punish the producer for data they did not create -- it would
    // break the episode page and the Video Editor catalogue for an affected
    // show. So this says how many there are and lets every existing path
    // carry on exactly as before.
    designation_count: Number(row.designation_count) || 1,
  };
}

/**
 * One designated master, by asset id, for the editor to open (#3993).
 *
 * The designation inventory on GET /ui-overlays/:showId reports `spots` as a
 * COUNT, not the array, so it cannot initialise StatsPanelEditor: the editor
 * reads `overlay.stats_panel.spots` and falls back to [], and saveSpots
 * replaces `metadata.stats_panel` wholesale -- so opening it from an
 * inventory entry would erase the configured boxes on the first save. That is
 * why the setup section could only offer editing for masters that appear as
 * an overlay CARD, whose row carries the real array.
 *
 * Cards are built by mapping ui_overlay_types, taking each type's primary
 * asset, so two designations never get one: a designation on a variant (the
 * match carrying metadata.variant_label) and one on an asset whose
 * overlay_type matches no registry row. For those, this returns the asset's
 * own authoritative row, on demand, for that one asset.
 *
 * It is a read of exactly the fields the existing editor needs, scoped to the
 * show, and it designates nothing: the row must ALREADY carry
 * metadata.stats_panel, or this is a 404. Reading an undesignated overlay
 * through here is not a way to start editing one.
 */
async function panelAsset(sequelize, showId, assetId, transaction = undefined) {
  const [[row]] = await sequelize.query(
    `SELECT id, name, metadata::text AS metadata_text, updated_at,
            COALESCE(s3_url_processed, s3_url_raw) AS url
       FROM assets
      WHERE id = :assetId AND show_id = :showId AND asset_type = 'UI_OVERLAY'
        AND episode_id IS NULL AND deleted_at IS NULL`,
    { replacements: { assetId, showId }, transaction });
  if (!row) throw new StatsPanelError('That overlay image is not in this show, or was removed.', 404, 'NO_IMAGE');
  const meta = parse(row.metadata_text);
  if (!meta || !meta.stats_panel) {
    // Deliberately the same 404 shape: this endpoint opens a master that
    // exists, it does not offer to make one.
    throw new StatsPanelError('That picture is not the stats panel.', 404, 'NOT_A_PANEL');
  }
  /**
   * A designated row whose saved spots are NOT a list is refused, not
   * coerced (Evoni, 2026-12-02).
   *
   * This used to substitute [] for a missing or malformed array. That was a
   * data-loss path: an empty list is a VALID saved state -- spotsProblem([])
   * passes, so a master can legitimately be designated with no boxes yet --
   * so the editor could not tell "no boxes were ever placed" from "the saved
   * boxes could not be read", opened empty either way, and the first save
   * would write [] over whatever was actually stored.
   *
   * So the two cases are now separated at the source. A real [] is returned
   * as itself; anything else is an error the editor refuses to open on. Only
   * a hand-written or corrupted row can be in that state: saveSpots
   * validates through spotsProblem, which rejects a non-list outright.
   */
  if (!Array.isArray(meta.stats_panel.spots)) {
    throw new StatsPanelError(
      'The saved number boxes on this picture could not be read, so it cannot be opened for editing. '
      + 'The stored configuration has been left exactly as it is.',
      422, 'PANEL_SPOTS_UNREADABLE',
    );
  }
  const spots = meta.stats_panel.spots;
  return {
    // `id` and `asset_id` are both the asset's id: the editor uses `id` to
    // leave the master out of its own icon list and `asset_id` as the PUT
    // target, and an overlay card row carries both. Returning the same shape
    // means the editor opens unchanged.
    id: row.id,
    asset_id: row.id,
    name: row.name || null,
    url: row.url || null,
    overlay_type: meta.overlay_type || null,
    variant_label: meta.variant_label || null,
    stats_panel: { spots },
    needs_position_review: meta.stats_panel.needs_position_review === true,
  };
}

/** Each icon key's current image (the show's overlay of that key), so a new picture shows at once. */
async function iconUrls(sequelize, showId, keys, transaction = undefined) {
  const wanted = [...new Set((keys || []).filter(Boolean))];
  if (!wanted.length) return {};
  const [rows] = await sequelize.query(
    `SELECT metadata->>'overlay_type' AS key, id AS asset_id, file_hash, updated_at,
            COALESCE(s3_url_processed, s3_url_raw) AS url
       FROM assets
      WHERE asset_type = 'UI_OVERLAY' AND show_id = :showId AND episode_id IS NULL AND deleted_at IS NULL
        AND metadata->>'overlay_type' IN (:keys) AND NOT jsonb_exists(metadata, 'variant_label')
      ORDER BY created_at DESC`,
    { replacements: { showId, keys: wanted }, transaction });
  const out = {};
  for (const r of rows || []) if (r.url && !out[r.key]) out[r.key] = r.url;
  return out;
}

/** The same icons, with the row identity Phase 2 revalidates against. */
async function iconRows(sequelize, showId, keys, transaction = undefined) {
  const wanted = [...new Set((keys || []).filter(Boolean))];
  if (!wanted.length) return {};
  const [rows] = await sequelize.query(
    `SELECT metadata->>'overlay_type' AS key, id AS asset_id, file_hash, updated_at,
            COALESCE(s3_url_processed, s3_url_raw) AS url
       FROM assets
      WHERE asset_type = 'UI_OVERLAY' AND show_id = :showId AND episode_id IS NULL AND deleted_at IS NULL
        AND metadata->>'overlay_type' IN (:keys) AND NOT jsonb_exists(metadata, 'variant_label')
      ORDER BY created_at DESC`,
    { replacements: { showId, keys: wanted }, transaction });
  const out = {};
  for (const r of rows || []) {
    if (r.url && !out[r.key]) {
      out[r.key] = { asset_id: r.asset_id, url: r.url, file_hash: r.file_hash || null, updated_at: r.updated_at ? String(r.updated_at) : null };
    }
  }
  return out;
}

/**
 * Save the panel's spots on its master image (a show overlay's image).
 * `spots: null` makes the image an ordinary overlay again.
 */
async function saveSpots(models, showId, assetId, spots) {
  const clear = spots === null;
  const problem = clear ? null : spotsProblem(spots);
  if (problem) throw new StatsPanelError(problem, 400, 'INVALID_SPOTS');

  /**
   * Who may become the panel's art (Evoni, 2026-11-30).
   *
   * Until now this checked only that the row was a live show-level
   * UI_OVERLAY of this show, so ANY of the show's overlays -- the Start
   * button, a cursor, the Login screen -- could be made the stats panel
   * master, and the card offered it on every one of them.
   *
   * There is no field that says "this artwork is panel-shaped": the eight
   * show overlays are all category 'production', and `assets.width`/`height`
   * are NULL for them because uiOverlayService records neither. So this does
   * NOT invent an eligibility flag (none is wanted, and no registry change
   * is in scope). It enforces the one rule the existing data supports:
   *
   *   the designation is single, and it is not taken silently.
   *
   * A show has one master at a time. Editing or clearing the one that holds
   * it is always allowed, so legitimate configuration is untouched. Moving
   * it to different artwork means clearing the old one first, which is a
   * deliberate act by the producer rather than a mis-click on a cursor.
   */
  if (!clear) {
    const [[held]] = await models.sequelize.query(
      `SELECT id FROM assets
        WHERE show_id = :showId AND asset_type = 'UI_OVERLAY' AND episode_id IS NULL
          AND deleted_at IS NULL AND jsonb_exists(metadata, 'stats_panel')
          AND id <> :assetId
        LIMIT 1`,
      { replacements: { showId, assetId } });
    if (held) {
      throw new StatsPanelError(
        // Accurate for BOTH cases this guard fires in (Evoni, 2026-12-02).
        //
        // It fires whenever ANY other asset holds a designation, so the
        // ordinary case is a show with exactly ONE master and a producer
        // trying to designate a second. An earlier rewording of mine said
        // "this show has more than one picture marked as the stats panel",
        // which is false there: it has one, and the save is refused because a
        // second was being added. "Another picture ... the other designated
        // picture or pictures" is true of one and of several alike.
        //
        // It also points at the control that exists. The text before that
        // said "Open that one and choose ... first, then set this one",
        // describing a journey that stopped existing when Plan B2 put a
        // "No longer the stats panel" button on every designation row of the
        // Stats panel section. The status, the code and the rule itself are
        // unchanged.
        'Another picture is already marked as the stats panel. On the show\'s Overlays page, under "Stats panel", '
        + 'choose "No longer the stats panel" on the other designated picture or pictures before saving this one. '
        + 'Clearing the designation keeps the pictures and their number boxes.',
        409, 'PANEL_ALREADY_SET',
      );
    }
  }
  const [, meta] = await models.sequelize.query(
    `UPDATE assets
        SET metadata = ${clear ? `COALESCE(metadata, '{}'::jsonb) - 'stats_panel'` : `COALESCE(metadata, '{}'::jsonb) || CAST(:patch AS jsonb)`}, updated_at = NOW()
      WHERE id = :assetId AND show_id = :showId AND asset_type = 'UI_OVERLAY' AND episode_id IS NULL AND deleted_at IS NULL`,
    { replacements: { assetId, showId, patch: JSON.stringify({ stats_panel: { spots } }) } });
  if (meta && typeof meta.rowCount === 'number' && meta.rowCount === 0) {
    throw new StatsPanelError('That overlay image was replaced or removed. Reload and try again.', 404, 'NO_IMAGE');
  }
  return { asset_id: assetId, spots: clear ? null : spots };
}

/** The episode's panel: { panel, episode, before, after, spots (with text) }. */
async function episodePanel(models, showId, episodeId, transaction = undefined) {
  const { sequelize } = models;
  const [[ep]] = await sequelize.query(
    'SELECT id, episode_number FROM episodes WHERE id = :episodeId AND show_id = :showId AND deleted_at IS NULL',
    { replacements: { episodeId, showId }, transaction });
  if (!ep) throw new StatsPanelError('Episode not found', 404, 'EPISODE_NOT_FOUND');
  const panel = await findPanel(sequelize, showId, transaction);
  if (!panel) throw new StatsPanelError('Set up the stats panel first: in Assets → Overlays, open your panel art and add its numbers.', 404, 'NO_PANEL');
  const { before, after } = await episodeStats(models, showId, ep.episode_number, transaction);
  return {
    panel,
    episode: { id: ep.id, episode_number: ep.episode_number },
    before,
    after,
    spots: spotTexts(panel.spots, before, after),
    ...conflictFields(panel),
  };
}

/**
 * The three conflict fields both episode replies carry (#3992 part C).
 *
 * `effective_master_asset_id` is the MASTER findPanel resolved -- the picture
 * the episode is drawn from. It is deliberately a separate name from
 * panelState's `panel.asset_id`, which is the kept GENERATED panel, and from
 * `stats_panel_provenance.master_asset_id`, which is the master that drew an
 * existing panel and may differ from the one resolved now. Three different
 * questions; three different fields.
 *
 * Purely additive: no existing field changes meaning, no status code moves,
 * and a conflict is reported rather than refused.
 */
function conflictFields(panel) {
  const count = Number(panel?.designation_count) || (panel ? 1 : 0);
  return {
    designation_count: count,
    designation_conflict: count > 1,
    effective_master_asset_id: panel ? panel.asset_id : null,
  };
}

/** A url's bytes. The one place this service reaches the network. */
async function fetchImageBuffer(url) {
  if (String(url).startsWith('data:')) return Buffer.from(String(url).split(',')[1], 'base64');
  const axios = require('axios');
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 30000 });
  return Buffer.from(res.data);
}


/** The text's font size: most of the box's height, shrunk until it fits its width. */
function fitFont(ctx, text, maxWidth, maxHeight) {
  let size = Math.max(6, Math.floor(maxHeight * 0.62));
  const font = (px) => `bold ${px}px sans-serif`;
  ctx.font = font(size);
  while (size > 6 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = font(size);
  }
  return size;
}

/** The PNG: the master with each icon and "before → after" drawn in its box. */
/**
 * Everything the drawing needs, read once (Phase 1, Evoni, 2026-11-30).
 *
 * Two halves, deliberately apart:
 *
 *   the database half   the episode, the master row, the spots, the six
 *                       statistics and the icon rows. With `transaction`
 *                       they all share that one snapshot, so the before and
 *                       after pair was true at a single instant.
 *   the picture half    the master's and the icons' actual bytes, fetched
 *                       over the network and hashed.
 *
 * The network half runs **after** the database half and never inside a
 * transaction: `captureInputs` opens none, and a caller that supplies one
 * is asked not to hold it across this call (see the guard below). That is
 * the boundary Phase 2 depends on -- its short write transaction
 * revalidates against the row identity captured here (file_hash,
 * updated_at, url, spots) and fetches nothing.
 *
 * `renderFrom` draws only from what this returned: it reads no table and
 * opens no connection, so the pixels cannot disagree with the fingerprint
 * taken from these inputs.
 */
/**
 * The database half on its own (Phase 2): everything the drawing depends on
 * that lives in a row. Separated from the bytes so the comparator at
 * persistence time can re-read exactly these, inside the write transaction,
 * without fetching anything -- which is the boundary Phase 1 established and
 * this must not cross.
 *
 * captureInputs is this plus the pictures, so the comparator and the render
 * provably read the same things: there is one function, not two that have to
 * be kept in step.
 */
async function captureSources(models, showId, episodeId, size = '1080p', transaction = undefined) {
  const dims = SIZES[size];
  if (!dims) throw new StatsPanelError(`size must be one of ${Object.keys(SIZES).join(', ')}`, 400, 'INVALID_SIZE');
  const data = await episodePanel(models, showId, episodeId, transaction);
  const icons = await iconRows(models.sequelize, showId, data.spots.map((sp) => sp.icon), transaction);
  return { size, dims, episode: data.episode, spots: data.spots, before: data.before, after: data.after, panel: data.panel, icons };
}

/**
 * What the comparator compares (Evoni, 2026-11-30, Decision 1).
 *
 * Database-visible source identity only. `assets.file_hash` is deliberately
 * NOT part of it: uiOverlayService never populates that column, so it is
 * null for every master and icon, and a null-to-null comparison would read
 * as "unchanged" for artwork that had in fact been regenerated. The URL is
 * what moves, because every overlay upload writes a new key.
 *
 * The byte sha256 of what was actually drawn is recorded separately as the
 * generated panel's provenance. The two answer different questions and
 * neither stands in for the other.
 */
function sourceFingerprint(sources) {
  const { createHash } = require('crypto');
  const icons = Object.keys(sources.icons).sort().map((k) => {
    const i = sources.icons[k];
    return [k, i.asset_id, i.url, i.updated_at];
  });
  return createHash('sha256').update(JSON.stringify({
    episode_id: sources.episode.id,
    size: sources.size,
    // The numbers exactly as they will be drawn, not the raw stat objects:
    // this is the text the producer sees on the panel.
    spots: sources.spots.map((sp) => [sp.id, sp.stat, sp.text, sp.x, sp.y, sp.w, sp.h, sp.icon, sp.color]),
    master: [sources.panel.asset_id, sources.panel.url, sources.panel.updated_at],
    master_spots: sources.panel.spots,
    icons,
    // The whole of both readings, not only the stats that have a spot: a
    // number that gains a spot later must not read as unchanged (Evoni,
    // 2026-11-30, Decision 1: "the full stats fingerprint").
    before: sources.before,
    after: sources.after,
  })).digest('hex');
}

async function captureInputs(models, showId, episodeId, size = '1080p', transaction = undefined) {
  const sources = await captureSources(models, showId, episodeId, size, transaction);
  const { panel, icons } = sources;

  // Past this line nothing touches the database. Images are fetched and
  // hashed here so the bytes that are drawn are the bytes that were
  // measured -- a master re-uploaded to the same URL changes the picture
  // while every row-level identifier stays the same.
  const master = panel.url ? await loadImageBytes(panel.url) : null;
  const iconBytes = {};
  for (const [key, row] of Object.entries(icons)) {
    // eslint-disable-next-line no-await-in-loop
    const got = await loadImageBytes(row.url, { optional: true });
    if (got) iconBytes[key] = got;
  }
  return { ...sources, master, iconBytes, source_fingerprint: sourceFingerprint(sources) };
}

/** Fetch an image's bytes once, with its sha256. */
async function loadImageBytes(url, { optional = false } = {}) {
  const { createHash } = require('crypto');
  try {
    const buffer = await fetchImageBuffer(url);
    return { url, buffer, sha256: createHash('sha256').update(buffer).digest('hex') };
  } catch (err) {
    if (optional) {
      // A missing icon is drawn as no icon, as it always was.
      console.error('[StatsPanel] icon could not be read:', url, err.message);
      return null;
    }
    throw err;
  }
}

/** Draw from captured inputs only: no query, no fetch, no clock. */
async function renderFrom(inputs) {
  const { dims, spots, master, iconBytes, episode, size } = inputs;
  const { createCanvas, loadImage: decode } = require('canvas');
  const canvas = createCanvas(dims.width, dims.height);
  const ctx = canvas.getContext('2d');
  if (master) ctx.drawImage(await decode(master.buffer), 0, 0, dims.width, dims.height);
  const icons = Object.fromEntries(Object.entries(iconBytes).map(([k, v]) => [k, v.buffer]));
  for (const spot of spots) {
    const box = { x: (spot.x / 100) * dims.width, y: (spot.y / 100) * dims.height, w: (spot.w / 100) * dims.width, h: (spot.h / 100) * dims.height };
    let textX = box.x;
    if (spot.icon && icons[spot.icon]) {
      try {
        const img = await decode(icons[spot.icon]);
        const side = Math.min(box.h, box.w / 3);
        ctx.drawImage(img, box.x, box.y + (box.h - side) / 2, side, side);
        textX = box.x + side + side * 0.2;
      } catch (err) {
        // The number is still drawn without its icon.
        console.error('[StatsPanel] icon could not be drawn:', spot.icon, err.message);
      }
    }
    const room = box.x + box.w - textX;
    fitFont(ctx, spot.text, room, box.h);
    ctx.fillStyle = spot.color || '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(spot.text, textX, box.y + box.h / 2);
  }
  const n = episode.episode_number != null ? String(episode.episode_number).padStart(2, '0') : 'episode';
  // Whether this drawing actually carries transparency, measured rather than
  // assumed (Phase 3 part C). The canvas is RGBA and starts empty, but what
  // the output ends up with is the MASTER's: an opaque master covering the
  // frame leaves no transparent pixel, so a flat `transparent: true` would be
  // a false account of the file -- and renderManifest's alphaOf trusts this
  // flag from a source on its list instead of looking at the bytes. So look
  // here, once, where the pixels are already in hand.
  const { data } = ctx.getImageData(0, 0, dims.width, dims.height);
  let hasAlpha = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) { hasAlpha = true; break; }
  }
  return {
    buffer: canvas.toBuffer('image/png'),
    filename: `stats-panel-episode-${n}-${size}.png`,
    has_alpha: hasAlpha,
  };
}

/**
 * The download route's behaviour, unchanged: capture, then draw. Kept as the
 * one call so nothing that uses it has to know about the split.
 */
async function renderPng(models, showId, episodeId, size = '1080p') {
  return renderFrom(await captureInputs(models, showId, episodeId, size));
}

module.exports = {
  panelAsset,
  STATS, SIZES, SPOTS_MAX, StatsPanelError, LOWER_IS_BETTER, TREND_COLORS,
  spotsProblem, valueText, trendOf, spotTexts, episodeStats, findPanel, iconUrls, iconRows, saveSpots, episodePanel,
  captureSources, sourceFingerprint, captureInputs, renderFrom, renderPng,
  storePanelPng, currentPanel, panelState, generatePanel,
};

// ─── Phase 2: the panel, kept (Evoni, 2026-11-30) ───────────────────────────
//
// Phase 1 drew a panel on request and handed it straight back. This keeps it:
// the PNG becomes an asset, and the episode points at the current one, so the
// Editor and the producer see the same panel and a stale one is visible as
// stale.
//
// The ordering is set by one rule from Phase 1 that this must not break:
// nothing fetches over the network inside a database transaction, and nothing
// holds the episode gate while it does. So:
//
//   1. read the sources, with no transaction, and take their fingerprint;
//   2. if the episode already points at a live panel with that fingerprint,
//      hand it back and write nothing -- the idempotent path, which never
//      fetches an image or draws anything;
//   3. otherwise fetch the pictures and draw (still no transaction);
//   4. store the PNG under a key that is its own hash (so a repeat is the
//      same object, and a panel that is drawn but never pointed at is a
//      harmless orphan, not a corruption);
//   5. in one transaction: gate the episode, lock the master and icon rows,
//      read the sources again and compare. Equal means the drawing still
//      matches what is in the database, and the pointer is written. Different
//      means the artwork or the numbers moved while we were drawing, so
//      nothing is written and the caller is told to try again.
//
// Step 5 is the whole protection: the comparison is made from captureSources,
// the same function the drawing's own inputs came from, inside the write
// transaction, with the rows locked -- so there is no window between "this is
// what I checked" and "this is what I saved".
//
// What this deliberately does NOT do: it never deletes an S3 object. A
// replaced panel's row is tombstoned when nothing is using it, and the file
// stays. Deleting stored objects is on the gated list in CLAUDE.md and needs
// Evoni's explicit yes for the one action.

const PANEL_SOURCE = 'stats-panel-generator';

/**
 * Stores the panel PNG under a key that is its own hash, modelled on
 * eventDocumentOverlayService.storePresentationPanel: what is already there
 * is read first and never written over, the write is conditional on nothing
 * being there, and what the store kept is read back and checked.
 *
 * This mirrors that function rather than sharing it. Extracting a common
 * helper would mean editing the event-document path, which four integration
 * suites spy on and which is outside Phase 2's scope; the duplication is
 * flagged for Evoni to rule on instead.
 *
 * Returns { url, key, sha256, reused }.
 */
async function storePanelPng(buffer, { showId, episodeId, size }) {
  const bucket = process.env.S3_PRIMARY_BUCKET || process.env.AWS_S3_BUCKET || null;
  if (!bucket) throw new StatsPanelError('No storage is configured for stats panels.', 500, 'STORAGE_NOT_CONFIGURED');
  const crypto = require('crypto');
  const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const region = process.env.AWS_REGION || 'us-east-1';
  const client = new S3Client({ region });
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const key = `overlays/stats-panel/${showId}/${episodeId}/${size}-${hash}.png`;
  const url = `https://${bucket}.s3.${region}.amazonaws.com/${key}`;

  const missing = (err) => {
    const status = err && err.$metadata ? err.$metadata.httpStatusCode : null;
    return status === 404 || err.name === 'NoSuchKey' || err.name === 'NotFound';
  };
  const readBack = async () => {
    const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const chunks = [];
    for await (const chunk of got.Body) chunks.push(chunk);
    return Buffer.concat(chunks);
  };

  let stored = null;
  try {
    stored = await readBack();
  } catch (err) {
    if (!missing(err)) throw new StatsPanelError(`The storage could not be read to see whether this panel is kept (${err.name || 'error'}).`, 502, 'STORAGE_UNREADABLE');
  }
  let reused = stored !== null;
  if (!stored) {
    try {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: buffer, ContentType: 'image/png',
        CacheControl: 'max-age=31536000, immutable', IfNoneMatch: '*',
      }));
    } catch (err) {
      const status = err && err.$metadata ? err.$metadata.httpStatusCode : null;
      const taken = status === 412 || err.name === 'PreconditionFailed';
      if (!taken) {
        if (status === 501 || err.name === 'NotImplemented') {
          throw new StatsPanelError('This storage cannot promise a file is written only once.', 500, 'STORAGE_NOT_IMMUTABLE');
        }
        throw new StatsPanelError(`The stats panel could not be stored (${err.name || 'error'}).`, 502, 'STORAGE_WRITE_FAILED');
      }
      reused = true; // Another request wrote it between the look and the write.
    }
    try {
      stored = await readBack();
    } catch (err) {
      throw new StatsPanelError(`The stored stats panel could not be read back (${err.name || 'error'}).`, 502, 'STORAGE_UNREADABLE');
    }
  }
  if (crypto.createHash('sha256').update(stored).digest('hex') !== hash) {
    throw new StatsPanelError('A different file is already stored where this panel belongs. It was not replaced.', 409, 'STORAGE_CONFLICT');
  }
  return { url, key, sha256: hash, reused };
}

/**
 * The episode's current panel, if it still has one: the pointer followed to
 * a live asset row. A pointer at a retired or missing row reads as no panel,
 * which is why the column carries no foreign key.
 */
async function currentPanel(sequelize, showId, episodeId, transaction = undefined) {
  const [[row]] = await sequelize.query(
    `SELECT e.stats_panel_fingerprint AS fingerprint, a.id AS asset_id, a.metadata::text AS metadata_text,
            COALESCE(a.s3_url_processed, a.s3_url_raw) AS url
       FROM episodes e
       LEFT JOIN assets a
         ON a.id = e.stats_panel_asset_id AND a.deleted_at IS NULL AND a.asset_type = 'UI_OVERLAY'
      WHERE e.id = :episodeId AND e.show_id = :showId AND e.deleted_at IS NULL`,
    { replacements: { episodeId, showId }, transaction });
  if (!row) throw new StatsPanelError('Episode not found', 404, 'EPISODE_NOT_FOUND');
  if (!row.asset_id || !row.url) return null;
  const meta = parse(row.metadata_text);
  return { asset_id: row.asset_id, url: row.url, fingerprint: row.fingerprint || null, provenance: meta.stats_panel_provenance || null };
}

/**
 * Is the episode's kept panel still the panel its sources would draw? Read
 * only, for the producer's "outdated" mark. `size` matters: the size is part
 * of the fingerprint, so asking about 4K when the kept panel is 1080p
 * correctly answers "outdated".
 */
async function panelState(models, showId, episodeId, size = '1080p') {
  const sources = await captureSources(models, showId, episodeId, size);
  const fingerprint = sourceFingerprint(sources);
  const kept = await currentPanel(models.sequelize, showId, episodeId);
  // Two independent questions, deliberately not folded into one (Evoni,
  // 2026-12-01, Decision 1 requirements 1 and 2).
  //
  //   `state`              source-data freshness, and nothing else: would
  //                        the sources as they stand now draw the panel the
  //                        episode is pointing at? Its meaning is unchanged.
  //   positions_reviewed   has a producer confirmed where the number boxes
  //                        sit on the artwork that is under them now? False
  //                        after the master's art was replaced beneath saved
  //                        boxes (#3983) and until the producer saves them
  //                        again.
  //
  // The second is read from the MASTER, not from the kept panel's own record,
  // and that is the substantive decision here. Confirming boxes that have not
  // moved leaves every spot value identical, so the fingerprint does not move
  // and the drawing is byte for byte what a confirmed generation would have
  // produced: a panel made before the confirmation needs no regeneration once
  // it happens. If the producer DOES move a box on review, the spots change,
  // the fingerprint changes and the kept panel reads 'outdated' through the
  // existing path. So one flag on the master answers it for every consumer,
  // with nothing new persisted and no episode rewritten.
  const positionsReviewed = sources.panel.needs_position_review !== true;
  // conflictFields reads the RESOLVED master (sources.panel), never `kept`:
  // `kept` is the generated panel, and its asset id answers a different
  // question. Mixing them is the mistake this naming exists to prevent.
  const base = { fingerprint, positions_reviewed: positionsReviewed, ...conflictFields(sources.panel) };
  if (!kept) return { ...base, state: 'missing', current: false, panel: null, reason: 'No stats panel has been made for this episode yet.' };
  if (kept.fingerprint !== fingerprint) {
    return { ...base, state: 'outdated', current: false, panel: kept, reason: 'The panel art, an icon or the numbers have changed since this panel was made.' };
  }
  return { ...base, state: 'current', current: true, panel: kept, reason: null };
}

/**
 * Makes (or re-uses) the episode's stats panel. Idempotent: called twice with
 * nothing changed in between, the second call writes nothing, stores nothing
 * and draws nothing -- it returns the panel the first call made.
 *
 * Returns { panel, created, reused_storage, retention }.
 */
async function generatePanel(models, { showId, episodeId, size = '1080p' }) {
  const { sequelize } = models;
  // The house coordination helpers, reused rather than reimplemented.
  // gateEpisode is deliberately the same gate the title paths take, on the
  // same row in the same mode, so a title transaction and a stats panel
  // transaction on one episode serialize against each other instead of
  // racing to write the same row. It is also why no new file appears in the
  // lock-order guard's list: the lock statement stays in that util.
  // titleAssetsInUse is title-named but asks a general question -- which of
  // these overlay assets the edit is using (episodeEditService.overlayAssetUses).
  const { gateEpisode, titleAssetsInUse } = require('../utils/episodeTitleAssetLock');
  const { lockOverlayAssets } = require('../utils/overlayAssetLock');
  const { RetryableConflictError } = require('../utils/episodeLocks');
  if (!SIZES[size]) throw new StatsPanelError(`size must be one of ${Object.keys(SIZES).join(', ')}`, 400, 'INVALID_SIZE');

  // 1-2. The idempotent path, before any picture is fetched or drawn.
  const first = await captureSources(models, showId, episodeId, size);
  const wanted = sourceFingerprint(first);
  const already = await currentPanel(sequelize, showId, episodeId);
  if (already && already.fingerprint === wanted) {
    return { panel: already, created: false, reused_storage: true, retention: [] };
  }

  // 3. The pictures and the drawing, with no transaction open.
  const inputs = await captureInputs(models, showId, episodeId, size);
  const drawn = await renderFrom(inputs);

  // 4. The file, under its own hash.
  const stored = await storePanelPng(drawn.buffer, { showId, episodeId, size });

  // 5. The pointer, with the sources re-read and locked.
  const { randomUUID } = require('crypto');
  const assetId = randomUUID();
  const retention = [];
  const { asOverlayRetirementError } = require('../utils/overlayAssetLock');
  const writePointer = async (t) => {
    await gateEpisode(sequelize, episodeId, t);

    // The pointer, read under the gate. The gate is FOR NO KEY UPDATE on this
    // episode's row, which blocks another transaction from updating it, so
    // what is read here cannot move under us -- and it is read before the
    // asset lock so that every row this transaction will touch can be locked
    // in ONE ordered statement below.
    const now = await currentPanel(sequelize, showId, episodeId, t);

    // Every assets row this transaction touches -- the master, the icons and
    // the panel being replaced -- in one statement, ascending id, through the
    // house helper. One statement rather than two so there is no order to get
    // wrong between them: two lock statements on one table are a deadlock
    // question even when the sets happen to be disjoint today (the master and
    // icons are show rows, `episode_id IS NULL`, and a generated panel is an
    // episode row, so they cannot in fact overlap -- but that is a property of
    // today's queries, not something this transaction should depend on).
    const lockIds = [...new Set([
      inputs.panel.asset_id,
      ...Object.values(inputs.icons).map((i) => i.asset_id),
      now ? now.asset_id : null,
    ].filter(Boolean))];
    if (lockIds.length) {
      await lockOverlayAssets(sequelize, { where: 'id IN (:lockIds)', replacements: { lockIds } }, t);
    }

    // On this transaction, so it reads under the locks just taken. Read off
    // it and the comparison would be worthless: a separate connection sees
    // neither the gate nor the row locks, so artwork could change between the
    // check and the write.
    const again = await captureSources(models, showId, episodeId, size, t);
    if (sourceFingerprint(again) !== inputs.source_fingerprint) {
      throw new RetryableConflictError('The panel art, an icon or the numbers changed while this panel was being drawn. Nothing was saved: try again.', 'SOURCES_CHANGED');
    }

    // Another request may have made this very panel while we were drawing.
    if (now && now.fingerprint === inputs.source_fingerprint) {
      retention.push('This panel had already been made by another request; that one was kept.');
      return;
    }

    // The one being replaced: tombstoned when nothing is using it, left alone
    // when something is. Its row is already locked FOR UPDATE above, and the
    // transaction is READ COMMITTED (requireReadCommitted, inside the helper),
    // so this read sees any placement committed while we waited for that lock
    // -- which is what makes "nothing is using it" still true at commit. The
    // stored file is never deleted either way.
    if (now && now.asset_id) {
      const inUse = await titleAssetsInUse(sequelize, [now.asset_id], t);
      if (inUse.length) {
        retention.push(`The previous stats panel is still used in the edit, so it was kept: ${inUse[0].label}.`);
      } else {
        await sequelize.query('UPDATE assets SET deleted_at = NOW() WHERE id = :assetId',
          { replacements: { assetId: now.asset_id }, transaction: t });
        retention.push('The previous stats panel was retired. Its file was not deleted.');
      }
    }

    await sequelize.query(
      `INSERT INTO assets (id, name, asset_type, s3_url_raw, s3_url_processed, show_id, episode_id, file_hash, content_type, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :url, :url, :showId, :episodeId, :fileHash, :contentType, :metadata, NOW(), NOW())`,
      { replacements: {
        id: assetId,
        name: `Stats panel: episode ${inputs.episode.episode_number ?? '?'} (${size})`,
        url: stored.url,
        showId,
        episodeId,
        // Phase 3 (Evoni, 2026-11-30): the sha256 of the PNG that was
        // actually stored -- the file's own identity, NOT the source
        // fingerprint, which is a different thing entirely (it is a hash of
        // the rows the drawing came from). The render manifest reads this
        // column as the asset's sha256 and marks the asset `pinned` rather
        // than `weak` (utils/renderManifest assetBook), so a render can say
        // which file it drew. Left null in Phase 2, which was an omission:
        // the value was already in hand.
        fileHash: stored.sha256,
        contentType: 'image/png',
        metadata: JSON.stringify({
          source: PANEL_SOURCE,
          overlay_type: 'stats_panel_generated',
          overlay_beat: 13,
          overlay_lifecycle: 'per_episode',
          episode_id: episodeId,
          // Measured on the drawing itself (renderFrom), not assumed: the
          // output's transparency is the master's, so a master that covers
          // the frame opaquely leaves none. renderManifest's alphaOf trusts
          // this flag from a source on its list instead of reading the file,
          // so it has to be the truth about these bytes and not a hope.
          transparent: drawn.has_alpha === true,
          stats_panel_provenance: {
            size,
            source_fingerprint: inputs.source_fingerprint,
            // The bytes that were actually drawn from, kept alongside the
            // database comparison and not in place of it (Decision 1).
            panel_sha256: stored.sha256,
            master_sha256: inputs.master ? inputs.master.sha256 : null,
            // WHICH master artwork drew this panel (#3992 part D). The bytes
            // were already recorded above; the identity was not, and it is
            // not recoverable from source_fingerprint, which only hashes it.
            // So after the designation moved there was no way to tell from
            // stored data which one produced an existing panel, and
            // panelState's 'outdated' reason read as "the art changed" when
            // nothing had.
            //
            // This is the MASTER's asset id -- the show-level row findPanel
            // resolved -- not this generated panel's. The generated asset is
            // `assetId` below, and that is what episodes.stats_panel_asset_id
            // points at; the two are never the same row.
            //
            // Taken from the captured inputs, so it is the master the drawing
            // was actually made from, not whichever one would be resolved
            // when this is later read.
            master_asset_id: inputs.panel.asset_id,
            // Whether the boxes had been confirmed against this artwork when
            // this panel was drawn (#3983). Recorded for the asset's own
            // history; readiness is answered from the master's current flag,
            // not from this, so an older asset is never reinterpreted.
            positions_reviewed: inputs.panel.needs_position_review !== true,
            icon_sha256: Object.fromEntries(Object.entries(inputs.iconBytes).map(([k, v]) => [k, v.sha256])),
            drawn_at: new Date().toISOString(),
          },
        }),
      }, transaction: t });

    await sequelize.query(
      'UPDATE episodes SET stats_panel_asset_id = :assetId, stats_panel_fingerprint = :fingerprint, updated_at = NOW() WHERE id = :episodeId AND show_id = :showId',
      { replacements: { assetId, fingerprint: inputs.source_fingerprint, episodeId, showId }, transaction: t });
  };
  try {
    await sequelize.transaction(writePointer);
  } catch (err) {
    // A lock timeout or a deadlock here means another transaction held the
    // episode or its artwork: the same "try again" the retirement paths give,
    // not a server error.
    throw asOverlayRetirementError(err);
  }

  const panel = await currentPanel(sequelize, showId, episodeId);
  return { panel, created: panel ? panel.asset_id === assetId : false, reused_storage: stored.reused, retention };
}
