'use strict';

/**
 * S1a: an overlay picture is never retired while editing work still draws it
 * (Evoni, 2026-11-28; Show Overlays repair audit, finding F1).
 *
 * An overlay image is an assets row (asset_type UI_OVERLAY). Four paths
 * retire one: a replacement (uiOverlayAssetReplace), a per-episode
 * regeneration (uiOverlayService), deleting the overlay type and deleting a
 * single asset (both uiOverlayRoutes). None of them asked who was using the
 * picture, and `overlayImages.imageRowsFor` resolves only live assets, so a
 * retirement beneath a live edit or a saved version left that edit or that
 * approved version unrenderable, silently.
 *
 * The rule every retirement path now shares, in one transaction:
 *
 *   the asset rows FOR UPDATE, ascending id  ->  who uses them
 *   ->  refuse if anyone does  ->  the retirement
 *
 * and a placement (episodeEditService.addItem, kind 'overlay') takes the
 * same rows FOR SHARE inside the edit's own transaction. FOR SHARE and FOR
 * UPDATE conflict, so a placement and a retirement of one picture take
 * turns: the placement lands wholly before the retirement (and the
 * retirement then finds the reference and refuses) or wholly after (and
 * finds the picture gone, 404). Neither can half-happen.
 *
 * Lock order. The edit path holds the edit's own lock row FOR UPDATE
 * (episodeEditService.withEdit) and then takes `assets` FOR SHARE. A
 * retirement path takes `assets` alone and never that lock row, so only one
 * of the two paths ever holds two locks and no cycle exists: deadlock-free
 * by construction, not by convention. A retirement path must therefore NOT
 * call episodeEditService.lockEdit — that would add the reverse order (the
 * asset, then the edit's lock row) against the edit path's and make the pair
 * a deadlock. An overlay is the show's and many episodes may draw it, so
 * locking every such episode is not an option either: the asset row is the
 * one thing both sides agree on.
 *
 * Isolation. The refusal is only sound under READ COMMITTED, where the
 * statements after the lock take a fresh snapshot and so see references
 * committed while this transaction waited. Under REPEATABLE READ the
 * re-check reads the snapshot taken before the wait, finds nothing, raises
 * no error, and the retirement proceeds over a live reference — the failure
 * is silent. requireReadCommitted makes that assumption explicit rather
 * than leaving it to whoever next opens the transaction.
 *
 * Bounded wait (Evoni, 2026-11-28, decision 6): the wait for the rows ends
 * after LOCK_TIMEOUT rather than at the 30 s statement timeout, and a lost
 * race (55P03, or a deadlock 40P01) is reported as the house's retryable
 * 409 (episodeLocks.RetryableConflictError) — nothing was written.
 */

const { RetryableConflictError, isLockConflict } = require('./episodeLocks');

/** How long a retirement waits for the pictures it means to retire. */
const LOCK_TIMEOUT = '10s';
const OVERLAY_IN_USE = 'OVERLAY_IN_USE';
/** The show's stats panel master cannot be retired while it holds the designation (#3983, Plan B1). */
const PANEL_MASTER_DESIGNATED = 'PANEL_MASTER_DESIGNATED';

/** Editing work still draws this picture: nothing was retired, and no option forces it. */
class OverlayAssetInUseError extends Error {
  constructor(message, blockedBy = []) {
    super(message);
    this.name = 'OverlayAssetInUseError';
    this.status = 409;
    this.statusCode = 409;
    this.code = OVERLAY_IN_USE;
    this.blocked_by = blockedBy;
  }
}

/**
 * The refusal when a retirement would take the show's stats panel master
 * with it (Plan B1, Evoni 2026-12-01). Shaped like OverlayAssetInUseError so
 * a route answers both the same way: a 409 with a code and the rows that
 * blocked it.
 */
class PanelMasterDesignatedError extends Error {
  constructor(message, blockedBy = []) {
    super(message);
    this.name = 'PanelMasterDesignatedError';
    this.status = 409;
    this.statusCode = 409;
    this.code = PANEL_MASTER_DESIGNATED;
    this.blocked_by = blockedBy;
  }
}

