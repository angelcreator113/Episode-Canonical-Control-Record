/**
 * Permanent regression coverage for how .github/workflows/deploy-dev.yml
 * delivers the checkpoint script to the dev box -- and for what it does NOT
 * deliver.
 *
 * Asserted from the workflow text, in the style of
 * tests/unit/guards/intakeGateWorkflow.test.js and the other
 * workflowDeploy*.test.js files in this directory. No workflow is dispatched and
 * no deployment is performed.
 *
 * Defects this protects against:
 *   - The checkpoint script being staged but not hashed, or hashed but not
 *     verified on the box, so an unverified script could run as postgres.
 *   - restore-local-db.sh being delivered or invoked by the automated path. The
 *     owner's decision is that it stays outside automated delivery and
 *     execution; the only mention in the workflow must be the comment recording
 *     that decision.
 *   - The deployment attempt identity not reaching the installer, which is what
 *     keeps a re-deploy of one revision from reading the previous attempt's
 *     migration-state record.
 *   - A safeguard the dev deploy already had being dropped while this was wired
 *     in.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const WF = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-dev.yml'), 'utf8');

describe('checkpoint script delivery', () => {
  test('it is staged alongside the other on-box scripts', () => {
    // One cp stages all four, from the same tooling checkout, so the checkpoint
    // script cannot come from the revision being deployed.
    const cp = WF.split('\n').find((l) => l.trim().startsWith('cp tooling/scripts/dev-db/'));
    expect(cp).toBeDefined();
    for (const f of ['install-dev-app.sh', 'deploy-dev-box.sh', 'preflight-dev-deploy.sh', 'checkpoint-local-db.sh']) {
      expect(cp).toContain(`tooling/scripts/dev-db/${f}`);
    }
    expect(cp.trim().endsWith('out/')).toBe(true);
  });

  test('it is covered by SHA256SUMS', () => {
    const line = WF.split('\n').find((l) => l.includes('tee SHA256SUMS'));
    expect(line).toBeDefined();
    expect(line).toContain('checkpoint-local-db.sh');
  });

  test('its digest is verified on the box before it is used', () => {
    // The on-box check pipes the expected digests into `sha256sum -c -`; the
    // checkpoint script's own digest is one of them.
    const check = WF.split('\n').find((l) => l.includes('| sha256sum -c -'));
    expect(check).toBeDefined();
    expect(check).toContain('$CKPT_SHA');
    expect(check).toContain('checkpoint-local-db.sh');
    // And the orchestrator is given the digest to re-check before it runs it.
    const invoke = WF.split('\n').find((l) => l.includes("bash '$D/deploy-dev-box.sh'"));
    expect(invoke).toContain("CHECKPOINT_SCRIPT_SHA256='$CKPT_SHA'");
    // The fetch happens before the verification, and the run after it.
    const fetchAt = WF.indexOf("-o '$D/checkpoint-local-db.sh'");
    const verifyAt = WF.indexOf('| sha256sum -c -');
    const runAt = WF.indexOf("bash '$D/deploy-dev-box.sh'");
    expect(verifyAt).toBeGreaterThan(fetchAt);
    expect(runAt).toBeGreaterThan(verifyAt);
  });

  test('it is fetched by a presigned URL like the other scripts', () => {
    expect(WF).toMatch(/ckpt:checkpoint-local-db\.sh/);
    expect(WF).toMatch(/ckpt_sha/);
  });

  test('it is passed to the orchestrator', () => {
    const invoke = WF.slice(WF.indexOf('deploy-dev-box.sh'));
    expect(invoke).toMatch(/CHECKPOINT_SCRIPT/);
  });
});

describe('the restore script is not delivered or invoked', () => {
  test('every mention of it is a comment recording that decision', () => {
    const mentions = WF.split('\n').filter((l) => l.includes('restore-local-db.sh'));
    expect(mentions.length).toBeGreaterThan(0);
    for (const line of mentions) expect(line.trim().startsWith('#')).toBe(true);
    expect(mentions.join(' ')).toMatch(/NOT (copied|delivered)/);
  });

  test('no step copies, presigns, fetches or runs it', () => {
    const code = WF.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toContain('restore-local-db.sh');
  });

  test('no automatic restoration, promotion or refresh is wired in', () => {
    const code = WF.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/CUTOVER|PROMOTE|REPLACE_LIVE/);
    expect(code).not.toMatch(/refresh-dev-db/);
  });
});

describe('deployment attempt identity reaches the box', () => {
  test('the attempt id is the workflow run and its attempt number', () => {
    expect(WF).toMatch(/DEPLOY_ATTEMPT_ID:\s*\$\{\{\s*github\.run_id\s*\}\}-\$\{\{\s*github\.run_attempt\s*\}\}/);
  });

  test('the state file name carries the attempt id', () => {
    // The deploy directory is named after the revision, so without this a
    // re-deploy of one revision finds the previous attempt's record in place.
    expect(WF).toMatch(/RECOVERY_STATE_FILE=.*migration-state-\$DEPLOY_ATTEMPT_ID\.txt/);
  });

  test('the preflight result file is passed so its verdict is machine-readable', () => {
    expect(WF).toMatch(/PREFLIGHT_RESULT_FILE=/);
  });
});

describe('the existing dev-deploy safeguards are still in place', () => {
  test('the workflow is manual only', () => {
    expect(WF).toMatch(/workflow_dispatch:/);
    expect(WF).not.toMatch(/^\s{2}(push|schedule|pull_request):/m);
  });

  test('the commit to deploy is still chosen by the selection script', () => {
    expect(WF).toMatch(/select-deploy-commit\.sh/);
  });

  test('it still runs in the development environment', () => {
    expect(WF).toMatch(/environment:\s*\n\s*name:\s*development/);
  });

  test('concurrent deploys are still serialized and not cancelled', () => {
    // This, not the execution id, is what keeps two deploys from overlapping.
    // The execution id only tells two executions apart after the fact.
    expect(WF).toMatch(/group:\s*deploy-dev/);
    expect(WF).toMatch(/cancel-in-progress:\s*false/);
  });

  test('the production environment is not referenced', () => {
    expect(WF).not.toMatch(/name:\s*production/);
  });
});
