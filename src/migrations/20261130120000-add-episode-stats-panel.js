'use strict';

/**
 * The episode's stats panel (Stats Panel Phase 2; Evoni, 2026-11-30,
 * Decision 1 Option A): the generated "before → after" panel kept as an
 * asset, with the episode pointing at the current one.
 *
 *   stats_panel_asset_id    the episode's current stats panel (assets.id)
 *   stats_panel_fingerprint what that panel was drawn from -- a SHA-256 over
 *                           the master's and icons' database identity, the
 *                           numbers as drawn, and the size. The panel is
 *                           outdated when a fresh reading of those differs
 *                           (statsPanelService.sourceFingerprint).
 *
 * The size lives inside the fingerprint rather than in a third column, so a
 * 4K request against a 1080p panel reads as outdated, as it should.
 *
 * Both nullable with no default, so every existing episode reads as "no
 * panel". No foreign key, following the title overlay (20261001200000): the
 * pointer is allowed to outlive a retired asset row, and the readers check.
 * ADD COLUMN IF NOT EXISTS, and skipped when the table is absent.
 */
const tableExists = async (queryInterface, table) => {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT to_regclass(:name) AS reg',
    { replacements: { name: `public.${table}` } },
  );
  return Boolean(rows[0] && rows[0].reg);
};

module.exports = {
  async up(queryInterface) {
    if (!(await tableExists(queryInterface, 'episodes'))) return;
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('ALTER TABLE episodes ADD COLUMN IF NOT EXISTS stats_panel_asset_id UUID');
    await q('ALTER TABLE episodes ADD COLUMN IF NOT EXISTS stats_panel_fingerprint TEXT');
  },

  async down(queryInterface) {
    if (!(await tableExists(queryInterface, 'episodes'))) return;
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('ALTER TABLE episodes DROP COLUMN IF EXISTS stats_panel_fingerprint');
    await q('ALTER TABLE episodes DROP COLUMN IF EXISTS stats_panel_asset_id');
  },
};
