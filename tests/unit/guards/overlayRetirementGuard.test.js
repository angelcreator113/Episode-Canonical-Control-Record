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

/** The files that retire an overlay picture; every one takes the rule. */
const PROTECTED = [
  'src/services/uiOverlayAssetReplace.js',   // a replacement (upload, generate one)
  'src/services/uiOverlayService.js',        // a per-episode regeneration
  'src/routes/uiOverlayRoutes.js',           // deleting the type, deleting one asset
];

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
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const f of ['src/utils/overlayAssetLock.js', 'src/services/uiOverlayAssetReplace.js']) {
      expect(strip(read(f))).not.toMatch(/lockEdit\s*\(/);
    }
  });

  test('the asset rows are locked in one order (ascending id), so two retirements cannot deadlock', () => {
    expect(read('src/utils/overlayAssetLock.js')).toMatch(/ORDER BY id FOR UPDATE/);
  });

  test('no file retires an assets row without either taking the rule or being listed as out of scope', () => {
    const retiring = files('src').filter((f) => RETIRES.test(read(f))).sort();
    const unaccounted = retiring.filter((f) => !PROTECTED.includes(f) && !OUT_OF_SCOPE[f]);
    expect(unaccounted).toEqual([]);
    // And every file that claims protection really has it.
    for (const f of retiring.filter((f) => PROTECTED.includes(f))) {
      expect(read(f)).toMatch(RULE);
    }
  });

  test('the out-of-scope list stays honest: each entry really retires an assets row', () => {
    for (const f of Object.keys(OUT_OF_SCOPE)) {
      expect({ file: f, retires: RETIRES.test(read(f)) }).toEqual({ file: f, retires: true });
    }
  });
});
