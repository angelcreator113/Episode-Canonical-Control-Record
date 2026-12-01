/**
 * #3986: every state-changing route on the show's overlays is an ADMIN's
 * (Evoni, 2026-12-01, decision 2), against the test database.
 *
 * Nineteen of the twenty writes on `src/routes/uiOverlayRoutes.js` asked for
 * a sign-in only. `Show` carries no owner column and nothing in the codebase
 * resolves a user to the shows they may act on, so `:showId` is a scoping
 * parameter: every row is shared production data. Any signed-in account
 * could regenerate or replace a show's overlay artwork, seize or clear the
 * stats panel designation, delete overlay types and delete assets.
 *
 * The one thing standing in front of them was the global ADMIN write guard
 * (`src/middleware/adminWriteGuard.js`), whose value on any server the
 * register declines to assume -- the three F-AUTH-1 amendments of 2026-11-22
 * each record it as "not known and not relied on", and `.env.example` ships
 * `off`. So THIS SUITE RUNS WITH THE GUARD OFF. That is the point: the
 * refusal has to come from the route, not from a setting.
 *
 * Now: no token 401; a signed-in viewer, editor or group-less account 403
 * AUTH_GROUP_REQUIRED before the handler, with nothing written; an ADMIN
 * reaches the handler exactly as before.
 */
jest.unmock('uuid');

// The per-IP write limiter (60 a minute, src/app.js:304) is not what is
// under test here, and this suite deliberately sends every write several
// times over -- nineteen routes by four callers is past that budget inside
// one window, so without this the suite would start reporting 429 instead of
// the 403 it exists to prove. Neutralised for this file only, as a
// pass-through: every other middleware, including the authorization under
// test, runs exactly as in production. The limiter itself is covered by
// tests/unit/middleware/rateLimits.test.js.
jest.mock('express-rate-limit', () => () => (req, res, next) => next());

const mockAnthropic = jest.fn();
jest.mock('@anthropic-ai/sdk', () => jest.fn(() => ({ messages: { create: mockAnthropic } })));
const mockReplicateRun = jest.fn();
jest.mock('replicate', () => jest.fn(() => ({ run: mockReplicateRun, predictions: { create: mockReplicateRun, get: mockReplicateRun } })));
const mockS3Send = jest.fn(async () => ({}));
jest.mock('@aws-sdk/client-s3', () => {
  const actual = jest.requireActual('@aws-sdk/client-s3');
  return { ...actual, S3Client: jest.fn(() => ({ send: mockS3Send })) };
});

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const { sequelize } = require('../../src/models');
const { readOnlyTokens } = require('../helpers/writeGuard');

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

