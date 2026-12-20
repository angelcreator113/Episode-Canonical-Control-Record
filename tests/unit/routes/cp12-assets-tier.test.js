// CP12 — assets.js — §5.21 12th 3-TIER ARCHITECTURAL FIRST: Tier 1 + Tier 2 + Tier 4
// G6-EXTENDED 14× authenticate→requireAuth (preserve authorize on 2 Tier 2 admin handlers)
//
// AMENDED 2026-12-19 (Evoni): §5.21's 12th instance classified the eight asset
// catalog reads as Tier 4 — open, consuming no req.user. They are now ADMIN-only,
// temporarily, until scoped creator and collaborator permissions exist. The
// assertions below move with the ruling: the optionalAuth inventory becomes a
// guard inventory, and the Tier 4 PUBLIC marker is replaced by the marker that
// records the amendment. What the 2026-12-18 asset-presigner ruling pinned about
// GET /:id/download/:type is UNCHANGED below and must stay that way.
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'routes', 'assets.js'), 'utf8');

describe('CP12 — assets.js §5.21 12th 3-TIER architectural first', () => {
  test('imports requireAuth + authorize, and no longer the optional guard (ADMIN-only amendment)', () => {
    expect(SRC).toMatch(/const \{ requireAuth, authorize \} = require\(['"]\.\.\/middleware\/auth['"]\)/);
  });
  test('§5.41 G6-EXTENDED: authenticate alias absent', () => {
    expect(SRC).not.toMatch(/[^A-Za-z]authenticate[^A-Za-z]/);
  });
  // The eight reads §5.21 called Tier 4. Each is asserted on its own line, so a
  // ninth catalog read added later cannot inherit a passing count, and the
  // separate sweep below catches one added without any guard at all.
  const CATALOG_READS = [
    '/',
    '/eligible',
    '/by-folder',
    '/approved/:type',
    '/pending',
    '/labels',
    '/:id',
    '/:id/usage',
  ];

  test('the optional guard is gone from this file entirely', () => {
    expect(SRC.match(/\boptionalAuth\b/g)).toBeNull();
  });

  test.each(CATALOG_READS)("GET '%s' names requireAuth then authorize(['ADMIN'])", (route) => {
    const line = SRC.split('\n').find((l) => l.startsWith(`router.get('${route}',`));
    expect(line).toBeDefined();
    // AMENDED 2026-12-19 (Evoni, cache protection): each protected GET now
    // names noStore first, so Cache-Control: private, no-store is on the
    // refusal as well as the answer. The guard pair itself is unchanged and
    // still comes before validation and before anything is read.
    expect(line).toMatch(/^router\.get\('[^']*', noStore, requireAuth, authorize\(\['ADMIN'\]\),/);
  });

  // AMENDED 2026-12-19 (Evoni, cache protection): a protected GET may now lead
  // with noStore, which sets Cache-Control before the guard pair so the header
  // is on the refusal as well as the answer. The ratchet is unchanged in
  // substance -- every GET must still name requireAuth, and nothing may be
  // added between noStore and requireAuth.
  test('every GET in this file is guarded: no unguarded catalog read can be added', () => {
    const unguarded = SRC.split('\n')
      .filter((l) => l.startsWith('router.get('))
      .filter((l) => !/^router\.get\('[^']*', (noStore, )?requireAuth,/.test(l));
    expect(unguarded).toEqual([]);
  });

  test('every ADMIN-only GET sets Cache-Control before it checks anything', () => {
    const protectedGets = SRC.split('\n')
      .filter((l) => l.startsWith('router.get(') && l.includes("authorize(['ADMIN'])"));
    expect(protectedGets.length).toBe(10);
    const missing = protectedGets
      .filter((l) => !/^router\.get\('[^']*', noStore, requireAuth, authorize\(\['ADMIN'\]\),/.test(l));
    expect(missing).toEqual([]);
    // And the middleware itself says private, no-store -- not merely no-cache.
    expect(SRC).toMatch(/const CATALOG_CACHE_CONTROL = 'private, no-store';/);
    expect(SRC).toMatch(/const noStore = \(req, res, next\) => \{\s*\n\s*res\.set\('Cache-Control', CATALOG_CACHE_CONTROL\);\s*\n\s*next\(\);/);
  });

  // CHANGED 2026-12-18, Evoni's emergency asset-presigner ruling: the signed
  // download link is an administrator's. This is the one route that ruling
  // moves; the wider asset-authorization change is tracked separately.
  test('GET /:id/download/:type names the sign-in guard and the ADMIN group check', () => {
    expect(SRC).toMatch(
      /router\.get\('\/:id\/download\/:type', noStore, requireAuth, authorize\(\['ADMIN'\]\), validateUUIDParam\('id'\),/
    );
  });

  test('GET /:id/download/:type no longer carries the optional guard', () => {
    expect(SRC).not.toMatch(/router\.get\('\/:id\/download\/:type', optionalAuth/);
  });
  test('the Tier 4 PUBLIC marker is replaced by the ADMIN-only amendment marker', () => {
    expect(SRC).not.toMatch(/PUBLIC: asset catalog reads are Tier 4/);
    expect(SRC).toMatch(/ADMIN-ONLY, TEMPORARILY \(Evoni, 2026-12-19\)/);
  });
  test('Tier 2 admin POST /:id/approve preserves authorize ADMIN (was authenticate+authorize)', () => {
    expect(SRC).toMatch(/router\.put\('\/:id\/approve', requireAuth, authorize\(\['ADMIN'\]\),/);
  });
  test('Tier 2 admin POST /:id/reject preserves authorize ADMIN (was authenticate+authorize)', () => {
    expect(SRC).toMatch(/router\.put\('\/:id\/reject', requireAuth, authorize\(\['ADMIN'\]\),/);
  });
  test('Tier 1 POST /labels carries requireAuth (was authenticate)', () => {
    expect(SRC).toMatch(/router\.post\('\/labels', requireAuth,/);
  });
  test('Tier 1 POST /search migrated bare → requireAuth', () => {
    expect(SRC).toMatch(/router\.post\('\/search', requireAuth,/);
  });
  test('POST / (upload): requireAuth + ADMIN run before multer reads the body (SEC-1)', () => {
    expect(SRC).toMatch(/router\.post\('\/', requireAuth, authorize\(\['ADMIN'\]\), upload\.single\('file'\), validateAssetUpload,/);
  });
  test('the two reads FD-67 Option 1 named explicitly are ADMIN-only now', () => {
    expect(SRC).toMatch(/router\.get\('\/', noStore, requireAuth, authorize\(\['ADMIN'\]\), async/);
    expect(SRC).toMatch(/router\.get\('\/pending', noStore, requireAuth, authorize\(\['ADMIN'\]\), async/);
  });
});