/** jsonb arrives as an object; a `metadata::text` select arrives as a string. */
function parseMetadata(metadata) {
  if (!metadata) return null;
  if (typeof metadata === 'object') return metadata;
  try { return JSON.parse(metadata); } catch { return null; }
}

/**
 * The transaction must be READ COMMITTED, or the reference check below reads
 * a snapshot older than the lock it just waited for and silently misses a
 * reference committed meanwhile.
 */
async function requireReadCommitted(sequelize, transaction) {
  if (!transaction) throw new Error('overlayAssetLock needs the caller\'s transaction');
  const [[row]] = await sequelize.query("SELECT current_setting('transaction_isolation') AS iso", { transaction });
  const iso = String(row?.iso || '').toLowerCase();
  if (iso !== 'read committed') {
    throw new Error(`retiring an overlay picture needs a READ COMMITTED transaction (this one is ${iso || 'unknown'}): `
      + 'a later snapshot cannot see a reference committed while it waited for the lock');
  }
}

/**
 * Locks the overlay assets a retirement is about to touch, FOR UPDATE, in
 * ascending id (one order, so two retirements of the same overlay cannot
 * deadlock on each other), with a bounded wait. `where` and `replacements`
 * are the retirement's own predicate, so the rows locked are exactly the
 * rows it will write. Resolves the locked rows: { id, metadata, created_at }.
 */
async function lockOverlayAssets(sequelize, { where, replacements = {}, columns = 'id, metadata, created_at' }, transaction) {
  await requireReadCommitted(sequelize, transaction);
  await sequelize.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`, { transaction });
  const [locked] = await sequelize.query(
    `SELECT ${columns} FROM assets WHERE ${where} ORDER BY id FOR UPDATE`,
    { replacements, transaction });
  return locked || [];
}

/** One use, as a sentence for the person who pressed the button. */
function labelFor(use) {
  if (use.kind === 'overlay_item') {
    const pictures = use.count === 1 ? 'one placement' : `${use.count} placements`;
    const where = use.episodes.length === 1 ? 'an episode' : `${use.episodes.length} episodes`;
    return `${pictures} in ${where} still use${use.count === 1 ? 's' : ''} it`;
  }
  if (use.kind === 'edit_version') {
    const n = use.versions.length;
    const named = use.versions.slice(0, 3).map((v) => `"${v.name}"`).join(', ');
    return `${n === 1 ? 'a saved version' : `${n} saved versions`} (${named}${n > 3 ? ', …' : ''}) can be restored and would lose it`;
  }
  return 'editing work still uses it';
}

/**
 * Refuses the retirement when any of the locked pictures is still used.
 * Asks episodeEditService, the only place that may name the nine edit tables
 * (R5.6 checklist 6, held by tests/unit/guards/episodeEditGuard). Throws
 * OverlayAssetInUseError (409 OVERLAY_IN_USE) with blocked_by naming each
 * use; the caller's transaction rolls back, so nothing is retired.
 */
async function refuseUsedOverlayAssets(sequelize, assetIds, transaction, { what = 'This picture' } = {}) {
  const editService = require('../services/episodeEditService');
  const blockedBy = [];
  for (const id of [...new Set((assetIds || []).map(String))]) {
    // eslint-disable-next-line no-await-in-loop
    const uses = await editService.overlayAssetUses(sequelize, id, transaction);
    for (const use of uses) blockedBy.push({ ...use, asset_id: id, label: labelFor(use) });
  }
  if (blockedBy.length) {
    throw new OverlayAssetInUseError(
      `${what} can't be replaced or deleted. ${blockedBy.map((b) => b.label).join('. ')}. Nothing was changed.`,
      blockedBy);
  }
  return [];
}

