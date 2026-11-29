/**
 * Retire the leftover mock-s3 assets of a development database.
 *
 * G3 (Evoni, 2026-11-29). This script used to run one unscoped statement the
 * moment it was invoked:
 *
 *   UPDATE assets SET deleted_at = NOW() WHERE s3_url_raw LIKE '%mock-s3%'
 *
 * It reads its connection from src/models, so pointed at production it would
 * have retired production rows — overlay pictures among them, which a live
 * edit or an approved saved version may still draw (the S1a defect, reached
 * from outside every S1a path). Three safeguards, all fail-closed:
 *
 *   1. it reports and writes nothing unless given --apply;
 *   2. it never retires an overlay picture, whatever its url looks like. They
 *      are listed as skipped and left for the workflow that owns them, which
 *      asks who is drawing them (uiOverlayAssetProtection, the same predicate
 *      the routes use — not a second copy of it);
 *   3. it refuses to write at all when NODE_ENV is production.
 *
 * Usage:
 *   node scripts/cleanup-mock-assets.js            # report only
 *   node scripts/cleanup-mock-assets.js --apply    # retire the ordinary ones
 */

const { sequelize } = require('../src/models');
const { PROTECTED_OVERLAY_SQL } = require('../src/utils/uiOverlayAssetProtection');

const APPLY = process.argv.includes('--apply');
const MOCK = "s3_url_raw LIKE '%mock-s3%' AND deleted_at IS NULL";

async function main() {
  const [[counts]] = await sequelize.query(
    `SELECT count(*) FILTER (WHERE NOT ${PROTECTED_OVERLAY_SQL})::int AS ordinary,
            count(*) FILTER (WHERE ${PROTECTED_OVERLAY_SQL})::int AS overlays
       FROM assets WHERE ${MOCK}`
  );
  const ordinary = counts?.ordinary || 0;
  const overlays = counts?.overlays || 0;
  console.log(`mock-s3 assets: ${ordinary} ordinary, ${overlays} overlay picture(s) (never retired here)`);

  if (overlays > 0) {
    const [rows] = await sequelize.query(
      `SELECT id, asset_type, asset_role FROM assets
        WHERE ${MOCK} AND ${PROTECTED_OVERLAY_SQL} ORDER BY id LIMIT 50`
    );
    for (const r of rows) console.log(`  skipped ${r.id}  ${r.asset_type}  ${r.asset_role || '-'}`);
    if (overlays > rows.length) console.log(`  … and ${overlays - rows.length} more`);
    console.log('  Remove these where they are made, so that path can ask who is still drawing them.');
  }

  if (!APPLY) {
    console.log(`Report only. Re-run with --apply to retire the ${ordinary} ordinary asset(s).`);
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to write: NODE_ENV is production. This script is for a development database.');
    process.exitCode = 1;
    return;
  }
  const [, m] = await sequelize.query(
    `UPDATE assets SET deleted_at = NOW() WHERE ${MOCK} AND NOT ${PROTECTED_OVERLAY_SQL}`
  );
  console.log('Soft-deleted', m.rowCount, 'ordinary mock-s3 assets;', overlays, 'overlay picture(s) left alone');
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((e) => { console.error(e.message); process.exit(1); });
