/**
 * A document presentation is kept by its document (V2-2a-1, Evoni
 * 2026-11-20): the generic asset API cannot edit, delete, relabel, approve,
 * reject, process or label one, cannot make an asset one, and leaves them
 * out of its lists unless one is asked for by its type. Against real
 * Postgres, through the app's routes. Ordinary assets are handled as before.
 * (The other routes that could reach one are in
 * documentPresentationProtections.integration.test.js: the app allows 60
 * writes a minute from one address, and each file is its own app.)
 *
 * AMENDED 2026-12-19 (Evoni, ADMIN-only across the asset catalog reads).
 * The catalog reads this file exercised anonymously -- the list, the list by
 * show, the pending list, one asset by its id and its usage -- now carry
 * requireAuth and authorize(['ADMIN']), so an anonymous read is 401 and a
 * non-admin's is 403 before any of them runs. Those reads are made here as an
 * admin now; the hiding rule's own answers are unchanged, and are still
 * asserted for an admin. For a non-admin the rule no longer decides the
 * answer -- the guard does, ahead of it -- so the equivalence rows below hold
 * through the guard, and the rule itself is covered directly at the
 * middleware in tests/unit/routes/documentPresentationMutationInventory.js.
 * The 2026-12-18 presigner block below is UNCHANGED.
 */
jest.unmock('uuid');

// The ONE external boundary this file stands in for: the presigner. Nothing
// else is mocked -- the middleware, the route, AssetService, the Sequelize
// model and PostgreSQL are all real. A presigned link delegates limited,
// time-bounded access under the signing principal's permissions, so a test
// must never mint one; this records the exact arguments instead and returns a
// sentinel that is not a URL anyone could follow.
const mockPresignedLink = 'presigned-link-withheld';
const mockPresign = jest.fn(async () => mockPresignedLink);
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  S3RequestPresigner: jest.requireActual('@aws-sdk/s3-request-presigner').S3RequestPresigner,
  getSignedUrl: (...args) => mockPresign(...args),
}));

const request = require('supertest');
const crypto = require('crypto');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const { DOCUMENT_PRESENTATION, MANAGED_CODE, MANAGED_MESSAGE } = require('../../src/utils/documentPresentationAssets');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const q = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });

