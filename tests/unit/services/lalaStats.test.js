/**
 * services/lalaStats (Task #3164), with a stand-in database: which rows
 * each stat reads, and its fallbacks. The SQL itself runs against the test
 * database in tests/integration/lalaStats.integration.test.js.
 */
jest.mock('../../../src/services/financialTransactionService', () => ({ getCurrentBalance: jest.fn() }));
jest.mock('../../../src/services/pulseFollowers', () => ({ countAt: jest.fn() }));
jest.mock('../../../src/services/lalaFeedProfile', () => ({ lalaProfileId: jest.fn() }));

const { getCurrentBalance } = require('../../../src/services/financialTransactionService');
const { countAt } = require('../../../src/services/pulseFollowers');
const { lalaProfileId } = require('../../../src/services/lalaFeedProfile');
const { statsAt } = require('../../../src/services/lalaStats');

/** A sequelize stand-in: answers by what the SQL reads; records each call. */
function fakeDb({ laterNet = 0, state = { reputation: 7, influence: 6 }, counted = [], uncounted = [] } = {}) {
  const calls = [];
  const query = jest.fn(async (sql, opts) => {
    calls.push({ sql, replacements: opts.replacements, transaction: opts.transaction });
    if (sql.includes('FROM financial_transactions')) return [{ net: String(laterNet) }];
    if (sql.includes('FROM character_state WHERE')) return state ? [state] : [];
    if (sql.includes('FROM character_state_history')) return sql.includes('NOT (') ? uncounted : counted;
    throw new Error(`unexpected SQL: ${sql}`);
  });
  return { db: { sequelize: { query, QueryTypes: { SELECT: 'SELECT' } } }, calls };
}

beforeEach(() => {
  jest.clearAllMocks();
  getCurrentBalance.mockResolvedValue(1550);
  countAt.mockResolvedValue(62500);
  lalaProfileId.mockResolvedValue(42);
});

test('the present: the balance, the state now and the latest follower count; no history read', async () => {
  const { db, calls } = fakeDb();
  const s = await statsAt(db, 'show-1', undefined);
  expect(s).toMatchObject({ at: null, coins: 1550, reputation: 7, influence: 6, scale: 10, followers: { count: 62500 } });
  expect(calls.map((c) => c.sql).some((q) => q.includes('character_state_history') || q.includes('financial_transactions'))).toBe(false);
  // The fifth argument is the optional transaction, undefined here (Phase 1).
  expect(countAt).toHaveBeenCalledWith(db, 'show-1', 42, null, undefined);
});

test("coins at a beat: the balance less the episodes that don't count yet (an episode counts at n × 10 + 7)", async () => {
  const { db, calls } = fakeDb({ laterNet: 1100 });
  expect((await statsAt(db, 'show-1', 25)).coins).toBe(450);
  const ledger = calls.find((c) => c.sql.includes('financial_transactions'));
  expect(ledger.sql).toMatch(/NOT \(COALESCE\(e\.episode_number, 0\) \* 10 \+ 7 <= :at\)/);
  expect(ledger.sql).toMatch(/JOIN episodes e ON e\.id = ft\.episode_id/);   // rows on no episode always count
  expect(ledger.replacements).toEqual({ showId: 'show-1', at: 25 });
});

test('reputation and influence: the last snapshot that counts, else before the first that does not, else now', async () => {
  const snap = (rep, inf, dRep, dInf) => ({ state_after_json: { reputation: rep, influence: inf }, deltas_json: { reputation: dRep, influence: dInf } });
  let { db } = fakeDb({ counted: [snap(5, 4, 2, 2), snap(3, 2, 1, 1)], uncounted: [snap(7, 6, 2, 2)] });
  expect(await statsAt(db, 's', 35)).toMatchObject({ reputation: 5, influence: 4 });
  ({ db } = fakeDb({ counted: [], uncounted: [snap(3, 2, 1, 1), snap(5, 4, 2, 2)] }));
  expect(await statsAt(db, 's', 15)).toMatchObject({ reputation: 2, influence: 1 });
  // Clamped to the 0–10 scale; a stat missing from a snapshot falls through to the next source.
  ({ db } = fakeDb({ counted: [{ state_after_json: { influence: 9 } }], uncounted: [snap(0, 9, 3, 1)] }));
  expect(await statsAt(db, 's', 15)).toMatchObject({ reputation: 0, influence: 9 });
  ({ db } = fakeDb({ state: { reputation: 4, influence: 9 } }));
  expect(await statsAt(db, 's', 15)).toMatchObject({ reputation: 4, influence: 9 });
  ({ db } = fakeDb({ state: null }));
  expect(await statsAt(db, 's', 15)).toMatchObject({ reputation: null, influence: null });
});

