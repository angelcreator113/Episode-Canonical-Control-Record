'use strict';

const { DEFAULT_STARTING_BALANCE, DEFAULT_GOALS, eventExtrasFor } = require('../utils/financialRates');
const { withTransaction } = require('../utils/withTransaction');
const { wholeCoins } = require('../utils/wholeCoins');
const { countedLedgerRows } = require('../utils/ledgerBalanceFilter');

/**
 * Financial Transaction Service
 *
 * The execution layer for Lala's economy. Converts episode events into
 * actual coin movements:
 *
 *   Episode Finalized
 *     ├→ Deduct event entry cost
 *     ├→ Deduct wardrobe costs (owned items free, rentals cost rental_price)
 *     ├→ Credit event payment (if is_paid)
 *     ├→ Credit content revenue (brand_deal bonus)
 *     ├→ Update character state coins (running balance)
 *     └→ Log each as a transaction record
 */

const { v4: uuidv4 } = require('uuid');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Coins never come from ticking a task (docs/EVENT_EPISODE_FLOW.md §8(bb) T3,
// Task #2263): completed social tasks pay nothing here. Contract pay follows
// deliverable status (§8(z) Law 8), in the deal build.

// ─── GET CURRENT BALANCE ─────────────────────────────────────────────────────

/**
 * Read the starting balance from the Show's metadata JSON. Falls back to the
 * module-level default when the show doesn't override. Used when:
 *  - no transactions exist yet (new show),
 *  - the transactions table is unavailable (legacy envs),
 *  - seeding the first transaction.
 */
async function getStartingBalance(sequelize, showId, transaction = undefined) {
  try {
    const [row] = await sequelize.query(
      `SELECT metadata FROM shows WHERE id = :showId LIMIT 1`,
      { replacements: { showId }, type: sequelize.QueryTypes.SELECT, transaction }
    );
    const meta = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
    const v = Number(meta?.starting_balance);
    if (Number.isFinite(v) && v >= 0) return v;
  } catch { /* fall through to default */ }
  return DEFAULT_STARTING_BALANCE;
}

async function getCurrentBalance(sequelize, showId, transaction = undefined) {
  // With a caller's transaction the ledger read joins their snapshot. A
  // failure then aborts that transaction (25P02), so the fallbacks below
  // cannot run meaningfully and the error is re-thrown for the caller --
  // the same rule the other readers follow (Phase 1, Evoni, 2026-11-30).
  try {
    // Sum the executed transactions that count (§8(aa) M6: a deleted
    // episode's rows stay as history but leave the balance; Task #2267)
    const [row] = await sequelize.query(
      `SELECT
        COUNT(*)::int as tx_count,
        COALESCE(
          SUM(CASE WHEN type = 'income' OR type = 'reward' THEN amount ELSE 0 END) -
          SUM(CASE WHEN type = 'expense' OR type = 'deduction' THEN amount ELSE 0 END),
          0
        ) as balance
      FROM financial_transactions ft
      WHERE ft.show_id = :showId AND ${countedLedgerRows('ft')}`,
      { replacements: { showId }, type: sequelize.QueryTypes.SELECT, transaction }
    );
    const balance = parseFloat(row?.balance) || 0;
    // When the ledger is empty, Lala hasn't earned or spent anything yet —
    // show the starting balance instead of 0 so the UI reflects her seed.
    // Callers that care about "is there a real history" can use the ledger
    // directly; most just want the displayable number.
    if ((row?.tx_count || 0) === 0) {
      return await getStartingBalance(sequelize, showId, transaction);
    }
    // Whole coins (§8(y) Q7), as syncCoinsFromLedger writes them, so every
    // display of Lala's balance shows the same number (Task #2273).
    return wholeCoins(balance);
  } catch (ledgerErr) {
    if (transaction) throw ledgerErr;
    // Table might not exist yet — try character_state_history fallback. Said
    // in the log: the number shown then is not the ledger's (Evoni,
    // 2026-10-07).
    console.error('[FinancialTx] getCurrentBalance: the ledger could not be read, using a fallback:', ledgerErr.message);
    try {
      const [state] = await sequelize.query(
        `SELECT state_after_json FROM character_state_history
         WHERE show_id = :showId AND deleted_at IS NULL
         ORDER BY created_at DESC LIMIT 1`,
        { replacements: { showId }, type: sequelize.QueryTypes.SELECT }
      );
      if (state) {
        const json = typeof state.state_after_json === 'string' ? JSON.parse(state.state_after_json) : state.state_after_json;
        return wholeCoins(parseFloat(json?.coins) || 0);
      }
    } catch (historyErr) {
      console.error('[FinancialTx] getCurrentBalance: the history fallback failed too:', historyErr.message);
    }
    return getStartingBalance(sequelize, showId);
  }
}

/**
 * Lala's balance before an episode (Task #2882, Evoni's choice of 2026-10-11:
 * the "True at beat N" card counts the script's coin changes from here). It
 * is the balance now less this episode's own counted ledger rows, so it stays
 * true after the episode is completed. Rows that carry no episode_id are not
 * the episode's and stay in. Returns null when the ledger cannot be read:
 * the card then says the coins were not read, never a made-up number.
 */
async function getBalanceBeforeEpisode(sequelize, showId, episodeId) {
  try {
    const now = await getCurrentBalance(sequelize, showId);
    const [row] = await sequelize.query(
      `SELECT COALESCE(
          SUM(CASE WHEN type = 'income' OR type = 'reward' THEN amount ELSE 0 END) -
          SUM(CASE WHEN type = 'expense' OR type = 'deduction' THEN amount ELSE 0 END),
          0) AS net
        FROM financial_transactions ft
       WHERE ft.show_id = :showId AND ft.episode_id = :episodeId AND ${countedLedgerRows('ft')}`,
      { replacements: { showId, episodeId }, type: sequelize.QueryTypes.SELECT }
    );
    return wholeCoins(now - (parseFloat(row?.net) || 0));
  } catch (err) {
    console.error('[FinancialTx] getBalanceBeforeEpisode: the ledger could not be read:', err.message);
    return null;
  }
}

/**
 * Seed the starting balance as a real transaction row. Idempotent: if a
 * 'seed' transaction already exists for this show, returns it without making
 * a duplicate. Call this from show-creation or the first-time someone opens
 * the wardrobe so the ledger has a clean origin row instead of treating the
 * starting balance as an invisible baseline.
 *
 * With `transaction`, the check and the insert run in it and a failure throws,
 * so the seed commits or rolls back with the rows it balances
 * (coinLedgerSync; §8(y) Q1–Q2, Task #2246). Without one, a failure is logged
 * and reported in the result, as before.
 */
async function seedStartingBalance(rootSequelize, showId, { transaction = null } = {}) {
  const sequelize = transaction ? withTransaction(rootSequelize, transaction) : rootSequelize;
  try {
    const [existing] = await sequelize.query(
      `SELECT id, amount FROM financial_transactions
       WHERE show_id = :showId AND category = 'seed' AND status = 'executed' AND deleted_at IS NULL
       LIMIT 1`,
      { replacements: { showId }, type: sequelize.QueryTypes.SELECT }
    );
    if (existing) return { seeded: false, existing };

    const amount = wholeCoins(await getStartingBalance(sequelize, showId));
    if (!amount || amount <= 0) return { seeded: false, reason: 'starting_balance is 0' };

    const tx = await logTransaction(sequelize, showId, {
      type: 'income',
      category: 'seed',
      amount,
      description: 'Starting balance',
      source_type: 'show_init',
      source_name: 'Initial grant',
      balance_before: 0,
      balance_after: amount,
      status: 'executed',
      ...(transaction ? { transaction } : {}),
    });
    return { seeded: true, transaction: tx };
  } catch (err) {
    console.warn('[FinancialTx] seedStartingBalance failed:', err.message);
    if (transaction) throw err;
    return { seeded: false, error: err.message };
  }
}

/**
 * Read the show's financial goals (with any `triggered_at` timestamps carried
 * forward from previous crossings). Falls back to DEFAULT_GOALS when the show
 * hasn't configured its own ladder. `triggered_at` is stored on each goal so
 * the milestone check can tell "already fired" from "not yet reached" without
 * scanning the transaction ledger.
 */
async function getFinancialGoals(sequelize, showId) {
  try {
    const [row] = await sequelize.query(
      `SELECT metadata FROM shows WHERE id = :showId LIMIT 1`,
      { replacements: { showId }, type: sequelize.QueryTypes.SELECT }
    );
    const meta = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
    const configured = Array.isArray(meta?.financial_goals) ? meta.financial_goals : null;
    return configured && configured.length ? configured : DEFAULT_GOALS.map(g => ({ ...g, triggered_at: null }));
  } catch {
    return DEFAULT_GOALS.map(g => ({ ...g, triggered_at: null }));
  }
}

/**
 * Persist `triggered_at` for a specific goal back to shows.metadata so it
 * doesn't re-fire on the next transaction. Non-destructive: preserves all
 * other metadata keys. Best-effort — logs and moves on if the update fails.
 */
async function markGoalTriggered(sequelize, showId, goalId, triggeredAt) {
  try {
    const [row] = await sequelize.query(
      `SELECT metadata FROM shows WHERE id = :showId LIMIT 1`,
      { replacements: { showId }, type: sequelize.QueryTypes.SELECT }
    );
    const meta = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : (row?.metadata || {});
    const goals = Array.isArray(meta.financial_goals) && meta.financial_goals.length
      ? meta.financial_goals
      : DEFAULT_GOALS.map(g => ({ ...g, triggered_at: null }));
    const next = goals.map(g => g.id === goalId ? { ...g, triggered_at: triggeredAt } : g);
    const nextMeta = { ...meta, financial_goals: next };
    await sequelize.query(
      `UPDATE shows SET metadata = :meta, updated_at = NOW() WHERE id = :showId`,
      { replacements: { showId, meta: JSON.stringify(nextMeta) } }
    );
  } catch (err) {
    console.warn('[FinancialTx] markGoalTriggered failed:', err.message);
  }
}

/**
 * Milestone engine — after a balance change, fire rewards for any goal
 * whose threshold Lala just crossed upward. One-shot: triggered_at guards
 * against re-firing when balance dips and returns above the threshold.
 *
 * Goals can optionally scope to a specific episode via `goal.episode_id`.
 * When set, the goal only fires if the current transaction is tied to
 * that episode; unscoped goals (episode_id null) fire globally. Lets
 * creators build per-episode money targets ("reach 10k by end of ep 3")
 * alongside show-wide ladder milestones.
 *
 * Returns `{ triggered: [{ goal, payout_tx }] }` so callers (logTransaction,
 * episodeCompletion) can surface the milestone to UI / Feed.
 */
async function checkMilestones(sequelize, showId, oldBalance, newBalance, opts = {}) {
  // Only check on upward crossings — dropping below a threshold is its own
  // narrative (financial pressure) but doesn't un-trigger a milestone.
  if (newBalance <= oldBalance) return { triggered: [] };

  const { episodeId = null, transaction = null } = opts;
  const goals = await getFinancialGoals(sequelize, showId);
  const crossed = goals.filter(g => {
    if (g.triggered_at) return false;
    if (g.threshold <= oldBalance || g.threshold > newBalance) return false;
    // Episode-scoped goals only fire when we're finalizing that exact
    // episode. Unscoped goals (episode_id null/undefined) fire anywhere.
    if (g.episode_id && g.episode_id !== episodeId) return false;
    return true;
  });
  if (!crossed.length) return { triggered: [] };

  const triggered = [];
  for (const goal of crossed) {
    const reward = Number(goal.reward_coins) || 0;
    const tx = await logTransaction(sequelize, showId, {
      type: 'reward',
      category: 'milestone',
      amount: reward,
      description: `Milestone: ${goal.label} — ${goal.description || ''}`.trim(),
      source_type: 'milestone',
      // source_id is a UUID column; goal ids are slugs ('rising-star'), so the
      // id rides in metadata.goal_id. Writing the slug made the insert fail:
      // silently outside a transaction (the payout was never booked), and,
      // inside Finalize/Complete's transaction (§8(x) D2), failing the whole
      // completion (Task #2252).
      source_id: UUID_RE.test(String(goal.id)) ? goal.id : null,
      source_name: goal.label,
      // The episode whose finalize crossed the goal, recorded on the row
      // (Evoni, 2026-11-13) so a later read knows which episode a reward
      // belongs to. In metadata, not episode_id: the reward is the show's
      // money, and stays out of the episode's own income.
      metadata: { goal_id: goal.id, threshold: goal.threshold, ...(episodeId ? { episode_id: episodeId } : {}) },
      status: 'executed',
      ...(transaction ? { transaction } : {}),
    });
    await markGoalTriggered(sequelize, showId, goal.id, new Date().toISOString());
    triggered.push({ goal, payout_tx: tx });
  }
  return { triggered };
}

// ─── LOG A SINGLE TRANSACTION ────────────────────────────────────────────────

async function logTransaction(sequelize, showId, tx) {
  const id = uuidv4();
  // When a Sequelize transaction is passed in, we both run the INSERT inside
  // it AND rethrow on failure so the caller's transaction can roll back.
  // Without this, the outer transaction would commit a half-baked state
  // (e.g. character_state.coins decremented but no ledger row).
  const t = tx.transaction || null;
  let amount = tx.amount;
  try {
    // Whole Prime Coins at the ledger boundary (§8(y) Q7, Task #2246). A
    // non-numeric amount throws here and is handled as a failed insert.
    amount = wholeCoins(tx.amount);
    await sequelize.query(
      `INSERT INTO financial_transactions
       (id, show_id, episode_id, event_id, type, category, amount, description,
        source_type, source_id, source_name, balance_before, balance_after,
        metadata, status, created_at, updated_at)
       VALUES (:id, :showId, :episodeId, :eventId, :type, :category, :amount, :description,
        :sourceType, :sourceId, :sourceName, :balanceBefore, :balanceAfter,
        :metadata, :status, NOW(), NOW())`,
      {
        replacements: {
          id,
          showId,
          episodeId: tx.episode_id || null,
          eventId: tx.event_id || null,
          type: tx.type,
          category: tx.category,
          amount,
          description: tx.description || null,
          sourceType: tx.source_type || null,
          sourceId: tx.source_id || null,
          sourceName: tx.source_name || null,
          balanceBefore: tx.balance_before ?? null,
          balanceAfter: tx.balance_after ?? null,
          metadata: JSON.stringify(tx.metadata || {}),
          status: tx.status || 'executed',
        },
        ...(t ? { transaction: t } : {}),
      }
    );
    return { id, ...tx, amount };
  } catch (err) {
    console.warn('[FinancialTx] Log failed:', err.message);
    if (t) throw err;  // propagate so the outer transaction rolls back
    return null;
  }
}

// normalizePaidFreeFlags lives in src/utils/paidFreeFlags.js (Task #2313)
// and is re-exported here for its existing callers.
const { normalizePaidFreeFlags } = require('../utils/paidFreeFlags');

// ─── FINALIZE EPISODE FINANCIALS ─────────────────────────────────────────────

// Strip the transaction handle from a logged row before it is returned.
function withoutTransaction(row) {
  if (!row) return row;
  const { transaction: _transaction, ...rest } = row;
  return rest;
}

// The wardrobe spends (POST /wardrobe/select, /lock-outfit-atomic,
// /purchase) book their purchases with metadata.flow 'select', 'lock_outfit'
// or 'purchase', and against the episode when made in its context (§8(aa)
// M3, Task #2248). They are the wardrobe's rows, not finalize's, so they
// never make an episode count as finalized (§8(x) D3, Task #2229).
const WARDROBE_SPEND_FLOWS = ['select', 'lock_outfit', 'purchase'];
// The categories finalize itself books for an episode (its steps 3 to 10).
// Deal payouts and content fees (dealPayoutService PAYOUT_CATEGORIES),
// milestone rewards, the seed and manual adjustments are other writers' rows.
const FINALIZE_CATEGORIES = Object.freeze([
  'event_entry', 'wardrobe_rental', 'wardrobe_purchase', 'event_cost',
  'event_spending', 'styling_extras', 'event_payment', 'content_revenue',
]);
const NOT_WARDROBE_SPEND_ROW =
  `COALESCE(metadata->>'flow', '') NOT IN (${WARDROBE_SPEND_FLOWS.map((f) => `'${f}'`).join(', ')})`;

/**
 * The summary of a finalize that already ran, rebuilt from its own ledger
 * rows (FINALIZE_CATEGORIES, never the wardrobe's spend rows). Read only.
 *
 *   summary          the same six fields a fresh finalize returns
 *   balance_before   the balance its first row started from
 *   balance_after    the balance its last row left (before any milestone
 *                    reward, as a fresh finalize reports it)
 *   milestones_triggered    the rewards recorded against this episode
 *                           (metadata.episode_id)
 *   milestone_candidates    the rewards booked before rewards recorded their
 *                           episode that could be this episode's: every one
 *                           this finalize could have paid, by the rule that
 *                           pays them (checkMilestones: the balance rose, and
 *                           old balance < threshold <= new balance). A reward
 *                           whose row has no threshold, and every unrecorded
 *                           reward when this finalize's balance movement
 *                           cannot be rebuilt from its rows, cannot be ruled
 *                           out and is a candidate too. The set errs wide:
 *                           a candidate too many asks a question, a candidate
 *                           too few would store a wrong answer.
 *   milestones_attribution  'recorded', or 'unknown' when there is a
 *                           candidate. Unknown is said, never guessed from a
 *                           timestamp and never counted as none.
 */
async function bookedFinalizeSummary(sequelize, { episodeId, showId, event, balance }) {
  const rows = await sequelize.query(
    `SELECT type, category, amount, balance_before, balance_after
       FROM financial_transactions
      WHERE episode_id = :episodeId AND status = 'executed' AND deleted_at IS NULL
        AND category IN (:categories) AND ${NOT_WARDROBE_SPEND_ROW}`,
    { replacements: { episodeId, categories: FINALIZE_CATEGORIES }, type: sequelize.QueryTypes.SELECT }
  );
  const num = (v) => parseFloat(v) || 0;
  const sum = (list) => list.reduce((s, r) => s + num(r.amount), 0);
  const totalIncome = sum(rows.filter((r) => r.type === 'income' || r.type === 'reward'));
  const totalExpenses = sum(rows.filter((r) => r.type === 'expense' || r.type === 'deduction'));
  // The rows chain: each starts from the balance the one before left. The
  // start is the "before" no row's "after" accounts for; the end likewise.
  const unmatched = (values, against) => {
    const pool = [...against];
    return values.filter((v) => { const i = pool.indexOf(v); if (i >= 0) pool.splice(i, 1); return i < 0; });
  };
  const befores = rows.filter((r) => r.balance_before !== null).map((r) => num(r.balance_before));
  const afters = rows.filter((r) => r.balance_after !== null).map((r) => num(r.balance_after));
  const starts = unmatched(befores, afters);
  const ends = unmatched(afters, befores);
  const [chainStart] = starts;
  const [chainEnd] = ends;
  const balanceBefore = chainStart !== undefined ? chainStart : (befores.length ? befores[0] : balance);
  const balanceAfter = chainEnd !== undefined ? chainEnd : (afters.length ? afters[afters.length - 1] : balance);
  // Is that movement really known? No rows: this finalize moved nothing.
  // Otherwise every row must carry both balances and they must chain into
  // one start and one end (or never move at all).
  const complete = befores.length === rows.length && afters.length === rows.length;
  const still = complete && new Set([...befores, ...afters]).size === 1;
  const rangeKnown = rows.length === 0 || (complete && ((starts.length === 1 && ends.length === 1) || still));

  const rewards = await sequelize.query(
    `SELECT id, amount, source_name, metadata FROM financial_transactions
      WHERE show_id = :showId AND category = 'milestone' AND status = 'executed' AND deleted_at IS NULL
      ORDER BY created_at, id`,
    { replacements: { showId }, type: sequelize.QueryTypes.SELECT }
  );
  const meta = (r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata || {}));
  const recorded = rewards.filter((r) => meta(r).episode_id === episodeId);
  const candidates = [];
  for (const r of rewards) {
    const m = meta(r);
    if (m.episode_id) continue; // recorded: this episode's or another's
    const threshold = thresholdOf(m.threshold);
    let reason = null;
    if (!rangeKnown) reason = 'range_unknown';
    // checkMilestones pays nothing unless the balance rose.
    else if (balanceAfter <= balanceBefore) reason = null;
    else if (threshold === null) reason = 'no_threshold';
    // checkMilestones: old balance < threshold <= new balance.
    else if (balanceBefore < threshold && threshold <= balanceAfter) reason = 'in_range';
    if (reason) {
      candidates.push({
        tx_id: r.id, goal_id: m.goal_id ?? null, label: r.source_name || null,
        threshold, amount: num(r.amount), reason,
      });
    }
  }
  const flags = normalizePaidFreeFlags(event || {});
  return {
    summary: {
      total_income: totalIncome,
      total_expenses: totalExpenses,
      net_profit: totalIncome - totalExpenses,
      wardrobe_cost: sum(rows.filter((r) => r.category === 'wardrobe_purchase' || r.category === 'wardrobe_rental')),
      event_cost: flags.eventCost,
      event_payment: flags.eventPayment,
    },
    balance_before: balanceBefore,
    balance_after: balanceAfter,
    milestones_triggered: recorded.map((r) => ({
      goal: { id: meta(r).goal_id, label: r.source_name, threshold: meta(r).threshold, reward_coins: num(r.amount) },
      payout_tx: { id: r.id, amount: num(r.amount) },
    })),
    milestone_candidates: candidates,
    milestones_attribution: candidates.length ? 'unknown' : 'recorded',
  };
}