/**
 * Refuses a retirement that would take the show's stats panel master with it
 * (Plan B1, Evoni 2026-12-01; the hole #3983 recorded).
 *
 * `refuseUsedOverlayAssets` beside this one asks who *draws* a picture -- a
 * live overlay item, a saved version. That question has nothing to say about
 * a master nobody has placed yet, so a designated master that had never been
 * put on a timeline could be deleted outright, and so could its overlay
 * type, taking the designation and every configured number box with it.
 *
 * Deliberately NOT a query. It reads the rows `lockOverlayAssets` has
 * already returned, which that helper selected FOR UPDATE in ascending id
 * inside this transaction. So the designated state is read under the same
 * lock the write will take, and a designation committed while this
 * transaction waited for the lock is visible (READ COMMITTED, which
 * lockOverlayAssets insists on). There is no second read to race with the
 * first, no new lock to order against the existing one, and no new file for
 * the lock-order guard to learn.
 *
 * EVERY designated row is reported, not the newest: `findPanel` resolves one
 * master by `updated_at DESC`, but legacy data could hold more than one live
 * designation, and protecting only the one `findPanel` happens to pick would
 * leave the others deletable (requirement 10).
 *
 * Clearing the designation first -- "No longer the stats panel", which is
 * itself an ADMIN's write -- is the way through, and the message says so.
 *
 * @param {Array<{id: string, metadata: *}>} lockedRows rows from lockOverlayAssets
 * @param {{ what?: string }} opts
 * @returns {Array} the rows that blocked it (empty when nothing did)
 */
function refuseDesignatedPanelAssets(lockedRows, { what = 'This picture' } = {}) {
  const designated = (lockedRows || []).filter((row) => {
    const meta = parseMetadata(row && row.metadata);
    return Boolean(meta && meta.stats_panel);
  }).map((row) => {
    const meta = parseMetadata(row.metadata) || {};
    const spots = Array.isArray(meta.stats_panel && meta.stats_panel.spots) ? meta.stats_panel.spots : [];
    return { kind: 'stats_panel_master', asset_id: String(row.id), spots: spots.length };
  });
  if (!designated.length) return [];
  const boxes = designated.reduce((n, d) => n + d.spots, 0);
  throw new PanelMasterDesignatedError(
    `${what} is the show's stats panel art${boxes ? `, with ${boxes} number box${boxes === 1 ? '' : 'es'} placed on it` : ''}. `
    + 'Open it in the show\'s Overlays and choose "No longer the stats panel" first, then delete it. Nothing was changed.',
    designated);
}

/** True for the refusal this module raises. */
const isOverlayInUse = (err) => err instanceof OverlayAssetInUseError || err?.code === OVERLAY_IN_USE;

/** True for the stats panel refusal. */
const isPanelMasterDesignated = (err) => err instanceof PanelMasterDesignatedError
  || err?.code === PANEL_MASTER_DESIGNATED;

/**
 * A retirement path's error as the route should answer it: the refusal
 * itself (409 OVERLAY_IN_USE), a lost lock race as the house's retryable
 * 409, or the error unchanged.
 *
 * PANEL_MASTER_DESIGNATED needs no branch of its own: it is not a lock
 * conflict, so it falls to `return err` and reaches the route with its own
 * status and code intact, which is exactly what answerRetirementRefusal
 * wants. A branch for it was tried and removed -- no test could tell it
 * from its absence, because it changed nothing.
 */
function asOverlayRetirementError(err) {
  if (isOverlayInUse(err)) return err;
  if (isLockConflict(err)) return new RetryableConflictError();
  return err;
}

module.exports = {
  LOCK_TIMEOUT,
  OVERLAY_IN_USE,
  PANEL_MASTER_DESIGNATED,
  OverlayAssetInUseError,
  PanelMasterDesignatedError,
  requireReadCommitted,
  lockOverlayAssets,
  refuseUsedOverlayAssets,
  refuseDesignatedPanelAssets,
  isOverlayInUse,
  isPanelMasterDesignated,
  asOverlayRetirementError,
  labelFor,
};
