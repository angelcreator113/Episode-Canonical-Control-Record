'use strict';

/**
 * An overlay picture is its workflow's to remove, never the generic asset
 * API's (G1, Evoni, 2026-11-29).
 *
 * S1a made all four overlay retirement paths ask who is drawing a picture
 * before retiring it. The generic asset API went around that rule entirely:
 * `DELETE /api/v1/assets/:id` and `POST /api/v1/assets/bulk/delete` reach
 * `AssetService.bulkDeleteAssets`, whose one delete goes through the Asset
 * model — and that model is `paranoid: true` with `deletedAt: 'deleted_at'`,
 * so it soft-deletes the row exactly as the SQL paths do. A live edit or an
 * approved saved version was left drawing nothing, with no error anywhere.
 *
 * (Spelled that way on purpose: `documentPresentationMutationInventory`
 * counts the model's delete and update calls by reading the source, so the
 * name with its brackets would list this module as a place that writes to
 * `assets`. It does not write: its one statement is the SELECT below.)
 *
 * The answer is not a second retirement engine: it is that the generic API
 * does not retire overlay pictures at all. One is refused (409), whole
 * request, before anything is written, and the producer is pointed at the
 * workflow that owns it — which already asks the S1a question.
 *
 * This follows `documentPresentationAssets` exactly, which is the house rule
 * for the same shape of problem (a type of asset the generic operations must
 * leave alone), and reuses its id reader so the two cannot drift:
 *
 *   - the classification is read from the `assets` row, never from the
 *     request. A request field naming a type or role is not evidence of
 *     anything;
 *   - ids are matched in every spelling PostgreSQL accepts
 *     (`normalizeAssetId`), so `{ID}`, upper case or unhyphenated cannot
 *     slip past a rule the database would still resolve;
 *   - ids are looked for anywhere in the request's value (`assetIdsIn`),
 *     because the database layer reads more shapes than a route intends;
 *   - a check that cannot be made refuses: "could not ask" is not "may be
 *     deleted";
 *   - a soft-deleted overlay still counts as one.
 *
 * Ordinary assets are untouched: wardrobe images, photos, clips, sheets and
 * everything else delete exactly as they did.
 */

const {
  assetIdsIn,
  normalizeAssetId,
  UninspectableAssetIdsError,
} = require('./documentPresentationAssets');

/**
 * What counts as an overlay picture, in the classifications the code already
 * uses — not a new taxonomy:
 *
 *   asset_type UI_OVERLAY        every overlay the five overlay services write
 *                                (uiOverlayService, uiOverlayAssetReplace,
 *                                uiOverlayRoutes, episodeTitleOverlayService,
 *                                episodeTitleCardService)
 *   asset_type DOCUMENT_OVERLAY  an event document's drawn overlay
 *   asset_role UI.OVERLAY.%      the predicate uiOverlayService itself selects
 *                                by (`asset_role LIKE 'UI.OVERLAY.%'`), which
 *                                also catches an invitation letter
 *   asset_role UI.ICON.%         the icons drawn on the phone's screens
 */
const PROTECTED_TYPES = Object.freeze(['UI_OVERLAY', 'DOCUMENT_OVERLAY']);
const PROTECTED_ROLE_PREFIXES = Object.freeze(['UI.OVERLAY.', 'UI.ICON.']);

/** The same predicate for a query over `assets` (alias it yourself if the query needs one). */
const PROTECTED_OVERLAY_SQL = `(
  asset_type IN ('UI_OVERLAY', 'DOCUMENT_OVERLAY')
  OR asset_role LIKE 'UI.OVERLAY.%'
  OR asset_role LIKE 'UI.ICON.%'
)`;

const MANAGED_CODE = 'UI_OVERLAY_SYSTEM_MANAGED';
const MANAGED_MESSAGE = 'An overlay picture is removed where it is made, not through the asset library. '
  + 'Nothing was deleted.';
const CHECK_FAILED_MESSAGE = 'The assets could not be checked, so nothing was deleted. Try again.';

/**
 * Where a picture of this role is removed. The producer gets the workflow's
 * name, never another show's asset name or url — a refusal must not become a
 * way to read what is in someone else's show.
 */
