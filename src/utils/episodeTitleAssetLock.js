'use strict';

/**
 * S1c: an episode's title artwork is never retired while editing work still
 * draws it (Evoni, 2026-11-29; the S1c scope and its concurrency corrections).
 *
 * S1a gave the show's overlay pictures one coordination rule. The episode's
 * title artwork — the lettering, its flourish and the full-screen framed card
 * — was reported then and deliberately left out, because it asks a different
 * product question. This module is the title paths' half of that rule. It
 * does not re-implement S1a: it imports it and adds only the two things the
 * title paths need beyond it.
 *
 *   1. The episode-level gate. S1a's lock is on the asset rows, which is
 *      enough when some already exist. The first design of an episode has
 *      none, so two concurrent creations lock nothing, each sweeps a set the
 *      other cannot see yet, and both stamp the episode — leaving one live
 *      asset that nothing names. Measured, not supposed: with the gate 0
 *      abandoned rows, without it 1. So every title transaction first locks
 *      this episode's own row, in the weakest mode that still serializes two
 *      title transactions: `FOR NO KEY UPDATE` (see gateEpisode below).
 *
 *      The mode is load-bearing. The editor's own insert of a timeline row
 *      takes a key-share lock on this episode through its foreign key, and a
 *      key-share lock yields to an exclusive row lock but not to a no-key
 *      update. Taking the gate exclusively would therefore block the editor
 *      and build the very cycle the gate exists to avoid. Measured both ways:
 *      in the weak mode the only contention is the asset row, and there is no
 *      deadlock in either order.
 *
 *   2. Ownership. The retirement set is scoped to this episode, so no title
 *      path can retire another episode's artwork, and a row whose show is not
 *      this episode's is inspected but never retired — it is reported instead
 *      (`foreign`), because silently skipping it would hide drifted data.
 *
 * What this module must never do, each tied to a measurement:
 *
 *   - never take the edit's own lock row. The editor takes it before it takes
 *     the asset; a title transaction takes the asset. Only one side holds two
 *     locks, so there is no cycle. A title transaction that also took the
 *     edit's lock row deadlocked (40P01) against the editor in test.
 *   - never take this episode's row exclusively, for the reason above.
 *   - never hold the transaction across a network call. The render, the paid
 *     image call, the download and the upload all happen before it opens.
 *
 * Isolation is S1a's precondition unchanged: READ COMMITTED, so the reference
 * check after the lock sees a reference committed while it waited. Under
 * REPEATABLE READ the check reads the older snapshot, finds nothing and raises
 * nothing — the failure is silent, which is why requireReadCommitted exists.
 */

const {
  LOCK_TIMEOUT,
  OVERLAY_IN_USE,
  OverlayAssetInUseError,
  requireReadCommitted,
  lockOverlayAssets,
  refuseUsedOverlayAssets,
  isOverlayInUse,
  asOverlayRetirementError,
  labelFor,
} = require('./overlayAssetLock');

/** What the lock reads of each row: enough to decide, nothing more. */
const TITLE_COLUMNS = 'id, show_id, episode_id, asset_role, created_at';

/**
 * The episode-level gate (1 above). Taken first in every title transaction,
 * so two of them on one episode run one after the other even when neither has
 * an asset row to lock yet.
 */
async function gateEpisode(sequelize, episodeId, transaction) {
  await requireReadCommitted(sequelize, transaction);
  await sequelize.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`, { transaction });
  await sequelize.query(
    'SELECT id FROM episodes WHERE id = :episodeId FOR NO KEY UPDATE',
    { replacements: { episodeId }, transaction }
  );
}

/**
 * Takes the gate, then locks this episode's live title artwork in the given
 * roles — S1a's lock, ascending id, bounded wait — and splits what it found:
 *
 *   mine     rows of this episode whose show is this episode's: the only rows
 *            a title path may retire
 *   foreign  rows of this episode whose show is some other show's. Locked and
 *            reported, never retired: drifted data is a finding, not a thing
 *            to tidy away inside somebody's replacement.
 *
 * `IS NOT DISTINCT FROM` rather than `=`, because an episode with no show and
 * an asset with no show belong together, while plain equality would call that
 * pair unknown and quietly drop the row from both sets.
 */
async function lockTitleAssets(sequelize, { episodeId, roles }, transaction) {
  await gateEpisode(sequelize, episodeId, transaction);
  const locked = await lockOverlayAssets(sequelize, {
    where: 'episode_id = :episodeId AND asset_role IN (:roles) AND deleted_at IS NULL',
    replacements: { episodeId, roles },
    columns: TITLE_COLUMNS,
  }, transaction);
  const [[ep]] = await sequelize.query(
    'SELECT show_id FROM episodes WHERE id = :episodeId',
    { replacements: { episodeId }, transaction }
  );
  const sameShow = (row) => (row.show_id == null && ep?.show_id == null)
    || (row.show_id != null && ep?.show_id != null && String(row.show_id) === String(ep.show_id));
  return {
    mine: locked.filter(sameShow),
    foreign: locked.filter((r) => !sameShow(r)).map((r) => ({ asset_id: String(r.id), reason: 'different_show' })),
  };
}

/**
 * Which of these pictures editing work still draws, without refusing. The
 * replacement paths need this: a referenced predecessor is kept, not a reason
 * to refuse the new design (Evoni, 2026-11-29, decisions 1 and 2). Asks
 * episodeEditService, the only place that may name the edit's own tables.
 * Call it holding the lock, so the answer still stands when the caller writes.
 */
async function titleAssetsInUse(sequelize, assetIds, transaction) {
  const editService = require('../services/episodeEditService');
  const out = [];
  for (const id of [...new Set((assetIds || []).map(String))]) {
    // eslint-disable-next-line no-await-in-loop
    const uses = await editService.overlayAssetUses(sequelize, id, transaction);
    if (uses.length) out.push({ asset_id: id, uses, label: uses.map(labelFor).join('. ') });
  }
  return out;
}

/**
 * The retained predecessors, as the title panel says them. Named by what they
 * are and where they are still used — never by another show's asset name or
 * url, which a message must not become a way to read.
 */
function retentionNotes(retained, what = 'The previous title artwork') {
  return retained.map((r) => ({
    asset_id: r.asset_id,
    label: `${what} is still used in editing work, so it was kept. ${r.label}. `
      + 'It is no longer this episode\'s current design.',
  }));
}

module.exports = {
  TITLE_COLUMNS,
  gateEpisode,
  lockTitleAssets,
  titleAssetsInUse,
  retentionNotes,
  // S1a's, re-exported so a title path needs one import and cannot grow a
  // second copy of the rule.
  LOCK_TIMEOUT,
  OVERLAY_IN_USE,
  OverlayAssetInUseError,
  requireReadCommitted,
  refuseUsedOverlayAssets,
  isOverlayInUse,
  asOverlayRetirementError,
  labelFor,
};
