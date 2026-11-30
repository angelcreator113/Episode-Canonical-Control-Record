'use strict';

/**
 * Replacing a phone screen's (or icon's) image without losing its work
 * (Evoni, 2026-10-07: Lala's Phone, step 1, "fix the data-loss bugs").
 *
 * An overlay image is an assets row (asset_type UI_OVERLAY) per overlay
 * type and variant; the work done on it lives in that row's metadata: its
 * tap zones (screen_links), content areas (content_zones), image fit
 * (image_fit) and a category chosen by hand (overlay_category). Upload and
 * generate used to soft-delete the row and insert a bare one, so a new
 * image wiped all of it, and generate removed every variant too.
 *
 * replaceOverlayAsset, in one transaction: reads the live row it replaces
 * (the same type and variant; the main image when there is no variant),
 * soft-deletes only that row, and inserts the new one with the carried
 * metadata. A failure rolls back, so the old image stays.
 *
 * Phone audit (2026-10-07): only the show-wide image is replaced — an
 * episode's own version of the screen (episode_id set) is left alone; it
 * used to be soft-deleted with it. Episodes that placed the old image on
 * their timeline are moved to the new one, so the placement keeps working.
 *
 * S1a (Evoni, 2026-11-28): a picture an episode's edit or a saved version
 * still draws is not retired at all — the replacement is refused (409
 * OVERLAY_IN_USE) and nothing changes. The repoint below writes
 * timeline_placements, which no migration in src/migrations creates (checked
 * 2026-11-28, and the to_regclass guard makes it a no-op on every database
 * that has run this tree); the authoritative placement is an edit's own
 * overlay item, which is never repointed — see utils/overlayAssetLock.
 */

const { lockOverlayAssets, refuseUsedOverlayAssets } = require('../utils/overlayAssetLock');

// `stats_panel` was missing here until 2026-11-30 (#3983), and the omission
// destroyed data: replacing the panel art retired the asset that held the
// designation and inserted one without it, so the show lost its stats panel
// and every configured number box, silently and with no undo. Carried now.
//
// Carrying the boxes is not the same as calling them right: they are
// percentages of the master, so they are positioned against artwork whose
// CONTENT has just changed. New art of identical size but a different layout
// puts the numbers over the wrong part of the picture, which no dimensions
// check would catch (and `assets.width`/`height` are null for these rows
// anyway). So the replacement keeps them and marks them for review below,
// rather than passing them on as verified.
const CARRIED_KEYS = Object.freeze(['screen_links', 'content_zones', 'image_fit', 'overlay_category', 'stats_panel']);

const parse = (meta) => {
  if (!meta) return {};
  if (typeof meta !== 'string') return meta;
  try { return JSON.parse(meta); } catch (err) {
    console.error('[UIOverlay] metadata parse failed:', err.message);
    return {};
  }
};

/** The work on an image that a new image keeps: the CARRIED_KEYS it has. */
function carriedFrom(metadata) {
  const meta = parse(metadata);
  const out = {};
  for (const key of CARRIED_KEYS) if (meta[key] !== undefined && meta[key] !== null) out[key] = meta[key];
  return out;
}

const variantClause = (variantLabel) => (variantLabel
  ? "metadata->>'variant_label' = :variantLabel"
  : "(metadata->>'variant_label' IS NULL OR metadata->>'variant_label' = '')");

/**
 * Replace the live image of one overlay type (and variant) with a new one.
 * @returns {Promise<{ assetId: string, carried: string[] }>}
 */
async function replaceOverlayAsset(sequelize, { showId, overlayId, variantLabel = null, assetId, name, url, metadata }) {
  return sequelize.transaction(async (transaction) => {
    const replacements = { showId, overlayId, variantLabel };
    const where = `asset_type = 'UI_OVERLAY' AND show_id = :showId AND metadata->>'overlay_type' = :overlayId
                   AND ${variantClause(variantLabel)} AND episode_id IS NULL AND deleted_at IS NULL`;
    // S1a (Evoni, 2026-11-28): the rows this replacement retires, locked
    // FOR UPDATE in ascending id with a bounded wait, then asked who still
    // draws them. A live overlay item or a saved version refuses the
    // replacement (409 OVERLAY_IN_USE) and nothing is retired, inserted or
    // repointed — the old picture and its S3 object stay exactly as they
    // were. Locking by the same predicate the UPDATE below uses means the
    // rows asked about are the rows written. Ordered by id for the lock;
    // `carried` still comes from the newest row by created_at, as before.
    const locked = await lockOverlayAssets(sequelize, { where, replacements }, transaction);
    const previous = [...locked].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    await refuseUsedOverlayAssets(sequelize, previous.map((r) => r.id), transaction,
      { what: name ? `"${name}"` : 'This picture' });
    const carried = previous[0] ? carriedFrom(previous[0].metadata) : {};
    // The panel's boxes survive the replacement, but not as verified ones:
    // the producer is asked to check them against the new art. Re-saving the
    // spots clears this, because saveSpots replaces the whole `stats_panel`
    // object (statsPanelService). Nothing else writes the flag.
    if (carried.stats_panel && Array.isArray(carried.stats_panel.spots) && carried.stats_panel.spots.length) {
      carried.stats_panel = {
        ...carried.stats_panel,
        needs_position_review: true,
        reviewed_against_asset_id: previous[0].id,
      };
    }
    await sequelize.query(`UPDATE assets SET deleted_at = NOW() WHERE ${where}`, { replacements, transaction });
    await sequelize.query(
      `INSERT INTO assets (id, name, asset_type, s3_url_raw, s3_url_processed, show_id, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :url, :url, :showId, CAST(:metadata AS jsonb), NOW(), NOW())`,
      { replacements: { id: assetId, name, url, showId, metadata: JSON.stringify({ ...metadata, ...carried }) }, transaction });
    const oldIds = previous.map(r => r.id);
    if (oldIds.length) {
      const [[table]] = await sequelize.query(`SELECT to_regclass('public.timeline_placements') IS NOT NULL AS ok`, { transaction });
      if (table?.ok) {
        await sequelize.query(
          `UPDATE timeline_placements SET asset_id = :assetId, updated_at = NOW()
            WHERE asset_id IN (:oldIds)`,
          { replacements: { assetId, oldIds }, transaction });
      }
    }
    return { assetId, carried: Object.keys(carried) };
  });
}

module.exports = { CARRIED_KEYS, carriedFrom, replaceOverlayAsset };
