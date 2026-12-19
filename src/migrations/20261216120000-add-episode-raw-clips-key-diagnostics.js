'use strict';

/**
 * episode_raw_clips.key_diagnostics (Phase A; Evoni, 2026-12-16): what one
 * green-removal attempt actually did - the key colour it used, whether that
 * was a sample or the fallback, the similarity and blend in force, the
 * geometry and frame rate it ran at, how long it took and how fast, the
 * report-only backdrop coverage, and how the run ended.
 *
 * Why a column and not a table: the record is strictly one-to-one with the
 * clip and is read on every row the footage tab shows, so a separate table
 * would add a join to the hot read for nothing. beat_marks on this same
 * table is already JSONB, so the shape, the Sequelize-free raw-SQL read and
 * the migration pattern all exist.
 *
 * Why a column and not inference: the key colour, whether the sample was
 * accepted, the blend, the orientation and the coverage are not stored
 * anywhere today and cannot be recovered from the row. A cut-out's FILENAME
 * plus git history does say which pipeline era produced it - that is how the
 * 2026-10-30 change was dated - but that is historical evidence, not a
 * recorded processing version, and it says nothing about the colour or the
 * coverage.
 *
 * Nullable, no default, no backfill. Every clip keyed before this is NULL
 * and stays NULL: rawClipsService reads the key through to_jsonb(row), so
 * the same SELECT works before and after this runs, and has_key_diagnostics
 * tells shapeRow whether to include the field at all. A clip with no
 * diagnostics is not a clip with a problem, and nothing may read it that way.
 *
 * One ADD COLUMN with no default: catalog-only on PostgreSQL 11+, so no
 * table rewrite on production's 17. No index: the field is read with the row
 * by id or episode, both already indexed, and is never a search key.
 *
 * Reversible. down() drops only this column; no clip, cut-out, original or
 * key_status is touched, and dropping it returns the table to exactly the
 * shape it had before - the read path already handles the column's absence,
 * because that is the state every row is in until this runs.
 */

const TABLE = 'episode_raw_clips';
const COLUMN = 'key_diagnostics';

module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [[{ reg }]] = await sequelize.query('SELECT to_regclass(:name) AS reg', {
        replacements: { name: TABLE }, transaction,
      });
      if (!reg) {
        // The raw-clips table is not here yet: nothing to add to, and
        // nothing to fail over.
        console.log(`[migration] ${TABLE} does not exist; ${COLUMN} not added`);
        return;
      }
      await sequelize.query(`ALTER TABLE ${TABLE}
        ADD COLUMN IF NOT EXISTS ${COLUMN} JSONB NULL`, { transaction });
    });
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [[{ reg }]] = await sequelize.query('SELECT to_regclass(:name) AS reg', {
        replacements: { name: TABLE }, transaction,
      });
      if (!reg) return;
      // Only the column this migration added.
      await sequelize.query(`ALTER TABLE ${TABLE} DROP COLUMN IF EXISTS ${COLUMN}`, { transaction });
    });
  },
};
