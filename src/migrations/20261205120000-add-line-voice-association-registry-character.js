'use strict';

/**
 * line_voice_associations.registry_character_id (Voice Identity Phase 1;
 * Evoni, 2026-12-05): which Registry Character the line's speaker is, as an
 * immutable UUID, recorded on the association that already ties a take to
 * that line.
 *
 * Why the UUID and not the key: registry_characters.character_key is unique
 * only per registry (two unique indexes, both on (registry_id,
 * character_key)), it is editable through PUT /characters/:id, and at least
 * four different code paths generate it in different shapes. The id is the
 * only stable reference, and a character's speech voice already hangs off it.
 *
 * Nullable on purpose. Tying a take to a line never fails because a speaker
 * could not be resolved: an unresolved line is associated with NULL here and
 * the reason is worked out again on every read from live registry data, so
 * no diagnosis is stored and none can go stale.
 *
 * ON DELETE RESTRICT matches every other Voice Studio foreign key. In
 * practice it will not fire: DELETE /characters/:id is
 * `character.destroy()` on a paranoid model, so a character is only ever
 * soft-deleted, which this column does not notice (the read path does).
 *
 * One ADD COLUMN with no default: catalog-only on PostgreSQL 11+, so no
 * table rewrite on production's 17. No index: lookups reach an association
 * by candidate_id, which is already indexed. No backfill.
 */

const TABLE = 'line_voice_associations';
const COLUMN = 'registry_character_id';

module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [[{ reg }]] = await sequelize.query('SELECT to_regclass(:name) AS reg', {
        replacements: { name: TABLE }, transaction,
      });
      if (!reg) {
        // Voice Studio's tables are not here (20261027200000 has not run):
        // nothing to add to, and nothing to fail over.
        console.log(`[migration] ${TABLE} does not exist; ${COLUMN} not added`);
        return;
      }
      await sequelize.query(`ALTER TABLE ${TABLE}
        ADD COLUMN IF NOT EXISTS ${COLUMN} UUID NULL
        REFERENCES registry_characters(id) ON DELETE RESTRICT`, { transaction });
    });
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [[{ reg }]] = await sequelize.query('SELECT to_regclass(:name) AS reg', {
        replacements: { name: TABLE }, transaction,
      });
      if (!reg) return;
      // Only the column this migration added. No association, take, approval
      // or character is touched.
      await sequelize.query(`ALTER TABLE ${TABLE} DROP COLUMN IF EXISTS ${COLUMN}`, { transaction });
    });
  },
};