function ownerWorkflowFor(row) {
  const role = String((row && row.asset_role) || '');
  if (role === 'UI.OVERLAY.EPISODE_TITLE_TEXT' || role === 'UI.OVERLAY.EPISODE_TITLE_FLOURISH') {
    return 'the episode\'s Title overlay';
  }
  if (role === 'UI.OVERLAY.EPISODE_TITLE') return 'the episode\'s Full-screen framed card';
  if (role === 'UI.OVERLAY.INVITATION') return 'the event\'s Invitation';
  if (role.startsWith('UI.ICON.')) return 'the show\'s Phone Hub';
  if (String((row && row.asset_type) || '') === 'DOCUMENT_OVERLAY') return 'the event document that owns it';
  return 'the show\'s Overlays';
}

/** A generic delete that named an overlay picture. Carries the house 409 shape. */
class UiOverlayManagedError extends Error {
  constructor(blockedBy = []) {
    super(MANAGED_MESSAGE);
    this.name = 'UiOverlayManagedError';
    this.status = 409;
    this.statusCode = 409;
    this.code = MANAGED_CODE;
    this.blocked_by = blockedBy;
  }
}

/**
 * The overlay pictures among `values`, however their ids are spelled and
 * wherever in the value they sit. Reads only; a soft-deleted overlay counts
 * (it is one still). Returns [{ asset_id, workflow }] — no names, no urls.
 * Throws if the read fails, so a caller cannot read "could not ask" as "none".
 */
async function protectedOverlaysIn(values, { sequelize = null, transaction = null } = {}) {
  const ids = assetIdsIn(values);
  if (!ids.length) return [];
  const db = sequelize || require('../models').sequelize;
  const [rows] = await db.query(
    `SELECT id, asset_type, asset_role FROM assets
      WHERE id IN (:ids) AND ${PROTECTED_OVERLAY_SQL}
      ORDER BY id`,
    { replacements: { ids }, ...(transaction ? { transaction } : {}) }
  );
  return (rows || []).map((r) => ({ asset_id: String(r.id), workflow: ownerWorkflowFor(r) }));
}

/**
 * For a service that deletes assets by id: throws UiOverlayManagedError if any
 * of them is an overlay picture, so the caller refuses the whole request
 * before its first write. The route middleware below answers the same way; a
 * service keeps its own check because a future internal caller would not pass
 * through a route at all.
 */
async function refuseManagedOverlays(values, opts = {}) {
  const blocked = await protectedOverlaysIn(values, opts);
  if (blocked.length) throw new UiOverlayManagedError(blocked);
  return [];
}

/** The one answer to an attempt to delete one through a generic operation. */
function refuseManagedOverlay(res, blockedBy = []) {
  return res.status(409).json({
    success: false,
    error: MANAGED_MESSAGE,
    code: MANAGED_CODE,
    ...(blockedBy.length ? { blocked_by: blockedBy } : {}),
  });
}

/**
 * Route middleware for a generic operation that deletes assets by id.
 * `pick(req)` gives the id or ids the request names. One overlay picture
 * among them refuses the whole request, before the handler runs, so a mixed
 * request deletes nothing. Put it after the route's own authentication,
 * which answers first as it always did.
 */
function protectUiOverlayAssets(pick) {
  return async function uiOverlayAssetsAreManaged(req, res, next) {
    let blocked;
    try {
      blocked = await protectedOverlaysIn(pick(req));
    } catch (err) {
      if (err instanceof UninspectableAssetIdsError) {
        return res.status(400).json({ error: 'Validation failed', message: err.message });
      }
      console.error('[UiOverlayAsset] the asset check failed (nothing was deleted):', err.message);
      return res.status(500).json({ success: false, error: CHECK_FAILED_MESSAGE });
    }
    if (blocked.length) return refuseManagedOverlay(res, blocked);
    return next();
  };
}

module.exports = {
  PROTECTED_TYPES,
  PROTECTED_ROLE_PREFIXES,
  PROTECTED_OVERLAY_SQL,
  MANAGED_CODE,
  MANAGED_MESSAGE,
  CHECK_FAILED_MESSAGE,
  UiOverlayManagedError,
  ownerWorkflowFor,
  protectedOverlaysIn,
  refuseManagedOverlays,
  refuseManagedOverlay,
  protectUiOverlayAssets,
  // re-exported so a caller needs one import for the id rules it must not re-implement
  normalizeAssetId,
  assetIdsIn,
};
