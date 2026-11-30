/**
 * 20261130120000-add-episode-stats-panel (Stats Panel Phase 2): the two
 * episode columns that keep the generated panel and what it was drawn from.
 * A recorder stands in for queryInterface; no database.
 */
const migration = require('../../../src/migrations/20261130120000-add-episode-stats-panel');

function makeQI({ episodes = true } = {}) {
  const statements = [];
  const query = jest.fn(async (sql, opts = {}) => {
    const flat = String(sql).replace(/\s+/g, ' ').trim();
    if (/to_regclass/.test(flat)) {
      const wanted = opts.replacements.name;
      return [[{ reg: wanted === 'public.episodes' && episodes ? 'episodes' : null }], {}];
    }
    statements.push(flat);
    return [[], 0];
  });
  return { qi: { sequelize: { query } }, statements };
}

const COLUMNS = ['stats_panel_asset_id', 'stats_panel_fingerprint'];

describe('episodes stats panel columns', () => {
  test('up adds both columns, nullable, with no default and no foreign key', async () => {
    const { qi, statements } = makeQI();
    await migration.up(qi);
    expect(statements).toEqual([
      'ALTER TABLE episodes ADD COLUMN IF NOT EXISTS stats_panel_asset_id UUID',
      'ALTER TABLE episodes ADD COLUMN IF NOT EXISTS stats_panel_fingerprint TEXT',
    ]);
    for (const s of statements) {
      expect(s).not.toMatch(/NOT NULL|DEFAULT|REFERENCES/);
    }
  });

  test('a re-run is safe: every statement is IF NOT EXISTS', async () => {
    const { qi, statements } = makeQI();
    await migration.up(qi);
    await migration.up(qi);
    expect(statements).toHaveLength(4);
    for (const s of statements) expect(s).toContain('IF NOT EXISTS');
  });

  test('down drops both, in the reverse order, and tolerates their absence', async () => {
    const { qi, statements } = makeQI();
    await migration.down(qi);
    expect(statements).toEqual([
      'ALTER TABLE episodes DROP COLUMN IF EXISTS stats_panel_fingerprint',
      'ALTER TABLE episodes DROP COLUMN IF EXISTS stats_panel_asset_id',
    ]);
  });

  test('up then down leaves the table as it was: every column added is dropped again', async () => {
    const { qi, statements } = makeQI();
    await migration.up(qi);
    await migration.down(qi);
    const named = (verb) => statements
      .filter((s) => s.includes(verb))
      .map((s) => s.match(/IF (?:NOT )?EXISTS (\w+)/)[1]);
    expect(named('ADD COLUMN')).toEqual(COLUMNS);
    expect(named('DROP COLUMN')).toEqual([...COLUMNS].reverse());
  });

  test('with no episodes table it does nothing, either way', async () => {
    const up = makeQI({ episodes: false });
    await migration.up(up.qi);
    expect(up.statements).toEqual([]);
    const down = makeQI({ episodes: false });
    await migration.down(down.qi);
    expect(down.statements).toEqual([]);
  });
});