(shouldSkip ? describe.skip : describe)('the asset API and a document presentation', () => {
  const show = uuid();
  const presentation = uuid();
  const ordinary = uuid();
  const ordinary2 = uuid();
  const tokens = {};
  const as = (who, req) => req.set('Authorization', `Bearer ${tokens[who]}`);
  const MANAGED = { success: false, error: MANAGED_MESSAGE, code: MANAGED_CODE };
  const SPELLINGS = {
    'upper case': (id) => id.toUpperCase(),
    'no hyphens': (id) => id.replace(/-/g, ''),
    'in braces': (id) => `{${id}}`,
    'groups of four': (id) => id.replace(/-/g, '').match(/.{4}/g).join('-'),
  };
  const NAME = `Guards presentation ${show.slice(0, 8)}`;
  // Every column but the clock a harmless read might not touch.
  const rowOf = async (id) => (await q('SELECT * FROM assets WHERE id = :id', { id }))[0];
  const insertAsset = (id, type, name, extra = {}) => run(
    `INSERT INTO assets (id, name, asset_type, asset_role, asset_group, asset_scope, category, show_id, approval_status, s3_url_raw, s3_url_processed, metadata, created_at, updated_at)
     VALUES (:id, :name, :type, :role, 'EPISODE', 'SHOW', 'overlay', :show, :status, :url, :url, CAST(:metadata AS jsonb), NOW(), NOW())`,
    { id, name, type, show, role: extra.role || 'CHAR.HOST.LALA', status: extra.status || 'approved', url: `https://x.s3.amazonaws.com/${id}.png`, metadata: JSON.stringify(extra.metadata || {}) });

  beforeAll(async () => {
    const token = (id, groups, role) => TokenService.generateTokenPair({ id, email: `${id}@guards.dev`, name: id, groups, role }).accessToken;
    tokens.admin = token('test-admin-presentation', ['USER', 'ADMIN'], 'ADMIN');
    tokens.editor = token('test-editor-presentation', ['USER', 'EDITOR'], 'USER');
    // The open routes read a caller's groups from the claim a production
    // token carries them in (cognito:groups); the test token service writes
    // `groups` only, which those routes do not read. These two are signed
    // the same way with the claim as production sends it.
    const cognito = (id, groups) => require('jsonwebtoken').sign(
      { jti: crypto.randomBytes(16).toString('hex'), sub: id, email: `${id}@guards.dev`, name: id, 'cognito:groups': groups, groups, type: 'access' },
      process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
    tokens.cognitoAdmin = cognito('test-cognito-admin', ['ADMIN']);
    tokens.cognitoEditor = cognito('test-cognito-editor', ['EDITOR']);
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())', { show, name: `Guards ${show.slice(0, 8)}`, slug: `guards-${show.slice(0, 8)}` });
    await insertAsset(presentation, DOCUMENT_PRESENTATION, NAME, { role: 'DOCUMENT.PRESENTATION.OFFER_LETTER', metadata: { document_presentation: { presentation: 'reading', panel_index: 1 } } });
    await insertAsset(ordinary, 'PROMO_LALA', `Guards ordinary ${show.slice(0, 8)}`);
    await insertAsset(ordinary2, 'EPISODE_FRAME', `Guards ordinary two ${show.slice(0, 8)}`);
  });

  afterAll(async () => {
    await run('DELETE FROM assets WHERE show_id = :show', { show }).catch((err) => console.error('cleanup assets:', err.message));
    await run('DELETE FROM shows WHERE id = :show', { show }).catch((err) => console.error('cleanup shows:', err.message));
  });

  // [name, who, send(id) -> request]
  const BY_ID = [
    ['PUT /assets/:id', 'editor', (id) => request(app).put(`/api/v1/assets/${id}`).send({ name: 'Renamed', metadata: {} })],
    ['DELETE /assets/:id', 'editor', (id) => request(app).delete(`/api/v1/assets/${id}`)],
    ['PUT /assets/:id/approve', 'admin', (id) => request(app).put(`/api/v1/assets/${id}/approve`).send({})],
    ['PUT /assets/:id/reject', 'admin', (id) => request(app).put(`/api/v1/assets/${id}/reject`).send({ reason: 'no' })],
    ['PUT /assets/:id/process', 'admin', (id) => request(app).put(`/api/v1/assets/${id}/process`).send({})],
    ['POST /assets/:id/process-background', 'admin', (id) => request(app).post(`/api/v1/assets/${id}/process-background`).send({})],
    ['POST /assets/:id/labels', 'editor', (id) => request(app).post(`/api/v1/assets/${id}/labels`).send({ labelIds: [uuid()] })],
    ['DELETE /assets/:id/labels/:labelId', 'editor', (id) => request(app).delete(`/api/v1/assets/${id}/labels/${uuid()}`)],
    ['POST /assets/:id/remove-background', 'admin', (id) => request(app).post(`/api/v1/assets/${id}/remove-background`).send({})],
    ['POST /assets/:id/enhance', 'admin', (id) => request(app).post(`/api/v1/assets/${id}/enhance`).send({})],
    ['POST /assets/:id/reset-processing', 'admin', (id) => request(app).post(`/api/v1/assets/${id}/reset-processing`).send({})],
    ['POST /assets/process', 'admin', (id) => request(app).post('/api/v1/assets/process').send({ asset_id: id, template_id: uuid() })],
  ];
  const BY_IDS = [
    ['POST /assets/bulk/delete', 'editor', (ids) => request(app).post('/api/v1/assets/bulk/delete').send({ assetIds: ids })],
    ['POST /assets/bulk/change-type', 'editor', (ids) => request(app).post('/api/v1/assets/bulk/change-type').send({ assetIds: ids, assetType: 'EPISODE_FRAME' })],
    ['POST /assets/bulk/add-labels', 'editor', (ids) => request(app).post('/api/v1/assets/bulk/add-labels').send({ assetIds: ids, labelIds: [uuid()] })],
    ['POST /assets/bulk/process-background', 'admin', (ids) => request(app).post('/api/v1/assets/bulk/process-background').send({ assetIds: ids })],
  ];

  describe('one asset, named in the address or the body', () => {
    it.each(BY_ID)('%s refuses a document presentation and leaves its row as it was', async (_name, who, send) => {
      const before = await rowOf(presentation);
      const res = await as(who, send(presentation));
      expect([res.status, res.body]).toEqual([409, MANAGED]);
      expect(await rowOf(presentation)).toEqual(before);
    });

    it('its id written another way does not get past any of them', async () => {
      const before = await rowOf(presentation);
      // The last of these takes the id in its body; the others in the address.
      for (const [, who, send] of [BY_ID[0], BY_ID[1], BY_ID[11]]) {
        for (const spell of Object.values(SPELLINGS)) {
          const res = await as(who, send(spell(presentation)));
          // Refused by the rule, or before it by the address's own check: never done.
          expect([400, 409]).toContain(res.status);
        }
      }
      expect(await rowOf(presentation)).toEqual(before);
    });

    it('someone not signed in is answered as before, by the sign-in check', async () => {
      const res = await request(app).delete(`/api/v1/assets/${presentation}`);
      expect(res.status).toBe(401);
    });
  });

  describe('several assets at once', () => {
    it.each(BY_IDS)('%s: one document presentation among ordinary assets refuses the whole request, and no row changes', async (_name, who, send) => {
      const before = [await rowOf(presentation), await rowOf(ordinary), await rowOf(ordinary2)];
      const res = await as(who, send([ordinary, presentation, ordinary2]));
      expect([res.status, res.body]).toEqual([409, MANAGED]);
      expect([await rowOf(presentation), await rowOf(ordinary), await rowOf(ordinary2)]).toEqual(before);
    });

    it.each(Object.keys(SPELLINGS))('its id written another way (%s) refuses them all the same', async (how) => {
      const before = [await rowOf(presentation), await rowOf(ordinary)];
      for (const [, who, send] of BY_IDS) {
        const res = await as(who, send([ordinary, SPELLINGS[how](presentation)]));
        expect([res.status, res.body]).toEqual([409, MANAGED]);
      }
      expect([await rowOf(presentation), await rowOf(ordinary)]).toEqual(before);
    });
  });

  describe('no asset is made a document presentation here', () => {
    it('changing a type to it is refused, in bulk or singly, however the type is written', async () => {
      const before = [await rowOf(ordinary), await rowOf(ordinary2)];
      const bulk = await as('editor', request(app).post('/api/v1/assets/bulk/change-type')).send({ assetIds: [ordinary, ordinary2], assetType: ' document_presentation ' });
      expect([bulk.status, bulk.body]).toEqual([409, MANAGED]);
      const single = await as('editor', request(app).put(`/api/v1/assets/${ordinary}`)).send({ asset_type: DOCUMENT_PRESENTATION });
      expect([single.status, single.body]).toEqual([409, MANAGED]);
      expect([await rowOf(ordinary), await rowOf(ordinary2)]).toEqual(before);
    });
  });

  describe('lists', () => {
    const listed = (res) => (res.body.data || res.body.assets || []).map((a) => a.id);

    it("the admin's list leaves it out: plain, by show, by its category, and when searched for by its name or its type", async () => {
      for (const query of [{}, { show_id: show }, { show_id: show, category: 'overlay' }, { show_id: show, search: NAME }, { search: 'DOCUMENT_PRESENTATION' }, { show_id: show, asset_scope: 'SHOW' }, { show_id: show, include_global: 'true' }]) {
        const res = await as('cognitoAdmin', request(app).get('/api/v1/assets')).query({ limit: 500, ...query });
        expect(res.status).toBe(200);
        expect(listed(res)).not.toContain(presentation);
      }
      // The ordinary assets of the show are still listed.
      const res = await as('cognitoAdmin', request(app).get('/api/v1/assets')).query({ show_id: show });
      expect(listed(res).sort()).toEqual([ordinary, ordinary2].sort());
    });

    it('the list is nobody else\'s: not signed in is 401, signed in without the group is 403', async () => {
      const open = await request(app).get('/api/v1/assets').query({ show_id: show });
      expect([open.status, open.body.code]).toEqual([401, 'AUTH_REQUIRED']);
      for (const who of ['editor', 'cognitoEditor']) {
        const res = await as(who, request(app).get('/api/v1/assets')).query({ show_id: show });
        expect([res.status, res.body.code]).toEqual([403, 'AUTH_GROUP_REQUIRED']);
        expect(JSON.stringify(res.body)).not.toContain(ordinary);
      }
    });

    it('asked for by its type: only an admin is given them', async () => {
      const open = await request(app).get('/api/v1/assets').query({ show_id: show, asset_type: DOCUMENT_PRESENTATION });
      expect(open.status).toBe(401);
      for (const who of ['editor', 'cognitoEditor']) {
        const editor = await as(who, request(app).get('/api/v1/assets')).query({ show_id: show, asset_type: 'document_presentation' });
        expect(editor.status).toBe(403);
        expect(JSON.stringify(editor.body)).not.toContain(presentation);
      }
      for (const type of [DOCUMENT_PRESENTATION, 'document_presentation']) {
        const res = await as('cognitoAdmin', request(app).get('/api/v1/assets')).query({ show_id: show, asset_type: type });
        expect(res.status).toBe(200);
        expect(listed(res)).toEqual([presentation]);
      }
    });

    it('the asset search finds it only when an admin asks for it by its type', async () => {
      const search = (who, filters) => as(who, request(app).post('/api/v1/assets/search')).send({ approvalStatus: 'approved', query: 'Guards', ...filters });
      for (const who of ['editor', 'admin']) {
        const res = await search(who, {});
        expect(res.status).toBe(200);
        expect(res.body.data.map((a) => a.id)).toEqual(expect.arrayContaining([ordinary, ordinary2]));
        expect(res.body.data.map((a) => a.id)).not.toContain(presentation);
      }
      const editor = await search('editor', { assetType: DOCUMENT_PRESENTATION });
      expect(editor.status).toBe(403);
      const admin = await search('admin', { assetType: DOCUMENT_PRESENTATION });
      expect(admin.body.data.map((a) => a.id)).toEqual([presentation]);
    });

    it('the pending list leaves it out even when it is pending', async () => {
      await run(`UPDATE assets SET approval_status = 'PENDING' WHERE id IN (:ids)`, { ids: [presentation, ordinary] });
      const res = await as('cognitoAdmin', request(app).get('/api/v1/assets/pending'));
      const ids = (res.body.data || []).map((a) => a.id);
      await run(`UPDATE assets SET approval_status = 'approved' WHERE id IN (:ids)`, { ids: [presentation, ordinary] });
      expect(res.status).toBe(200);
      expect(ids).toContain(ordinary);
      expect(ids).not.toContain(presentation);
    });
  });

  describe('reading one by its id', () => {
    // [name, the request for an id]. Each is compared with the same request
    // for an id that is no asset at all: the two answers must be the same.
    const READS = [
      ['GET /assets/:id', (id) => request(app).get(`/api/v1/assets/${id}`)],
      ['GET /assets/:id/usage', (id) => request(app).get(`/api/v1/assets/${id}/usage`)],
      ['GET /assets/:id/download/raw', (id) => request(app).get(`/api/v1/assets/${id}/download/raw`)],
      ['GET /assets/:id/download/processed', (id) => request(app).get(`/api/v1/assets/${id}/download/processed`)],
      ['GET /assets/:id/download/other', (id) => request(app).get(`/api/v1/assets/${id}/download/other`)],
    ];
    const withoutId = (res, id) => [res.status, JSON.parse(JSON.stringify(res.body).split(id).join('<id>'))];

    it.each(READS)('%s: someone not signed in, or not an admin, is answered exactly as for an id that is no asset', async (_name, read) => {
      const nobody = uuid();
      for (const who of [null, 'editor', 'cognitoEditor']) {
        const ask = (id) => (who ? as(who, read(id)) : read(id));
        const hidden = await ask(presentation);
        const missing = await ask(nobody);
        // Since 2026-12-19 the two catalog reads are an admin's, so for these
        // three callers the answer is the guard's and the two ids are
        // indistinguishable through it. The issue 3891 exception below stays
        // narrow: it covers only an answer that got past the guard.
        const pastTheGuard = ![401, 403].includes(missing.status);
        if (!pastTheGuard) expect(missing.status).toBe(hidden.status);
        if (_name.endsWith('/usage') && pastTheGuard && missing.status !== 200) {
          // On a migrations-built database the usage read itself fails for
          // every id (episode_assets has another shape there, issue 3891);
          // where it works, an id that is no asset has no usages.
          expect([hidden.status, hidden.body]).toEqual([200, { status: 'SUCCESS', data: [], count: 0 }]);
        } else {
          expect(withoutId(hidden, presentation)).toEqual(withoutId(missing, nobody));
        }
        expect(JSON.stringify(hidden.body)).not.toContain(NAME);
        expect(JSON.stringify(hidden.body)).not.toContain(`${presentation}.png`);
      }
    });

    it('the processing status too (a signed-in route)', async () => {
      const nobody = uuid();
      const hidden = await as('editor', request(app).get(`/api/v1/assets/${presentation}/processing-status`));
      const missing = await as('editor', request(app).get(`/api/v1/assets/${nobody}/processing-status`));
      expect([hidden.status, hidden.body]).toEqual([missing.status, missing.body]);
      expect(hidden.status).toBe(404);
      expect((await as('admin', request(app).get(`/api/v1/assets/${presentation}/processing-status`))).status).toBe(200);
    });

    it('an admin reads it', async () => {
      const res = await as('cognitoAdmin', request(app).get(`/api/v1/assets/${presentation}`));
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: presentation, asset_type: DOCUMENT_PRESENTATION, name: NAME });
      // Past the rule, to the route's own read (which fails for every id on
      // a migrations-built database, issue 3891): not the hidden answer.
      const usage = await as('cognitoAdmin', request(app).get(`/api/v1/assets/${presentation}/usage`));
      const ordinaryUsage = await as('cognitoAdmin', request(app).get(`/api/v1/assets/${ordinary}/usage`));
      expect(usage.status).toBe(ordinaryUsage.status);
    });

    it('an ordinary asset is read by an admin, as before (anyone at all could, until 2026-12-19)', async () => {
      const res = await as('cognitoAdmin', request(app).get(`/api/v1/assets/${ordinary}`));
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(ordinary);
      expect((await as('editor', request(app).get(`/api/v1/assets/${ordinary}/processing-status`))).status).toBe(200);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // The signed download link (Evoni's emergency asset-presigner ruling,
  // 2026-12-18, and her 2026-12-19 correction that distinct original and
  // processed identities are mandatory).
  //
  // GET /assets/:id/download/:type carried the optional sign-in guard and
  // refused nobody, and generateDownloadUrl checked nothing either, so anyone
  // could take an id from the listing and be handed a signed GetObject for the
  // original production file. The three rows in READS above prove the refusals
  // are indistinguishable from a missing asset; nothing proved the SUCCESS
  // path, nor the variant isolation, against a real database.
  //
  // Real middleware, real route, real service, real model, real PostgreSQL.
  // Only the presigner is stood in for.
  // ───────────────────────────────────────────────────────────────────────
  describe('the signed download link', () => {
    // The bucket this service signs against: AssetService's own expression,
    // so the fixtures name whatever it resolves to rather than assuming.
    const BUCKET = process.env.AWS_S3_BUCKET || process.env.S3_ASSET_BUCKET || 'episode-metadata-assets-dev';
    const at = (bucket, key) => `https://${bucket}.s3.amazonaws.com/${key}`;
    const OTHER_BUCKET = 'someone-elses-bucket';

    // Synthetic, and named so a leak is unmistakable in any output.
    const RAW_KEY = `raw/2026/${show.slice(0, 8)}-unreleased.mp4`;
    const PROCESSED_KEY = `processed/2026/${show.slice(0, 8)}-unreleased.mp4`;
    const FILE_NAME = `${show.slice(0, 8)}-unreleased.mp4`;
    const SENTINELS = [RAW_KEY, PROCESSED_KEY, FILE_NAME, mockPresignedLink];

    // One row per shape. Every one is an ordinary asset, not a presentation,
    // so the rule above is not what answers; the guard and the service are.
    const ids = {
      healthy: uuid(),
      noProcessed: uuid(),
      noOriginal: uuid(),
      sameObject: uuid(),
      processedConflict: uuid(),
      originalConflict: uuid(),
      softDeleted: uuid(),
    };

    const insertDownloadAsset = (id, cols) => run(
      `INSERT INTO assets (id, name, file_name, asset_type, asset_role, asset_group, asset_scope, category, show_id,
                           approval_status, s3_key_raw, s3_key_processed, s3_url_raw, s3_url_processed,
                           metadata, created_at, updated_at)
       VALUES (:id, :name, :file, 'PROMO_LALA', 'CHAR.HOST.LALA', 'EPISODE', 'SHOW', 'overlay', :show,
               'approved', :keyRaw, :keyProcessed, :urlRaw, :urlProcessed,
               CAST('{}' AS jsonb), NOW(), NOW())`,
      {
        id,
        name: `Download fixture ${id.slice(0, 8)}`,
        file: FILE_NAME,
        show,
        keyRaw: cols.keyRaw ?? null,
        keyProcessed: cols.keyProcessed ?? null,
        urlRaw: cols.urlRaw ?? null,
        urlProcessed: cols.urlProcessed ?? null,
      }
    );

    const download = (id, variant) => request(app).get(`/api/v1/assets/${id}/download/${variant}`);
    const noLeak = (res) => {
      const text = JSON.stringify(res.body) + String(res.text || '');
      for (const sentinel of SENTINELS) expect(text).not.toContain(sentinel);
    };
    /** The single GetObject the signer was handed, or undefined. */
    const signedCommand = () => (mockPresign.mock.calls[0] || [])[1];

    beforeAll(async () => {
      await insertDownloadAsset(ids.healthy, {
        keyRaw: RAW_KEY, keyProcessed: PROCESSED_KEY,
        urlRaw: at(BUCKET, RAW_KEY), urlProcessed: at(BUCKET, PROCESSED_KEY),
      });
      // An original, and no processed object at all.
      await insertDownloadAsset(ids.noProcessed, { keyRaw: RAW_KEY, urlRaw: at(BUCKET, RAW_KEY) });
      // A processed object whose original identity was never recorded.
      await insertDownloadAsset(ids.noOriginal, { keyProcessed: PROCESSED_KEY });
      // Both recorded, naming the same object.
      await insertDownloadAsset(ids.sameObject, { keyRaw: RAW_KEY, keyProcessed: RAW_KEY });
      // The processed key and the processed URL disagree.
      await insertDownloadAsset(ids.processedConflict, {
        keyProcessed: PROCESSED_KEY, urlProcessed: at(BUCKET, RAW_KEY),
      });
      // The original's own key and URL disagree (another bucket), so source
      // separation cannot be established even though the derivative is sound.
      await insertDownloadAsset(ids.originalConflict, {
        keyRaw: RAW_KEY, urlRaw: at(OTHER_BUCKET, RAW_KEY), keyProcessed: PROCESSED_KEY,
      });
      await insertDownloadAsset(ids.softDeleted, {
        keyRaw: RAW_KEY, keyProcessed: PROCESSED_KEY,
        urlRaw: at(BUCKET, RAW_KEY), urlProcessed: at(BUCKET, PROCESSED_KEY),
      });
      await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id: ids.softDeleted });
    });

    beforeEach(() => { mockPresign.mockClear(); });

    describe('who may ask', () => {
      it('anonymous: 401, nothing signed', async () => {
        for (const variant of ['raw', 'processed']) {
          mockPresign.mockClear();
          const res = await download(ids.healthy, variant);
          expect(res.status).toBe(401);
          expect(res.body.code).toBe('AUTH_REQUIRED');
          expect(mockPresign).not.toHaveBeenCalled();
          noLeak(res);
        }
      });

      it('an authenticated non-admin: 403, nothing signed', async () => {
        for (const who of ['editor', 'cognitoEditor']) {
          for (const variant of ['raw', 'processed']) {
            mockPresign.mockClear();
            const res = await as(who, download(ids.healthy, variant));
            expect(res.status).toBe(403);
            expect(res.body.code).toBe('AUTH_GROUP_REQUIRED');
            expect(mockPresign).not.toHaveBeenCalled();
            noLeak(res);
          }
        }
      });

      it('a caller cannot name its own groups', async () => {
        const res = await as('editor', download(ids.healthy, 'raw')).query({ groups: 'ADMIN', role: 'ADMIN' });
        expect(res.status).toBe(403);
        expect(mockPresign).not.toHaveBeenCalled();
      });
    });

    describe('an administrator is served, and gets the object asked for', () => {
      it('raw: 200, and the signer is handed the raw key', async () => {
        const res = await as('admin', download(ids.healthy, 'raw'));

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'SUCCESS', data: { downloadUrl: mockPresignedLink, expiresIn: 3600 } });
        expect(mockPresign).toHaveBeenCalledTimes(1);
        expect(signedCommand().input).toMatchObject({
          Bucket: BUCKET,
          Key: RAW_KEY,
          ResponseContentDisposition: `attachment; filename="${FILE_NAME}"`,
        });
        expect(mockPresign.mock.calls[0][2]).toEqual({ expiresIn: 3600 });
      });

      it('processed: 200, and the signer is handed the PROCESSED key, never the raw one', async () => {
        const res = await as('admin', download(ids.healthy, 'processed'));

        expect(res.status).toBe(200);
        expect(mockPresign).toHaveBeenCalledTimes(1);
        expect(signedCommand().input.Key).toBe(PROCESSED_KEY);
        expect(signedCommand().input.Key).not.toBe(RAW_KEY);
        expect(signedCommand().input.Bucket).toBe(BUCKET);
      });

      it('Cognito-style ADMIN claims are accepted for both variants', async () => {
        for (const [variant, key] of [['raw', RAW_KEY], ['processed', PROCESSED_KEY]]) {
          mockPresign.mockClear();
          const res = await as('cognitoAdmin', download(ids.healthy, variant));
          expect([variant, res.status]).toEqual([variant, 200]);
          expect(mockPresign).toHaveBeenCalledTimes(1);
          expect(signedCommand().input.Key).toBe(key);
        }
      });
    });

    describe('a reference that cannot be established safely is refused', () => {
      // [name, id, variant, expected code]
      const REFUSALS = [
        ['the processed object is not recorded at all', 'noProcessed', 'processed', 'REFERENCE_MISSING'],
        ['the original identity is not recorded at all', 'noOriginal', 'processed', 'REFERENCE_MISMATCH'],
        ['the original and the processed object are the same', 'sameObject', 'processed', 'REFERENCE_MISMATCH'],
        ['the processed key and URL conflict', 'processedConflict', 'processed', 'REFERENCE_MISMATCH'],
        ['the original key and URL conflict', 'originalConflict', 'processed', 'REFERENCE_MISMATCH'],
      ];

      it.each(REFUSALS)('%s: 404, a stable code, nothing signed', async (_name, which, variant, code) => {
        const res = await as('admin', download(ids[which], variant));

        expect(res.status).toBe(404);
        expect(res.body.code).toBe(code);
        expect(res.body.error).toBe('That download is not available');
        expect(mockPresign).not.toHaveBeenCalled();
        noLeak(res);
      });

      it('the same rows still serve their raw download where one is recorded', async () => {
        const res = await as('admin', download(ids.sameObject, 'raw'));
        expect(res.status).toBe(200);
        expect(signedCommand().input.Key).toBe(RAW_KEY);
      });

      it('a raw request never falls back to the processed object', async () => {
        const res = await as('admin', download(ids.noOriginal, 'raw'));
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('REFERENCE_MISSING');
        expect(mockPresign).not.toHaveBeenCalled();
      });
    });

    describe('assets and variants that are not there', () => {
      it('a soft-deleted asset: 404 "Asset not found", nothing signed', async () => {
        // The row is present in the table; Asset is paranoid, so the model
        // does not find it. Proven here against real SQL, not a stub.
        expect((await rowOf(ids.softDeleted)).deleted_at).not.toBeNull();

        for (const variant of ['raw', 'processed']) {
          mockPresign.mockClear();
          const res = await as('admin', download(ids.softDeleted, variant));
          expect(res.status).toBe(404);
          expect(res.body).toEqual({ error: 'Asset not found' });
          expect(mockPresign).not.toHaveBeenCalled();
          noLeak(res);
        }
      });

      it('an id that is no asset: the same answer as the soft-deleted row', async () => {
        const res = await as('admin', download(uuid(), 'raw'));
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Asset not found' });
        expect(mockPresign).not.toHaveBeenCalled();
      });

      it('an unsupported variant: 400, nothing read and nothing signed', async () => {
        const res = await as('admin', download(ids.healthy, 'thumbnail'));
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Invalid download type', message: 'Type must be "raw" or "processed"' });
        expect(mockPresign).not.toHaveBeenCalled();
      });

      it('no variant at all is a route that does not exist, not a raw download', async () => {
        const res = await as('admin', request(app).get(`/api/v1/assets/${ids.healthy}/download`));
        expect(res.status).toBe(404);
        expect(mockPresign).not.toHaveBeenCalled();
      });
    });

    it('every refusal above signed nothing: the signer saw exactly the served calls', async () => {
      // A whole-block ledger, independent of the per-case assertions: drive
      // every refusal shape once more and count.
      mockPresign.mockClear();
      await download(ids.healthy, 'raw');                                   // 401
      await as('editor', download(ids.healthy, 'processed'));               // 403
      await as('admin', download(ids.noProcessed, 'processed'));            // 404 missing
      await as('admin', download(ids.noOriginal, 'processed'));             // 404 mismatch
      await as('admin', download(ids.sameObject, 'processed'));             // 404 mismatch
      await as('admin', download(ids.processedConflict, 'processed'));      // 404 mismatch
      await as('admin', download(ids.originalConflict, 'processed'));       // 404 mismatch
      await as('admin', download(ids.softDeleted, 'raw'));                  // 404 not found
      await as('admin', download(ids.healthy, 'thumbnail'));               // 400
      expect(mockPresign).not.toHaveBeenCalled();

      // And the one shape that is served still is.
      const ok = await as('admin', download(ids.healthy, 'processed'));
      expect(ok.status).toBe(200);
      expect(mockPresign).toHaveBeenCalledTimes(1);
    });
  });

  describe('ordinary assets, as before', () => {
    it('are renamed, relabelled in bulk and deleted', async () => {
      const renamed = await as('editor', request(app).put(`/api/v1/assets/${ordinary}`)).send({ name: 'Guards renamed' });
      expect(renamed.status).toBe(200);
      expect((await rowOf(ordinary)).name).toBe('Guards renamed');
      const retyped = await as('editor', request(app).post('/api/v1/assets/bulk/change-type')).send({ assetIds: [ordinary, ordinary2], assetType: 'BRAND_LOGO' });
      expect(retyped.status).toBe(200);
      expect([(await rowOf(ordinary)).asset_type, (await rowOf(ordinary2)).asset_type]).toEqual(['BRAND_LOGO', 'BRAND_LOGO']);
      // An id PostgreSQL reads another way still names the ordinary asset.
      const deleted = await as('editor', request(app).post('/api/v1/assets/bulk/delete')).send({ assetIds: [ordinary2.toUpperCase()] });
      expect(deleted.status).toBe(200);
      expect((await rowOf(ordinary2)).deleted_at).not.toBeNull();
      const one = await as('editor', request(app).delete(`/api/v1/assets/${ordinary}`));
      expect(one.status).toBe(200);
      expect((await rowOf(ordinary)).deleted_at).not.toBeNull();
      // And through all of it the presentation is as it was made.
      expect(await rowOf(presentation)).toMatchObject({ asset_type: DOCUMENT_PRESENTATION, name: NAME, deleted_at: null, approval_status: 'approved' });
    });
  });
});
