'use strict';

/**
 * S1a's ratchet (Evoni, 2026-11-28, verification 7: "any eventual rollback
 * does not silently reopen the reference-loss risk").
 *
 * S1a is unconditional — no flag, no env var, nothing to leave switched off —
 * so removing it means deleting code, which shows in a diff. This guard makes
 * a PARTIAL removal fail too: each of the four paths that retire an overlay
 * picture must still take the coordination rule, and a new path that retires
 * an assets row must be listed here deliberately rather than slipping in.
 *
 * It is a list, not a judgement: adding a retirement path means adding a line,
 * and the test then says what that line has to be. The point is that nobody
 * can add or restore an unprotected retirement without this file changing.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const RULE = /refuseUsedOverlayAssets\s*\(/;
const LOCK = /lockOverlayAssets\s*\(/;
/** The generic paths' rule: they do not retire an overlay picture at all (G1). */
const REFUSES_OVERLAYS = /refuseManagedOverlays\s*\(|protectUiOverlayAssets\s*\(/;

/** Code with comments removed, so a file that only *describes* a pattern is not read as using it. */
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** The files that retire an overlay picture; every one takes the rule. */
const PROTECTED = [
  'src/services/uiOverlayAssetReplace.js',   // a replacement (upload, generate one)
  'src/services/uiOverlayService.js',        // a per-episode regeneration
  'src/routes/uiOverlayRoutes.js',           // deleting the type, deleting one asset
];

/**
 * The generic asset API deletes an assets row by id through the Sequelize
 * model — `Asset.destroy()`, and `src/models/Asset.js` is `paranoid: true`
 * with `deletedAt: 'deleted_at'`, so that retires the row exactly as the SQL
 * paths do. It went around S1a entirely (G1, Evoni 2026-11-29), and the SQL
 * detector below could not see it. These files must refuse an overlay picture
 * rather than take the coordination rule: the generic API is not a place an
 * overlay picture is removed from at all.
 */
const OVERLAY_REFUSED = [
  'src/services/AssetService.js',   // bulkDeleteAssets, before its first destroy
  'src/routes/assets.js',           // DELETE /:id and POST /bulk/delete
];

/** Retirement through the ORM, which `RETIRES` (SQL) cannot see. */
const ORM_RETIRES = /\bAsset\.destroy\s*\(|\bAsset\.update\s*\([^)]*deleted_at/;

/**
 * Files that retire an assets row of some OTHER kind. They are not S1a's
 * subject, and each is listed with why. Two of them are a known, separate
 * reference-loss risk reported to Evoni on 2026-11-28 and NOT fixed here:
 * they detach the replaced picture from `timeline_placements`, a table no
 * migration in src/migrations creates, so the detach is a no-op and an
 * overlay item of the live edit can still name the retired asset. That is
 * S1c's subject, deliberately out of S1a's scope.
 */
const OUT_OF_SCOPE = {
  'src/controllers/wardrobeController.js': 'wardrobe images, never an overlay item',
  'src/services/invitationGeneratorService.js': 'an invitation, retired with its event document',
  'src/routes/worldEvents/overlays.js': 'an event document overlay, by the same rule as the generator',
  'src/services/eventDocumentOverlayService.js': 'DOCUMENT_OVERLAY, one current per document',
  'src/routes/shows.js': "deleting a show, which takes its assets with it",
  // Reported 2026-11-28, out of S1a's scope (S1c):
  'src/services/episodeTitleOverlayService.js': 'S1c: detaches timeline_placements only, which does not exist',
  'src/services/episodeTitleCardService.js': 'S1c: one current title card per episode, same no-op detach',
};

const RETIRES = /UPDATE\s+assets\s+SET\s+[^;]*deleted_at\s*=\s*NOW\(\)/i;

function files(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== 'node_modules') out.push(...files(p)); } else if (/\.js$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('S1a: every overlay retirement takes the coordination rule', () => {
  test.each(PROTECTED)('%s locks the rows and asks who draws them', (f) => {
    const code = read(f);
    expect(code).toMatch(LOCK);
    expect(code).toMatch(RULE);
  });

  test('the rule is unconditional: no flag, env var or option turns it off', () => {
    const code = read('src/utils/overlayAssetLock.js');
    expect(code).not.toMatch(/process\.env/);
    expect(code).not.toMatch(/\bforce\b|\bskip\w*\b|\banyway\b|\boverride\b/i);
  });

  test('a retirement path never takes the edit lock, so the pair has no cycle', () => {
    // Every protected service and route, not only the utilities (G2): adding
    // lockEdit to any of them is the one shape that deadlocks against the
    // editor, which holds that lock and then wants the asset row.
    for (const f of ['src/utils/overlayAssetLock.js', 'src/utils/uiOverlayAssetProtection.js',
      ...PROTECTED, ...OVERLAY_REFUSED]) {
      expect({ file: f, takesEditLock: /lockEdit\s*\(/.test(strip(read(f))) }).toEqual({ file: f, takesEditLock: false });
    }
  });

  test('the asset rows are locked in one order (ascending id), so two retirements cannot deadlock', () => {
    expect(read('src/utils/overlayAssetLock.js')).toMatch(/ORDER BY id FOR UPDATE/);
  });

  test('no file retires an assets row without either taking the rule or being listed as out of scope', () => {
    // SQL and ORM retirement both count (G2). Comments are stripped, so a file
    // that only describes the pattern is not mistaken for one that uses it.
    const retires = (f) => { const c = strip(read(f)); return RETIRES.test(c) || ORM_RETIRES.test(c); };
    const retiring = files('src').filter(retires).sort();
    const unaccounted = retiring.filter((f) => !PROTECTED.includes(f) && !OVERLAY_REFUSED.includes(f) && !OUT_OF_SCOPE[f]);
    expect(unaccounted).toEqual([]);
    // And every file that claims protection really has it.
    for (const f of retiring.filter((x) => PROTECTED.includes(x))) {
      expect(read(f)).toMatch(RULE);
    }
    // The ORM paths must be in the list, so removing the detector shows up here.
    expect(retiring).toEqual(expect.arrayContaining(['src/services/AssetService.js']));
  });

  test.each(OVERLAY_REFUSED)('%s refuses an overlay picture rather than retiring one', (f) => {
    expect(strip(read(f))).toMatch(REFUSES_OVERLAYS);
  });

  test('the generic delete routes both carry the overlay refusal, so no authenticated route bypasses S1a', () => {
    const code = read('src/routes/assets.js');
    // The two routes that reach AssetService.bulkDeleteAssets.
    const lines = code.split('\n').filter((l) => /router\.(delete\('\/:id'|post\('\/bulk\/delete')/.test(l));
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/overlayById|overlayAmongIds/);
  });

  test('the service refuses before its first delete, so a mixed list deletes nothing', () => {
    const code = strip(read('src/services/AssetService.js'));
    const guard = code.indexOf('refuseManagedOverlays');
    const destroy = code.indexOf('Asset.destroy');
    expect(guard).toBeGreaterThan(-1);
    expect(destroy).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(destroy);
  });

  test('the overlay classification is read from the row, never from the request', () => {
    const code = strip(read('src/utils/uiOverlayAssetProtection.js'));
    // It selects the type and role from the assets table...
    expect(code).toMatch(/FROM assets\s+WHERE id IN \(:ids\)/);
    // ...and never trusts a request field naming either.
    expect(code).not.toMatch(/req\.(body|query|params)\s*[.[]\s*['"]?(asset_type|asset_role|assetType|assetRole)/);
    // and it is unconditional, like the rest of S1a.
    expect(code).not.toMatch(/process\.env/);
    expect(code).not.toMatch(/\bforce\b|\bskip\w*\b|\banyway\b|\boverride\b/i);
  });

  test('the maintenance script cannot retire an overlay picture (G3)', () => {
    const code = strip(read('scripts/cleanup-mock-assets.js'));
    expect(code).toMatch(/PROTECTED_OVERLAY_SQL/);
    // Every statement that writes excludes them.
    for (const stmt of code.match(/UPDATE assets SET[^`]*/g) || []) {
      expect(stmt).toMatch(/NOT \$\{PROTECTED_OVERLAY_SQL\}/);
    }
    // And it does not write unless asked: the gate is read from the command
    // line, not pinned on. (Matching the bare string "--apply" is not enough —
    // a mutation that pins APPLY true can leave the string in a comment.)
    expect(code).toMatch(/const APPLY = process\.argv\.includes\('--apply'\)/);
    expect(code).toMatch(/if \(!APPLY\)/);
  });

  test('the out-of-scope list stays honest: each entry really retires an assets row', () => {
    for (const f of Object.keys(OUT_OF_SCOPE)) {
      expect({ file: f, retires: RETIRES.test(read(f)) }).toEqual({ file: f, retires: true });
    }
  });
});