(shouldSkip ? describe.skip : describe)('#3986 show overlay writes are an ADMIN\'s (Postgres)', () => {
  const tag = uuid().slice(0, 8);
  const show = uuid();
  const tokens = {};
  let episodeId = null;
  let assetId = null;
  let typeId = null;
  let guardWas;

  /**
   * Every write route on the file, with a body an ADMIN's request would act
   * on. Twenty, not nineteen: `remove-bg` already required ADMIN before
   * this change, and is swept with the rest so nothing silently takes its
   * guard away later.
   */
  const writes = () => [
    ['POST   /:showId/remove-bg/:assetId', 'post', `/api/v1/ui-overlays/${show}/remove-bg/${assetId}`, {}],
    ['POST   /:showId/generate-all', 'post', `/api/v1/ui-overlays/${show}/generate-all`, {}],
    ['POST   /:showId/generate/:overlayType', 'post', `/api/v1/ui-overlays/${show}/generate/start_button`, {}],
    ['POST   /:showId/upload/:overlayType', 'post', `/api/v1/ui-overlays/${show}/upload/start_button`, null, ['image', PNG, 'o.png']],
    ['POST   /:showId/frame', 'post', `/api/v1/ui-overlays/${show}/frame`, null, ['frame', PNG, 'f.png']],
    ['DELETE /:showId/frame', 'delete', `/api/v1/ui-overlays/${show}/frame`, null],
    ['PUT    /:showId/global-fit', 'put', `/api/v1/ui-overlays/${show}/global-fit`, { image_fit: 'cover' }],
    ['PUT    /:showId/phone-skin', 'put', `/api/v1/ui-overlays/${show}/phone-skin`, { phone_skin: 'dark' }],
    ['PUT    /:showId/style-prefix', 'put', `/api/v1/ui-overlays/${show}/style-prefix`, { style_prefix: 'hacked' }],
    ['PUT    /:showId/category/:assetId', 'put', `/api/v1/ui-overlays/${show}/category/${assetId}`, { category: 'phone' }],
    ['PUT    /:showId/image-fit/:assetId', 'put', `/api/v1/ui-overlays/${show}/image-fit/${assetId}`, { image_fit: 'contain' }],
    ['PUT    /:showId/screen-links/:assetId', 'put', `/api/v1/ui-overlays/${show}/screen-links/${assetId}`, { screen_links: [] }],
    ['POST   /:showId/screen-links/:assetId/icon', 'post', `/api/v1/ui-overlays/${show}/screen-links/${assetId}/icon`, null, ['icon', PNG, 'i.png']],
    ['PUT    /:showId/content-zones/:assetId', 'put', `/api/v1/ui-overlays/${show}/content-zones/${assetId}`, { content_zones: [] }],
    ['POST   /:showId/types', 'post', `/api/v1/ui-overlays/${show}/types`, { type_key: `t_${tag}`, name: 'T', prompt: 'p' }],
    ['PUT    /:showId/types/:typeId', 'put', `/api/v1/ui-overlays/${show}/types/${typeId}`, { name: 'Renamed' }],
    ['DELETE /:showId/types/:typeId', 'delete', `/api/v1/ui-overlays/${show}/types/${typeId}`, null],
    ['DELETE /:showId/asset/:assetId', 'delete', `/api/v1/ui-overlays/${show}/asset/${assetId}`, null],
    ['PUT    /:showId/stats-panel/:assetId', 'put', `/api/v1/ui-overlays/${show}/stats-panel/${assetId}`, { spots: [{ id: 'x', stat: 'coins', x: 1, y: 1, w: 1, h: 1 }] }],
    ['POST   /:showId/stats-panel/episode/:episodeId/generate', 'post', `/api/v1/ui-overlays/${show}/stats-panel/episode/${episodeId}/generate`, {}],
  ];

  /** One request, as `who`, with its body or file part. */
  const send = (verb, url, body, file, token) => {
    let req = request(app)[verb](url);
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    if (file) req = req.attach(file[0], file[1], file[2]);
    else if (body) req = req.send(body);
    return req;
  };

  beforeAll(async () => {
    // The guard OFF: the refusals below must come from the routes.
    guardWas = process.env.ADMIN_WRITE_GUARD;
    process.env.ADMIN_WRITE_GUARD = 'off';
    const token = (id, groups, role) => TokenService.generateTokenPair({
      id: `${id}-${tag}`, email: `${id}@overlay.dev`, name: id, groups, role,
    }).accessToken;
    Object.assign(tokens, readOnlyTokens(`overlay-${tag}`));
    tokens.nogroup = token('nogroup', [], undefined);
    tokens.admin = token('admin', ['ADMIN'], 'ADMIN');
    // Requirement 6: authorize() lowercases both sides, so these are ADMINs.
    tokens.adminLower = token('adminlower', ['admin'], 'ADMIN');
    tokens.adminMixed = token('adminmixed', ['AdMiN'], 'ADMIN');

    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :n, :n, NOW(), NOW())',
      { show, n: `overlay-admin-${tag}` });
    const [ep] = await rows(
      `INSERT INTO episodes (id, show_id, episode_number, title, created_at, updated_at)
       VALUES (:id, :show, 1, 'Ep', NOW(), NOW()) RETURNING id`, { id: uuid(), show });
    episodeId = ep.id;
  });

  beforeEach(async () => {
    // A live overlay asset and type for the id-bearing routes, remade each
    // time so a test that DID write cannot hide behind a stale fixture.
    await run("DELETE FROM assets WHERE show_id = :show", { show });
    await run('DELETE FROM ui_overlay_types WHERE show_id = :show', { show });
    assetId = uuid();
    typeId = uuid();
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, 'UI Overlay: start_button', 'UI_OVERLAY', :show, 'https://example.invalid/o.png',
               CAST(:meta AS jsonb), NOW(), NOW())`,
      { id: assetId, show, meta: JSON.stringify({ overlay_type: 'start_button', overlay_category: 'production' }) });
    await run(
      `INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, sort_order, created_at, updated_at)
       VALUES (:id, :show, :key, 'Start button', 'production', 'p', 1, NOW(), NOW())`,
      { id: typeId, show, key: `t_${tag}` });
    jest.clearAllMocks();
  });

  afterAll(async () => {
    if (guardWas === undefined) delete process.env.ADMIN_WRITE_GUARD;
    else process.env.ADMIN_WRITE_GUARD = guardWas;
    await run('DELETE FROM assets WHERE show_id = :show', { show });
    await run('DELETE FROM ui_overlay_types WHERE show_id = :show', { show });
    await run('DELETE FROM episodes WHERE show_id = :show', { show });
    await run('DELETE FROM shows WHERE id = :show', { show });
    await sequelize.close();
  });

  // ── requirement 5 · the three refusals, route by route ─────────────────
  describe('every write refuses a caller who is not an ADMIN', () => {
    test('signed out: 401, on all twenty', async () => {
      for (const [label, verb, url, body, file] of writes()) {
        const res = await send(verb, url, body, file, null);
        expect([label, res.status]).toEqual([label, 401]);
      }
    });

    test('a viewer, an editor and an account in no group: 403 AUTH_GROUP_REQUIRED, on all twenty', async () => {
      for (const [label, verb, url, body, file] of writes()) {
        for (const who of ['viewer', 'editor', 'nogroup']) {
          const res = await send(verb, url, body, file, tokens[who]);
          expect([label, who, res.status, res.body.code]).toEqual([label, who, 403, 'AUTH_GROUP_REQUIRED']);
        }
      }
    }, 60000);
  });

  // ── requirement 5 · a refused write changes nothing ────────────────────
  describe('a refused write leaves the show exactly as it was', () => {
    const snapshot = async () => ({
      assets: await rows(
        `SELECT id, name, s3_url_processed, metadata, deleted_at FROM assets WHERE show_id = :show ORDER BY id`, { show }),
      types: await rows(
        `SELECT id, type_key, name, category, prompt, deleted_at FROM ui_overlay_types WHERE show_id = :show ORDER BY id`, { show }),
      // style_prefix is a COLUMN on shows, not metadata (the handler's own
      // UPDATE), so a refused write to it would be invisible without it here.
      shows: await rows('SELECT id, name, metadata, style_prefix FROM shows WHERE id = :show', { show }),
      // The phone skin is not on shows at all: the handler upserts it into
      // page_content under phone_hub_<showId> / PHONE_SKIN. Snapshotted where
      // it actually lives, or a refused phone-skin write would pass unseen.
      skin: await rows(
        `SELECT constant_key, data FROM page_content WHERE page_name = :page ORDER BY constant_key`,
        { page: `phone_hub_${show}` }),
    });

    test('nothing in assets, types or the show row moves, and no provider or bucket is touched', async () => {
      const before = await snapshot();
      for (const [, verb, url, body, file] of writes()) {
        for (const who of ['viewer', 'editor', 'nogroup']) {
          await send(verb, url, body, file, tokens[who]);
        }
      }
      expect(await snapshot()).toEqual(before);
      // The refusal happens before the handler, so nothing was generated,
      // uploaded or charged for.
      expect(mockAnthropic).not.toHaveBeenCalled();
      expect(mockReplicateRun).not.toHaveBeenCalled();
      expect(mockS3Send).not.toHaveBeenCalled();
    }, 60000);

    test('the stats panel designation specifically cannot be seized or cleared', async () => {
      // No designation to start with.
      const designated = () => rows(
        `SELECT id FROM assets WHERE show_id = :show AND deleted_at IS NULL AND jsonb_exists(metadata, 'stats_panel')`, { show });
      expect(await designated()).toEqual([]);
      for (const who of ['viewer', 'editor', 'nogroup']) {
        const res = await send('put', `/api/v1/ui-overlays/${show}/stats-panel/${assetId}`,
          { spots: [{ id: 'x', stat: 'coins', x: 1, y: 1, w: 1, h: 1 }] }, null, tokens[who]);
        expect(res.status).toBe(403);
      }
      expect(await designated()).toEqual([]);
    });
  });

  // ── requirement 1 · an ADMIN is unaffected ─────────────────────────────
  describe('an ADMIN reaches the handler, as before', () => {
    test('a write an ADMIN makes is NOT answered 401 or 403', async () => {
      // The positive control: without it this suite would pass by refusing
      // everyone. Each route's own answer may be 200, 400, 404 or 409 --
      // what matters is that authorization is not what answered.
      for (const [label, verb, url, body, file] of writes()) {
        const res = await send(verb, url, body, file, tokens.admin);
        expect([label, res.status === 401 || res.status === 403]).toEqual([label, false]);
      }
    }, 60000);

    test('an ADMIN really does change things: a style prefix is saved', async () => {
      const res = await send('put', `/api/v1/ui-overlays/${show}/style-prefix`, { style_prefix: `house ${tag}` }, null, tokens.admin);
      expect(res.status).toBe(200);
      const [row] = await rows('SELECT style_prefix FROM shows WHERE id = :show', { show });
      expect(row.style_prefix).toBe(`house ${tag}`);
    });

    test('an ADMIN can designate the stats panel, the thing a non-ADMIN could not', async () => {
      const spots = [{ id: 'c', stat: 'coins', x: 10, y: 20, w: 25, h: 60, icon: null, color: null }];
      const res = await send('put', `/api/v1/ui-overlays/${show}/stats-panel/${assetId}`, { spots }, null, tokens.admin);
      expect(res.status).toBe(200);
      const [row] = await rows('SELECT metadata FROM assets WHERE id = :id', { id: assetId });
      expect(row.metadata.stats_panel.spots).toEqual(spots);
    });
  });

  // ── requirement 6 · the group test is case-insensitive ─────────────────
  describe('the existing Cognito group contract is unchanged', () => {
    test("'admin' and 'AdMiN' are ADMINs, as authorize() has always treated them", async () => {
      for (const who of ['adminLower', 'adminMixed']) {
        const res = await send('put', `/api/v1/ui-overlays/${show}/global-fit`, { image_fit: 'cover' }, null, tokens[who]);
        expect([who, res.status === 401 || res.status === 403]).toEqual([who, false]);
      }
    });

    test('a token that is not a token is still 401, not 403', async () => {
      const res = await send('put', `/api/v1/ui-overlays/${show}/global-fit`, { image_fit: 'cover' }, null, 'not-a-token');
      expect(res.status).toBe(401);
    });
  });

  // ── requirement 3 · reads are untouched ────────────────────────────────
  describe('reads still answer a non-ADMIN', () => {
    test('the overlay list and the stats panel reads are not closed by this change', async () => {
      for (const url of [
        `/api/v1/ui-overlays/${show}`,
        `/api/v1/ui-overlays/${show}/usage`,
        `/api/v1/ui-overlays/${show}/frame`,
        `/api/v1/ui-overlays/${show}/style-prefix`,
      ]) {
        const res = await request(app).get(url).set('Authorization', `Bearer ${tokens.viewer}`);
        expect([url, res.status === 403]).toEqual([url, false]);
      }
    });

    test('GET /:showId/debug was already an ADMIN\'s and still is', async () => {
      const res = await request(app).get(`/api/v1/ui-overlays/${show}/debug`).set('Authorization', `Bearer ${tokens.viewer}`);
      expect(res.status).toBe(403);
    });
  });

  // ── requirement 7 · nothing was missed ─────────────────────────────────
  describe('route inventory coverage', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.resolve(__dirname, '../../src/routes/uiOverlayRoutes.js'), 'utf8');
    const declared = src.split('\n').filter((l) => /^router\.(post|put|patch|delete)\(/.test(l));

    test('every state-changing route in the file carries authorize([\'ADMIN\'])', () => {
      const without = declared.filter((l) => !l.includes("authorize(['ADMIN'])"));
      expect(without).toEqual([]);
    });

    test('and this suite exercises every one of them', () => {
      // The guard against the quiet failure: a route added later, or one I
      // missed, that no test here sends a request to.
      const paths = declared.map((l) => l.match(/'([^']+)'/)[1]);
      const tested = writes().map(([, , url]) => url);
      const missing = paths.filter((p) => {
        const re = new RegExp(`^${p.replace(/:[A-Za-z]+/g, '[^/]+').replace(/\//g, '\\/')}$`);
        return !tested.some((u) => re.test(u.replace(`/api/v1/ui-overlays/${show}`, `/${show}`).replace(`/${show}`, '/:showId')));
      });
      expect([declared.length, missing]).toEqual([20, []]);
    });
  });
});
