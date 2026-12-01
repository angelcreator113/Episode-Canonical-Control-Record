/**
 * #3989: the phone editor's two AI proposal endpoints are an ADMIN's
 * (Evoni, 2026-12-01), against the test database.
 *
 *   POST /api/v1/ui-overlays/:showId/ai/add-zones
 *   POST /api/v1/ui-overlays/:showId/ai/fill-content-zone
 *
 * Both asked for a sign-in and nothing more. Neither writes anything -- they
 * read show context, ask Claude, validate the answer against the same Joi
 * schema and action allowlist the save route uses, and return a proposal. So
 * the exposure was never mutation: it was AI spend. And since #3988 the save
 * paths those proposals feed (PUT /screen-links, PUT /content-zones) are an
 * ADMIN's, so a signed-in non-ADMIN could spend real budget producing work
 * they had no route to apply.
 *
 * ADMIN sits BETWEEN requireAuth and aiRateLimiter, and the order is the
 * substance of the fix: a refused caller reaches no provider (so a denial
 * costs nothing) and spends no rate-limit slot either. The two tests that
 * prove it are "no Anthropic call, no AIUsageLog row" and "no slot spent".
 *
 * THE SUITE RUNS WITH ADMIN_WRITE_GUARD=off, so every refusal below is the
 * route's own and not the global guard's.
 */
jest.unmock('uuid');

// The provider, mocked so a successful ADMIN call needs no network and a
// denied call can be proved never to have reached it.
const mockCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => {
  const ctor = jest.fn(() => ({ messages: { create: mockCreate } }));
  ctor.default = ctor;
  ctor.Anthropic = ctor;
  return ctor;
});

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const { sequelize } = require('../../src/models');
const models = require('../../src/models');
const { readOnlyTokens } = require('../helpers/writeGuard');

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];

/** A proposal the route's own validation will accept. */
const ZONES_REPLY = {
  content: [{ text: JSON.stringify({ zones: [{ label: 'Open chat', x: 10, y: 10, w: 30, h: 10, action: { type: 'navigate', target: 'chat' } }] }) }],
  usage: { input_tokens: 10, output_tokens: 10 },
};
// The route requires a `content_config` object and nothing stricter: each
// content_type has its own renderer-defined shape, and the client previews it
// before the producer approves (phoneAIRoutes:296).
const CONTENT_REPLY = {
  content: [{ text: JSON.stringify({ content_config: { messages: [{ from: 'Lala', text: 'Hey' }] }, content_preview: 'Hey' }) }],
  usage: { input_tokens: 10, output_tokens: 10 },
};