test('followers: null before her numbers exist, with no Lala profile, or when the read fails', async () => {
  const { db } = fakeDb();
  countAt.mockResolvedValueOnce(null);
  expect((await statsAt(db, 's', 15)).followers).toBeNull();
  expect(countAt).toHaveBeenLastCalledWith(db, 's', 42, 15, undefined);
  expect((await statsAt(db, 's', 15, { lalaProfileId: null })).followers).toBeNull();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  countAt.mockRejectedValueOnce(new Error('down'));
  expect((await statsAt(db, 's', 15)).followers).toBeNull();
  expect(console.error).toHaveBeenCalledWith('[LalaStats] follower count read failed:', 'down');
});

// Stress on the stats card (Evoni, 2026-10-25): read like reputation and
// influence, from the snapshot of the latest episode that counts.
test('stress: now, and as of a beat from the snapshots', async () => {
  let { db } = fakeDb({ state: { reputation: 7, influence: 6, stress: 3 } });
  expect(await statsAt(db, 's')).toMatchObject({ stress: 3 });
  const snap = (stress, d) => ({ state_after_json: { reputation: 5, influence: 4, stress }, deltas_json: { stress: d } });
  ({ db } = fakeDb({ counted: [snap(6, 2)], uncounted: [snap(4, -2)] }));
  expect(await statsAt(db, 's', 35)).toMatchObject({ stress: 6 });
  ({ db } = fakeDb({ counted: [], uncounted: [snap(4, -2)] }));
  expect(await statsAt(db, 's', 15)).toMatchObject({ stress: 6 });
});

/**
 * Phase 1 (Evoni, 2026-11-30): the readers can join a caller's transaction,
 * so the six queries share one snapshot and the before/after pair describes
 * a single instant. Omitting the transaction changes nothing.
 */
describe('Phase 1: optional transaction threading', () => {
  const T = { THE_TRANSACTION: true };

  test('every query carries the transaction, and the nested readers get it too', async () => {
    const { db, calls } = fakeDb({ laterNet: 20 });
    await statsAt(db, 'show-1', 45, { transaction: T });
    // Each SQL this module issues itself.
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c.transaction).toBe(T);
    // ...and each reader it delegates to.
    expect(getCurrentBalance).toHaveBeenCalledWith(db.sequelize, 'show-1', T);
    expect(lalaProfileId).toHaveBeenCalledWith(db.sequelize, T);
    expect(countAt).toHaveBeenLastCalledWith(db, 'show-1', 42, 45, T);
  });

  test('without a transaction the calls are exactly as before', async () => {
    const { db, calls } = fakeDb({ laterNet: 20 });
    await statsAt(db, 'show-1', 45);
    for (const c of calls) expect(c.transaction).toBeUndefined();
    expect(getCurrentBalance).toHaveBeenCalledWith(db.sequelize, 'show-1', undefined);
  });

  test('in a transaction the queries run one at a time, never overlapping', async () => {
    // One connection cannot run two statements at once; Promise.all on a
    // transaction would interleave them onto the same connection.
    let open = 0;
    let maxOpen = 0;
    const query = jest.fn(async (sql) => {
      open += 1; maxOpen = Math.max(maxOpen, open);
      await new Promise((r) => setTimeout(r, 1));
      open -= 1;
      if (sql.includes('FROM financial_transactions')) return [{ net: '0' }];
      if (sql.includes('FROM character_state WHERE')) return [{ reputation: 7, influence: 6 }];
      if (sql.includes('FROM character_state_history')) return [];
      throw new Error(`unexpected SQL: ${sql}`);
    });
    const db = { sequelize: { query, QueryTypes: { SELECT: 'SELECT' } } };
    await statsAt(db, 'show-1', 45, { transaction: T });
    expect(maxOpen).toBe(1);
  });

  test('a follower count of 0 is a real number, not an absence', async () => {
    countAt.mockResolvedValue(0);
    const { db } = fakeDb();
    const s = await statsAt(db, 'show-1', undefined, { transaction: T });
    expect(s.followers).toEqual({ count: 0, tier: expect.anything() });
  });

  test('a documented absence is null: no Lala profile, or no recorded count', async () => {
    lalaProfileId.mockResolvedValue(null);
    const { db } = fakeDb();
    expect((await statsAt(db, 'show-1', undefined, { transaction: T })).followers).toBeNull();

    lalaProfileId.mockResolvedValue(42);
    countAt.mockResolvedValue(null);
    expect((await statsAt(db, 'show-1', undefined, { transaction: T })).followers).toBeNull();
  });

  test('in a transaction a follower read error is thrown, not turned into null', async () => {
    // Swallowing it would hand back a null drawn from a transaction that
    // PostgreSQL has already aborted (25P02).
    countAt.mockRejectedValue(new Error('relation "pulse_followers" does not exist'));
    const { db } = fakeDb();
    await expect(statsAt(db, 'show-1', undefined, { transaction: T })).rejects.toThrow(/pulse_followers/);
  });

  test('without a transaction the same error is still swallowed, as it always was', async () => {
    countAt.mockRejectedValue(new Error('relation "pulse_followers" does not exist'));
    const { db } = fakeDb();
    expect((await statsAt(db, 'show-1', undefined)).followers).toBeNull();
  });
});
