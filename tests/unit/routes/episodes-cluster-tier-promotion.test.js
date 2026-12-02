// ============================================================================
// UNIT TESTS — Episodes cluster Tier 1/Tier 2 promotion (Step 3 CP2)
// ============================================================================
// Tests for the 22-file Episodes cluster sweep (CP2 WP1+WP2+WP3 +
// associated test scaffolding):
//   - WP1: lazy-noop fallback removed from 4 files
//     (scriptParse, todoListRoutes, onboarding, lala-scene-detection)
//   - WP2: ~220 handlers promoted to Tier 1 (requireAuth)
//   - WP3: 5 admin handlers promoted to Tier 2 (requireAuth + authorize(['ADMIN']))
//     (4 wardrobeApproval + 1 uiOverlayRoutes /:showId/debug)
//   - 1 handler promoted to Tier 1 + aiRateLimiter
//     (episodeOrchestrationRoute /generate-episode-orchestration, D3 lock)
//
// Plus structural assertions:
//   - episodes.js commented-out auth (lines 400 + 473) eliminated
//   - episodes.js obsolete weakening comment block removed (line 307-312)
//   - authenticateToken / optionalAuth eliminated from CP2 zone
//
// Decisions locked in CP2 surface:
//   D1: wardrobeApproval all 4 handlers → Tier 2 admin
//   D2: uiOverlayRoutes /:showId/debug → Tier 2 admin
//   D3: episodeOrchestrationRoute → Tier 1 + aiRateLimiter
//   D4: shows.js full Tier 1 sweep (18 handlers, no partial)
//   D5: episodes.js line 307 obsolete comment removed; lines 313-317 + 372-376
//       promoted; lines 400 + 473 uncommented + upgraded
//   D6: phonePlaythroughRoutes authenticate → requireAuth (unified contract)

const fs = require('fs');
const path = require('path');

const ROUTES_DIR = path.join(__dirname, '..', '..', '..', 'src', 'routes');
const readSrc = (name) => fs.readFileSync(path.join(ROUTES_DIR, name), 'utf8');

const CP2_FILES = [
  'episodes.js',
  'episodeBriefRoutes.js',
  'episodeOrchestrationRoute.js',
  'episodeScriptWriterRoutes.js',
  'gameShows.js',
  'iconCues.js',
  'cursorPaths.js',
  'musicCues.js',
  'productionPackage.js',
  'lalaScripts.js',
  'scriptParse.js',
  'timelineData.js',
  'wardrobeApproval.js',
  'phonePlaythroughRoutes.js',
  'phoneAIRoutes.js',
  'phoneMissionRoutes.js',
  'sceneStudioEpisodeRoutes.js',
  'onboarding.js',
  'shows.js',
  'uiOverlayRoutes.js',
  'todoListRoutes.js',
  'lala-scene-detection.js',
];

