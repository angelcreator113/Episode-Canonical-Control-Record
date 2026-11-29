'use strict';

/**
 * The overlay-protection rule itself (G1, Evoni 2026-11-29), without a
 * database: what it classifies, and what it does when it cannot ask.
 *
 * "Could not ask" is not "may be deleted" — a failed check must refuse, or a
 * database hiccup becomes a way through the rule.
 */

const {
  protectedOverlaysIn, refuseManagedOverlays, protectUiOverlayAssets,
  ownerWorkflowFor, UiOverlayManagedError, MANAGED_CODE, CHECK_FAILED_MESSAGE,
  PROTECTED_OVERLAY_SQL,
} = require('../../src/utils/uiOverlayAssetProtection');

const ID = '11111111-2222-3333-4444-555555555555';
const OTHER = '66666666-7777-8888-9999-aaaaaaaaaaaa';

/** A sequelize stand-in: `rows` is what the one query returns, or it throws. */
const db = (rows, err = null) => ({
  query: jest.fn(async () => { if (err) throw err; return [rows]; }),
});

const res = () => {
  const r = { statusCode: null, body: null };
  r.status = (s) => { r.statusCode = s; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};

describe('an overlay picture is the generic API\'s to refuse', () => {
  it('asks the assets table, not the request', async () => {
    const sequelize = db([{ id: ID, asset_type: 'UI_OVERLAY', asset_role: 'UI.OVERLAY.NOTIFICATION' }]);
    const found = await protectedOverlaysIn([ID], { sequelize });
    expect(found).toEqual([{ asset_id: ID, workflow: "the show's Overlays" }]);
    const [sql, opts] = sequelize.query.mock.calls[0];
    expect(sql).toContain('FROM assets');
    expect(opts.replacements.ids).toEqual([ID]);
  });

  it('matches an id however it is spelled, because the database would too', async () => {
    const sequelize = db([]);
    await protectedOverlaysIn({ assetIds: [ID.toUpperCase(), `{${OTHER}}`] }, { sequelize });
    expect(sequelize.query.mock.calls[0][1].replacements.ids.sort()).toEqual([ID, OTHER].sort());
  });

  it('finds ids nested anywhere in the request value', async () => {
    const sequelize = db([]);
    await protectedOverlaysIn({ a: { b: [{ c: ID }] } }, { sequelize });
    expect(sequelize.query.mock.calls[0][1].replacements.ids).toEqual([ID]);
  });

  it('asks nothing when the request names no id', async () => {
    const sequelize = db([]);
    expect(await protectedOverlaysIn({ name: 'not an id' }, { sequelize })).toEqual([]);
    expect(sequelize.query).not.toHaveBeenCalled();
  });

  it('refuses the whole list when one of them is an overlay picture', async () => {
    const sequelize = db([{ id: ID, asset_type: 'UI_OVERLAY', asset_role: 'UI.OVERLAY.EPISODE_TITLE_TEXT' }]);
    await expect(refuseManagedOverlays([OTHER, ID], { sequelize })).rejects.toMatchObject({
      status: 409, code: MANAGED_CODE, blocked_by: [{ asset_id: ID, workflow: "the episode's Title overlay" }],
    });
  });

  it('lets an ordinary list through untouched', async () => {
    const sequelize = db([]);
    await expect(refuseManagedOverlays([OTHER], { sequelize })).resolves.toEqual([]);
  });

  it('names the workflow that owns each role, and no asset', () => {
    expect(ownerWorkflowFor({ asset_role: 'UI.OVERLAY.EPISODE_TITLE' })).toMatch(/framed card/i);
    expect(ownerWorkflowFor({ asset_role: 'UI.OVERLAY.EPISODE_TITLE_FLOURISH' })).toMatch(/Title overlay/i);
    expect(ownerWorkflowFor({ asset_role: 'UI.ICON.MAIL' })).toMatch(/Phone Hub/i);
    expect(ownerWorkflowFor({ asset_role: 'UI.OVERLAY.INVITATION' })).toMatch(/Invitation/i);
    expect(ownerWorkflowFor({ asset_type: 'DOCUMENT_OVERLAY', asset_role: 'DOC.PANEL.ONE' })).toMatch(/document/i);
    expect(ownerWorkflowFor({ asset_role: 'UI.OVERLAY.NOTIFICATION' })).toMatch(/Overlays/i);
  });

  it('the predicate covers both types and both role prefixes', () => {
    for (const fragment of ['UI_OVERLAY', 'DOCUMENT_OVERLAY', "asset_role LIKE 'UI.OVERLAY.%'", "asset_role LIKE 'UI.ICON.%'"]) {
      expect(PROTECTED_OVERLAY_SQL).toContain(fragment);
    }
  });

  describe('a check that cannot be made refuses', () => {
    it('the middleware answers 500 and does not call the handler', async () => {
      const sequelize = db(null, new Error('database down'));
      const mw = protectUiOverlayAssets(() => [ID]);
      const r = res();
      const next = jest.fn();
      // The middleware resolves models.sequelize when it runs, so point that
      // at the stub for the call and put it back afterwards.
      const models = require('../../src/models');
      const real = models.sequelize;
      models.sequelize = sequelize;
      try {
        await mw({}, r, next);
      } finally {
        models.sequelize = real;
      }
      expect(next).not.toHaveBeenCalled();
      expect(r.statusCode).toBe(500);
      expect(r.body).toEqual({ success: false, error: CHECK_FAILED_MESSAGE });
    });

    it('the service throws rather than returning "none"', async () => {
      const sequelize = db(null, new Error('database down'));
      await expect(refuseManagedOverlays([ID], { sequelize })).rejects.toThrow('database down');
      await expect(refuseManagedOverlays([ID], { sequelize })).rejects.not.toBeInstanceOf(UiOverlayManagedError);
    });
  });

  it('a soft-deleted overlay still counts as one (the query does not filter deleted_at)', () => {
    expect(PROTECTED_OVERLAY_SQL).not.toContain('deleted_at');
  });
});
