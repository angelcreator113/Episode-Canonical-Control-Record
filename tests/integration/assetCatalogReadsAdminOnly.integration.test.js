/**
 * The eight asset catalog reads are an administrator's (Evoni, 2026-12-19)
 *
 * CP12 §5.21's 12th instance classified these eight GETs as Tier 4 -- open,
 * consuming no req.user -- so anyone at all could list the whole asset
 * catalogue and read the stored storage addresses out of it, then take an id
 * from that listing. Each read now carries requireAuth and then
 * authorize(['ADMIN']), ahead of its own validation and before anything is
 * read. This is temporary: it stands until scoped creator and collaborator
 * permissions exist.
 *
 * Against real PostgreSQL, through the app's own routes, with the real
 * middleware, the real service and the real model. Only the presigner is
 * stood in for, and only so that a refusal can be shown to have signed
 * nothing: a presigned link delegates limited, time-bounded access under the
 * signing principal's permissions, so a test must never mint one.
 *
 * Every admin case names an EXACT status and the row that must come back
 * through it. A status under 500 proves nothing here: each of these routes
 * answers 200 with an empty list for an empty catalogue, which is also what a
 * silently broken read looks like.
 *
 * Skips itself unless DATABASE_URL names the local test database, so it never
 * reaches a real instance.
 */
jest.unmock('uuid');

const mockPresign = jest.fn(async () => 'presigned-link-withheld');
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  S3RequestPresigner: jest.requireActual('@aws-sdk/s3-request-presigner').S3RequestPresigner,
  getSignedUrl: (...args) => mockPresign(...args),
}));

const request = require('supertest');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const { DOCUMENT_PRESENTATION } = require('../../src/utils/documentPresentationAssets');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });

(shouldSkip ? describe.skip : describe)('the asset catalog reads are an administrator\'s', () => {
  const show = uuid();
  const ordinary = uuid();
  const pendingAsset = uuid();
  const presentation = uuid();
  const label = uuid();
  // asset_labels is declared by src/models/AssetLabel.js but created by NO
  // migration, so on a migrations-built database this insert cannot succeed.
  // The suite records that rather than hiding it (see "the labels read" below).
  const labelFixture = { created: false, why: null };
  const tokens = {};
  const as = (who, req) => (who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req);

  const TAG = show.slice(0, 8);
  const ORDINARY_NAME = `AdminOnly ordinary ${TAG}`;
  const PENDING_NAME = `AdminOnly pending ${TAG}`;
  const PRESENTATION_NAME = `AdminOnly presentation ${TAG}`;
  const LABEL_NAME = `AdminOnly label ${TAG}`;
  const ROLE = 'CHAR.HOST.LALA';
  const FOLDER = 'LALA';
  const RAW_KEY = `raw/${ordinary}.png`;
  const PROCESSED_KEY = `processed/${ordinary}.png`;
  const RAW_URL = `https://x.s3.amazonaws.com/${RAW_KEY}`;

  /** Nothing a refusal returns may name the catalogue or its stored files. */
  const SECRETS = () => [ordinary, pendingAsset, presentation, label, ORDINARY_NAME, PENDING_NAME, PRESENTATION_NAME, LABEL_NAME, RAW_KEY, PROCESSED_KEY];
  const tellsNothing = (res) => {
    const body = JSON.stringify(res.body) + String(res.text || '');
    for (const secret of SECRETS()) expect(body).not.toContain(secret);
  };
  const ids = (res) => (res.body.data || res.body.assets || []).map((a) => a.id);

  // The eight reads CP12 §5.21 called Tier 4, each with valid parameters.
  // [name, send() -> request]
  const READS = [
    ['GET /assets', () => request(app).get('/api/v1/assets').query({ show_id: show, limit: 500 })],
    ['GET /assets/eligible', () => request(app).get('/api/v1/assets/eligible').query({ role: ROLE, showId: show })],
    ['GET /assets/by-folder', () => request(app).get('/api/v1/assets/by-folder').query({ folders: FOLDER, showId: show })],
    ['GET /assets/approved/:type', () => request(app).get('/api/v1/assets/approved/PROMO_LALA')],
    ['GET /assets/pending', () => request(app).get('/api/v1/assets/pending')],
    ['GET /assets/labels', () => request(app).get('/api/v1/assets/labels')],
    ['GET /assets/:id', () => request(app).get(`/api/v1/assets/${ordinary}`)],
    ['GET /assets/:id/usage', () => request(app).get(`/api/v1/assets/${ordinary}/usage`)],
  ];

  beforeAll(async () => {
    // Production tokens carry the groups in cognito:groups; the token service
    // writes the plain `groups` claim. requireAuth reads either, so both
    // spellings of an admin are exercised.
    const plain = (id, groups, role) => TokenService.generateTokenPair({ id, email: `${id}@adminonly.dev`, name: id, groups, role }).accessToken;
    const cognito = (id, groups, extra = {}) => jwt.sign(
      { jti: crypto.randomBytes(16).toString('hex'), sub: id, email: `${id}@adminonly.dev`, name: id, 'cognito:groups': groups, type: 'access', ...extra },
      process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });

    tokens.adminPlainClaim = plain('adminonly-admin', ['USER', 'ADMIN'], 'ADMIN');
    tokens.adminCognitoClaim = cognito('adminonly-cognito-admin', ['ADMIN']);
    tokens.noGroups = cognito('adminonly-nogroups', []);
    tokens.viewer = cognito('adminonly-viewer', ['viewer']);
    tokens.editor = plain('adminonly-editor', ['USER', 'EDITOR'], 'USER');
    tokens.expired = jwt.sign(
      { sub: 'adminonly-expired', email: 'adminonly-expired@adminonly.dev', 'cognito:groups': ['ADMIN'], type: 'access' },
      process.env.JWT_SECRET, { expiresIn: '-1h', algorithm: 'HS256' });
    tokens.badSignature = jwt.sign(
      { sub: 'adminonly-forged', email: 'adminonly-forged@adminonly.dev', 'cognito:groups': ['ADMIN'], type: 'access' },
      'not-the-secret-this-app-uses-but-long-enough-all-the-same', { expiresIn: '1h', algorithm: 'HS256' });

    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())',
      { show, name: `AdminOnly ${TAG}`, slug: `adminonly-${TAG}` });
    const insert = (id, type, name, role, key, status) => run(
      `INSERT INTO assets (id, name, asset_type, asset_role, asset_group, asset_scope, category, show_id, approval_status, s3_url_raw, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, :name, :type, :role, :folder, 'SHOW', 'overlay', :show, :status, :raw, :processed, '{}'::jsonb, NOW(), NOW())`,
      { id, name, type, role, folder: FOLDER, show, status, raw: `https://x.s3.amazonaws.com/${key}`, processed: `https://x.s3.amazonaws.com/${key}` });
    // APPROVED in the spelling every one of these reads filters on.
    await insert(ordinary, 'PROMO_LALA', ORDINARY_NAME, ROLE, RAW_KEY, 'APPROVED');
    await insert(pendingAsset, 'PROMO_LALA', PENDING_NAME, ROLE, `raw/${pendingAsset}.png`, 'PENDING');
    await insert(presentation, DOCUMENT_PRESENTATION, PRESENTATION_NAME, 'DOCUMENT.PRESENTATION.OFFER_LETTER', PROCESSED_KEY, 'APPROVED');
    await run('INSERT INTO asset_labels (id, name, created_at, updated_at) VALUES (:id, :name, NOW(), NOW())', { id: label, name: LABEL_NAME })
      .then(() => { labelFixture.created = true; })
      .catch((err) => { labelFixture.why = err.message; console.error('label fixture could not be created:', err.message); });
  });

  afterAll(async () => {
    await run('DELETE FROM assets WHERE show_id = :show', { show }).catch((err) => console.error('cleanup assets:', err.message));
    await run('DELETE FROM shows WHERE id = :show', { show }).catch((err) => console.error('cleanup shows:', err.message));
    if (labelFixture.created) await run('DELETE FROM asset_labels WHERE id = :id', { id: label }).catch((err) => console.error('cleanup labels:', err.message));
  });

  beforeEach(() => { mockPresign.mockClear(); });

  // ── the fixtures are really there ───────────────────────────────────────

  describe('the fixtures', () => {
    it('are in the database, in the shape these reads filter on', async () => {
      const [rows] = await run(
        'SELECT id, approval_status, asset_type, asset_role, asset_group FROM assets WHERE show_id = :show ORDER BY name', { show });
      expect(rows.map((r) => [r.id, r.approval_status])).toEqual(
        expect.arrayContaining([[ordinary, 'APPROVED'], [pendingAsset, 'PENDING'], [presentation, 'APPROVED']]));
      expect(rows.find((r) => r.id === ordinary)).toMatchObject({ asset_type: 'PROMO_LALA', asset_role: ROLE, asset_group: FOLDER });
    });
  });

  // ── refusals ────────────────────────────────────────────────────────────

  describe('nobody signed in', () => {
    it.each(READS)('%s: 401 AUTH_REQUIRED, and the answer names no asset', async (_name, send) => {
      const res = await send();
      expect([res.status, res.body.code]).toEqual([401, 'AUTH_REQUIRED']);
      tellsNothing(res);
      expect(mockPresign).not.toHaveBeenCalled();
    });

    it('an id that is not a UUID is refused by the sign-in check, not by the address check', async () => {
      const res = await request(app).get('/api/v1/assets/not-a-uuid');
      expect([res.status, res.body.code]).toEqual([401, 'AUTH_REQUIRED']);
      expect(res.body.details).toBeUndefined();
    });
  });

  describe('a credential that cannot be used', () => {
    const BAD = [
      ['a header with no scheme', 'abcdef', 'AUTH_INVALID_FORMAT'],
      ['the wrong scheme', 'Token abcdef', 'AUTH_INVALID_FORMAT'],
      ['bearer with nothing after it', 'Bearer', 'AUTH_INVALID_FORMAT'],
    ];
    it.each(BAD)('GET /assets with %s: 401 %s', async (_label, header, code) => {
      const res = await request(app).get('/api/v1/assets').set('Authorization', header);
      expect([res.status, res.body.code]).toEqual([401, code]);
    });

    it.each(READS)('%s with a forged signature: 401 AUTH_INVALID_TOKEN', async (_name, send) => {
      const res = await as('badSignature', send());
      expect([res.status, res.body.code]).toEqual([401, 'AUTH_INVALID_TOKEN']);
      tellsNothing(res);
      expect(mockPresign).not.toHaveBeenCalled();
    });

    it.each(READS)('%s with an expired token: 401 AUTH_INVALID_TOKEN', async (_name, send) => {
      const res = await as('expired', send());
      expect([res.status, res.body.code]).toEqual([401, 'AUTH_INVALID_TOKEN']);
      tellsNothing(res);
      expect(mockPresign).not.toHaveBeenCalled();
    });
  });

  describe('signed in, but not an administrator', () => {
    const CASES = [];
    for (const [name, send] of READS) for (const who of ['noGroups', 'viewer', 'editor']) CASES.push([`${name} as ${who}`, send, who]);

    it.each(CASES)('%s: 403 AUTH_GROUP_REQUIRED, and the answer names no asset', async (_label, send, who) => {
      const res = await as(who, send());
      expect([res.status, res.body.code]).toEqual([403, 'AUTH_GROUP_REQUIRED']);
      tellsNothing(res);
      expect(mockPresign).not.toHaveBeenCalled();
    });

    it('the whole catalogue is unreachable: a refused list is not an empty list', async () => {
      const res = await as('editor', request(app).get('/api/v1/assets'));
      expect(res.status).toBe(403);
      expect(res.body.data).toBeUndefined();
      expect(res.body.assets).toBeUndefined();
    });
  });

  // ── an administrator is served: exact status, real content ───────────────

  describe('an administrator is served every read, in either claim format', () => {
    // [name, send() -> request, expected status, check(body)]
    const SERVED = [
      ['GET /assets', READS[0][1], 200, (b) => {
        expect(b.status).toBe('SUCCESS');
        expect(b.data.map((a) => a.id)).toContain(ordinary);
        expect(b.count).toBe(b.data.length);
        expect(b.data.find((a) => a.id === ordinary)).toMatchObject({ name: ORDINARY_NAME, asset_type: 'PROMO_LALA', s3_url_raw: RAW_URL });
      }],
      ['GET /assets/eligible', READS[1][1], 200, (b) => {
        expect(b.status).toBe('SUCCESS');
        expect(b.data.map((a) => a.id)).toContain(ordinary);
        expect(b.filters).toEqual({ role: ROLE, showId: show, approvalStatus: 'APPROVED' });
      }],
      ['GET /assets/by-folder', READS[2][1], 200, (b) => {
        expect(b.status).toBe('SUCCESS');
        expect(b.data.map((a) => a.id)).toContain(ordinary);
        expect(b.filters).toEqual({ folders: [FOLDER], showId: show, approvalStatus: 'APPROVED' });
      }],
      ['GET /assets/approved/:type', READS[3][1], 200, (b) => {
        expect(b.status).toBe('SUCCESS');
        const mine = b.data.find((a) => a.id === ordinary);
        // This one goes through _formatAssetForFrontend: its aliases must be there.
        expect(mine).toMatchObject({ name: ORDINARY_NAME, asset_type: 'PROMO_LALA', type: 'PROMO_LALA', approval_status: 'APPROVED' });
        expect(mine.s3_url_raw).toBe(RAW_URL);
      }],
      ['GET /assets/pending', READS[4][1], 200, (b) => {
        expect(b.status).toBe('SUCCESS');
        expect(b.data.map((a) => a.id)).toContain(pendingAsset);
        expect(b.data.map((a) => a.id)).not.toContain(ordinary);
        expect(b.data.find((a) => a.id === pendingAsset)).toMatchObject({ name: PENDING_NAME });
      }],
      ['GET /assets/:id', READS[6][1], 200, (b) => {
        expect(b.status).toBe('SUCCESS');
        expect(b.data).toMatchObject({ id: ordinary, name: ORDINARY_NAME, asset_type: 'PROMO_LALA', approval_status: 'APPROVED' });
        expect(b.data.s3_url).toBe(RAW_URL);
      }],
    ];

    const CASES = [];
    for (const [name, send, status, check] of SERVED) {
      for (const who of ['adminPlainClaim', 'adminCognitoClaim']) CASES.push([`${name} as ${who}`, send, status, check, who]);
    }

    it.each(CASES)('%s', async (_label, send, status, check, who) => {
      const res = await as(who, send());
      // An unexpected 500 is never a pass, and neither is any other status.
      expect([res.status, res.body.error || null]).toEqual([status, null]);
      check(res.body);
    });

    // ── GET /assets/:id/usage -- blocked by issue 3891 ────────────────────
    //
    // This read answers 500 for EVERY id against a migrations-built database:
    // src/models/EpisodeAsset.js declares usage_type, scene_number,
    // display_order and metadata, while the only migration that builds the
    // table -- src/migrations/20260217000001-fix-wardrobe-schema-gaps.js,
    // lines 89-103 -- creates folder, sort_order, tags, added_at and added_by
    // instead. EpisodeAsset.findAll in AssetService.getAssetUsage names no
    // `attributes`, so PostgreSQL stops at the first missing one:
    //   column EpisodeAsset.usage_type does not exist   (SQLSTATE 42703)
    //
    // That is pre-existing and below this phase's change -- it reproduces
    // identically on the unchanged base with the same ADMIN fixtures -- and it
    // is NOT fixed here (Evoni, 2026-12-19). The assertion is the real one and
    // is NOT weakened: it.failing records that it does not hold today and will
    // itself fail the moment issue 3891 is fixed, which is when this marker
    // must come off. The same expectation is proved green, offline, against
    // controlled fixtures in tests/unit/routes/assetCatalogReadsAdminOnly.test.js.
    it.failing.each([['adminPlainClaim'], ['adminCognitoClaim']])(
      'GET /assets/:id/usage as %s: 200 with the usages (BLOCKED by issue 3891)', async (who) => {
        const res = await as(who, request(app).get(`/api/v1/assets/${ordinary}/usage`));
        expect([res.status, res.body.error || null]).toEqual([200, null]);
        expect(res.body).toEqual({ status: 'SUCCESS', data: [], count: 0 });
      });

    // ── GET /assets/labels -- blocked by a missing table ──────────────────
    //
    // Found by this verification, 2026-12-19. src/models/AssetLabel.js declares
    // the table asset_labels, and AssetService reads and writes it from five
    // places, but NO migration in src/migrations/ creates it: a grep for
    // "asset_labels" across the whole migration tree returns nothing, and the
    // built database holds no such table. So this read answers
    //   relation "asset_labels" does not exist   (SQLSTATE 42P01)
    // for every caller, admin or not, and did so before this phase's change as
    // well -- AssetService.getAllLabels is untouched by it. NOT fixed here
    // (application code is out of scope this phase). Same treatment as issue
    // 3891: the assertion below is the real one and is not weakened; it.failing
    // records that it does not hold today and will fail once the table exists,
    // which is when this marker must come off. The expectation is proved green,
    // offline, in tests/unit/routes/assetCatalogReadsAdminOnly.test.js.
    it.failing.each([['adminPlainClaim'], ['adminCognitoClaim']])(
      'GET /assets/labels as %s: 200 with the labels (BLOCKED: asset_labels is in no migration)', async (who) => {
        const res = await as(who, request(app).get('/api/v1/assets/labels'));
        expect([res.status, res.body.error || null]).toEqual([200, null]);
        expect(res.body.status).toBe('SUCCESS');
        expect(res.body.count).toBe(res.body.data.length);
      });

    it('the labels read fails because the table is absent, not because the guard refused', async () => {
      expect(labelFixture.created).toBe(false);
      expect(labelFixture.why).toMatch(/asset_labels/);
      for (const who of [null, 'viewer', 'editor']) {
        const res = await as(who, request(app).get('/api/v1/assets/labels'));
        expect([401, 403]).toContain(res.status);
      }
      const admin = await as('adminCognitoClaim', request(app).get('/api/v1/assets/labels'));
      expect([401, 403]).not.toContain(admin.status);
      // 500 is never counted as access: it is named here as the defect it is.
      expect(admin.status).toBe(500);
      expect(admin.body.error).toBe('Failed to get labels');
      expect(admin.body.message).toMatch(/relation "asset_labels" does not exist/);
    });

    it('the usage read is refused to everyone but an admin all the same, and its failure is a fault and not a refusal', async () => {
      // Whatever issue 3891 does to the handler, the guard still decides who reaches it.
      for (const who of [null, 'viewer', 'editor']) {
        const res = await as(who, request(app).get(`/api/v1/assets/${ordinary}/usage`));
        expect([401, 403]).toContain(res.status);
      }
      const admin = await as('adminCognitoClaim', request(app).get(`/api/v1/assets/${ordinary}/usage`));
      expect([401, 403]).not.toContain(admin.status);
      // 500 is never counted as access: it is named here as the defect it is.
      expect(admin.status).toBe(500);
      expect(admin.body.error).toBe('Failed to get asset usage');
      expect(admin.body.message).toMatch(/usage_type/);
    });
  });

  // ── the document presentation rule, behind the guard ─────────────────────

  describe('document presentations, behind the guard', () => {
    it('the ordinary list leaves one out, for an admin as for anyone before', async () => {
      const res = await as('adminCognitoClaim', request(app).get('/api/v1/assets')).query({ show_id: show, limit: 500 });
      expect(res.status).toBe(200);
      expect(ids(res)).toContain(ordinary);
      expect(ids(res)).not.toContain(presentation);
    });

    it('asked for by its type, an admin is given them, with the row', async () => {
      for (const type of [DOCUMENT_PRESENTATION, 'document_presentation']) {
        const res = await as('adminCognitoClaim', request(app).get('/api/v1/assets')).query({ show_id: show, asset_type: type });
        expect(res.status).toBe(200);
        expect(ids(res)).toEqual([presentation]);
        expect(res.body.data[0]).toMatchObject({ name: PRESENTATION_NAME, asset_type: DOCUMENT_PRESENTATION });
      }
    });

    it('asked for by its type, anyone else is refused by the guard, ahead of the rule', async () => {
      const open = await request(app).get('/api/v1/assets').query({ show_id: show, asset_type: DOCUMENT_PRESENTATION });
      expect([open.status, open.body.code]).toEqual([401, 'AUTH_REQUIRED']);
      for (const who of ['viewer', 'editor']) {
        const res = await as(who, request(app).get('/api/v1/assets')).query({ show_id: show, asset_type: DOCUMENT_PRESENTATION });
        expect([res.status, res.body.code]).toEqual([403, 'AUTH_GROUP_REQUIRED']);
        expect(JSON.stringify(res.body)).not.toContain(presentation);
      }
    });

    it('an admin still reads one by its id: 200, with the presentation itself', async () => {
      const res = await as('adminCognitoClaim', request(app).get(`/api/v1/assets/${presentation}`));
      expect([res.status, res.body.error || null]).toEqual([200, null]);
      expect(res.body.data).toMatchObject({ id: presentation, asset_type: DOCUMENT_PRESENTATION, name: PRESENTATION_NAME });
    });

    it('an admin reaches the route\'s own usage read for one, not the hidden answer', async () => {
      // The hidden answer is 200 {SUCCESS, [], 0}. Past the rule, this reaches
      // the handler, which issue 3891 makes fail -- the same way it fails for
      // an ordinary asset. Being the SAME as an ordinary asset is the point.
      const hidden = await as('adminCognitoClaim', request(app).get(`/api/v1/assets/${presentation}/usage`));
      const ordinaryUsage = await as('adminCognitoClaim', request(app).get(`/api/v1/assets/${ordinary}/usage`));
      expect(hidden.status).toBe(ordinaryUsage.status);
      expect(hidden.body).toEqual(ordinaryUsage.body);
      expect(hidden.body).not.toEqual({ status: 'SUCCESS', data: [], count: 0 });
    });

    it('nobody else reaches the rule at all: the two ids are answered the same, by the guard', async () => {
      for (const who of [null, 'viewer', 'editor']) {
        for (const path of [(id) => `/api/v1/assets/${id}`, (id) => `/api/v1/assets/${id}/usage`]) {
          const hidden = await as(who, request(app).get(path(presentation)));
          const missing = await as(who, request(app).get(path(uuid())));
          expect(hidden.status).toBe(missing.status);
          expect([401, 403]).toContain(hidden.status);
          expect(JSON.stringify(hidden.body)).not.toContain(PRESENTATION_NAME);
        }
      }
    });
  });

  // ── the signed download link is untouched by this change ────────────────

  describe('the signed download link (2026-12-18, unchanged here)', () => {
    it('is still refused to everyone but an admin, and signs nothing when refused', async () => {
      for (const who of [null, 'viewer', 'editor']) {
        const res = await as(who, request(app).get(`/api/v1/assets/${ordinary}/download/raw`));
        expect([401, 403]).toContain(res.status);
        expect(mockPresign).not.toHaveBeenCalled();
      }
    });
  });
});
