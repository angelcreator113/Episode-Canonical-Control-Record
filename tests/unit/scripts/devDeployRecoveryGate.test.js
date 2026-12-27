/**
 * Permanent regression coverage for the pre-migration recovery gate in
 * scripts/dev-db/install-dev-app.sh.
 *
 * WHAT THE GATE DOES. A deploy carrying a pending migration takes a checkpoint,
 * verifies the integrity of that archive, prints six distinctions, and then
 * STOPS. It does not migrate. Integrity of the new archive, an earlier
 * restoration of the same database verified by the owner, and the synthetic
 * validation of the recovery capability are three real pieces of evidence, and
 * none of them is evidence that THIS archive restores.
 *
 * WHY THIS FILE EXISTS. An earlier revision of this branch printed "4 restoration
 * of the checkpoint just created: NOT ESTABLISHED" and then migrated anyway, on
 * items 1 to 3 plus the deployment approval. The output was honest about the
 * missing evidence and the control flow ignored it, which is the silent
 * substitution the policy forbids -- made harder to see, not easier, by the
 * truthful label above it. These tests assert the control flow, and separately
 * assert that the wording agrees with it.
 *
 * Deploys with NO pending migration are unaffected: the stage does not run for
 * them. That is asserted here too, so the gate cannot quietly grow into a block
 * on every deploy.
 *
 * No database, no deployment, no pm2, no network.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const INSTALLER = path.join(ROOT, 'scripts/dev-db/install-dev-app.sh');
const PREFLIGHT = path.join(ROOT, 'scripts/dev-db/preflight-dev-deploy.sh');
const RUNBOOK = path.join(ROOT, 'docs/runbooks/dev-environment.md');

const SRC = fs.readFileSync(INSTALLER, 'utf8');
const PRE = fs.readFileSync(PREFLIGHT, 'utf8');
const DOC = fs.readFileSync(RUNBOOK, 'utf8');
const LINES = SRC.split('\n');

const lineOf = (needle) => LINES.findIndex((l) => l.includes(needle));
// The scripts wrap one sentence across several `echo "..."` lines, so a phrase
// is matched against the ECHOED TEXT joined back together -- collapsing newlines
// alone would leave `" echo "` sitting in the middle of every sentence.
const spoken = (text) => text
  .split('\n')
  .map((l) => {
    const m = l.match(/^\s*echo\s+"(.*)"\s*$/) || l.match(/^\s*echo\s+'(.*)'\s*$/);
    return m ? m[1] : '';
  })
  .join(' ')
  .replace(/\s+/g, ' ');
const SRC_SPOKEN = spoken(SRC);
const PRE_SPOKEN = spoken(PRE);
const DOC_FLAT = DOC.replace(/\s+/g, ' ');

describe('the recovery gate refuses migration', () => {
  test('the refusal exists and is unconditional', () => {
    const at = lineOf('== MIGRATION REFUSED: the checkpoint just created has not been restored');
    expect(at).toBeGreaterThan(-1);
    // The refusal is not inside an `if`: the lines before it in its own block
    // are echoes, and the exit follows directly.
    const after = LINES.slice(at, at + 12).join('\n');
    expect(after).toMatch(/exit 1/);
  });

  test('it happens BEFORE migration execution', () => {
    const refusal = lineOf('MIGRATION REFUSED: checkpoint-specific recovery evidence is absent');
    const step = lineOf('step "pending migrations against the LOCAL database"');
    const migrate = LINES.map((l, i) => (l.includes('migrate-local-db.sh') ? i : -1))
      .filter((i) => i > -1)
      .pop();
    expect(refusal).toBeGreaterThan(-1);
    expect(step).toBeGreaterThan(refusal);
    expect(migrate).toBeGreaterThan(refusal);
  });

  test('the only branch around the refusal is the pending-migration one', () => {
    // The refusal sits inside `if [ "${RECOVERY_REQUIRED:-}" = "1" ]`, which is
    // what makes a deploy with no pending migration unaffected. Within that
    // branch nothing further guards the exit: the echoes and `exit 1` are at one
    // level, with no nested if, else or case between them.
    const stageOpen = lineOf('if [ "${RECOVERY_REQUIRED:-}" = "1" ]; then');
    const refusal = lineOf('== MIGRATION REFUSED: the checkpoint just created has not been restored');
    const exitAt = LINES.findIndex((l, i) => i > refusal && /^\s*exit 1\s*$/.test(l));
    expect(stageOpen).toBeGreaterThan(-1);
    expect(refusal).toBeGreaterThan(stageOpen);
    expect(exitAt).toBeGreaterThan(refusal);
    const block = LINES.slice(refusal, exitAt).join('\n');
    expect(block).not.toMatch(/^\s*(if|else|elif|case)\b/m);
    // And the stage's closing `fi` comes after the exit, so the exit is inside it.
    const closing = LINES.findIndex((l, i) => i > exitAt && /^fi$/.test(l));
    expect(closing).toBeGreaterThan(exitAt);
  });

  test('the refusal precedes the migration step in execution order', () => {
    const exitAt = lineOf('MIGRATION REFUSED: checkpoint-specific recovery evidence is absent');
    const step = lineOf('step "pending migrations against the LOCAL database"');
    expect(step).toBeGreaterThan(exitAt);
    const between = LINES.slice(exitAt, step).join('\n');
    expect(between).toMatch(/^\s*exit 1\s*$/m);
  });

  test('item 5 reads as refused, not as given', () => {
    expect(SRC).toContain('5 authorization to migrate ......................................... REFUSED: 4 is required and absent');
    expect(SRC).not.toMatch(/5 authorization to migrate.*given by 1-3/);
  });

  test('item 4 still states plainly that it is not established', () => {
    expect(SRC).toContain('4 restoration of THE CHECKPOINT JUST CREATED ....................... NOT ESTABLISHED');
  });

  test('item 6 keeps the recovery decision with the owner', () => {
    expect(SRC).toMatch(/6 authorization to perform an actual recovery .* NOT GIVEN; the owner's, one action at a time/);
  });

  test('the refusal names the retained recovery point and the uninstalled revision', () => {
    const at = lineOf('== MIGRATION REFUSED: the checkpoint just created has not been restored');
    const block = LINES.slice(at, at + 10).join('\n');
    expect(block).toMatch(/Recovery point kept at/);
    expect(block).toMatch(/not deleted/);
    expect(block).toMatch(/is NOT installed/);
    expect(block).toMatch(/Nothing was migrated/);
    expect(block).toMatch(/The database is as it was/);
  });

  test('it names the two ways forward and decides neither', () => {
    const at = lineOf('== MIGRATION REFUSED: the checkpoint just created has not been restored');
    const block = spoken(LINES.slice(at, at + 14).join('\n'));
    expect(block).toMatch(/restored and verified by the owner/);
    expect(block).toMatch(/accept migrating without that evidence/);
    expect(block).toMatch(/will not decide either/);
  });
});

describe('the gate has no override', () => {
  test('no flag, variable or argument turns the refusal off', () => {
    const code = SRC.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    for (const name of [
      'ALLOW_MIGRATE', 'SKIP_RECOVERY', 'FORCE_MIGRATE', 'IGNORE_RECOVERY',
      'RECOVERY_OVERRIDE', 'BYPASS_RECOVERY', 'ACCEPT_RISK',
    ]) {
      expect(code).not.toContain(name);
    }
  });

  test('the source records that the absence is deliberate', () => {
    expect(SRC).toMatch(/NO flag, environment variable or/);
  });

  test('no other script supplies one either', () => {
    const boxCode = fs.readFileSync(path.join(ROOT, 'scripts/dev-db/deploy-dev-box.sh'), 'utf8')
      .split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-dev.yml'), 'utf8');
    for (const name of ['ALLOW_MIGRATE', 'SKIP_RECOVERY', 'FORCE_MIGRATE', 'BYPASS_RECOVERY']) {
      expect(boxCode).not.toContain(name);
      expect(wf).not.toContain(name);
    }
  });
});

describe('prior evidence does not stand in for checkpoint-specific evidence', () => {
  test('the owner verification is still required, and is still not enough', () => {
    // Both halves matter: a missing verification refuses earlier, and a present
    // one does not authorize the migration.
    expect(SRC).toMatch(/RECOVERY REFUSED: no owner-verified restoration is on file/);
    const verifiedAt = lineOf('RECOVERY REFUSED: no owner-verified restoration is on file');
    const refusalAt = lineOf('== MIGRATION REFUSED: the checkpoint just created has not been restored');
    expect(refusalAt).toBeGreaterThan(verifiedAt);
  });

  test('a verification of a different database is refused', () => {
    expect(SRC).toMatch(/the owner's verified restoration was of a different database/);
  });

  test('no age policy was invented for that evidence', () => {
    // An owner verification age policy was invented once and removed; the owner
    // has approved no such policy.
    expect(SRC).not.toMatch(/MAX_AGE/);
    expect(PRE).not.toMatch(/MAX_AGE/);
    expect(DOC).not.toMatch(/MAX_AGE/);
  });

  test('the integrity check is labelled as integrity and prerequisites only', () => {
    expect(SRC).toMatch(/INTEGRITY AND PREREQUISITES ONLY/);
  });

  test('the preflight says plainly that its checks do not authorize the migration', () => {
    expect(PRE_SPOKEN).toMatch(/does not authorize the migration/);
    expect(PRE_SPOKEN).toMatch(/deploy carrying a pending migration takes its checkpoint and then stops/);
    expect(PRE_SPOKEN).toMatch(/not evidence about the checkpoint this deploy is about to take/);
  });
});

describe('the gate runs only for a deploy that would migrate', () => {
  test('the recovery stage is reached only when there are pending migrations', () => {
    expect(SRC).toMatch(/RECOVERY_REQUIRED/);
    // The preflight's recovery prerequisites are likewise gated on PENDING.
    expect(PRE).toMatch(/PENDING/);
  });

  test('the checkpoint is taken before the gate, not after it', () => {
    const checkpoint = lineOf('CHECKPOINT OK');
    const refusal = lineOf('== MIGRATION REFUSED: the checkpoint just created has not been restored');
    expect(checkpoint).toBeGreaterThan(-1);
    expect(refusal).toBeGreaterThan(checkpoint);
  });
});

describe('the wording agrees with the executable behaviour', () => {
  test('the runbook says a pending migration does not migrate', () => {
    expect(DOC).toMatch(/a deploy carrying a pending migration does not migrate/);
  });

  test('the runbook prints item 5 as refused, matching the script', () => {
    expect(DOC).toMatch(/refused, because 4 is required/);
  });

  test('the runbook says there is no override', () => {
    expect(DOC).toMatch(/no flag, variable or argument/);
  });

  test('the runbook names the two owner decisions, and neither as automatic', () => {
    expect(DOC).toMatch(/restore and verify the checkpoint it just took/);
    expect(DOC).toMatch(/accept migrating without that evidence/);
  });

  test('the runbook does not promise that historical evidence unblocks a deploy', () => {
    expect(DOC).not.toMatch(/once the owner's historical verification is on file[^.]*migrat/i);
  });

  test('the runbook says a deploy with no pending migration is unaffected', () => {
    expect(DOC).toMatch(/no pending migration is unaffected/);
  });

  test('the runbook states both terminal states and the transition rule', () => {
    expect(DOC).toMatch(/terminal and neither can become the other/);
  });
});