// A reward row's recorded threshold, or null when the row carries none that
// can be compared (missing, empty, not a number).
function thresholdOf(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Execute all financial transactions for an episode.
 * Called when an episode is finalized/filmed.
 *
 * @param {string} episodeId
 * @param {string} showId
 * @param {object} sequelize
 * @param {object} [options]
 * @param {boolean} [options.dryRun] compute the transactions and summary
 *   without writing anything (no ledger rows, no episode totals, no history
 *   row, no milestones). episodeCompletionService uses it to refuse, before
 *   any write, a completion that would take coins below zero (Task #1933).
 * @returns {object} { transactions, summary, balance_before, balance_after }
 */
async function finalizeEpisodeFinancials(episodeId, showId, sequelize, { dryRun = false, transaction = null, compensation = undefined, actor = null } = {}) {
  // One transaction, under a lock on the episode row (§8(x) D2, Task #2228):
  // a failure writes nothing, and two finalizes of one episode run one after
  // the other, so the second sees the first's rows and books nothing. A
  // caller that already holds a transaction (completeEpisode) passes it.
  //
  // D1 (§8(x), §8(y) Q6; Task #2247): run alone, it then recomputes
  // character_state.coins from the ledger in the same transaction, and
  // refuses (InsufficientCoinsError, everything rolled back) when its rows
  // would take Lala below zero. A caller that passes its own transaction
  // (completeEpisode) books more rows after this, so it syncs and checks
  // itself.
  if (!dryRun && !transaction) {
    return sequelize.transaction(async (t) => {
      const result = await finalizeEpisodeFinancials(episodeId, showId, sequelize, { transaction: t, compensation, actor });
      if (result.already_finalized) return result;
      const { syncCoinsFromLedger } = require('./coinLedgerSync');
      const { InsufficientCoinsError } = require('./coinBalanceGuard');
      const { balance } = await syncCoinsFromLedger(sequelize, showId, { transaction: t });
      const net = (result.summary?.total_income || 0) - (result.summary?.total_expenses || 0);
      if (balance < 0 && net < 0) {
        throw new InsufficientCoinsError({ needed: -net, have: balance - net, action: 'finalize_financials' });
      }
      return { ...result, coins_after: balance };
    });
  }
  const rootSequelize = sequelize;
  if (transaction) {
    sequelize = withTransaction(rootSequelize, transaction);
    await sequelize.query(`SELECT id FROM episodes WHERE id = :episodeId FOR UPDATE`, { replacements: { episodeId } });
    // Reopened terms (Reopen ruling, §8(cc); Task #2378): nothing books on
    // terms that are still changing. Checked under the episode lock, which
    // the reopen also takes, so a reopen and a finalize never interleave.
    if (!dryRun) {
      const { assertEpisodeTermsNotReopened } = require('../utils/eventTermsLock');
      await assertEpisodeTermsNotReopened(rootSequelize, episodeId, { transaction });
      // A second event with commitments is not booked by this pipeline yet
      // (services/episodeSecondaryEvents): nothing books for the episode.
      await require('./episodeSecondaryEvents').assertNoUnsupportedSecondaryObligations(rootSequelize, episodeId, { transaction, doing: 'be finalized' });
    }
    // Then the show (D1, Task #2247): episode before show, the order every
    // ledger writer keeps. This also seeds an unseeded ledger, so the
    // balance read below includes Lala's starting bankroll.
    if (!dryRun) {
      const { lockLedgerBalance } = require('./coinLedgerSync');
      await lockLedgerBalance(rootSequelize, showId, { transaction });
    }
  }

  // 1. Check if already finalized (finalize's own rows, not the outfit lock's).
  // A deliverable's content fee (dealPayoutService.bookContentFee) carries the
  // episode but is booked on approval, which can come before finalize: by
  // itself it is not a finalize (Evoni, 2026-11-13). Counting it made finalize
  // skip its own rows, so the episode's costs were never charged. category is
  // NOT NULL, so the comparison never drops a row. The shared predicate is
  // left as it is: the terms reopen still counts a content fee as booked money.
  const [existingTx] = await sequelize.query(
    `SELECT COUNT(*) as cnt FROM financial_transactions
     WHERE episode_id = :episodeId AND status = 'executed' AND deleted_at IS NULL
       AND ${NOT_WARDROBE_SPEND_ROW} AND category <> 'content_fee'`,
    { replacements: { episodeId }, type: sequelize.QueryTypes.SELECT }
  ).catch(() => [{ cnt: 0 }]);

  if (parseInt(existingTx?.cnt) > 0) {
    // Already finalized — return existing summary
    const [rows] = await sequelize.query(
      `SELECT type, category, amount, description, source_name, created_at
       FROM financial_transactions
       WHERE episode_id = :episodeId AND status = 'executed' AND deleted_at IS NULL
       ORDER BY created_at`,
      { replacements: { episodeId } }
    );
    const balance = await getCurrentBalance(sequelize, showId);
    const [bookedEvent] = await sequelize.query(
      `SELECT * FROM world_events WHERE id = ${require('../utils/episodeEventSql').EPISODE_EVENT_ID_SQL}`,
      { replacements: { episodeId }, type: sequelize.QueryTypes.SELECT }
    );
    return {
      already_finalized: true,
      transactions: rows || [],
      balance: balance,
      // What the finalize that already ran booked, read back from the ledger
      // (Evoni, 2026-11-13), so a completion that follows stores the same
      // totals a direct completion does. Nothing is booked here.
      ...(await bookedFinalizeSummary(sequelize, { episodeId, showId, event: bookedEvent, balance })),
    };
  }

  // 2. Load the episode's event: its brief's, else the first stamped (Task #1917)
  const [event] = await sequelize.query(
    `SELECT * FROM world_events WHERE id = ${require('../utils/episodeEventSql').EPISODE_EVENT_ID_SQL}`,
    { replacements: { episodeId }, type: sequelize.QueryTypes.SELECT }
  ).catch(() => []);

  // 3. The outfit. The one locked in the episode's styling game (its
  //    approved episode_wardrobe links) when there is one; else the outfit
  //    saved on the event. Finalize charged only the event's outfit, so a
  //    dress chosen in the event's picker was charged although Lala wore
  //    the one locked in the game (Evoni, 2026-10-05). The Money page's
  //    estimate lists the same charges (episodeLookCharges).
  const tq = transaction ? { transaction } : {};
  const { loadLookPieces, boughtPieceIds: loadBoughtPieceIds, lookCharges } = require('./episodeLookCharges');
  const outfitPieces = await loadLookPieces(sequelize, { episodeId, event, transaction });

  // Pieces Lala has already paid for: any counted wardrobe_purchase row of
  // the show for the piece, from any spend (select, lock-outfit, purchase)
  // or an earlier finalize. The event's outfit_pieces snapshot can still say
  // is_owned: false for them, so without this finalize would charge a second
  // time (§8(z) Law 4, "Purchased things cost money once"; §8(x) D3;
  // Task #2248).
  const boughtPieceIds = await loadBoughtPieceIds(sequelize, { showId, episodeId, pieces: outfitPieces });

  // 5. Get current balance
  let balance = await getCurrentBalance(sequelize, showId);
  const balanceBefore = balance;
  const transactions = [];

  const addTx = async (tx) => {
    // Rounded before the running balance, so a dry run books the same whole
    // amounts as the real run (§8(y) Q7).
    if (Number.isFinite(Number(tx.amount))) tx.amount = wholeCoins(tx.amount);
    tx.balance_before = balance;
    if (tx.type === 'income' || tx.type === 'reward') {
      balance += parseFloat(tx.amount);
    } else {
      balance -= parseFloat(tx.amount);
    }
    balance = Math.max(0, Math.round(balance * 100) / 100);
    tx.balance_after = balance;
    tx.episode_id = episodeId;
    tx.event_id = event?.id || null;
    if (dryRun) { transactions.push(tx); return; }
    // With the transaction named, a failed INSERT throws and rolls back.
    const logged = await logTransaction(sequelize, showId, transaction ? { ...tx, transaction } : tx);
    if (logged) transactions.push(withoutTransaction(logged));
  };

  // Compensation eligibility (A2; services/startOfferDecision): the event's
  // payment is brand income, owed only under an accepted agreement. Asked
  // here, after the episode and ledger locks and with the offer rows locked,
  // so the answer and the rows below are one decision; a caller that has
  // already asked under the same locks (completeEpisode) passes its answer.
  // Unresolved ownership with terms throws 409 OFFER_RESOLUTION_REQUIRED and
  // the whole finalize rolls back. A dry run locks nothing and never throws.
  // Lala's own costs below are not compensation and book either way.
  const eligibility = compensation !== undefined ? compensation : (event
    ? await require('./startOfferDecision').resolveEventCompensation(rootSequelize, {
      event, transaction, lock: !dryRun && !!transaction, throwIfUnresolved: !dryRun,
    })
    : null);
  const incomeOwed = !eligibility || eligibility.owed === true;
  const withheld = [];

  if (event) {
    const { isPaid, isDeal, eventCost, eventPayment } = normalizePaidFreeFlags(event);

    // 6. Event entry cost (expense). Never for a deal event (eventCost 0).
    if (eventCost > 0) {
      await addTx({
        type: 'expense', category: 'event_entry', amount: eventCost,
        description: `Entry cost for "${event.name}"`,
        source_type: 'event', source_id: event.id, source_name: event.name,
      });
    }

    // 7. Wardrobe costs (expense — skip gifted/borrowed/owned), one rule
    //    with the Money page's estimate (episodeLookCharges.lookCharges).
    const chargedPieceIds = [];
    for (const { category, piece, amount } of lookCharges(outfitPieces, boughtPieceIds)) {
      if (category === 'wardrobe_rental') {
        await addTx({
          type: 'expense', category: 'wardrobe_rental', amount,
          description: `Rental: ${piece.name}`,
          source_type: 'wardrobe', source_id: piece.id, source_name: piece.name,
          metadata: { tier: piece.tier, brand: piece.brand },
        });
      } else {
        // The story price, coin_cost, as select, purchase and lock charge
        // (Task #2346). A snapshot written before coin_cost was stored has
        // none and keeps the old fallback to price.
        await addTx({
          type: 'expense', category: 'wardrobe_purchase', amount,
          description: `Purchase: ${piece.name}`,
          source_type: 'wardrobe', source_id: piece.id, source_name: piece.name,
          metadata: { tier: piece.tier, brand: piece.brand },
        });
        chargedPieceIds.push(String(piece.id));
      }
    }
    // A piece finalize paid for is Lala's (§8(z) Law 4, "Purchased things
    // cost money once"): the styling game decides by is_owned, so without
    // this the next episode offered it at its price again and Lock charged
    // a second time (Evoni, 2026-10-05).
    const ownIds = chargedPieceIds.filter((id) => UUID_RE.test(id));
    if (!dryRun && ownIds.length > 0) {
      await sequelize.query(
        'UPDATE wardrobe SET is_owned = true, updated_at = NOW() WHERE id IN (:ownIds)',
        { replacements: { ownIds }, ...tq }
      );
    }

    // 8. Extras. A legacy event pays them as one styling_extras row, by
    // prestige (eventExtrasFor, financialRates.js). A deal event pays its
    // itemised costs instead (deal build PR 4, Task #2365;
    // docs/DEAL_DESIGN.md §5, Law 7): one expense per row Lala pays, each
    // naming its row (Law 13). Rows the host or brand pays are comped and
    // never charged (Law 6), and nothing is charged for cost_coins.
    if (isDeal) {
      const { listEventCosts, chargeableCosts } = require('./eventCostsService');
      const costs = await listEventCosts(sequelize, event.id, { transaction });
      for (const cost of chargeableCosts(costs)) {
        await addTx({
          type: 'expense', category: 'event_cost', amount: cost.amount,
          description: `${cost.label || cost.kind} for "${event.name}"`,
          source_type: 'event_cost', source_id: cost.id, source_name: event.name,
          metadata: { kind: cost.kind, paid_by: cost.paid_by, label: cost.label || null },
        });
      }
    }

    // 8b. Event spending (the event cost split ruling, 2026-09-30): the
    // episode's Money tab lines, one expense each (category event_spending,
    // naming its line; Law 13). A legacy event's styling_extras lump is
    // charged only for an episode that never had lines (started before the
    // split): lines drafted at Start Episode replace it, and deleting them
    // all does not bring it back.
    const {
      listSpending, chargeableSpending, hadSpendingLines, SPENDING_CATEGORY,
    } = require('./episodeSpendingService');
    const spending = await listSpending(sequelize, episodeId, { transaction });
    for (const line of chargeableSpending(spending)) {
      await addTx({
        type: 'expense', category: SPENDING_CATEGORY, amount: line.total,
        description: `${line.label}${line.quantity > 1 ? ` × ${line.quantity}` : ''} at "${event.name}"`,
        source_type: 'event_spending', source_id: line.id, source_name: event.name,
        metadata: { label: line.label, quantity: line.quantity, unit_price: line.unit_price },
      });
    }
    if (!isDeal && !(await hadSpendingLines(sequelize, episodeId, { transaction }))) {
      const { drinks, valet, photo_booth: photoBooth } = eventExtrasFor(event);
      const extras = drinks + valet + photoBooth;
      if (extras > 0) {
        await addTx({
          type: 'expense', category: 'styling_extras', amount: extras,
          description: `Styling, transport & extras (drinks ${drinks}, valet ${valet}${photoBooth > 0 ? `, photo ${photoBooth}` : ''})`,
          source_type: 'event', source_id: event.id, source_name: event.name,
        });
      }
    }

    // 9. Event payment (income — if is_paid), when it is owed.
    if (isPaid && eventPayment > 0 && !incomeOwed) {
      withheld.push({ category: 'event_payment', amount: wholeCoins(eventPayment) });
    } else if (isPaid && eventPayment > 0) {
      await addTx({
        type: 'income', category: 'event_payment', amount: eventPayment,
        description: `Payment for "${event.name}"`,
        source_type: 'event', source_id: event.id, source_name: event.name,
      });
    }

    // 10. Brand deal content revenue bonus
    if (event.event_type === 'brand_deal' && eventPayment > 0) {
      const contentBonus = Math.round(eventPayment * 0.1);
      if (contentBonus > 0 && !incomeOwed) {
        withheld.push({ category: 'content_revenue', amount: contentBonus });
      } else if (contentBonus > 0) {
        await addTx({
          type: 'income', category: 'content_revenue', amount: contentBonus,
          description: `Brand deal content fee for ${event.host_brand || event.name}`,
          source_type: 'event', source_id: event.id, source_name: event.name,
        });
      }
    }
  }

  // 12. Update episode financial totals
  const totalIncome = transactions.filter(t => t.type === 'income' || t.type === 'reward').reduce((s, t) => s + parseFloat(t.amount), 0);
  const totalExpenses = transactions.filter(t => t.type === 'expense' || t.type === 'deduction').reduce((s, t) => s + parseFloat(t.amount), 0);
  const netProfit = totalIncome - totalExpenses;

  // What was not booked and why, for the caller's record; null for an event
  // with no offer linked, whose money is as it always was.
  const compensationRecord = eligibility && eligibility.linked
    ? { owed: eligibility.owed === true, reason: eligibility.reason, owner: eligibility.owner, offers: eligibility.offers, withheld }
    : null;

  if (dryRun) {
    return {
      dry_run: true,
      transactions,
      summary: { total_income: totalIncome, total_expenses: totalExpenses, net_profit: netProfit },
      balance_before: balanceBefore,
      balance_after: balance,
      compensation: compensationRecord,
    };
  }

  try {
    await sequelize.query(
      `UPDATE episodes SET total_income = :income, total_expenses = :expenses,
       financial_score = :score, updated_at = NOW()
       WHERE id = :episodeId`,
      { replacements: {
        income: totalIncome, expenses: totalExpenses,
        score: netProfit >= 0 ? 7 : netProfit >= -200 ? 5 : 3,
        episodeId,
      }}
    );
  } catch (err) {
    // Inside the transaction a failure here must roll everything back.
    if (transaction) throw err;
    console.warn('[FinancialTx] episode totals update failed:', err.message);
  }

  // 13. Update character_state_history with new coin balance
  try {
    await sequelize.query(
      `INSERT INTO character_state_history
       (id, show_id, character_key, episode_id, source, deltas_json, state_after_json, notes, created_at)
       VALUES (:id, :showId, 'lala', :episodeId, 'computed',
        :deltas, :stateAfter, :notes, NOW())`,
      { replacements: {
        id: uuidv4(),
        showId,
        episodeId,
        deltas: JSON.stringify({ coins: netProfit }),
        stateAfter: JSON.stringify({ coins: balance }),
        notes: `Financial finalization: +${totalIncome} income, -${totalExpenses} expenses = ${netProfit >= 0 ? '+' : ''}${netProfit} net`,
      }}
    );
  } catch (err) {
    if (transaction) throw err;
    console.warn('[FinancialTx] CSH update failed:', err.message);
  }

  // Income withheld by a finalize run on its own is recorded in the audit
  // trail in this transaction (a completion records its own, with the deal
  // payouts it withheld too).
  if (transaction && compensation === undefined && withheld.length > 0) {
    const { logger: audit } = require('../middleware/auditLog');
    await audit.logActionInTransaction(transaction, actor?.id ?? null, 'compensation_withheld', 'episode', episodeId, {
      show_id: showId, event_id: event?.id || null, at: 'finalize', reason: eligibility.reason,
      opportunity_id: eligibility.owner?.id || null, opportunity_status: eligibility.owner?.status || null, withheld,
    });
  }

  return {
    transactions,
    compensation: compensationRecord,
    summary: {
      total_income: totalIncome,
      total_expenses: totalExpenses,
      net_profit: netProfit,
      wardrobe_cost: transactions.filter(t => t.category === 'wardrobe_purchase' || t.category === 'wardrobe_rental').reduce((s, t) => s + parseFloat(t.amount), 0),
      event_cost: normalizePaidFreeFlags(event).eventCost,
      event_payment: normalizePaidFreeFlags(event).eventPayment,
    },
    balance_before: balanceBefore,
    balance_after: balance,
    // Milestones crossed in this episode. Checked on the full episode net
    // (before → after) so a single episode can fire multiple milestones if
    // Lala jumps from "rising-star" straight past "it-girl". Each entry has
    // { goal, payout_tx } and the payout is already in the ledger.
    milestones_triggered: await (async () => {
      const result = await checkMilestones(sequelize, showId, balanceBefore, balance, { episodeId, transaction });
      // Feed integration — one post per milestone reached, plus an
      // aggregate big-spend post when the episode moved a lot of coins.
      // Wrapped in try/catch so a feed-table issue can't 500 the
      // finalize endpoint. Inside a transaction the posts run after it
      // commits, outside it (Task #2252): the feed writers swallow their
      // own SQL errors, and a swallowed error inside the transaction left
      // it aborted, so its COMMIT silently rolled the money back (a
      // standalone finalize) or failed the next statement (Complete).
      // Posting after commit also means no post for money that rolled back.
      const postToFeed = async (sequelize) => {
        const feed = require('./financialFeedService');
        if (result.triggered.length > 0) {
          await feed.postMilestoneReached(sequelize, showId, result.triggered, { episodeId });
        }
        const goals = await getFinancialGoals(sequelize, showId);
        const nextGoal = [...goals].sort((a, b) => a.threshold - b.threshold).find(g => !g.triggered_at);
        await feed.postBigSpend(sequelize, showId, {
          wardrobe_cost: parseFloat(event?.outfit_score?.outfit_cost) || 0,
          event_cost: parseFloat(event?.cost_coins) || 0,
        }, balance, {
          episodeId,
          eventId: event?.id,
          nextGoalThreshold: nextGoal?.threshold,
        });
      };
      const postSafely = () => postToFeed(rootSequelize).catch((feedErr) => {
        console.warn('[finalizeEpisodeFinancials] feed post failed:', feedErr.message);
      });
      if (transaction && typeof transaction.afterCommit === 'function') {
        transaction.afterCommit(postSafely);
      } else {
        await postSafely();
      }
      return result.triggered.map((t) => ({ ...t, payout_tx: withoutTransaction(t.payout_tx) }));
    })(),
  };
}

// ─── GET FINANCIAL LEDGER ────────────────────────────────────────────────────

/**
 * Get the running financial ledger for a show — all transactions across episodes.
 */
async function getFinancialLedger(showId, sequelize, options = {}) {
  const limit = options.limit || 100;
  const episodeId = options.episodeId || null;

  const whereClause = episodeId
    ? 'WHERE ft.show_id = :showId AND ft.episode_id = :episodeId AND ft.deleted_at IS NULL'
    : 'WHERE ft.show_id = :showId AND ft.deleted_at IS NULL';
  const replacements = episodeId ? { showId, episodeId, limit } : { showId, limit };

  // Every row stays listed, as history; `counted` says whether it counts
  // toward Lala's balance (§8(aa) M6: not voided, not a deleted episode's).
  const [rows] = await sequelize.query(
    `SELECT ft.*, e.title as episode_title, e.episode_number,
       (${countedLedgerRows('ft')}) AS counted
     FROM financial_transactions ft
     LEFT JOIN episodes e ON e.id = ft.episode_id
     ${whereClause}
     ORDER BY ft.created_at DESC
     LIMIT :limit`,
    { replacements }
  );

  const balance = await getCurrentBalance(sequelize, showId);

  // Totals over the rows that count, not over the listed page (Task #2273).
  const [totalsRow] = await sequelize.query(
    `SELECT
       COALESCE(SUM(CASE WHEN ft.type IN ('income', 'reward') THEN ft.amount ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN ft.type IN ('expense', 'deduction') THEN ft.amount ELSE 0 END), 0) AS expenses
     FROM financial_transactions ft
     ${whereClause} AND ${countedLedgerRows('ft')}`,
    { replacements, type: sequelize.QueryTypes.SELECT }
  );
  const income = Number(totalsRow?.income) || 0;
  const expenses = Number(totalsRow?.expenses) || 0;

  // Episode-level summary: each live episode's counted ledger rows. The
  // episodes.total_* columns are finalize's own rows only (no outfit-lock
  // purchases, no voids), so they are not read here.
  const [episodeSummary] = await sequelize.query(
    `SELECT e.id, e.episode_number, e.title,
       COALESCE(SUM(CASE WHEN ft.type IN ('income', 'reward') THEN ft.amount ELSE 0 END), 0) as total_income,
       COALESCE(SUM(CASE WHEN ft.type IN ('expense', 'deduction') THEN ft.amount ELSE 0 END), 0) as total_expenses,
       e.financial_score
     FROM episodes e
     LEFT JOIN financial_transactions ft
       ON ft.episode_id = e.id AND ft.show_id = :showId AND ${countedLedgerRows('ft')}
     WHERE e.show_id = :showId AND e.deleted_at IS NULL
     GROUP BY e.id, e.episode_number, e.title, e.financial_score
     ORDER BY e.episode_number`,
    { replacements: { showId } }
  ).catch((err) => {
    console.error('[getFinancialLedger] episode summary failed:', err.message);
    return [[]];
  });

  return {
    transactions: rows || [],
    balance,
    totals: { income, expenses, net: income - expenses },
    episode_summary: episodeSummary || [],
    count: (rows || []).length,
  };
}

module.exports = {
  getCurrentBalance,
  getBalanceBeforeEpisode,
  getStartingBalance,
  seedStartingBalance,
  getFinancialGoals,
  markGoalTriggered,
  checkMilestones,
  logTransaction,
  finalizeEpisodeFinancials,
  getFinancialLedger,
  normalizePaidFreeFlags,
  NOT_WARDROBE_SPEND_ROW,
  FINALIZE_CATEGORIES,
};
