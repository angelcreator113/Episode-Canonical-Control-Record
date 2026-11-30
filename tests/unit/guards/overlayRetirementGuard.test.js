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

/**
 * S1c: the episode's title artwork. These take the same rule through
 * episodeTitleAssetLock, which imports S1a's and adds the episode-level gate
 * and the ownership scoping — so they are asserted on their own terms rather
 * than on the show paths':
 *
 *   lockTitleAssets        the gate, then S1a's lock, ascending id
 *   titleAssetsInUse       the replacement paths: a referenced predecessor is
 *                          kept, never a reason to refuse new artwork
 *   refuseUsedOverlayAssets  the deletion paths: all or nothing
 */
const TITLE_PROTECTED = [
  'src/services/episodeTitleOverlayService.js',  // the lettering and its flourish
  'src/services/episodeTitleCardService.js',     // the full-screen framed card
];
const TITLE_GATE = /lockTitleAssets\s*\(/;
const TITLE_KEEPS = /titleAssetsInUse\s*\(/;

/**
 * Phase 2 (2026-11-30): the episode's generated stats panel. A fourth shape,
 * listed on its own terms because it is neither of the two above:
 *
 *   - it takes the SAME episode gate as the title paths (gateEpisode on the
 *     episode's own row, FOR NO KEY UPDATE), so a title transaction and a
 *     stats panel transaction on one episode serialize instead of racing to
 *     write that row;
 *   - it takes S1a's lock directly (lockOverlayAssets, ascending id) rather
 *     than lockTitleAssets, because its rows are the show's panel master and
 *     icons and the episode's own panel, not the title roles;
 *   - on replacement it KEEPS a predecessor the edit is using
 *     (titleAssetsInUse) and never refuses the new panel over it, which is
 *     why refuseUsedOverlayAssets is deliberately absent: refusing would
 *     make a panel unregenerable for as long as the old one sat in the edit.
 *
 * It also never deletes the stored file. Deleting stored objects is gated in
 * CLAUDE.md and is not done from a code path.
 */
const PANEL_PROTECTED = ['src/services/statsPanelService.js'];
const PANEL_GATE = /gateEpisode\s*\(/;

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
  // The two title services were parked here by S1a and are now in
  // TITLE_PROTECTED above: S1c gave them the rule.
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
      'src/utils/episodeTitleAssetLock.js',
      ...PROTECTED, ...OVERLAY_REFUSED, ...TITLE_PROTECTED, ...PANEL_PROTECTED]) {
      expect({ file: f, takesEditLock: /lockEdit\s*\(/.test(strip(read(f))) }).toEqual({ file: f, takesEditLock: false });
    }
  });

  test.each(TITLE_PROTECTED)('%s takes the title rule: the gate and lock, keeping on replace, refusing on delete', (f) => {
    const code = strip(read(f));
    expect(code).toMatch(TITLE_GATE);
    expect(code).toMatch(TITLE_KEEPS);
    expect(code).toMatch(RULE);
  });

  test.each(PANEL_PROTECTED)('%s takes the episode gate, S1a\'s lock, and keeps a used predecessor', (f) => {
    const code = strip(read(f));
    expect(code).toMatch(PANEL_GATE);
    expect(code).toMatch(LOCK);
    expect(code).toMatch(TITLE_KEEPS);
    // Deliberately NOT the refusal: a replacement keeps the old panel, it does
    // not refuse the new one. If this starts matching, the decision recorded
    // above was changed and should be looked at rather than re-baselined.
    expect(code).not.toMatch(RULE);
  });

  test.each(PANEL_PROTECTED)('%s retires only the panel its own locked read found, never an id from a request', (f) => {
    const code = strip(read(f));
    const retirements = [...code.matchAll(/deleted_at = NOW\(\) WHERE id = :(\w+)/g)].map((m) => m[1]);
    expect(retirements).toHaveLength(1);
    // The one bound id is the episode's current panel, read on this very
    // transaction and locked immediately before the use check.
    expect(code).toMatch(new RegExp(`replacements: \\{ ${retirements[0]}: now\\.asset_id \\}`));
    // That id was locked FOR UPDATE in this transaction's single ordered lock
    // statement, which covers the master, the icons and the predecessor at
    // once -- one statement on `assets`, so there is no order to get wrong.
    expect(code).toMatch(/lockOverlayAssets\(sequelize, \{ where: 'id IN \(:lockIds\)'/);
    expect(code.match(/lockOverlayAssets\s*\(/g)).toHaveLength(1);
    expect(code).toMatch(/now \? now\.asset_id : null,/);
    expect(code).not.toMatch(/\breq\./);
    expect(code).not.toMatch(/assetIds|asset_ids/);
  });

  test.each(PANEL_PROTECTED)('%s never deletes a stored file', (f) => {
    expect(strip(read(f))).not.toMatch(/DeleteObjectCommand|DeleteObjectsCommand/);
  });

  /**
   * The Phase 3 contract (Evoni, 2026-11-30): "The Stats Panel must use the
   * existing 'overlay' timeline item kind. Do not introduce a dedicated
   * timeline kind, as the existing 'overlayAssetUses' protections depend on
   * that classification."
   *
   * This is the ratchet for it, not a note. overlayAssetUses matches
   * `kind = 'overlay'` in both of its reads -- the live edit and the saved
   * versions -- so a stats panel placed under any other kind would be
   * invisible to the in-use check, and a referenced predecessor could be
   * retired out from under a live edit or a restorable version. A new kind
   * whose name suggests a panel fails here, pointing at the ruling.
   */
  test('the stats panel stays an "overlay" item: no dedicated timeline kind', () => {
    const edit = strip(read('src/services/episodeEditService.js'));
    const kinds = [...edit.matchAll(/^const C1B?_(?:ITEM|LATER)_KINDS = \[([^\]]*)\]/gm)]
      .flatMap((m) => m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')))
      .filter(Boolean);
    expect(kinds).toContain('overlay');
    expect(kinds.filter((k) => /stat|panel|hud/i.test(k))).toEqual([]);
    // And the in-use check both services depend on still classifies by that
    // kind, in both of its reads.
    const body = edit.slice(edit.indexOf('async function overlayAssetUses'));
    const fn = body.slice(0, body.indexOf('\n}'));
    expect(fn.match(/kind'? = 'overlay'/g) || []).toHaveLength(2);
  });

  test('the title gate is NO KEY UPDATE, never FOR UPDATE, so it cannot block the editor', () => {
    const code = strip(read('src/utils/episodeTitleAssetLock.js'));
    expect(code).toMatch(/FROM episodes WHERE id = :episodeId FOR NO KEY UPDATE/);
    expect(code).not.toMatch(/FROM episodes[^;]*FOR UPDATE/);
  });

  test('a title retirement is scoped to its own episode, so no other episode loses artwork', () => {
    const code = strip(read('src/utils/episodeTitleAssetLock.js'));
    expect(code).toMatch(/episode_id = :episodeId AND asset_role IN \(:roles\)/);
    // The unscoped arm that made a drifted stamp retire another episode's card.
    expect(strip(read('src/services/episodeTitleCardService.js'))).not.toMatch(/OR id = :cardId/);
  });

  /**
   * The inventory in documentPresentationMutationInventory lists these two
   * files' retirements as "ids from its own locked read", which is only true
   * while it stays true. Each retirement must take its ids from `locked.mine`
   * — the rows lockTitleAssets returned, scoped to this episode and these
   * roles, same transaction — so no caller-supplied, foreign or arbitrary id
   * can reach the statement.
   */
  test.each(TITLE_PROTECTED)('%s retires only ids that came from its own locked read', (f) => {
    const code = strip(read(f));
    const statements = [...code.matchAll(/UPDATE assets SET deleted_at[^`']*WHERE id IN \(:(\w+)\)/g)].map((m) => m[1]);
    // Both paths of each file: the replacement's and the deletion's.
    expect(statements).toHaveLength(2);
    for (const name of statements) {
      // The bound array is built from locked.mine and nothing else.
      const decl = new RegExp(`const ${name} = locked\\.mine`);
      expect({ file: f, binding: name, fromLockedRead: decl.test(code) })
        .toEqual({ file: f, binding: name, fromLockedRead: true });
    }
    // And neither file reads an asset id from a request or an argument.
    expect(code).not.toMatch(/\breq\./);
    expect(code).not.toMatch(/assetIds|asset_ids/);
  });

  test('the locked read these ids come from is scoped to the episode and the roles', () => {
    const code = strip(read('src/utils/episodeTitleAssetLock.js'));
    expect(code).toMatch(/where: 'episode_id = :episodeId AND asset_role IN \(:roles\) AND deleted_at IS NULL'/);
    // mine is the same-show subset; foreign rows are reported, never retired.
    expect(code).toMatch(/mine: locked\.filter\(sameShow\)/);
    expect(code).toMatch(/foreign: locked\.filter\(\(r\) => !sameShow\(r\)\)/);
  });

  test('the flourish is inserted inside the transaction that stamps the episode', () => {
    const code = strip(read('src/services/episodeTitleOverlayService.js'));
    // addTitleFlourish hands the row to recordOverlay rather than writing it.
    const flourish = code.slice(code.indexOf('async function addTitleFlourish'));
    expect(flourish).not.toMatch(/INSERT INTO assets/);
    expect(code).toMatch(/if \(flourishRow\) \{/);
  });

  test('the asset rows are locked in one order (ascending id), so two retirements cannot deadlock', () => {
    expect(read('src/utils/overlayAssetLock.js')).toMatch(/ORDER BY id FOR UPDATE/);
  });

  test('no file retires an assets row without either taking the rule or being listed as out of scope', () => {
    // SQL and ORM retirement both count (G2). Comments are stripped, so a file
    // that only describes the pattern is not mistaken for one that uses it.
    const retires = (f) => { const c = strip(read(f)); return RETIRES.test(c) || ORM_RETIRES.test(c); };
    const retiring = files('src').filter(retires).sort();
    const unaccounted = retiring.filter((f) => !PROTECTED.includes(f) && !OVERLAY_REFUSED.includes(f)
      && !TITLE_PROTECTED.includes(f) && !PANEL_PROTECTED.includes(f) && !OUT_OF_SCOPE[f]);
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