// Per-file requireAuth occurrence counts captured at CP2 close.
// Format: filename → count of `\brequireAuth\b` matches in file source.
const REQUIRE_AUTH_COUNTS = {
  // 78 at CP2 close; +1 for GET /:id/events (Task #1906, requireAuth);
  // +3 for GET /:id/title-card, POST /:id/title/approve, POST /:id/title-card
  // (Task #2386, requireAuth); +3 for GET /:id/task-list-overlay,
  // POST /:id/task-list/approve, POST /:id/task-list-overlay (Task #2395, requireAuth);
  // +3 for GET /:id/title-overlay/variants, POST /:id/title-overlay,
  // POST /:id/title-overlay/flourish (P11 amendment, Task #2395, requireAuth);
  // +1 for GET /:id/overlays (P15, requireAuth);
  // +2 for GET and PUT /:episodeId/locations (L6, §8(hh), requireAuth);
  // +2 for GET /:episodeId/removed-sets and POST /:episodeId/move-removed-sets (D2, §8(hh), requireAuth);
  // -3: the task-list overlay routes (Task #2395) retired (Evoni, 2026-10-07);
  // +1 for PUT /:id/script-locks (locked script beats, 2026-10-08, requireAuth).
  // +2 for POST /:id/title-overlay/upload and DELETE /:id/title-card (Evoni,
  // 2026-10-09: her own title image; the framed card deletable; requireAuth).
  // +5 for the Lookbook: GET and PUT /:id/lookbook, POST /:id/lookbook/images,
  // PATCH and DELETE /:id/lookbook/images/:imageId (Task #2812, requireAuth).
  // +1 for PUT /:id/lookbook/venue (the venue toggle, Task #2813, requireAuth).
  // +3 for GET /:id/style-sheet, POST /:id/style-sheet/approve and
  // POST /:id/style-sheet/reopen (Task #2814, requireAuth).
  // +1 for GET /:id/style-sheet/export/:size (style sheet exports, Task #2877).
  // +4 for GET, POST, PATCH and DELETE /:id/style-sheet/distribution (the
  // sheet in Distribution, Task #2878, requireAuth).
  // +2 for POST and DELETE /:id/style-sheet/distribution/site (Shop the Look
  // on the website, Task #3021, requireAuth + ADMIN).
  // +2 for GET /:id/script-versions and GET /:id/script-versions/:versionId (Script tab audit, 2026-10-15, requireAuth).
  // -1 for POST /:id/thumbnail, retired (one thumbnail editor, 2026-10-20).
  // +0 on 2026-11-22: the four script reads (GET /:id/script-versions,
  // /:id/script-versions/:versionId, /:episodeId/scripts and
  // /:episodeId/scripts/:scriptType/versions) gained authorize(['ADMIN'])
  // beside the requireAuth they had (Evoni; F-AUTH-1 Amendment 2).
  // +0 on 2026-11-22: POST /:episodeId/scripts gained authorize(['ADMIN'])
  // beside the requireAuth it had (Evoni; F-AUTH-1 Amendment 3).
  'episodes.js': 117, // +2 POST /:id/style-sheet/distribution/site/image/withdraw and /check (ADMIN; 2026-11-15); +1 PATCH /:id/style-sheet/distribution/site/links (ADMIN; a published product's availability, 2026-11-15); +1 POST /:id/lookbook/images/from-pose, +2 the designs' GETs (2026-10-22); -1 GET /test-create removed (SEC-6, 2026-10-29)
  // 12 at CP2 close; +1 for POST /:episodeId/feed-moments/retry (Task #2220, requireAuth);
  // +3 for POST /:episodeId/dressed-angles/:angleId/{brief,generate,upload} (L10, §8(hh), requireAuth).
  // +1 for GET /:episodeId/dressed-angles (S8, §8(dd), requireAuth).
  // +1 for GET /:episodeId/production-coverage (§8(o) item 2, episode creation step 8, requireAuth).
  // +3 for GET, PUT /:episodeId/performance-clips and DELETE .../:clipId (the clip home, requireAuth).
  // +1 for POST /:episodeId/setup/resume (audit STATE-01, requireAuth).
  // +1 for POST /:episodeId/regenerate-beat (one script beat, Task #2785, requireAuth).
  'episodeBriefRoutes.js': 25,
  'episodeOrchestrationRoute.js': 2,
  // 8 as before 2026-11-22: its four GETs gained authorize(['ADMIN']) beside
  // requireAuth, and the import names both (one requireAuth token, as it had).
  'episodeScriptWriterRoutes.js': 8,
  'gameShows.js': 7,
  'iconCues.js': 16,
  'cursorPaths.js': 12,
  'musicCues.js': 10,
  // 7 as before 2026-11-22: its four GETs gained authorize(['ADMIN']) beside
  // requireAuth (the comment that says so does not name requireAuth).
  'productionPackage.js': 7,
  'lalaScripts.js': 2,
  'scriptParse.js': 4,
  'timelineData.js': 3,
  'wardrobeApproval.js': 5,
  'phonePlaythroughRoutes.js': 7,
  'phoneAIRoutes.js': 3,
  'phoneMissionRoutes.js': 5,
  'sceneStudioEpisodeRoutes.js': 6,
  'onboarding.js': 6,
  // 19; +2 for GET and PUT /:id/lala-home (D13 travel, Task #2395, requireAuth);
  // +2 for GET and PUT /:id/scene-defaults (L3, §8(hh), requireAuth);
  // +3 for GET, POST and DELETE /:id/logo (the show's logo, requireAuth);
  // +4 for GET, POST, PATCH and DELETE /:id/pulse-cover (The Pulse's cover, Task #2919, requireAuth);
  // +1 for GET /:id/lala-stats (Lala's stats as of a beat, Task #3164, requireAuth);
  // +2 for GET /:id/career-list and PUT /:id/career-list/hidden-brands (Task #3181, requireAuth);
  // +4 for GET/POST /:id/character-places, POST .../unlink and PUT /:id/lead-character (character homes, 2026-10-15, requireAuth).
  // +1 for POST /:id/character-places/fill (Lala's home filled in, 2026-10-16, requireAuth).
  'shows.js': 42,
  // 25 at CP2 close; +1 for PUT /:showId/phone-skin (Task #1964, requireAuth);
  // +1 for GET /:showId/usage (the show's Overlays library, 2026-10-07, requireAuth);
  // +3 for the stats panel: PUT /:showId/stats-panel/:assetId, GET its episode read and PNG (Task #3164, requireAuth).
  // +2 for the stats panel kept (Phase 2, 2026-11-30, requireAuth):
  //   GET  /:showId/stats-panel/episode/:episodeId/state     is the kept panel still right?
  //   POST /:showId/stats-panel/episode/:episodeId/generate  make it and point the episode at it.
  // +1 for GET /:showId/stats-panel/:assetId (issue 3993, 2026-12-02): one
  //   designated master with its real spot array, so a designation that is
  //   not one of the overlay cards can open the existing editor. ADMIN, like
  //   the PUT it pairs with at the same path.
  'uiOverlayRoutes.js': 33,
  // +1 for POST /episodes/:episodeId/todo/use-shopping-list (Task #2883, requireAuth);
  // +1 for GET /episodes/:episodeId/todo/at (the to-do list at a beat, Task #3191, requireAuth);
  // +1 for POST /episodes/:episodeId/todo/use-career-plan (the documents rework, 2026-10-24, requireAuth);
  // -1 when the offer letter replaced the career plan and that route was removed (2026-10-24).
  'todoListRoutes.js': 12,
  'lala-scene-detection.js': 4,
};