(shouldSkip ? describe.skip : describe)('#3989 the phone AI proposals are an ADMIN\'s (Postgres)', () => {
  const tag = uuid().slice(0, 8);
  const show = uuid();
  const tokens = {};
  let screen = null;
  let guardWas;
  let keyWas;

  const ROUTES = () => [
    ['POST /ai/add-zones', `/api/v1/ui-overlays/${show}/ai/add-zones`, { asset_id: screen }],
    ['POST /ai/fill-content-zone', `/api/v1/ui-overlays/${show}/ai/fill-content-zone`, { asset_id: screen, zone_id: 'z1' }],
  ];
  const post = (url, body, token) => {
    let r = request(app).post(url);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return r.send(body);
  };
  const usageRows = () => rows(
    `SELECT COUNT(*)::int AS n FROM ai_usage_logs WHERE route_name LIKE '%phone%' OR route_name LIKE '%zone%'`);

  beforeAll(async () => {
    guardWas = process.env.ADMIN_WRITE_GUARD;
    keyWas = process.env.ANTHROPIC_API_KEY;
    process.env.ADMIN_WRITE_GUARD = 'off';
    // Set, so a refusal can never be mistaken for "no key configured" (503).
    process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
    const token = (id, groups, role) => TokenService.generateTokenPair({
      id: `${id}-${tag}`, email: `${id}@phoneai.dev`, name: id, groups, role,
    }).accessToken;
    Object.assign(tokens, readOnlyTokens(`phoneai-${tag}`));
    tokens.nogroup = token('nogroup', [], undefined);
    tokens.admin = token('admin', ['ADMIN'], 'ADMIN');
    tokens.adminMixed = token('adminmixed', ['AdMiN'], 'ADMIN');

    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :n, :n, NOW(), NOW())',
      { show, n: `phoneai-${tag}` });
    screen = uuid();
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, 'UI Overlay: chat', 'UI_OVERLAY', :show, 'https://example.invalid/chat.png', CAST(:meta AS jsonb), NOW(), NOW())`,
      { id: screen, show, meta: JSON.stringify({
        overlay_type: 'chat', overlay_category: 'phone',
        content_zones: [{ id: 'z1', label: 'Thread', x: 5, y: 5, w: 80, h: 60, kind: 'messages' }],
      }) });
  });

  beforeEach(() => { jest.clearAllMocks(); });

  afterAll(async () => {
    if (guardWas === undefined) delete process.env.ADMIN_WRITE_GUARD; else process.env.ADMIN_WRITE_GUARD = guardWas;
    if (keyWas === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = keyWas;
    await run('DELETE FROM assets WHERE show_id = :show', { show });
    await run('DELETE FROM shows WHERE id = :show', { show });
    await sequelize.close();
  });

  // ── 2 · the refusals ───────────────────────────────────────────────────
  describe('who is refused', () => {
    test('signed out: 401 on both', async () => {
      for (const [label, url, body] of ROUTES()) {
        const res = await post(url, body, null);
        expect([label, res.status]).toEqual([label, 401]);
      }
    });

    test('a viewer, an editor and an account in no group: 403 AUTH_GROUP_REQUIRED on both', async () => {
      for (const [label, url, body] of ROUTES()) {
        for (const who of ['viewer', 'editor', 'nogroup']) {
          const res = await post(url, body, tokens[who]);
          expect([label, who, res.status, res.body.code]).toEqual([label, who, 403, 'AUTH_GROUP_REQUIRED']);
        }
      }
    }, 30000);
  });

  // ── 3 · a denial costs nothing ─────────────────────────────────────────
  describe('a denied request costs nothing', () => {
    test('no Anthropic call is made, and no AI usage row is written', async () => {
      const before = (await usageRows())[0].n;
      for (const [, url, body] of ROUTES()) {
        for (const who of [null, 'viewer', 'editor', 'nogroup']) {
          await post(url, body, who ? tokens[who] : null);
        }
      }
      // The whole point of putting ADMIN before aiRateLimiter and before the
      // handler: the provider is never reached, so nothing is spent.
      expect(mockCreate).not.toHaveBeenCalled();
      expect((await usageRows())[0].n).toBe(before);
    }, 30000);

    test('and nothing is written to the asset or the show', async () => {
      const snapshot = () => rows(
        'SELECT id, name, metadata, s3_url_processed, deleted_at FROM assets WHERE show_id = :show ORDER BY id', { show });
      const before = await snapshot();
      for (const [, url, body] of ROUTES()) {
        for (const who of ['viewer', 'editor', 'nogroup']) await post(url, body, tokens[who]);
      }
      expect(await snapshot()).toEqual(before);
    }, 30000);
  });

  // ── 4 · a denial spends no rate-limit capacity ─────────────────────────
  describe('a denied request spends no AI rate-limit capacity', () => {
    test('a refused caller never reaches aiRateLimiter, so its own later requests are not throttled', async () => {
      // The limiter is keyed per user (aiRateLimiter: `user:${req.user.id}`)
      // and allows 30 per 5 minutes. Thirty-two refusals as one editor: if
      // ADMIN sat AFTER the limiter, the last of these would come back 429
      // AI_RATE_LIMITED instead of 403.
      const [, url, body] = ROUTES()[0];
      for (let i = 0; i < 32; i++) {
        const res = await post(url, body, tokens.editor);
        expect([i, res.status, res.body.code]).toEqual([i, 403, 'AUTH_GROUP_REQUIRED']);
      }
    }, 60000);
  });

  // ── 1, 5, 6 · an ADMIN still gets both proposals, and they stay proposals ──
  describe('an ADMIN keeps both workflows', () => {
    test('add-zones returns a validated proposal and writes nothing', async () => {
      mockCreate.mockResolvedValue(ZONES_REPLY);
      const snapshot = () => rows('SELECT id, metadata FROM assets WHERE show_id = :show ORDER BY id', { show });
      const before = await snapshot();

      const res = await post(`/api/v1/ui-overlays/${show}/ai/add-zones`, { asset_id: screen }, tokens.admin);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.proposal?.zones)).toBe(true);
      expect(mockCreate).toHaveBeenCalledTimes(1);
      // Proposal only: the asset is untouched (requirement 5).
      expect(await snapshot()).toEqual(before);
    });

    test('fill-content-zone returns a proposal for a real zone and writes nothing', async () => {
      mockCreate.mockResolvedValue(CONTENT_REPLY);
      const before = await rows('SELECT id, metadata FROM assets WHERE show_id = :show ORDER BY id', { show });

      const res = await post(`/api/v1/ui-overlays/${show}/ai/fill-content-zone`,
        { asset_id: screen, zone_id: 'z1' }, tokens.admin);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.proposal?.content_config).toBeTruthy();
      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(await rows('SELECT id, metadata FROM assets WHERE show_id = :show ORDER BY id', { show })).toEqual(before);
    });

    test('the existing validation still rejects what the editor would reject', async () => {
      // Requirement 6: a zone whose action is not on the allowlist, and one
      // running off the screen. The route's own Joi schema and clampZone
      // handle both; ADMIN did not change that path.
      mockCreate.mockResolvedValue({
        content: [{ text: JSON.stringify({ zones: [
          { label: 'Evil', x: 10, y: 10, w: 10, h: 10, action: { type: 'exec_shell', target: 'rm' } },
          { label: 'Off screen', x: 95, y: 95, w: 50, h: 50, action: { type: 'navigate', target: 'chat' } },
        ] }) }],
        usage: { input_tokens: 1, output_tokens: 1 },
      });
      const res = await post(`/api/v1/ui-overlays/${show}/ai/add-zones`, { asset_id: screen }, tokens.admin);
      expect(res.status).toBe(200);
      const zones = res.body.proposal?.zones || [];
      expect(zones.some((z) => z.action?.type === 'exec_shell')).toBe(false);
      for (const z of zones) {
        expect(z.x + z.w).toBeLessThanOrEqual(100);
        expect(z.y + z.h).toBeLessThanOrEqual(100);
      }
    });

    test('an ADMIN\'s bad request still gets the handler\'s own 400, not an authorization answer', async () => {
      const res = await post(`/api/v1/ui-overlays/${show}/ai/add-zones`, {}, tokens.admin);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/asset_id is required/);
      expect(mockCreate).not.toHaveBeenCalled();
    });
  });

  // ── 7, 8 · the probe, and independence from the global guard ───────────
  describe('contracts that must not move', () => {
    test('the post-deploy script\'s unauthenticated probe still answers 401', async () => {
      // scripts/g5-phase4-postdeploy-verification.ps1 sends an
      // unauthenticated POST to add-zones and expects 401. requireAuth
      // answers before authorize, so that expectation is unchanged.
      const res = await request(app).post(`/api/v1/ui-overlays/${show}/ai/add-zones`);
      expect(res.status).toBe(401);
    });

    test('every refusal above was the route\'s, with the global guard off', () => {
      expect(process.env.ADMIN_WRITE_GUARD).toBe('off');
    });

    test('\'AdMiN\' is an ADMIN, as authorize() has always compared groups', async () => {
      mockCreate.mockResolvedValue(ZONES_REPLY);
      const res = await post(`/api/v1/ui-overlays/${show}/ai/add-zones`, { asset_id: screen }, tokens.adminMixed);
      expect(res.status === 401 || res.status === 403).toBe(false);
    });
  });
});