describe('Step 3 CP2 — Episodes cluster tier promotion', () => {
  describe('Per-file requireAuth consumer counts', () => {
    Object.entries(REQUIRE_AUTH_COUNTS).forEach(([filename, expected]) => {
      test(`${filename} contains exactly ${expected} requireAuth references`, () => {
        const src = readSrc(filename);
        const matches = src.match(/\brequireAuth\b/g) || [];
        expect(matches.length).toBe(expected);
      });
    });
  });

  describe('authenticateToken eliminated from CP2 zone', () => {
    CP2_FILES.forEach((filename) => {
      test(`${filename} has no active authenticateToken references`, () => {
        const src = readSrc(filename);
        // Strip line-comments, then assert no remaining authenticateToken refs.
        const stripped = src
          .split('\n')
          .filter((line) => !/^\s*\/\//.test(line))
          .join('\n');
        expect(stripped).not.toMatch(/\bauthenticateToken\b/);
      });
    });
  });

  describe('optionalAuth eliminated from CP2 zone', () => {
    CP2_FILES.forEach((filename) => {
      test(`${filename} has no optionalAuth references`, () => {
        const src = readSrc(filename);
        // F-AUTH-3 Tier 3 handlers (degradeOnInfraFailure factory) live in
        // press.js + manuscript-export.js — outside CP2 zone — so we can
        // safely assert zero optionalAuth in every CP2 file.
        expect(src).not.toMatch(/\boptionalAuth\b/);
      });
    });
  });

  describe('Lazy-noop fallback removed (WP1)', () => {
    const WP1_FILES = [
      'scriptParse.js',
      'todoListRoutes.js',
      'onboarding.js',
      'lala-scene-detection.js',
    ];
    WP1_FILES.forEach((filename) => {
      test(`${filename} has no lazy-noop ((req, res, next) => next()) fallback`, () => {
        const src = readSrc(filename);
        expect(src).not.toMatch(/\(\(req,\s*res,\s*next\)\s*=>\s*next\(\)\)/);
        expect(src).not.toMatch(/\(\(q,\s*r,\s*n\)\s*=>\s*n\(\)\)/);
      });

      test(`${filename} uses direct destructuring import for requireAuth`, () => {
        const src = readSrc(filename);
        expect(src).toMatch(
          /const\s*\{[^}]*\brequireAuth\b[^}]*\}\s*=\s*require\(['"]\.\.\/middleware\/auth['"]\)/,
        );
      });

      test(`${filename} no longer contains try/catch require pattern for auth import`, () => {
        const src = readSrc(filename);
        expect(src).not.toMatch(
          /try\s*\{[^}]*require\(['"]\.\.\/middleware\/auth['"]\)[\s\S]{0,200}\}\s*catch/,
        );
      });
    });
  });

  describe('episodes.js commented-out auth and obsolete comment removed (D5)', () => {
    let episodesSrc;
    beforeAll(() => {
      episodesSrc = readSrc('episodes.js');
    });

    test('no `// ✅ COMMENTED OUT FOR TESTING` markers remain', () => {
      expect(episodesSrc).not.toMatch(/COMMENTED OUT FOR TESTING/);
    });

    test('no `// authenticateToken,` commented-out auth remains', () => {
      expect(episodesSrc).not.toMatch(/\/\/\s*authenticateToken\s*,/);
    });

    test('obsolete weakening comment block ("tolerates a missing token") removed', () => {
      expect(episodesSrc).not.toMatch(/tolerates a missing token/);
      expect(episodesSrc).not.toMatch(/every other write path tolerates/);
    });

    test('PUT /:id (UPDATE EPISODE) uses requireAuth', () => {
      expect(episodesSrc).toMatch(
        /router\.put\(\s*['"]\/:id['"],\s*requireAuth,\s*asyncHandler\(episodeController\.updateEpisode\)/,
      );
    });

    test('DELETE /:id uses requireAuth', () => {
      expect(episodesSrc).toMatch(
        /router\.delete\(\s*['"]\/:id['"],\s*requireAuth,\s*asyncHandler\(episodeController\.deleteEpisode\)/,
      );
    });

    test('PUT /:episodeId/scenes/reorder uses requireAuth (line 400 uncommented)', () => {
      expect(episodesSrc).toMatch(
        /router\.put\(\s*['"]\/:episodeId\/scenes\/reorder['"],\s*validateUUIDParam\('episodeId'\),\s*requireAuth,/,
      );
    });

    test('POST /:episodeId/scripts uses requireAuth (line 473 uncommented)', () => {
      expect(episodesSrc).toMatch(
        /router\.post\(\s*['"]\/:episodeId\/scripts['"],\s*validateUUIDParam\('episodeId'\),\s*requireAuth,/,
      );
    });

    test('AI generators preserve requireAuth + aiRateLimiter pattern', () => {
      expect(episodesSrc).toMatch(
        /router\.post\(['"]\/:id\/generate-beats['"],\s*requireAuth,\s*aiRateLimiter,/,
      );
      expect(episodesSrc).toMatch(
        /requireAuth,\s*aiRateLimiter,\s*validateUUIDParam\('episodeId'\),\s*asyncHandler/,
      );
    });
  });

  describe('Tier 2 admin carve-outs (WP3)', () => {
    test('wardrobeApproval.js — all 4 handlers wrapped with requireAuth + authorize([\'ADMIN\']) (D1)', () => {
      const src = readSrc('wardrobeApproval.js');
      expect(src).toMatch(
        /const\s*\{\s*requireAuth,\s*authorize\s*\}\s*=\s*require\(['"]\.\.\/middleware\/auth['"]\)/,
      );
      // Each of the 4 handlers should have requireAuth, authorize(['ADMIN']).
      const adminMatches = src.match(/requireAuth,\s*authorize\(\['ADMIN'\]\),/g) || [];
      expect(adminMatches.length).toBe(4);
    });

    test('uiOverlayRoutes.js — GET /:showId/debug wrapped with admin authorize (D2)', () => {
      const src = readSrc('uiOverlayRoutes.js');
      expect(src).toMatch(
        /router\.get\(\s*['"]\/:showId\/debug['"],\s*requireAuth,\s*authorize\(\['ADMIN'\]\),/,
      );
    });
  });

  describe('Script reads are an ADMIN\'s (Evoni, 2026-11-22; F-AUTH-1 Amendment 2)', () => {
    const ADMIN = String.raw`requireAuth,\s*authorize\(\['ADMIN'\]\),`;
    test('episodes.js — the four script reads carry requireAuth + authorize([\'ADMIN\']), after their validators', () => {
      const src = readSrc('episodes.js');
      expect(src).toMatch(new RegExp(String.raw`router\.get\('\/:id\/script-versions',\s*validateUUIDParam\('id'\),\s*${ADMIN}`));
      expect(src).toMatch(new RegExp(String.raw`router\.get\('\/:id\/script-versions\/:versionId',\s*validateUUIDParam\('id'\),\s*validateUUIDParam\('versionId'\),\s*${ADMIN}`));
      expect(src).toMatch(new RegExp(String.raw`router\.get\(\s*'\/:episodeId\/scripts',\s*validateUUIDParam\('episodeId'\),\s*${ADMIN}\s*asyncHandler\(scriptsController\.getScriptsByEpisode\)`));
      expect(src).toMatch(new RegExp(String.raw`router\.get\(\s*'\/:episodeId\/scripts\/:scriptType\/versions',\s*validateUUIDParam\('episodeId'\),\s*${ADMIN}\s*asyncHandler\(scriptsController\.getScriptVersions\)`));
    });

    // Evoni, 2026-11-22; F-AUTH-1 Amendment 3 (the script library's writes).
    test('episodes.js — POST /:episodeId/scripts carries requireAuth + authorize([\'ADMIN\']), after its validator', () => {
      const src = readSrc('episodes.js');
      expect(src).toMatch(new RegExp(String.raw`router\.post\(\s*'\/:episodeId\/scripts',\s*validateUUIDParam\('episodeId'\),\s*${ADMIN}\s*asyncHandler\(scriptsController\.createScript\)`));
    });

    // The POST and the DELETE became an ADMIN's with the reads (Evoni, 2026-11-22;
    // F-AUTH-1_DestructiveOps_ParseScript_AdminOnly_Amendment_2026-11-22.md).
    test('productionPackage.js — all six routes (four GETs, the POST and the DELETE) carry both', () => {
      const src = readSrc('productionPackage.js');
      const routes = src.match(/router\.(get|post|delete)\(\s*'[^']+',\s*[^\n]*\n\s*productionPackageController\.\w+/g) || [];
      expect(routes).toHaveLength(6);
      const admin = routes.filter((r) => /authorize\(\['ADMIN'\]\)/.test(r));
      expect(admin).toHaveLength(6);
      expect(routes.map((r) => r.match(/^router\.(\w+)\(/)[1]).sort()).toEqual(['delete', 'get', 'get', 'get', 'get', 'post']);
      for (const r of routes) expect(r).toMatch(/\brequireAuth\b/);
    });

    test('scriptParse.js — parse-script and apply-scene-plan carry both; POST /parse carries requireAuth alone', () => {
      const src = readSrc('scriptParse.js');
      expect(src).toMatch(new RegExp(String.raw`router\.post\('\/:id\/parse-script',\s*${ADMIN}\s*async`));
      expect(src).toMatch(new RegExp(String.raw`router\.post\('\/:id\/apply-scene-plan',\s*${ADMIN}\s*async`));
      expect(src).toMatch(/router\.post\('\/parse',\s*requireAuth,\s*async/);
      expect(src.match(/authorize\(\['ADMIN'\]\)/g)).toHaveLength(2);
    });
  });

  describe('Tier 1 + aiRateLimiter (D3)', () => {
    test('episodeOrchestrationRoute.js — POST /generate-episode-orchestration uses requireAuth + aiRateLimiter', () => {
      const src = readSrc('episodeOrchestrationRoute.js');
      expect(src).toMatch(
        /const\s*\{\s*requireAuth\s*\}\s*=\s*require\(['"]\.\.\/middleware\/auth['"]\)/,
      );
      expect(src).toMatch(
        /const\s*\{\s*aiRateLimiter\s*\}\s*=\s*require\(['"]\.\.\/middleware\/aiRateLimiter['"]\)/,
      );
      expect(src).toMatch(
        /router\.post\(['"]\/generate-episode-orchestration['"],\s*requireAuth,\s*aiRateLimiter,/,
      );
    });
  });

  describe('CP2 aggregate consumer counts', () => {
    // 250 at CP2 close; +1 for episodes.js GET /:id/events (Task #1906);
    // +1 for uiOverlayRoutes.js PUT /:showId/phone-skin (Task #1964);
    // +1 for episodeBriefRoutes.js POST /:episodeId/feed-moments/retry (Task #2220);
    // +3 for episodes.js title approval + title card routes (Task #2386);
    // +3 for episodes.js task list approval + task-list overlay routes (Task #2395);
    // +2 for shows.js GET and PUT /:id/lala-home (D13 travel, Task #2395);
    // +3 for episodes.js title overlay routes (P11 amendment, Task #2395);
    // +1 for episodes.js GET /:id/overlays (P15);
    // +2 for episodes.js GET and PUT /:episodeId/locations (L6, §8(hh));
    // +2 for shows.js GET and PUT /:id/scene-defaults (L3, §8(hh));
    // +3 for episodeBriefRoutes.js dressed-angle brief, generate, upload (L10, §8(hh));
    // +2 for episodes.js removed-sets and move-removed-sets (D2, §8(hh));
    // +1 for episodeBriefRoutes.js GET dressed-angles (S8, §8(dd));
    // +1 for episodeBriefRoutes.js GET production-coverage (§8(o) item 2,
    // episode creation step 8);
    // +3 for episodeBriefRoutes.js performance-clips GET, PUT and DELETE
    // (the clip home agreed with step 8);
    // +1 for uiOverlayRoutes.js GET /:showId/usage (the show's Overlays library);
    // -3 for episodes.js task-list overlay routes, retired (Evoni, 2026-10-07);
    // +1 for episodes.js PUT /:id/script-locks (locked script beats, 2026-10-08);
    // +3 for shows.js GET, POST and DELETE /:id/logo (the show's logo);
    // +1 for episodes.js GET /:id/style-sheet/export/:size (Task #2877);
    // +4 for episodes.js /:id/style-sheet/distribution GET, POST, PATCH, DELETE (Task #2878).
    // +1 for todoListRoutes.js POST use-shopping-list (Task #2883).
    // +4 for shows.js GET, POST, PATCH and DELETE /:id/pulse-cover (Task #2919).
    // +2 for episodes.js POST and DELETE /:id/style-sheet/distribution/site (Task #3021).
    // +1 for shows.js GET /:id/lala-stats and +3 for uiOverlayRoutes.js stats panel routes (Task #3164).
    // +2 for shows.js GET and PUT /:id/career-list (Task #3181).
    // +1 for todoListRoutes.js GET /todo/at (Task #3191).
    // +2 for episodes.js GET /:id/script-versions and /:id/script-versions/:versionId (Script tab audit, 2026-10-15).
    // +4 for shows.js character homes: GET/POST /:id/character-places, POST .../unlink, PUT /:id/lead-character (2026-10-15).
    // -1 for episodes.js POST /:id/thumbnail, retired (one thumbnail editor, 2026-10-20).
    // +2 for shows.js GET and PUT /:id/style-designs (Template Studio › Style sheets, 2026-10-22).
    // +1 for episodeBriefRoutes.js PUT /:episodeId/cover-marks (Script tab audit 6, 2026-10-24).
    // +1 for todoListRoutes.js POST use-career-plan (the documents rework, 2026-10-24).
    // -1 for it again: the offer letter replaced the career plan (2026-10-24).
    // +2 for shows.js GET and PUT /:id/reading-pace (her learned reading pace, 2026-10-28).
    // +2 for uiOverlayRoutes.js stats-panel state and generate (Phase 2, 2026-11-30).
    // +1 for uiOverlayRoutes.js GET /:showId/stats-panel/:assetId (issue 3993, 2026-12-02).
    test('CP2 zone contains 336 total requireAuth references across 22 files (GET /test-create removed, SEC-6)', () => {
      const total = CP2_FILES.reduce((sum, filename) => {
        const src = readSrc(filename);
        const matches = src.match(/\brequireAuth\b/g) || [];
        return sum + matches.length;
      }, 0);
    // +1 for episodeBriefRoutes.js POST /:episodeId/setup/resume (audit STATE-01).
    // +1 for phonePlaythroughRoutes.js PUT /screen (Lala's Phone resume, 2026-10-07).
    // +2 for episodes.js PUT /:id/title-overlay/words and DELETE /:id/title-overlay (2026-10-07).
    // +1 for episodeBriefRoutes.js POST /:episodeId/regenerate-beat (Task #2785).
    // +2 for episodes.js POST /:id/title-overlay/upload and DELETE /:id/title-card (2026-10-09).
    // +5 for episodes.js Lookbook GET, PUT, POST images, PATCH and DELETE image (Task #2812).
    // +1 for episodes.js PUT /:id/lookbook/venue (Task #2813).
    // +3 for episodes.js style sheet GET, approve and reopen (Task #2814).
    // +1 for episodes.js POST /:id/lookbook/images/from-pose (Choose from Files, 2026-10-22).
    // +2 for episodes.js GET style-sheet/design/:design/:size and designs-zip/:size (2026-10-22).
    // +1 for episodeBriefRoutes.js PUT /:episodeId/self-talk (her self-talk at Beat 13, 2026-10-25).
      expect(total).toBe(336);
    });

    test('F-AUTH-3 Tier 3 consumer count (2 in src/routes/, press.js only)', () => {
      // CP2 introduces no Tier 3 handlers. manuscript-export.js left Tier 3
      // on 2026-10-15 (Evoni: the memoir downloads need sign-in), so
      // press.js is the only Tier 3 consumer.
      const pressSrc = readSrc('press.js');
      const manuscriptSrc = readSrc('manuscript-export.js');
      const pattern = /degradeOnInfraFailure:\s*true/g;
      const pressCount = (pressSrc.match(pattern) || []).length;
      const manuscriptCount = (manuscriptSrc.match(pattern) || []).length;
      expect(pressCount).toBe(2);
      expect(manuscriptCount).toBe(0);
      expect(pressCount + manuscriptCount).toBe(2);
    });
  });
});
