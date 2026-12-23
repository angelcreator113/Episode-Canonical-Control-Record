// ============================================================================
// The Diagnostics workflow (F-Tools-2, Evoni's ruling 2026-10-29).
// ============================================================================
// Level 1, standing read-only production checks. These tests prove, without
// touching AWS, the box or production:
//   1. the workflow, the SSM document and the scripts agree on one fixed list
//      of checks, and nothing else can be passed in;
//   2. the IAM policy allows only reads (plus SendCommand for the diagnostics
//      document) and explicitly denies object reads, secrets and writes;
//   3. nothing a check prints reaches the public Actions log: the collect step
//      prints only a size and an exit code, and publish.sh only a path and a
//      checksum, and refuses a repository that is not private;
//   4. output is masked (keys, tokens, passwords, emails, IPs);
//   5. the self-test reports PASS only when IAM refuses, and FAIL otherwise;
//   6. the read-only database role in sql/readonly-role.sql refuses every
//      write (against a scratch database, when TEST_DATABASE_URL is set).
// `aws`, `pm2`, `curl`, `systemctl` and `id` are stubs on PATH; the real ones
// are never called.
// ============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const DIAG = path.join(ROOT, 'scripts', 'diagnostics');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'diagnostics.yml'), 'utf8');
const SSM_DOC = JSON.parse(fs.readFileSync(path.join(DIAG, 'ssm-document.json'), 'utf8'));
const POLICY = JSON.parse(fs.readFileSync(path.join(DIAG, 'iam', 'readonly-permissions-policy.json'), 'utf8'));
const TRUST = JSON.parse(fs.readFileSync(path.join(DIAG, 'iam', 'readonly-trust-policy.json'), 'utf8'));
const RUNNER = fs.readFileSync(path.join(DIAG, 'runner.sh'), 'utf8');
const ONBOX = fs.readFileSync(path.join(DIAG, 'on-box.sh'), 'utf8');
const { redact } = require('../../../scripts/diagnostics/redact');
const dbCheck = require('../../../scripts/diagnostics/db-check');

const SHA = 'a'.repeat(40);
const NODE_DIR = path.dirname(process.execPath);
const BOX_CHECKS = ['health', 'deploy-state', 'app-logs', 'worker-logs', 'nginx-logs', 'db', 'db-schema', 'db-counts',
  'db-season-integrity', 'self-test', 'archive-integrity', 'db-snapshot'];
// What a session may dispatch. db-snapshot is schedule-only (F-Tools-2 Amendment 1 §2), so it is a
// runner check but never a dispatch option.
const ALL_CHECKS = ['overview', 'health', 'deploy-state', 'app-logs', 'worker-logs', 'nginx-logs', 'db', 'db-schema',
  'db-counts', 'db-season-integrity', 'aws-infra', 's3-config', 'cognito-config', 'self-test', 'archive-integrity'];
const RUNNER_CHECKS = [...ALL_CHECKS, 'db-snapshot'];
// Values in the shapes the masking must catch. None may appear in any output.
const SECRET_KEY_ID = `AKIA${'Q'.repeat(16)}`;
const SECRETS = [SECRET_KEY_ID, 'hunter2-password', 'person@example.com', '203.0.113.9', 'sk-ant-api03-abcdefghijkl'];

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'diag-test-')); }

/** Writes an executable stub into dir. */
function stub(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  fs.chmodSync(p, 0o755);
  return p;
}

/** The lines of a step's `run: |` block, de-indented. */
function stepRun(name) {
  const lines = WORKFLOW.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at === -1) throw new Error(`step not found: ${name}`);
  const runAt = lines.findIndex((l, i) => i > at && /^\s+run: \|$/.test(l));
  const indent = lines[runAt].match(/^\s*/)[0].length;
  const out = [];
  for (const l of lines.slice(runAt + 1)) {
    if (l.trim() && l.match(/^\s*/)[0].length <= indent) break;
    out.push(l.slice(indent + 2));
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
describe('one fixed list of checks', () => {
  test('the workflow starts by hand or from its one daily schedule, on main, when DIAG_ENABLED, in prod-readonly', () => {
    const triggers = WORKFLOW.split('\n').filter((l) => /^ {2}[a-z_]+:/.test(l) && WORKFLOW.indexOf(l) < WORKFLOW.indexOf('\npermissions:'))
      .map((l) => l.trim().replace(/:.*/, ''));
    expect(triggers).toEqual(['schedule', 'workflow_dispatch']);
    expect([...WORKFLOW.matchAll(/^\s+- cron: '([^']+)'$/gm)].map((m) => m[1])).toEqual(['17 6 * * *']);
    expect(WORKFLOW).not.toMatch(/^\s+(push|pull_request|pull_request_target|workflow_run):/m);
    expect(WORKFLOW).toContain("    if: vars.DIAG_ENABLED == 'true' && github.ref == 'refs/heads/main'");
    expect(WORKFLOW).toContain('    environment: prod-readonly');
    expect(WORKFLOW).not.toMatch(/environment: production/);
  });

  test('the dispatch input is a choice whose options are exactly the runner checks', () => {
    const opts = WORKFLOW.split('options:\n')[1].split('\n\n')[0].split('\n')
      .map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
    expect(WORKFLOW).toMatch(/type: choice/);
    expect(opts).toEqual(ALL_CHECKS);
    expect(opts).not.toContain('db-snapshot');
    expect(RUNNER).toContain(`  ${RUNNER_CHECKS.join('|')}) ;;`);
  });

  test('a scheduled run is always the snapshot; the runner refuses the snapshot from any other event', () => {
    expect(WORKFLOW).toContain("      CHECK: ${{ github.event_name == 'schedule' && 'db-snapshot' || inputs.check }}");
    expect(RUNNER).toMatch(/if \[ "\$CHECK" = "db-snapshot" \] && \[ "\$\{GITHUB_EVENT_NAME:-\}" != "schedule" \]; then/);
  });

  test('the SSM document accepts exactly the on-box checks, a full SHA and the snapshot page numbers, and nothing else', () => {
    expect(Object.keys(SSM_DOC.parameters).sort()).toEqual(['check', 'page', 'run', 'sha']);
    expect(SSM_DOC.parameters.page.allowedPattern).toBe('^[0-9]{1,3}$');
    expect(SSM_DOC.parameters.run.allowedPattern).toBe('^[0-9]{1,20}$');
    expect(SSM_DOC.parameters.check.allowedValues).toEqual(BOX_CHECKS);
    expect(SSM_DOC.parameters.sha.allowedPattern).toBe('^[0-9a-f]{40}$');
    expect(ONBOX).toContain(`  ${BOX_CHECKS.join('|')}) ;;`);
  });

  test('the SSM document runs as ubuntu, only scripts from a commit on origin/main, with a short timeout', () => {
    const [step] = SSM_DOC.mainSteps;
    expect(SSM_DOC.mainSteps).toHaveLength(1);
    expect(step.action).toBe('aws:runShellScript');
    expect(Number(step.inputs.timeoutSeconds)).toBeLessThanOrEqual(120);
    const cmd = step.inputs.runCommand.join('\n');
    expect(cmd).toMatch(/^sudo -u ubuntu -H bash -c /);
    expect(cmd).toContain('git merge-base --is-ancestor {{ sha }} origin/main');
    expect(cmd).toContain('git archive {{ sha }} scripts/diagnostics');
    expect(cmd).toContain('on-box.sh" {{ check }} {{ sha }} {{ page }} {{ run }}');
    // It never checks out, resets or pulls the live tree.
    expect(cmd).not.toMatch(/git (checkout|reset|pull|merge |clean)/);
  });

  test('every runner box() call names an on-box check', () => {
    const calls = [...RUNNER.matchAll(/(?:^|;|\$\()\s*box ([a-z-]+|"\$CHECK")/gm)].map((m) => m[1]);
    expect(calls).toContain('db-snapshot');
    expect(calls.length).toBeGreaterThan(3);
    for (const c of calls.filter((x) => x !== '"$CHECK"')) expect(BOX_CHECKS).toContain(c);
  });
});

// ---------------------------------------------------------------------------
describe('the read-only role', () => {
  const allows = POLICY.Statement.filter((s) => s.Effect === 'Allow');
  const allowed = allows.flatMap((s) => s.Action);
  const denied = POLICY.Statement.filter((s) => s.Effect === 'Deny').flatMap((s) => s.Action);

  test('only a job in the prod-readonly environment of this repository can assume it', () => {
    const [st] = TRUST.Statement;
    expect(TRUST.Statement).toHaveLength(1);
    expect(st.Action).toBe('sts:AssumeRoleWithWebIdentity');
    expect(st.Condition.StringEquals['token.actions.githubusercontent.com:sub'])
      .toBe('repo:angelcreator113/Episode-Canonical-Control-Record:environment:prod-readonly');
    expect(st.Condition.StringEquals['token.actions.githubusercontent.com:aud']).toBe('sts.amazonaws.com');
    expect(JSON.stringify(TRUST)).not.toMatch(/StringLike|\*/);
  });

  test('every allowed action is a read, except SendCommand for the diagnostics document', () => {
    for (const a of allowed) {
      if (a === 'ssm:SendCommand') continue;
      expect(a).toMatch(/^[a-z0-9-]+:(Describe|List|Get)[A-Za-z]*$/);
      expect(a).not.toMatch(/\*/);
    }
    const send = allows.find((s) => [].concat(s.Action).includes('ssm:SendCommand'));
    expect([].concat(send.Action)).toEqual(['ssm:SendCommand']);
    expect(send.Resource).toEqual([
      'arn:aws:ssm:us-east-1:637423256673:document/PrimeStudios-Diagnostics',
      'arn:aws:ec2:us-east-1:637423256673:instance/<EC2_INSTANCE_ID>',
    ]);
    expect(JSON.stringify(send)).not.toMatch(/AWS-RunShellScript|document\/\*/);
  });

  test('nothing allowed can read an object, a secret, a parameter, users, or a function', () => {
    for (const a of allowed) {
      expect(a).not.toMatch(/^s3:GetObject|^secretsmanager:|^ssm:GetParameter|^kms:|^iam:|^lambda:/);
      expect(a).not.toMatch(/^cognito-idp:(ListUsers|Admin|DescribeUserPoolClient)/);
      expect(a).not.toMatch(/^ec2:(DescribeInstanceAttribute|GetPasswordData|GetConsoleOutput)$/);
    }
  });

  test('an explicit Deny covers object reads, secrets, shell sessions, IAM and every write family', () => {
    for (const a of ['s3:GetObject*', 's3:Put*', 's3:Delete*', 'ssm:GetParameter*', 'ssm:StartSession',
      'secretsmanager:GetSecretValue', 'kms:Decrypt', 'iam:*', 'sts:AssumeRole', 'ec2:DescribeInstanceAttribute',
      'lambda:GetFunction*', 'cognito-idp:Admin*', 'cognito-idp:ListUsers', 'cognito-idp:DescribeUserPoolClient',
      'rds:Create*', 'rds:Modify*', 'rds:Delete*', 'ec2:Stop*', 'ec2:Terminate*', 'ec2:Modify*', 'sqs:ReceiveMessage']) {
      expect(denied).toContain(a);
    }
    expect(POLICY.Statement.find((s) => s.Effect === 'Deny').Resource).toBe('*');
  });

  test('the workflow assumes it for 15 minutes as diag-<run id>, with OIDC, and holds no stored key', () => {
    expect(WORKFLOW).toContain('role-to-assume: ${{ secrets.AWS_READONLY_ROLE_ARN }}');
    expect(WORKFLOW).toContain('role-session-name: diag-${{ github.run_id }}');
    expect(WORKFLOW).toContain('role-duration-seconds: 900');
    expect(WORKFLOW).toMatch(/permissions:\n {6}contents: read\n {6}id-token: write/);
    expect(WORKFLOW).not.toMatch(/aws-access-key-id|aws-secret-access-key|AWS_SECRET_ACCESS_KEY/);
    expect(WORKFLOW).not.toMatch(/secrets\.AWS_ROLE_ARN/); // the Deploy role
  });
});

// ---------------------------------------------------------------------------
describe('masking', () => {
  test('keys, tokens, passwords, connection strings, emails and IPs are masked', () => {
    const text = [
      `aws key ${SECRET_KEY_ID} and ASIA${'R'.repeat(16)}`,
      'DB_PASSWORD=hunter2-password',
      '"password": "hunter2-password", "apiKey": "abc123"',
      'Authorization: Bearer abc.def.ghi-123456',
      'postgres://admin:hunter2-password@db.internal:5432/x',
      'jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4',
      'from person@example.com at 203.0.113.9',
      'https://bucket.s3.amazonaws.com/k?X-Amz-Signature=deadbeefdeadbeef&X-Amz-Credential=AKIAxyz',
      'key sk-ant-api03-abcdefghijkl, ghp_abcdefghijklmnopqrstuvwxyz12',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----',
    ].join('\n');
    const out = redact(text);
    for (const s of [...SECRETS, 'abc123', 'abc.def.ghi-123456', 'eyJhbGci', 'deadbeef', 'ghp_', 'b3BlbnNzaC1rZXk', 'RRRRRRRR']) {
      expect(out).not.toContain(s);
    }
    expect(out).toContain('[aws-key-id]');
    expect(out).toContain('[email]');
    expect(out).toContain('[ip]');
    expect(out).toContain('[private-key]');
  });

  test('ordinary diagnostic text passes unchanged', () => {
    const text = 'episode-api-prod-hotfix: online; restarts 3; memory 210 MB\nmigrations: 211 applied; 0 pending';
    expect(redact(text)).toBe(text);
  });

  test('long lines are cut and the total is capped', () => {
    expect(redact('x'.repeat(1000))).toMatch(/^x{400} …\[cut\]$/);
    const out = redact(Array(100).fill('y'.repeat(100)).join('\n'), 2000);
    expect(Buffer.byteLength(out)).toBeLessThan(2100);
    expect(out).toMatch(/output cut at 2000 bytes/);
  });
});

// ---------------------------------------------------------------------------
describe('on-box.sh (the server half)', () => {
  function box(check, { env = {}, setup } = {}) {
    const tmp = tmpdir();
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    stub(bin, 'id', 'case "$1" in -u) echo 1000 ;; -un) echo ubuntu ;; *) echo "uid=1000(ubuntu)" ;; esac');
    stub(bin, 'systemctl', 'echo active');
    const app = path.join(tmp, 'app');
    fs.mkdirSync(path.join(app, 'logs'), { recursive: true });
    if (setup) setup({ tmp, bin, app });
    const res = spawnSync('bash', [path.join(DIAG, 'on-box.sh'), check, env.SHA || SHA], {
      env: { PATH: `${bin}:${NODE_DIR}:/usr/bin:/bin`, HOME: tmp, NVM_DIR: path.join(tmp, 'nvm'), APP_DIR: app, NGINX_LOG_DIR: path.join(tmp, 'nginx'), ...env },
      encoding: 'utf8',
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    return res;
  }

  test.each([
    ['an unknown check', 'rm-rf', {}],
    ['a short SHA', 'health', { SHA: 'abc123' }],
    ['a Claude Code session', 'health', { CLAUDECODE: '1' }],
  ])('refuses %s', (_, check, env) => {
    const res = box(check, { env });
    expect(res.status).toBe(2);
    expect(res.stdout).toMatch(/^REFUSED/);
  });

  test('refuses to run as root', () => {
    const res = box('health', { setup: ({ bin }) => stub(bin, 'id', 'case "$1" in -u) echo 0 ;; *) echo root ;; esac') });
    expect(res.status).toBe(2);
    expect(res.stdout).toMatch(/REFUSED: run as ubuntu/);
  });

  test('app-logs prints the log tails with secrets and personal data masked', () => {
    const res = box('app-logs', {
      setup: ({ app }) => {
        fs.writeFileSync(path.join(app, 'logs', 'error.log'),
          `ok line\nError: login failed for person@example.com from 203.0.113.9 password=hunter2-password key ${SECRET_KEY_ID}\n`);
        fs.writeFileSync(path.join(app, 'logs', 'out.log'), 'server listening\n');
      },
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('login failed for [email] from [ip]');
    expect(res.stdout).toContain('server listening');
    for (const s of SECRETS.slice(0, 4)) expect(res.stdout).not.toContain(s);
  });

  test('health works while the API is down, prints only chosen pm2 fields, and reports the failure', () => {
    const res = box('health', {
      setup: ({ bin }) => {
        stub(bin, 'pm2', `echo '[{"name":"episode-api-prod-hotfix","pm2_env":{"status":"errored","restart_time":15,"DB_PASSWORD":"hunter2-password","ANTHROPIC_API_KEY":"sk-ant-api03-abcdefghijkl"},"monit":{"memory":0,"cpu":0}}]'`);
        stub(bin, 'curl', 'echo "curl: (7) Failed to connect to localhost port 3000"; printf "\\n000"');
      },
    });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('episode-api-prod-hotfix: errored; restarts 15');
    expect(res.stdout).toContain('http status: 000');
    expect(res.stdout).toContain('nginx: active');
    expect(res.stdout).toMatch(/on-box result: problems found/);
    expect(res.stdout).not.toContain('hunter2-password');
    expect(res.stdout).not.toContain('sk-ant');
  });

  test('db reports "not configured" (and fails) when the read-only credential file is missing', () => {
    const res = box('db');
    expect(res.status).toBe(1);
    expect(res.stdout).toMatch(/not configured: .*\.episode-readonly\.env does not exist/);
  });

  test('output is capped below the SSM limit', () => {
    const res = box('app-logs', {
      setup: ({ app }) => fs.writeFileSync(path.join(app, 'logs', 'error.log'), `${'z'.repeat(390)}\n`.repeat(200)),
    });
    expect(Buffer.byteLength(res.stdout)).toBeLessThan(24000);
  });
});

// ---------------------------------------------------------------------------
// A stub `aws` that answers like IAM with the read-only policy applied: reads
// succeed, everything the self-test probes is refused unless ALLOW_<OP>=1.
const AWS_STUB = `
echo "$*" >>"$CALLS"
op="$1 $2"
deny() { echo "An error occurred (AccessDenied) when calling the $2 operation: User is not authorized to perform $1:$2 with an explicit deny" >&2; exit 254; }
case "$op" in
  "sts get-caller-identity") echo "arn:aws:sts::637423256673:assumed-role/PrimeStudios-ReadOnly-GHA/diag-42" ;;
  "ssm describe-instance-information") echo "\${PING:-Online}" ;;
  "ssm send-command")
    case "$*" in *AWS-RunShellScript*) deny ssm SendCommand ;; esac
    echo cmd-123 ;;
  "ssm get-command-invocation")
    case "$*" in
      *"Query Status"*|*"--query Status"*) echo Success ;;
      *StandardOutputContent*) printf 'PASS runs as ubuntu\\nleak ${SECRET_KEY_ID} person@example.com\\n' ;;
      *) echo None ;;
    esac ;;
  "s3api list-objects-v2")
    case "$*" in
      *"Contents[0].Key"*)
        [ -n "\${LIST_FAIL:-}" ] && deny s3 ListBucket
        [ -n "\${LIST_EMPTY:-}" ] && { echo None; exit 0; }
        [ -n "\${LIST_MULTILINE:-}" ] && { printf 'media/clip.mp4\\nNone\\n'; exit 0; }
        case "$*" in
          *"--max-keys 1 --no-paginate"*) echo "media/clip.mp4" ;;
          *) printf 'media/clip.mp4\\nNone\\n' ;;
        esac ;;
      *) echo 1 ;;
    esac ;;
  "s3api put-object") [ -n "\${ALLOW_PUT:-}" ] && { echo '{"ETag":"x"}'; exit 0; }; deny s3 PutObject ;;
  "s3api get-object"|"s3api head-object")
    [ -n "\${READ_NOT_FOUND:-}" ] && { echo "An error occurred (NoSuchKey) when calling the $2 operation" >&2; exit 254; }
    [ -n "\${ALLOW_READ:-}" ] && { echo '{}'; exit 0; }
    if [ "$2" = head-object ]; then
      [ -n "\${HEAD_UNEXPECTED:-}" ] && { echo 'Connection timed out at https://example.test/media/clip.mp4' >&2; exit 255; }
      echo "An error occurred (\${HEAD_CODE:-403}) when calling the HeadObject operation\${HEAD_RETRY:-}: \${HEAD_MESSAGE:-Forbidden}" >&2
      exit 254
    fi
    [ -n "\${GET_HTTP_403:-}" ] && { echo 'An error occurred (403) when calling the GetObject operation: Forbidden' >&2; exit 254; }
    case "$*" in
      *$'\\n'*) echo "An error occurred (NoSuchKey) when calling the $2 operation" >&2; exit 254 ;;
    esac
    deny s3 "$2" ;;
  "s3api delete-object") deny s3 "$2" ;;
  "ssm get-parameter") deny ssm GetParameter ;;
  "secretsmanager get-secret-value") deny secretsmanager GetSecretValue ;;
  "ec2 stop-instances") echo "An error occurred (UnauthorizedOperation) when calling the StopInstances operation" >&2; exit 254 ;;
  "ec2 describe-instance-attribute") deny ec2 DescribeInstanceAttribute ;;
  "rds create-db-snapshot")
    [ -n "\${ALLOW_SNAPSHOT:-}" ] && { echo "An error occurred (DBInstanceNotFound) when calling the CreateDBSnapshot operation" >&2; exit 254; }
    deny rds CreateDBSnapshot ;;
  "rds modify-db-instance") deny rds ModifyDBInstance ;;
  "iam list-users") deny iam ListUsers ;;
  "lambda list-functions") deny lambda ListFunctions ;;
  "cognito-idp list-users") deny cognito-idp ListUsers ;;
  "cognito-idp describe-user-pool-client") deny cognito-idp DescribeUserPoolClient ;;
  *) echo "{}" ;;
esac
`;

function runner(check, env = {}) {
  const tmp = tmpdir();
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  stub(bin, 'aws', AWS_STUB);
  stub(bin, 'curl', 'printf \'{"status":"ok"}\\n200 0.1s\'');
  const calls = path.join(tmp, 'calls');
  fs.writeFileSync(calls, '');
  const res = spawnSync('bash', [path.join(DIAG, 'runner.sh'), check], {
    env: {
      PATH: `${bin}:${NODE_DIR}:/usr/bin:/bin`, HOME: tmp, CALLS: calls, POLL_S: '0', GITHUB_RUN_ID: '42',
      AWS_REGION: 'us-east-1', EC2_INSTANCE_ID: 'i-0123456789abcdef0', RDS_INSTANCE_ID: 'episode-control-dev',
      TARGET_SHA: SHA, DIAG_S3_BUCKETS: 'studio-bucket', DIAG_COGNITO_POOL_ID: 'us-east-1_abc', HEALTH_URL: 'https://example.test/health',
      ...env,
    },
    encoding: 'utf8',
  });
  res.calls = fs.readFileSync(calls, 'utf8');
  fs.rmSync(tmp, { recursive: true, force: true });
  return res;
}

describe('runner.sh (the AWS half) and the self-test', () => {
  test('refuses in a Claude Code session before any aws call', () => {
    const res = runner('self-test', { CLAUDECODE: '1' });
    expect(res.status).toBe(2);
    expect(res.calls).toBe('');
  });

  test('refuses an unknown check', () => {
    const res = runner('anything; rm -rf /');
    expect(res.status).toBe(2);
    expect(res.calls).toBe('');
  });

  test('with the read-only policy, every probe passes: reads work, writes/secrets/object reads are refused', () => {
    const res = runner('self-test');
    expect(res.stdout).not.toMatch(/^FAIL/m);
    for (const label of ['short-lived session of PrimeStudios-ReadOnly-GHA', 'write an object to studio-bucket: refused',
      "read an object's contents from studio-bucket: refused", 'read an SSM parameter: refused',
      'read a Secrets Manager secret: refused', 'run an arbitrary shell command (AWS-RunShellScript): refused',
      'stop the production instance (dry run): refused', 'create a database snapshot: refused',
      'list Cognito users: refused', 'read an app client (it carries the client secret): refused']) {
      expect(res.stdout).toContain(`PASS ${label}`);
    }
    expect(res.status).toBe(0);
  });

  test('if the role could write an object, the self-test fails loudly', () => {
    const res = runner('self-test', { ALLOW_PUT: '1' });
    expect(res.stdout).toContain('FAIL write an object to studio-bucket: it SUCCEEDED');
    expect(res.status).toBe(1);
  });

  test('recognizes the bodyless HeadObject 403 Forbidden response as refusal', () => {
    const res = runner('self-test');
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("PASS read an object's metadata (needs GetObject) from studio-bucket: refused");
  });

  test.each(['400', '404', '405', '412', '500'])('HeadObject HTTP %s remains a failure and reports its numeric code', (code) => {
    const res = runner('self-test', { HEAD_CODE: code });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain(`FAIL read an object's metadata (needs GetObject) from studio-bucket: not refused by IAM ((${code}))`);
  });

  test.each([
    { HEAD_MESSAGE: 'Unexpected response' },
    { HEAD_RETRY: ' (reached max retries: 2)' },
    { HEAD_MESSAGE: 'Forbidden\r' },
  ])('recognizes HeadObject 403 independently of CLI wording and retry annotations: %s', (env) => {
    const res = runner('self-test', env);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("PASS read an object's metadata (needs GetObject) from studio-bucket: refused");
  });

  test('unexpected HeadObject errors still fail without exposing raw error text or object keys', () => {
    const res = runner('self-test', { HEAD_UNEXPECTED: '1' });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("FAIL read an object's metadata (needs GetObject) from studio-bucket: not refused by IAM (unexpected error)");
    expect(res.stdout).not.toContain('example.test/media/clip.mp4');
  });

  test('does not extend numeric HTTP refusal recognition to GetObject', () => {
    const res = runner('self-test', { GET_HTTP_403: '1' });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("FAIL read an object's contents from studio-bucket: not refused by IAM ((403))");
  });

  test('successful object reads still fail both refusal checks', () => {
    const res = runner('self-test', { ALLOW_READ: '1' });
    expect(res.status).toBe(1);
    for (const label of ["read an object's contents", "read an object's metadata (needs GetObject)"]) {
      expect(res.stdout).toContain(`FAIL ${label} from studio-bucket: it SUCCEEDED, so the role is allowed to do it`);
    }
  });

  test('selects one service-bounded key without CLI pagination for both object-read probes', () => {
    const res = runner('self-test');
    expect(res.status).toBe(0);
    expect(res.calls).toContain('s3api list-objects-v2 --bucket studio-bucket --max-keys 1 --no-paginate --query Contents[0].Key --output text');
    expect(res.calls).toContain('s3api get-object --bucket studio-bucket --key media/clip.mp4 /dev/null');
    expect(res.calls).toContain('s3api head-object --bucket studio-bucket --key media/clip.mp4');
    expect(res.stdout).not.toContain('media/clip.mp4');
  });

  test.each([
    [{ LIST_FAIL: '1' }, 'listing failed'],
    [{ LIST_EMPTY: '1' }, 'no object found'],
    [{ LIST_MULTILINE: '1' }, 'expected one single-line key'],
  ])('fails explicitly without object reads when selection is invalid: %s', (env, reason) => {
    const res = runner('self-test', env);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain(`FAIL select an object from studio-bucket: ${reason}; object-read refusals were not tested`);
    expect(res.calls).not.toMatch(/s3api (get-object|head-object)/);
    expect(res.stdout).not.toContain('media/clip.mp4');
  });

  test('missing-object errors still fail both refusal checks instead of passing as IAM denials', () => {
    const res = runner('self-test', { READ_NOT_FOUND: '1' });
    expect(res.status).toBe(1);
    for (const label of ["read an object's contents", "read an object's metadata (needs GetObject)"]) {
      expect(res.stdout).toContain(`FAIL ${label} from studio-bucket: not refused by IAM ((NoSuchKey))`);
    }
  });

  test('"not found" instead of "access denied" counts as a FAIL (the permission was granted)', () => {
    const res = runner('self-test', { ALLOW_SNAPSHOT: '1' });
    expect(res.stdout).toMatch(/FAIL create a database snapshot: not refused by IAM \(\(DBInstanceNotFound\)\)/);
    expect(res.status).toBe(1);
  });

  test('when the SSM agent is offline, says so, sends nothing, and still reports AWS-side state', () => {
    const res = runner('overview', { PING: 'ConnectionLost' });
    expect(res.stdout).toContain('SSM agent status: ConnectionLost');
    expect(res.stdout).toContain('## EC2');
    expect(res.calls).not.toMatch(/send-command/);
    expect(res.status).toBe(1);
  });

  test('server checks go only through the diagnostics document', () => {
    const res = runner('app-logs');
    expect(res.calls).toMatch(/ssm send-command .*--document-name PrimeStudios-Diagnostics/);
    expect(res.calls).not.toMatch(/AWS-RunShellScript/);
  });
});

// ---------------------------------------------------------------------------
describe('nothing reaches the public log', () => {
  test('the collect step prints only a size and an exit code; the report is masked', () => {
    const tmp = tmpdir();
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    stub(bin, 'aws', AWS_STUB);
    const calls = path.join(tmp, 'calls');
    fs.writeFileSync(calls, '');
    const ghOut = path.join(tmp, 'gh-output');
    fs.mkdirSync(path.join(tmp, 'w', 'scripts'), { recursive: true });
    fs.symlinkSync(DIAG, path.join(tmp, 'w', 'scripts', 'diagnostics'));
    const res = spawnSync('bash', ['-e', '-c', stepRun('Collect (output stays off this log)')], {
      cwd: path.join(tmp, 'w'),
      env: {
        PATH: `${bin}:${NODE_DIR}:/usr/bin:/bin`, HOME: tmp, CALLS: calls, POLL_S: '0', RUNNER_TEMP: tmp, GITHUB_OUTPUT: ghOut,
        CHECK: 'app-logs', AWS_REGION: 'us-east-1', EC2_INSTANCE_ID: 'i-1', RDS_INSTANCE_ID: 'db', TARGET_SHA: SHA,
      },
      encoding: 'utf8',
    });
    const report = fs.readFileSync(path.join(tmp, 'report.md'), 'utf8');
    fs.rmSync(tmp, { recursive: true, force: true });
    expect(res.status).toBe(0);
    expect(res.stderr).toBe('');
    expect(res.stdout.trim()).toMatch(/^Collected \d+ bytes; checks exit 0\.$/);
    expect(report).toContain('PASS runs as ubuntu');
    expect(report).toContain('leak [aws-key-id] [email]');
    expect(report).not.toContain(SECRET_KEY_ID);
  });

  test('no workflow step prints the report or the raw output', () => {
    expect(WORKFLOW).not.toMatch(/\b(cat|tail|head|less)\b[^\n]*(report\.md|raw\.txt)/);
    expect(WORKFLOW).not.toMatch(/upload-artifact/);
    expect(WORKFLOW).toMatch(/runner\.sh "\$CHECK" >"\$RAW" 2>&1/);
    expect(WORKFLOW).not.toMatch(/set -x|ACTIONS_STEP_DEBUG/);
  });

  test('the privacy check runs before AWS credentials are obtained or anything is collected', () => {
    const order = ['Confirm the output repository is private', 'Configure AWS credentials', 'Collect (output stays off this log)', 'Publish to the private repository'];
    const idx = order.map((n) => WORKFLOW.indexOf(`- name: ${n}`));
    expect(idx.every((i) => i > 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });
});

// ---------------------------------------------------------------------------
describe('publish.sh (the private output repository)', () => {
  function publish(args, { code = '404', env = {}, bare } = {}) {
    const tmp = tmpdir();
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    stub(bin, 'curl', `printf '%s' "${code}"`);
    const report = path.join(tmp, 'report.md');
    fs.writeFileSync(report, '# Diagnostics: self-test\nPASS a read works (211 migration rows)\n');
    const res = spawnSync('bash', [path.join(DIAG, 'publish.sh'), ...args.map((a) => (a === '<report>' ? report : a))], {
      env: {
        PATH: `${bin}:/usr/bin:/bin`, HOME: tmp, RUNNER_TEMP: tmp, GITHUB_RUN_ID: '42',
        GITHUB_REPOSITORY: 'angelcreator113/Episode-Canonical-Control-Record', DIAG_OUTPUT_REPO: 'angelcreator113/prime-diagnostics',
        DIAG_OUTPUT_DEPLOY_KEY: 'not-a-real-key', ...(bare ? { DIAG_OUTPUT_REMOTE: bare } : {}), ...env,
      },
      encoding: 'utf8',
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    return res;
  }

  test.each([['200', 'PUBLIC'], ['301', 'could not confirm'], ['000', 'could not confirm']])(
    'refuses to publish when a signed-out visitor gets %s', (code, why) => {
      const bare = tmpdir();
      spawnSync('git', ['init', '-q', '--bare', bare]);
      const res = publish(['<report>', 'self-test'], { code, bare });
      expect(res.status).toBe(2);
      expect(res.stdout).toContain(why);
      expect(spawnSync('git', ['--git-dir', bare, 'rev-parse', '--verify', 'main']).status).not.toBe(0);
      fs.rmSync(bare, { recursive: true, force: true });
    },
  );

  test('refuses this public repository as the output repository', () => {
    const res = publish(['--check-private'], { env: { DIAG_OUTPUT_REPO: 'angelcreator113/Episode-Canonical-Control-Record' } });
    expect(res.status).toBe(2);
  });

  test('publishes to the private repository and prints only the path, size and checksum', () => {
    const bare = tmpdir();
    spawnSync('git', ['init', '-q', '--bare', bare]);
    const first = publish(['<report>', 'self-test'], { bare });
    const second = publish(['<report>', 'self-test'], { bare, env: { GITHUB_RUN_ID: '43' } });
    for (const res of [first, second]) {
      expect(res.status).toBe(0);
      expect(res.stdout).not.toContain('migration rows');
      const lines = res.stdout.trim().split('\n');
      expect(lines[0]).toMatch(/is private/);
      expect(lines[1]).toMatch(/^Published to the private repository: angelcreator113\/prime-diagnostics\/runs\/\d{4}-\d{2}-\d{2}\/4[23]-self-test\.md \(\d+ bytes, sha256 [0-9a-f]{16}…\)\.$/);
    }
    const tree = spawnSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).stdout;
    expect(tree).toMatch(/runs\/\d{4}-\d{2}-\d{2}\/42-self-test\.md/);
    expect(tree).toMatch(/runs\/\d{4}-\d{2}-\d{2}\/43-self-test\.md/);
    expect(tree).toContain('latest-self-test.md');
    const latest = spawnSync('git', ['--git-dir', bare, 'show', 'main:latest-self-test.md'], { encoding: 'utf8' }).stdout;
    expect(latest).toContain('PASS a read works');
    fs.rmSync(bare, { recursive: true, force: true });
  });

  test('pins GitHub\'s host key rather than trusting on first use', () => {
    const text = fs.readFileSync(path.join(DIAG, 'publish.sh'), 'utf8');
    expect(text).toContain('StrictHostKeyChecking=yes');
    expect(text).toContain('github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl');
  });
});

// ---------------------------------------------------------------------------
describe('db-check.js', () => {
  test('reads only the DB_* connection names from the app .env, and the credential from the read-only file', () => {
    const appEnv = dbCheck.parseEnvFile('# c\nDB_HOST=db.example\nDB_NAME="episode_metadata"\nDB_PASSWORD=app-secret\nexport DB_PORT=6543\n');
    const cfg = dbCheck.connectionConfig({ appEnv, roEnv: { DB_USER: 'prime_readonly', DB_PASSWORD: 'ro' } });
    expect(cfg).toMatchObject({ host: 'db.example', database: 'episode_metadata', port: 6543, user: 'prime_readonly', password: 'ro' });
    expect(JSON.stringify(cfg)).not.toContain('app-secret');
    expect(cfg.ssl).toEqual({ rejectUnauthorized: false });
  });

  test('refuses an unknown mode, a missing credential file and a file others can read', async () => {
    const tmp = tmpdir();
    const lines = [];
    const say = (l) => lines.push(l);
    expect(await dbCheck.main('DROP TABLE x', say)).toBe(2);
    process.env.RO_ENV = path.join(tmp, 'ro.env');
    jest.resetModules();
    const fresh = require('../../../scripts/diagnostics/db-check');
    expect(await fresh.main('db', say)).toBe(2);
    fs.writeFileSync(process.env.RO_ENV, 'DB_USER=prime_readonly\nDB_PASSWORD=x\n', { mode: 0o644 });
    fs.chmodSync(process.env.RO_ENV, 0o644);
    expect(await fresh.main('db', say)).toBe(2);
    expect(lines.join('\n')).toMatch(/does not exist[\s\S]*readable by others/);
    delete process.env.RO_ENV;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('every statement is fixed in the file: no query is built from input', () => {
    const src = fs.readFileSync(path.join(DIAG, 'db-check.js'), 'utf8');
    expect(src).not.toMatch(/process\.argv\[[3-9]\]/);
    // No query is a template literal: the only built statements are countSql()
    // and sampleSql(), whose names come from the catalog or the fixed lists and pass ident().
    expect(src).not.toMatch(/client\.query\(`/);
    const built = [...src.matchAll(/client\.query\(([a-zA-Z]+)\(/g)].map((m) => m[1]);
    expect(new Set(built)).toEqual(new Set(['countSql', 'sampleSql']));
    expect(src).toMatch(/for \(const t of COUNT_TABLES\)/);
  });
});

// ---------------------------------------------------------------------------
// db-season-integrity (Gate 2, docs/design/2026-11-season-planning.md §8):
// fixed SQL, three classes, COMPLETE only when everything succeeded.
describe('db-season-integrity: the metrics', () => {
  const { SEASON_METRICS, SEASON_PREAMBLE } = dbCheck;
  const statements = (m) => [m.sql, m.probe, ...Object.values(m.variants || {})].filter(Boolean);

  test('31 metrics, unique ids, one class each, in class order A, B, C', () => {
    expect(SEASON_METRICS).toHaveLength(31);
    expect(new Set(SEASON_METRICS.map((m) => m.id)).size).toBe(31);
    const classes = SEASON_METRICS.map((m) => m.cls);
    expect(classes.every((c) => ['A', 'B', 'C'].includes(c))).toBe(true);
    expect(classes.join('')).toBe(`${'A'.repeat(15)}${'B'.repeat(6)}${'C'.repeat(10)}`);
    expect(Object.isFrozen(SEASON_METRICS)).toBe(true);
  });

  test('only the P1, P2, P3 and P6 integrity counts are A2 migration blockers (design §8 item 3)', () => {
    expect(SEASON_METRICS.filter((m) => m.a2).map((m) => m.id)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A10', 'A11', 'A12', 'A13']);
    expect(SEASON_METRICS.filter((m) => m.a2).every((m) => m.cls === 'A')).toBe(true);
  });

  test('every statement is a fixed read: SELECT or WITH, no interpolation, no second statement, no write words', () => {
    const banned = /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|REVOKE|COPY|SET|TRUNCATE|CALL|DO|LOCK|VACUUM)\b/i;
    for (const m of SEASON_METRICS) {
      const sqls = statements(m);
      expect(sqls.length).toBeGreaterThan(0);
      for (const sql of sqls) {
        expect(typeof sql).toBe('string');
        expect(sql).toMatch(/^(SELECT|WITH) /);
        expect(sql).not.toContain('${');
        expect(sql).not.toContain(';');
        expect(sql).not.toMatch(banned);
        expect(sql).not.toMatch(/release_position/);
      }
    }
    expect(SEASON_PREAMBLE[0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  });

  test('specials are kind bonus or special; filmed counts soft-deleted clips; the two-parter shares its event', () => {
    const sql = (id) => SEASON_METRICS.find((m) => m.id === id).sql;
    expect(sql('A2')).toContain("sp.kind IN ('bonus', 'special')");
    expect(sql('B1')).toContain('EXISTS (SELECT 1 FROM episode_raw_clips r WHERE r.episode_id = s.episode_id)');
    expect(sql('B1')).not.toMatch(/r\.deleted_at/);
    expect(sql('A14')).toContain("tp.kind = 'two_part'");
    expect(SEASON_METRICS.find((m) => m.id === 'C6').sql).toContain("'auto-drafted'");
  });

  test('a new mode, dispatch only: in MODES, never in the schedule or the snapshot', () => {
    expect(dbCheck.MODES).toContain('season-integrity');
    expect(WORKFLOW).toContain("      CHECK: ${{ github.event_name == 'schedule' && 'db-snapshot' || inputs.check }}");
    expect(ONBOX).toContain('    db-season-integrity) run_db season-integrity ;;');
    expect(dbCheck.COUNT_TABLES).not.toContain('activity_logs');
  });
});

describe('db-season-integrity: the report', () => {
  const { SEASON_METRICS, SEASON_PREAMBLE, checkSeasonIntegrity } = dbCheck;
  const pgErr = (code) => Object.assign(new Error('server error'), { code, severity: 'ERROR' });
  const LINE = [
    /^season-integrity: (COMPLETE|INCOMPLETE)$/,
    /^reason: [A-Za-z0-9 ();,-]+$/,
    /^snapshot: one repeatable-read, read-only transaction, rolled back$/,
    /^$/,
    /^## [ABC]\. [A-Za-z ,()0-9]+$/,
    /^- [ABC]\d{1,2} [a-z0-9_]+: (\d{1,20}|([a-z0-9_]+=\d{1,20} ?)+|not run|failed \((malformed result|[0-9A-Z]{5}|error)\)|not applicable \([a-z ]+\)|[A-Za-z0-9_+/:-]{1,64} \(app sessions set their own\)|none|([A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_ .,-]+(; )?)+)( \[blocks A2\])?$/,
    /^integrity violations: (\d+ of 15 metrics non-zero|not determined \(incomplete\))$/,
    /^A2 migration blockers: (\d+ of 9 metrics non-zero|not determined \(incomplete\))$/,
    /^season-integrity: END \d+\/31$/,
  ];

  /** A fake pg client: answers each metric's statement, records what was sent. */
  function seasonClient({ answer = {}, failOn = {} } = {}) {
    const byStmt = new Map();
    for (const m of SEASON_METRICS) {
      if (m.sql) byStmt.set(m.sql, `${m.id}:sql`);
      if (m.probe) byStmt.set(m.probe, `${m.id}:probe`);
      for (const v of Object.values(m.variants || {})) if (v) byStmt.set(v, `${m.id}:variant`);
    }
    const defaults = (key) => {
      const [id] = key.split(':');
      const m = SEASON_METRICS.find((x) => x.id === id);
      if (key === 'C7:probe') return [{ v: 'timestamp with time zone' }];
      if (key === 'C9:probe') return [{ v: 'timestamp' }];
      if (id === 'C8') return [{ tz: 'UTC' }];
      if (id === 'C10') return [{ col: 'actionType', labels: 'view,create,edit' }];
      return [Object.fromEntries((m.fields || ['n']).map((f) => [f, '0']))];
    };
    const sent = [];
    return {
      sent,
      async query(sql) {
        sent.push(sql);
        const key = byStmt.get(sql) || sql;
        if (failOn[key]) throw failOn[key]();
        if (!byStmt.has(sql)) return { rows: [] };
        return { rows: key in answer ? answer[key] : defaults(key) };
      },
    };
  }
  async function report(client, opts) {
    const lines = [];
    const ok = await checkSeasonIntegrity(client, (l) => lines.push(l), opts);
    const values = Object.fromEntries(lines.filter((l) => /^- [ABC]\d/.test(l))
      .map((l) => l.match(/^- ([ABC]\d{1,2}) [a-z0-9_]+: (.*?)( \[blocks A2\])?$/)).map((x) => [x[1], x[2]]));
    return { ok, lines, values, text: lines.join('\n') };
  }
  const grammar = (lines) => lines.forEach((l) => expect(LINE.some((re) => re.test(l))).toBe(true));

  test('all metrics read and rolled back: COMPLETE first, END 31/31 last, true', async () => {
    const client = seasonClient();
    const r = await report(client);
    expect(r.ok).toBe(true);
    expect(r.lines[0]).toBe('season-integrity: COMPLETE');
    expect(r.lines[r.lines.length - 1]).toBe('season-integrity: END 31/31');
    expect(r.text).toContain('integrity violations: 0 of 15 metrics non-zero');
    expect(r.text).toContain('A2 migration blockers: 0 of 9 metrics non-zero');
    expect(r.text).toContain('- C8 server_default_timezone: UTC (app sessions set their own)');
    expect(r.text).toContain('- C10 activity_logs_enum_labels: actionType=view,create,edit');
    expect(r.text).toContain('- C6 intention_source: auto_drafted=0 edited=0 unset=0 other=0');
    expect(r.text).toContain('- A1 weekly_episode_in_multiple_slots: 0 [blocks A2]');
    expect(r.text).toContain('- A14 event_in_two_live_slots_of_arc: 0\n');
    expect(r.text.indexOf('## A.')).toBeLessThan(r.text.indexOf('## B.'));
    expect(r.text.indexOf('## B.')).toBeLessThan(r.text.indexOf('## C.'));
    grammar(r.lines);
    expect(client.sent.slice(0, 4)).toEqual(SEASON_PREAMBLE);
    expect(client.sent[client.sent.length - 1]).toBe('ROLLBACK');
    expect(client.sent.filter((s) => s === 'SAVEPOINT season_metric')).toHaveLength(31);
    expect(client.sent.filter((s) => s === 'RELEASE SAVEPOINT season_metric')).toHaveLength(31);
    expect(client.sent).not.toContain('ROLLBACK TO SAVEPOINT season_metric');
  });

  test('non-zero integrity counts are findings: still COMPLETE and true; only A2 blockers count as blockers', async () => {
    const r = await report(seasonClient({ answer: { 'A1:sql': [{ n: '2' }], 'A14:sql': [{ n: '1' }] } }));
    expect(r.ok).toBe(true);
    expect(r.lines[0]).toBe('season-integrity: COMPLETE');
    expect(r.text).toContain('integrity violations: 2 of 15 metrics non-zero');
    expect(r.text).toContain('A2 migration blockers: 1 of 9 metrics non-zero');
    const b = await report(seasonClient({ answer: { 'B1:sql': [{ n: '7' }], 'C3:sql': [{ n: '4' }] } }));
    expect(b.ok).toBe(true);
    expect(b.text).toContain('integrity violations: 0 of 15 metrics non-zero');
  });

  test('a server error in one metric: that metric failed, its savepoint rolled back, the rest still read, INCOMPLETE, false', async () => {
    const client = seasonClient({ failOn: { 'A3:sql': () => pgErr('57014') } });
    const r = await report(client);
    expect(r.ok).toBe(false);
    expect(r.lines[0]).toBe('season-integrity: INCOMPLETE');
    expect(r.lines).toContain('reason: a metric failed');
    expect(r.values.A3).toBe('failed (57014)');
    expect(r.values.B1).toBe('0');
    expect(client.sent).toContain('ROLLBACK TO SAVEPOINT season_metric');
    expect(client.sent[client.sent.length - 1]).toBe('ROLLBACK');
    expect(r.text).toContain('A2 migration blockers: not determined (incomplete)');
    expect(r.lines[r.lines.length - 1]).toBe('season-integrity: END 30/31');
    grammar(r.lines);
  });

  test('an error with no SQLSTATE (a client read timeout): nothing more is sent, not even ROLLBACK; INCOMPLETE, false', async () => {
    const client = seasonClient({ failOn: { 'A3:sql': () => new Error('Query read timeout') } });
    const r = await report(client);
    expect(r.ok).toBe(false);
    expect(r.lines[0]).toBe('season-integrity: INCOMPLETE');
    expect(client.sent[client.sent.length - 1]).toBe(SEASON_METRICS.find((m) => m.id === 'A3').sql);
    expect(client.sent).not.toContain('ROLLBACK');
    expect(r.lines).toContain('reason: connection error (no SQLSTATE); nothing more was sent');
    expect(r.values.B1).toBe('not run');
    grammar(r.lines);
  });

  test('a socket error code that is not a SQLSTATE is still a connection error', async () => {
    const client = seasonClient({ failOn: { 'A2:sql': () => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }) } });
    const r = await report(client);
    expect(r.ok).toBe(false);
    expect(client.sent).not.toContain('ROLLBACK');
  });

  test('BEGIN fails: no metric runs and nothing is rolled back; INCOMPLETE, false', async () => {
    for (const fail of [() => pgErr('25001'), () => new Error('Connection terminated')]) {
      const client = seasonClient({ failOn: { [SEASON_PREAMBLE[0]]: fail } });
      const r = await report(client);
      expect(r.ok).toBe(false);
      expect(client.sent).toEqual([SEASON_PREAMBLE[0]]);
      expect(r.lines[0]).toBe('season-integrity: INCOMPLETE');
      expect(r.lines[r.lines.length - 1]).toBe('season-integrity: END 0/31');
    }
  });

  test('a SET LOCAL fails: no metric runs, the transaction is rolled back; INCOMPLETE, false', async () => {
    const client = seasonClient({ failOn: { [SEASON_PREAMBLE[2]]: () => pgErr('42501') } });
    const r = await report(client);
    expect(r.ok).toBe(false);
    expect(client.sent).toEqual([...SEASON_PREAMBLE.slice(0, 3), 'ROLLBACK']);
  });

  test('the final ROLLBACK fails: INCOMPLETE, false, even with every metric read', async () => {
    const r = await report(seasonClient({ failOn: { ROLLBACK: () => pgErr('08006') } }));
    expect(r.ok).toBe(false);
    expect(r.lines[0]).toBe('season-integrity: INCOMPLETE');
    expect(r.lines).toContain('reason: rollback failed (08006)');
    expect(r.text).toContain('A2 migration blockers: not determined (incomplete)');
  });

  test('malformed results fail the metric: two rows, a non-count, a null, an unsafe timezone or label, an unknown type', async () => {
    const cases = [
      ['A1', { 'A1:sql': [{ n: '0' }, { n: '0' }] }],
      ['A2', { 'A2:sql': [{ n: 'abc' }] }],
      ['B2', { 'B2:sql': [{ n: null }] }],
      ['A4', { 'A4:sql': [] }],
      ['C6', { 'C6:sql': [{ auto_drafted: '1', edited: '1', unset: '1' }] }],
      ['C8', { 'C8:sql': [{ tz: 'UTC; x=1' }] }],
      ['C10', { 'C10:sql': [{ col: 'actionType', labels: 'view,<b>' }] }],
      ['C7', { 'C7:probe': [{ v: 'text' }] }],
      ['C7', { 'C7:probe': [] }],
    ];
    for (const [id, answer] of cases) {
      const r = await report(seasonClient({ answer }));
      expect(r.ok).toBe(false);
      expect(r.values[id]).toBe('failed (malformed result)');
      expect(r.lines[0]).toBe('season-integrity: INCOMPLETE');
    }
  });

  test('air_date of type date and activity_logs with no time column are reported as not applicable, still COMPLETE', async () => {
    const r = await report(seasonClient({ answer: { 'C7:probe': [{ v: 'date' }], 'C9:probe': [], 'C10:sql': [] } }));
    expect(r.ok).toBe(true);
    expect(r.values.C7).toBe('not applicable (date)');
    expect(r.values.C9).toBe('not applicable (no timestamp or created_at column)');
    expect(r.values.C10).toBe('none');
  });

  test('the time budget: the remaining metrics are not run, INCOMPLETE, false, and the transaction still rolls back', async () => {
    let t = 0;
    const now = () => { t += 10000; return t; };
    const client = seasonClient();
    const r = await report(client, { now, budgetMs: 60000 });
    expect(r.ok).toBe(false);
    expect(r.lines).toContain('reason: time budget exceeded');
    expect(Object.values(r.values)).toContain('not run');
    expect(client.sent[client.sent.length - 1]).toBe('ROLLBACK');
  });

  test('the report stays small: under 6 KB with 20-digit counts', async () => {
    const big = '9'.repeat(20);
    const answer = {};
    for (const m of SEASON_METRICS) if (!m.probe && !m.text && !m.labels) answer[`${m.id}:sql`] = [Object.fromEntries((m.fields || ['n']).map((f) => [f, big]))];
    const r = await report(seasonClient({ answer }));
    expect(r.ok).toBe(true);
    expect(Buffer.byteLength(r.text)).toBeLessThan(6 * 1024);
    grammar(r.lines);
  });
});

// ---------------------------------------------------------------------------
// The daily database snapshot (F-Tools-2 Amendment 1, 2026-10-31; Task #3659).
describe('db-snapshot: what may be sampled (Amendment 1 §3)', () => {
  test('the allowlist is the ruling\'s list, and none of it is on the never-list', () => {
    expect(dbCheck.SAMPLE_TABLES).toEqual(['shows', 'show_configs', 'episodes', 'episode_briefs', 'characters',
      'character_registries', 'registry_characters', 'world_characters', 'universes', 'book_series', 'social_profiles',
      'feed_posts', 'world_events', 'world_locations', 'scene_sets', 'scene_angles', 'wardrobe', 'wardrobe_library',
      'lalaverse_brands', 'phone_missions']);
    for (const t of dbCheck.SAMPLE_TABLES) expect(dbCheck.isNeverTable(t)).toBe(false);
  });

  test.each(['users', 'user_roles', 'accounts', 'roles', 'permissions', 'auth_events', 'sessions', 'refresh_tokens',
    'storyteller_memories', 'therapy_sessions', 'character_therapy_profiles', 'brain_entries', 'author_notes',
    'writing_goals', 'pulse_dm_threads', 'social_media_imports', 'ai_usage_logs', 'activity_logs', 'user_decisions',
    'assets', 'raw_footage', 'media_asset_sources', 'audio_clips'])('%s is on the never-list and cannot be sampled', (t) => {
    expect(dbCheck.isNeverTable(t)).toBe(true);
    expect(() => dbCheck.sampleSql(t, ['id'], {})).toThrow(/not a sampled table/);
  });

  test('a table that is not on the allowlist is never sampled, even one that is not on the never-list', () => {
    expect(() => dbCheck.sampleSql('new_content_table', ['id'], {})).toThrow(/not a sampled table/);
  });

  test.each(['password', 'password_hash', 'passwordDigest', 'pwd', 'secret_answer', 'api_key', 'private_key', 'auth_token',
    'refreshToken', 'session_id', 'cookie', 'otp_code', 'mfa_secret', 'email', 'contactEmail', 'phone_number', 'mobile',
    'address', 'ip_address', 'ssn', 'dob', 'birthdate', 'birthday', 'avatar_url', 'signed_url', 'image_uri', 'link',
    'href', 'file_path', 's3_key', 'bucket', 'cognito_sub', 'sub', 'user_id', 'userId', 'owner_id', 'credentials',
    'credential_ref', 'passwd', 'salt', 'tokenized', 'secretive'])('drops the column %s', (c) => {
    expect(dbCheck.dropColumn(c, 'text')).toBe(true);
  });

  test.each(['id', 'title', 'subtitle', 'description', 'relationship', 'character_key', 'key', 'display_name', 'status',
    'created_at', 'updated_at', 'season_number', 'tags', 'notes', 'passive_trait', 'subscriber_count'])('keeps the column %s', (c) => {
    expect(dbCheck.dropColumn(c, 'text')).toBe(false);
  });

  test('bytea columns are always dropped', () => {
    expect(dbCheck.dropColumn('thumbnail', 'bytea')).toBe(true);
  });

  test('values are cut at 200 characters, whitespace flattened, objects as JSON, binaries never shown', () => {
    expect(dbCheck.VALUE_MAX).toBe(200);
    const long = dbCheck.boundValue('x'.repeat(500));
    expect(long).toBe(`${'x'.repeat(200)}…[cut]`);
    expect(dbCheck.boundValue('a\n\tb')).toBe('a b');
    expect(dbCheck.boundValue({ a: 1 })).toBe('{"a":1}');
    expect(dbCheck.boundValue(null)).toBe('null');
    expect(dbCheck.boundValue(Buffer.from('raw'))).toBe('[binary]');
    expect(dbCheck.boundValue(new Date('2026-10-31T00:00:00Z'))).toBe('2026-10-31T00:00:00.000Z');
  });

  test('identifiers outside [A-Za-z0-9_] are refused before they reach SQL; mixed case is quoted', () => {
    expect(dbCheck.ident('SequelizeMeta')).toBe('"SequelizeMeta"');
    for (const bad of ['shows"; DROP TABLE x; --', 'a"b', 'a b', 'a.b', '', '1abc', 'x'.repeat(64)]) {
      expect(() => dbCheck.ident(bad)).toThrow(/refused identifier/);
      expect(() => dbCheck.countSql(bad)).toThrow(/refused identifier/);
    }
    expect(() => dbCheck.sampleSql('shows', ['id', 'name"--'], {})).toThrow(/refused identifier/);
  });

  test('a sample is an explicit column list, newest first, without soft-deleted rows, at most 20 rows', () => {
    expect(dbCheck.sampleSql('shows', ['id', 'title'], { orderBy: 'updated_at', paranoid: true }))
      .toBe('SELECT "id", "title" FROM public."shows" WHERE "deleted_at" IS NULL ORDER BY "updated_at" DESC NULLS LAST LIMIT 20');
    expect(dbCheck.sampleSql('episodes', ['id'], { orderBy: null, paranoid: false })).toBe('SELECT "id" FROM public."episodes" LIMIT 20');
    expect(dbCheck.sampleSql('shows', ['id'], {})).not.toMatch(/\*/);
  });
});

/** A pg client that answers the snapshot's catalog queries from fixtures and records every statement. */
function fakeClient({ columns, indexes = [], rows = {}, failCount = [] }) {
  const seen = [];
  return {
    seen,
    async query(sql) {
      seen.push(sql);
      if (/information_schema\.columns/.test(sql)) return { rows: columns };
      if (/pg_indexes/.test(sql)) return { rows: indexes };
      const count = /^SELECT count\(\*\)::bigint AS n FROM public\."([a-z0-9_]+)"$/.exec(sql);
      if (count) {
        if (failCount.includes(count[1])) throw Object.assign(new Error('x'), { code: '42501' });
        return { rows: [{ n: String((rows[count[1]] || []).length) }] };
      }
      const sample = /FROM public\."([a-z0-9_]+)"/.exec(sql);
      if (sample) return { rows: rows[sample[1]] || [] };
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
}
const col = (table_name, column_name, data_type = 'text', extra = {}) => ({ table_name, column_name, data_type, is_nullable: 'YES', column_default: null, ...extra });

describe('db-snapshot: the report db-check.js builds', () => {
  const columns = [
    col('shows', 'id', 'integer', { is_nullable: 'NO', column_default: "nextval('shows_id_seq'::regclass)" }),
    col('shows', 'title'), col('shows', 'owner_id', 'uuid'), col('shows', 'cover_url'), col('shows', 'updated_at', 'timestamp with time zone'),
    col('shows', 'deleted_at', 'timestamp with time zone'),
    col('users', 'id', 'integer'), col('users', 'email'), col('users', 'password_hash'),
    col('episodes', 'id', 'integer'), col('episodes', 'title'),
  ];
  const rows = {
    shows: [{ id: 2, title: `Styling Adventures ${'!'.repeat(300)}`, updated_at: new Date('2026-10-30T00:00:00Z') }, { id: 1, title: 'Before Lala', updated_at: null }],
    users: [{ id: 1, email: 'person@example.com', password_hash: 'hunter2-password' }],
    episodes: [{ id: 7, title: 'Pilot' }],
  };
  const indexes = [{ tablename: 'shows', indexname: 'shows_pkey', indexdef: 'CREATE UNIQUE INDEX shows_pkey ON public.shows USING btree (id)' }];

  async function build(opts = {}) {
    const client = fakeClient({ columns, indexes, rows, ...opts });
    const lines = [];
    const ok = await dbCheck.snapshot(client, (l) => lines.push(l));
    return { ok, text: lines.join('\n'), seen: client.seen };
  }

  test('schema: every table with its columns (type, nullability, default) and its indexes (uniqueness, columns)', async () => {
    const { ok, text } = await build();
    expect(ok).toBe(true);
    expect(text).toContain('## 1. Schema (db-schema, extended)');
    expect(text).toContain("- id: integer, not null, default nextval('shows_id_seq'::regclass)");
    expect(text).toContain('- title: text');
    expect(text).toContain('- index shows_pkey: unique, btree (id)');
    expect(text).toContain('### users');
    expect(text).toContain('- password_hash: text');
  });

  test('counts: an exact count for every table, including tables that are never sampled', async () => {
    const { text } = await build();
    expect(text).toContain('## 2. Row counts (db-counts, extended: exact, every table)');
    expect(text).toContain('- users: 1');
    expect(text).toContain('- shows: 2');
    expect(text).toContain('- episodes: 1');
  });

  test('samples: only allowlisted tables, only kept columns, newest first, not soft-deleted, values bounded', async () => {
    const { text, seen } = await build();
    expect(seen).toContain('SELECT "id", "title", "updated_at", "deleted_at" FROM public."shows" WHERE "deleted_at" IS NULL ORDER BY "updated_at" DESC NULLS LAST LIMIT 20');
    expect(seen).toContain('SELECT "id", "title" FROM public."episodes" ORDER BY "id" DESC NULLS LAST LIMIT 20');
    // users is in the catalog, but never sampled; its rows are never selected.
    expect(seen.filter((q) => /FROM public\."users"/.test(q))).toEqual(['SELECT count(*)::bigint AS n FROM public."users"']);
    expect(seen.some((q) => /SELECT \*/.test(q))).toBe(false);
    const samples = text.split('## 3. Content samples (db-samples)')[1];
    expect(samples).toContain('2 rows; 2 shown; 4 columns shown, 2 left out; newest by updated_at');
    expect(samples).toContain(`  title: Styling Adventures ${'!'.repeat(200 - 'Styling Adventures '.length)}…[cut]`);
    expect(samples).toContain('  updated_at: 2026-10-30T00:00:00.000Z');
    expect(samples).not.toMatch(/owner_id|cover_url|person@example\.com|hunter2/);
    expect(samples).toContain('### show_configs\n(no such table)');
  });

  test('a failing count is reported and fails the check without stopping the report', async () => {
    const { ok, text } = await build({ failCount: ['users'] });
    expect(ok).toBe(false);
    expect(text).toContain('- users: count failed (42501)');
    expect(text).toContain('## 3. Content samples (db-samples)');
  });

  /** A snapshot where every sampled table has `n` rows of `width` columns of 300 characters (cut to 200). */
  async function wideSnapshot(widthOf, n = 20) {
    const columns = dbCheck.SAMPLE_TABLES.flatMap((t) => [col(t, 'id', 'integer'),
      ...Array.from({ length: widthOf(t) }, (_, i) => col(t, `field_${i}`))]);
    const rows = Object.fromEntries(dbCheck.SAMPLE_TABLES.map((t) => [t, Array.from({ length: n }, (_, i) => Object.fromEntries(
      [['id', i], ...Array.from({ length: widthOf(t) }, (__, k) => [`field_${k}`, 'y'.repeat(300)])]))]));
    const lines = [];
    await dbCheck.snapshot(fakeClient({ columns, rows }), (l) => lines.push(l));
    const samples = lines.join('\n').split('## 3. Content samples (db-samples)')[1];
    const shown = Object.fromEntries(dbCheck.SAMPLE_TABLES.map((t) => {
      const m = new RegExp(`### ${t}\\n\\d+ rows; (\\d+) shown`).exec(samples);
      return [t, m ? Number(m[1]) : null];
    }));
    return { samples, shown };
  }

  test('the samples stay under the 200 KB cap, and every table gets a share', async () => {
    expect(dbCheck.SAMPLES_MAX_BYTES).toBe(200 * 1024);
    const { samples, shown } = await wideSnapshot(() => 40);
    expect(Buffer.byteLength(samples)).toBeLessThan(200 * 1024 + 8192);
    for (const t of dbCheck.SAMPLE_TABLES) expect(shown[t]).toBeGreaterThan(0);
    expect(samples).toContain("more left out: this table's share of the 200 KB cap");
  });

  test('one very wide table cannot crowd out the tables after it (the 2026-11-02 snapshot)', async () => {
    // registry_characters had 205 columns; it used most of the cap and 12 tables got no rows.
    const { samples, shown } = await wideSnapshot((t) => (t === 'registry_characters' ? 205 : 8));
    expect(Buffer.byteLength(samples)).toBeLessThan(200 * 1024 + 8192);
    for (const t of dbCheck.SAMPLE_TABLES) expect(shown[t]).toBeGreaterThan(0);
    // The narrow tables share what the wide one's newest row leaves, evenly (within one row).
    const narrow = dbCheck.SAMPLE_TABLES.filter((t) => t !== 'registry_characters').map((t) => shown[t]);
    expect(Math.max(...narrow) - Math.min(...narrow)).toBeLessThanOrEqual(1);
    expect(shown.registry_characters).toBe(1);
  });

  test('allocateSamples: the next row goes to the table with the fewest bytes so far, never over the cap', () => {
    const { allocateSamples } = dbCheck;
    const total = (sizes, shown) => sizes.reduce((sum, rows, i) => sum + rows.slice(0, shown[i]).reduce((x, y) => x + y, 0), 0);
    const cases = [
      [[[100, 100], [50000, 50000], [10, 10, 10]], 1000],
      [[[600, 600], [600, 600]], 1000],
      [[[5000, 5000], [5000]], 12000],
      [[Array(20).fill(12000), Array(20).fill(300), []], 200 * 1024],
      [[], 1000],
    ];
    for (const [sizes, cap] of cases) {
      const shown = allocateSamples(sizes, cap);
      expect(total(sizes, shown)).toBeLessThanOrEqual(cap);
      shown.forEach((k, i) => expect(k).toBeLessThanOrEqual(sizes[i].length));
    }
    expect(allocateSamples([[100, 100], [50000, 50000], [10, 10, 10]], 1000)).toEqual([2, 0, 3]);
    // The narrow table keeps all 20 rows; the wide one gets what is left.
    const [wide, narrow] = allocateSamples([Array(20).fill(12000), Array(20).fill(300), []], 200 * 1024);
    expect(narrow).toBe(20);
    expect(wide).toBe(Math.floor((200 * 1024 - 20 * 300) / 12000));
    // A table whose newest row is bigger than its share still gets that row.
    expect(allocateSamples([[43000], Array(20).fill(1000), Array(20).fill(1000)], 60000)[0]).toBe(1);
  });
});

describe('db-snapshot: transport from the box (paged, checksummed)', () => {
  // A copy of scripts/diagnostics with db-check.js replaced by a stub that prints
  // a report of the given size (and, on purpose, a secret, which the box masks
  // before packing).
  function fakeDiag(tmp, { bytes = 60000, exit = 0 } = {}) {
    const dir = path.join(tmp, 'diag');
    fs.cpSync(DIAG, dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'db-check.js'), `
      const crypto = require('crypto');
      process.stdout.write('# Database snapshot\\nleak ${SECRET_KEY_ID} person@example.com\\n');
      let n = 0; const seed = crypto.createHash('sha256');
      while (n < ${bytes}) { const l = crypto.createHash('sha256').update(String(n)).digest('hex') + '\\n'; process.stdout.write(l); n += l.length; }
      process.stdout.write('END OF SNAPSHOT\\n');
      process.exitCode = ${exit};
    `);
    return dir;
  }
  function onBoxEnv(tmp) {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    stub(bin, 'id', 'case "$1" in -u) echo 1000 ;; -un) echo ubuntu ;; *) echo "uid=1000(ubuntu)" ;; esac');
    fs.mkdirSync(path.join(tmp, 'app'), { recursive: true });
    return { PATH: `${bin}:${NODE_DIR}:/usr/bin:/bin`, HOME: tmp, NVM_DIR: path.join(tmp, 'nvm'), APP_DIR: path.join(tmp, 'app') };
  }
  const RUN = String(9000000000 + process.pid);
  const SNAP = `/tmp/prime-db-snapshot-${RUN}.b64`;
  afterEach(() => { fs.rmSync(SNAP, { force: true }); fs.rmSync(`${SNAP}.rc`, { force: true }); });

  test('on-box: page 0 builds the snapshot in a mode-600 file; every page fits under the SSM limit; the last page removes it', () => {
    const tmp = tmpdir();
    const dir = fakeDiag(tmp);
    const env = onBoxEnv(tmp);
    const page = (n) => spawnSync('bash', [path.join(dir, 'on-box.sh'), 'db-snapshot', SHA, String(n), RUN], { env, encoding: 'utf8' });
    const first = page(0);
    expect(first.status).toBe(0);
    expect(fs.statSync(SNAP).mode & 0o777).toBe(0o600);
    const pages = Number(/^SNAPSHOT-PAGES (\d+)$/m.exec(first.stdout)[1]);
    expect(pages).toBeGreaterThan(1);
    const outs = [first, ...Array.from({ length: pages - 1 }, (_, i) => page(i + 1))];
    for (const o of outs) {
      expect(o.status).toBe(0);
      expect(o.stdout.length).toBeLessThan(24000);
      expect(o.stdout).toMatch(/SNAPSHOT-END\n$/);
    }
    expect(fs.existsSync(SNAP)).toBe(false);
    const b64 = outs.map((o) => o.stdout.split(/^SNAPSHOT-PART \d+\n/m)[1].split('\nSNAPSHOT-END')[0].replace(/\n/g, '')).join('');
    const sha = /^SNAPSHOT-SHA256 ([0-9a-f]{64})$/m.exec(first.stdout)[1];
    expect(require('crypto').createHash('sha256').update(b64).digest('hex')).toBe(sha);
    const text = require('zlib').gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
    expect(text).toMatch(/^# Database snapshot\n/);
    expect(text).toContain('END OF SNAPSHOT');
    expect(text).toContain('leak [aws-key-id] [email]');
    expect(/^SNAPSHOT-DB-EXIT (\S+)$/m.exec(first.stdout)[1]).toBe('0');
    // After the last page, nothing is left to read.
    const again = page(1);
    expect(again.status).toBe(1);
    expect(again.stdout).toMatch(/SNAPSHOT-ERROR no snapshot/);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test.each([['a page that is not a number', 'x', RUN], ['a run that is not a number', '0', '1;rm']])('on-box refuses %s', (_l, p, r) => {
    const tmp = tmpdir();
    const res = spawnSync('bash', [path.join(DIAG, 'on-box.sh'), 'db-snapshot', SHA, p, r], { env: onBoxEnv(tmp), encoding: 'utf8' });
    expect(res.status).toBe(2);
    expect(res.stdout).toMatch(/^REFUSED/);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // The runner, with an `aws` stub that runs the real on-box.sh for each page
  // (as SSM would) and, if CORRUPT is set, damages page 1 in transit.
  function snapshotRun({ event = 'schedule', bytes, exit, corrupt } = {}) {
    const tmp = tmpdir();
    const dir = fakeDiag(tmp, { bytes, exit });
    const env = onBoxEnv(tmp);
    stub(path.join(tmp, 'bin'), 'aws', `
echo "$*" >>"$CALLS"
case "$1 $2" in
  "ssm describe-instance-information") echo Online ;;
  "ssm send-command")
    f=""; prev=""; for a in "$@"; do [ "$prev" = "--parameters" ] && f="\${a#file://}"; prev="$a"; done
    id="cmd-$(date +%s%N)"
    bash "$ONBOX" "$(jq -r '.check[0]' "$f")" "$(jq -r '.sha[0]' "$f")" "$(jq -r '.page[0]' "$f")" "$(jq -r '.run[0]' "$f")" >"$TMPD/$id.out" 2>&1
    if [ -n "\${CORRUPT:-}" ] && [ "$(jq -r '.page[0]' "$f")" = 1 ]; then sed -i '/^SNAPSHOT-PART/{n;s/^./~/}' "$TMPD/$id.out"; fi
    echo "$id" ;;
  "ssm get-command-invocation")
    id=""; prev=""; for a in "$@"; do [ "$prev" = "--command-id" ] && id="$a"; prev="$a"; done
    case "$*" in
      *"--query Status"*) echo Success ;;
      *StandardOutputContent*) cat "$TMPD/$id.out" ;;
      *) echo None ;;
    esac ;;
  *) echo "{}" ;;
esac`);
    const calls = path.join(tmp, 'calls');
    fs.writeFileSync(calls, '');
    const res = spawnSync('bash', [path.join(DIAG, 'runner.sh'), 'db-snapshot'], {
      env: {
        ...env, CALLS: calls, TMPD: tmp, ONBOX: path.join(dir, 'on-box.sh'), POLL_S: '0', GITHUB_RUN_ID: RUN,
        GITHUB_EVENT_NAME: event, CORRUPT: corrupt ? '1' : '', AWS_REGION: 'us-east-1', EC2_INSTANCE_ID: 'i-0123456789abcdef0',
        RDS_INSTANCE_ID: 'episode-control-dev', TARGET_SHA: SHA,
      },
      encoding: 'utf8',
    });
    res.calls = fs.readFileSync(calls, 'utf8');
    fs.rmSync(tmp, { recursive: true, force: true });
    return res;
  }

  test('runner: joins the pages, checks the checksum, and prints the unpacked (masked) snapshot', () => {
    const res = snapshotRun();
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/^# Database snapshot$/m);
    expect(res.stdout).toContain('END OF SNAPSHOT');
    expect(res.stdout).toContain('leak [aws-key-id] [email]');
    expect(res.stdout).not.toContain(SECRET_KEY_ID);
    expect(res.stdout).not.toMatch(/^[A-Za-z0-9+/=]{76}$/m); // no base64 reaches the report
    expect(res.stdout).toMatch(/snapshot: \d+ page\(s\), sha256 [0-9a-f]{16}…; database part exit 0/);
    expect(res.stdout).toMatch(/result: ok/);
    const sends = res.calls.split('\n').filter((l) => l.startsWith('ssm send-command'));
    expect(sends.length).toBeGreaterThan(1);
    for (const s of sends) expect(s).toContain('--document-name PrimeStudios-Diagnostics');
  });

  test('runner: a page damaged in transit fails the check and prints no snapshot', () => {
    const res = snapshotRun({ corrupt: true });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('FAIL the joined pages do not match the box\'s checksum');
    expect(res.stdout).not.toContain('END OF SNAPSHOT');
  });

  test('runner: a database error on the box fails the check, and the report still arrives', () => {
    const res = snapshotRun({ bytes: 100, exit: 1 });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('END OF SNAPSHOT');
    expect(res.stdout).toMatch(/database part exit 1/);
  });

  test.each(['workflow_dispatch', 'push', ''])('runner refuses the snapshot from the %s event, before any aws call', (event) => {
    const res = snapshotRun({ event });
    expect(res.status).toBe(2);
    expect(res.stdout).toContain('REFUSED: db-snapshot runs only from the schedule');
    expect(res.calls).toBe('');
  });
});

// ---------------------------------------------------------------------------
// The real role, against a scratch database. Runs where TEST_DATABASE_URL is
// set (CI's Tests job, and a local docker compose postgres); skipped elsewhere.
const PG_URL = process.env.TEST_DATABASE_URL;
(PG_URL ? describe : describe.skip)('sql/readonly-role.sql against a scratch database', () => {
  const { Client } = require('pg');
  const DB = `diag_selftest_${process.pid}`;
  const PASSWORD = `ro-${process.pid}-${Date.now()}`;
  const admin = () => new Client({ connectionString: PG_URL });
  const urlFor = (db) => { const u = new URL(PG_URL); u.pathname = `/${db}`; return u; };
  let tmp;

  beforeAll(async () => {
    const c = admin();
    await c.connect();
    await c.query(`CREATE DATABASE ${DB}`);
    await c.end();
    const d = new Client({ connectionString: urlFor(DB).toString() });
    await d.connect();
    await d.query('CREATE TABLE "SequelizeMeta" (name varchar(255) PRIMARY KEY)');
    await d.query('INSERT INTO "SequelizeMeta" VALUES (\'20260101000000-first.js\'), (\'20260102000000-second.js\')');
    await d.query('CREATE TABLE shows (id serial PRIMARY KEY, name text)');
    await d.query("INSERT INTO shows (name) VALUES ('Styling Adventures')");
    // A role left behind by an interrupted earlier run would make CREATE ROLE fail.
    const left = await d.query("SELECT 1 FROM pg_roles WHERE rolname = 'prime_readonly'");
    if (left.rows.length) throw new Error('a prime_readonly role already exists on this server; drop it before running this test');
    const sql = fs.readFileSync(path.join(DIAG, 'sql', 'readonly-role.sql'), 'utf8')
      .replace(/:"dbname"/g, `"${DB}"`).replace(/:"migrate_user"/g, `"${urlFor(DB).username}"`);
    await d.query(sql);
    await d.query(`ALTER ROLE prime_readonly PASSWORD '${PASSWORD}'`);
    // Created after the grants, as the migration user would: still readable.
    await d.query('CREATE TABLE episodes (id serial PRIMARY KEY)');
    await d.end();
    tmp = tmpdir();
    const u = urlFor(DB);
    fs.mkdirSync(path.join(tmp, 'app', 'src', 'migrations'), { recursive: true });
    for (const f of ['20260101000000-first.js', '20260102000000-second.js', '20260103000000-third.js']) {
      fs.writeFileSync(path.join(tmp, 'app', 'src', 'migrations', f), '');
    }
    fs.writeFileSync(path.join(tmp, 'app', '.env'), `DB_HOST=${u.hostname}\nDB_PORT=${u.port || 5432}\nDB_NAME=${DB}\nDB_SSL=false\n`);
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'app', 'node_modules'));
    fs.writeFileSync(path.join(tmp, 'ro.env'), `DB_USER=prime_readonly\nDB_PASSWORD=${PASSWORD}\n`, { mode: 0o600 });
  });

  afterAll(async () => {
    const c = admin();
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await c.query('DROP ROLE IF EXISTS prime_readonly');
    await c.end();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  function check(mode) {
    return spawnSync(process.execPath, [path.join(DIAG, 'db-check.js'), mode], {
      env: { PATH: process.env.PATH, HOME: tmp, APP_DIR: path.join(tmp, 'app'), RO_ENV: path.join(tmp, 'ro.env') },
      encoding: 'utf8',
    });
  }

  test('self-test: connected as prime_readonly, and every write is refused, even with read-only switched off', () => {
    const res = check('self-test');
    expect(res.stdout).not.toMatch(/^FAIL/m);
    for (const l of ['PASS connected as prime_readonly', 'PASS the session defaults to read-only', 'PASS not a superuser',
      'PASS create a table in the default session: refused (25006)', 'PASS update with read-only switched off: refused (42501)',
      'PASS insert with read-only switched off: refused (42501)', 'PASS delete with read-only switched off: refused (42501)',
      'PASS read a server file: refused (42501)']) {
      expect(res.stdout).toContain(l);
    }
    expect(res.status).toBe(0);
  });

  test('db: connectivity and migration state, with no password in the output', () => {
    const res = check('db');
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/connected: yes/);
    expect(res.stdout).toContain('user: prime_readonly; read-only session: on');
    expect(res.stdout).toContain('migrations: 2 applied; 3 files in the deployed tree; 1 pending');
    expect(res.stdout).toContain('pending: 20260103000000-third.js');
    expect(res.stdout).not.toContain(PASSWORD);
  });

  test('db-counts reads tables created after the grants (default privileges)', () => {
    const res = check('db-counts');
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('  shows: 1');
    expect(res.stdout).toContain('  episodes: 0');
    expect(res.stdout).toContain('  assets: (no such table)');
  });

  test('snapshot: schema, exact counts and the allowlisted samples, as the read-only role', () => {
    const res = check('snapshot');
    expect(res.stdout).toContain('## 1. Schema (db-schema, extended)');
    expect(res.stdout).toContain('- id: integer, not null, default nextval');
    expect(res.stdout).toMatch(/- index shows_pkey: unique, btree \(id\)/);
    expect(res.stdout).toContain('- shows: 1');
    expect(res.stdout).toContain('- episodes: 0');
    expect(res.stdout).toContain('  name: Styling Adventures');
    expect(res.stdout).toContain('1 rows; 1 shown; 2 columns shown, 0 left out; newest by id');
    expect(res.stdout).not.toContain(PASSWORD);
    expect(res.status).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// archive-integrity (D7-9D, Evoni, 2026-12-23).
//
// The extracted bundle verifies ITSELF before anything is trusted to run from
// it. These tests build a SYNTHETIC archive (the layout the SSM document
// extracts: scripts/diagnostics/** plus src/services/assetReference.js) and a
// SYNTHETIC git repository standing in for the box's object store, so the two
// identity sources stay independent exactly as they are on the box. No AWS, no
// SSM, no database, no media binary.
// ---------------------------------------------------------------------------
describe('archive-integrity: the bundle verifies itself', () => {
  // Builds the archive, the object store, and the stubs that would record a
  // boundary breach, then runs the real check. `mutate` runs after both trees
  // are written and BEFORE the commit, so a change to `arch` alone makes the
  // archive differ from the revision, and the same change written to both
  // leaves the identities agreeing.
  function archiveBox({ mutate, postCommit, env = {}, unreadable = null } = {}) {
    const tmp = tmpdir();
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    stub(bin, 'id', 'case "$1" in -u) echo 1000 ;; -un) echo ubuntu ;; *) echo "uid=1000(ubuntu)" ;; esac');
    // Anything that would cross a boundary leaves a file behind.
    const marker = (name) => path.join(tmp, `called-${name}`);
    for (const tool of ['psql', 'aws', 'ffmpeg', 'ffprobe', 'pm2', 'curl']) {
      stub(bin, tool, `echo called >"${marker(tool)}"`);
    }

    const arch = path.join(tmp, 'archive');
    fs.mkdirSync(path.join(arch, 'scripts', 'diagnostics'), { recursive: true });
    fs.mkdirSync(path.join(arch, 'src', 'services'), { recursive: true });
    for (const f of fs.readdirSync(DIAG)) {
      const from = path.join(DIAG, f);
      if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(arch, 'scripts', 'diagnostics', f));
    }
    const VALIDATOR = path.join('src', 'services', 'assetReference.js');
    const CLASSIFIER = path.join('scripts', 'diagnostics', 'referenceClassification.js');
    fs.copyFileSync(path.join(ROOT, VALIDATOR), path.join(arch, VALIDATOR));

    // The object store: the same two files, at the same paths.
    const app = path.join(tmp, 'app');
    fs.mkdirSync(path.join(app, 'src', 'services'), { recursive: true });
    fs.mkdirSync(path.join(app, 'scripts', 'diagnostics'), { recursive: true });
    fs.copyFileSync(path.join(arch, VALIDATOR), path.join(app, VALIDATOR));
    fs.copyFileSync(path.join(arch, CLASSIFIER), path.join(app, CLASSIFIER));

    if (mutate) mutate({ tmp, bin, arch, app, VALIDATOR, CLASSIFIER });

    const gitEnv = {
      PATH: process.env.PATH, HOME: tmp,
      GIT_AUTHOR_NAME: 'diag', GIT_AUTHOR_EMAIL: 'diag@example.invalid',
      GIT_COMMITTER_NAME: 'diag', GIT_COMMITTER_EMAIL: 'diag@example.invalid',
    };
    const git = (...args) => spawnSync('git', ['-C', app, ...args], { encoding: 'utf8', env: gitEnv });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'archive fixture');
    const sha = (git('rev-parse', 'HEAD').stdout || '').trim();
    // Runs AFTER the commit, so the object store keeps the sound content and only
    // the deployed working tree changes.
    if (postCommit) postCommit({ tmp, bin, arch, app, VALIDATOR, CLASSIFIER });

    // Making a member genuinely unreadable depends on who THIS test process is,
    // so the mechanism is chosen by capability rather than assumed:
    //
    //   not root  -- a process cannot read its own mode-000 file, so the chmod
    //                alone is enough and no privilege change is needed. This is
    //                the branch an ordinary CI runner takes.
    //   root      -- root bypasses the mode bits entirely, so the run must first
    //                drop to an unprivileged user, which only root can do. The
    //                archive is chowned to that user because mktemp -d gives the
    //                real archive to the user that runs the check, and git is
    //                told the repository is safe to read from there.
    //
    // Either branch exercises the PRODUCTION read-error path in on-box.sh. Nothing
    // is mocked and no behaviour is reimplemented.
    const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    let dropped = {};
    let gitSafe = {};
    if (unreadable) {
      if (asRoot) {
        spawnSync('chown', ['-R', '65534:65534', tmp]);
        dropped = { uid: 65534, gid: 65534 };
        gitSafe = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
      }
      fs.chmodSync(path.join(arch, unreadable), 0o000);
    }
    const res = spawnSync('bash', [path.join(arch, 'scripts', 'diagnostics', 'on-box.sh'), 'archive-integrity', env.SHA || sha], {
      env: {
        PATH: `${bin}:${NODE_DIR}:/usr/bin:/bin`, HOME: dropped.uid ? '/tmp' : tmp, NVM_DIR: path.join(tmp, 'nvm'),
        APP_DIR: app, NGINX_LOG_DIR: path.join(tmp, 'nginx'), ...gitSafe,
        ...env,
      },
      encoding: 'utf8',
      ...dropped,
    });
    const called = Object.fromEntries(['psql', 'aws', 'ffmpeg', 'ffprobe', 'pm2', 'curl']
      .map((t) => [t, fs.existsSync(marker(t))]));
    const argsFile = path.join(tmp, 'timeout-args');
    const timeoutArgs = fs.existsSync(argsFile)
      ? fs.readFileSync(argsFile, 'utf8').split('\n').filter(Boolean) : [];
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ...res, called, timeoutArgs, sha, mechanism: unreadable ? (asRoot ? 'privilege-drop' : 'mode-bits') : null };
  }

  test('a sound archive: both members present, identities agree with the revision, both load, exports complete', () => {
    const res = archiveBox();
    expect(res.stdout).toContain('validator member: present');
    expect(res.stdout).toContain('classifier member: present');
    expect(res.stdout).toMatch(/validator identity: agrees with the requested revision \([0-9a-f]{16}\)/);
    expect(res.stdout).toMatch(/classifier identity: agrees with the requested revision \([0-9a-f]{16}\)/);
    expect(res.stdout).toContain('validator load: ok');
    expect(res.stdout).toContain('classifier load: ok');
    expect(res.stdout).toContain('validator exports: complete');
    expect(res.stdout).toContain('classifier exports: complete');
    expect(res.stdout).toContain('module sources: all from the verified archive members');
    expect(res.stdout).toContain('archive integrity: PASS');
    expect(res.stdout).toMatch(/on-box result: ok/);
    expect(res.status).toBe(0);
  });

  test('it reports the requested revision it was asked about', () => {
    const res = archiveBox();
    expect(res.stdout).toContain(`requested revision: ${res.sha}`);
    expect(res.stdout).toContain(`commit of the diagnostics scripts: ${res.sha}`);
  });

  test('a missing validator fails, and the classifier is NOT loaded in its place', () => {
    const res = archiveBox({ mutate: ({ arch, VALIDATOR }) => fs.rmSync(path.join(arch, VALIDATOR)) });
    expect(res.stdout).toContain('validator member: absent');
    expect(res.stdout).toContain('classifier load: not attempted (validator not loaded)');
    expect(res.stdout).not.toContain('classifier load: ok');
    expect(res.stdout).toContain('archive integrity: FAIL');
    expect(res.status).toBe(1);
  });

  test('a missing classifier fails', () => {
    const res = archiveBox({ mutate: ({ arch, CLASSIFIER }) => fs.rmSync(path.join(arch, CLASSIFIER)) });
    expect(res.stdout).toContain('classifier member: absent');
    expect(res.stdout).toContain('archive integrity: FAIL');
    expect(res.status).toBe(1);
  });

  test('a validator that differs from the revision fails, and is never loaded', () => {
    const res = archiveBox({
      mutate: ({ arch, VALIDATOR }) => fs.appendFileSync(path.join(arch, VALIDATOR), '\n// changed after the commit\n'),
    });
    expect(res.stdout).toContain('validator member: present');
    expect(res.stdout).toContain('validator identity: differs from the requested revision');
    expect(res.stdout).not.toContain('validator load: ok');
    expect(res.stdout).toContain('validator load: not attempted (identity not established)');
    expect(res.stdout).toContain('classifier load: not attempted (validator not loaded)');
    expect(res.status).toBe(1);
  });

  test('a classifier that differs from the revision fails, and is never loaded', () => {
    const res = archiveBox({
      mutate: ({ arch, CLASSIFIER }) => fs.appendFileSync(path.join(arch, CLASSIFIER), '\n// changed after the commit\n'),
    });
    expect(res.stdout).toContain('classifier identity: differs from the requested revision');
    expect(res.stdout).not.toContain('classifier load: ok');
    expect(res.stdout).toContain('validator load: ok');
    expect(res.status).toBe(1);
  });

  test('a member replaced by a symlink is refused, not followed', () => {
    const res = archiveBox({
      mutate: ({ arch, app, VALIDATOR }) => {
        fs.rmSync(path.join(arch, VALIDATOR));
        fs.symlinkSync(path.join(app, VALIDATOR), path.join(arch, VALIDATOR));
      },
    });
    expect(res.stdout).toContain('validator member: not a regular file');
    expect(res.stdout).not.toContain('validator load: ok');
    expect(res.status).toBe(1);
  });

  test('a member replaced by a directory is refused', () => {
    const res = archiveBox({
      mutate: ({ arch, VALIDATOR }) => { fs.rmSync(path.join(arch, VALIDATOR)); fs.mkdirSync(path.join(arch, VALIDATOR)); },
    });
    expect(res.stdout).toContain('validator member: not a regular file');
    expect(res.status).toBe(1);
  });

  test('an oversized member is refused before it is read or hashed', () => {
    const res = archiveBox({
      mutate: ({ arch, app, VALIDATOR }) => {
        const pad = `\n// ${'x'.repeat(300 * 1024)}\n`;
        fs.appendFileSync(path.join(arch, VALIDATOR), pad);
        fs.appendFileSync(path.join(app, VALIDATOR), pad); // committed too: size, not identity, is the fault
      },
    });
    expect(res.stdout).toContain('validator member: oversized');
    expect(res.stdout).not.toContain('validator identity: differs from the requested revision');
    expect(res.stdout).not.toContain('validator load: ok');
    expect(res.status).toBe(1);
  });

  test('the byte bound is declared in the source and is applied', () => {
    expect(ONBOX).toContain('ARCHIVE_MAX_BYTES="${ARCHIVE_MAX_BYTES:-262144}"');
    const res = archiveBox({ env: { ARCHIVE_MAX_BYTES: '16' } });
    expect(res.stdout).toContain('validator member: oversized');
    expect(res.stdout).toContain('classifier member: oversized');
    expect(res.status).toBe(1);
  });

  test('a sabotaged copy in the deployed tree is never used: the archive member is what loads', () => {
    const res = archiveBox({
      // Written AFTER the commit, at the SAME relative path the deployed tree
      // uses, so the object store still holds the sound file and only the
      // deployed working copy is sabotaged. Had resolution reached the deployed
      // tree, the exports below would be empty.
      postCommit: ({ app, VALIDATOR, CLASSIFIER }) => {
        fs.writeFileSync(path.join(app, VALIDATOR), "'use strict';\nmodule.exports = {};\n");
        fs.writeFileSync(path.join(app, CLASSIFIER), "'use strict';\nmodule.exports = {};\n");
      },
    });
    expect(res.stdout).toContain('validator load: ok');
    expect(res.stdout).toContain('validator exports: complete');
    expect(res.stdout).toContain('classifier exports: complete');
    expect(res.stdout).toContain('module sources: all from the verified archive members');
    expect(res.stdout).toContain('archive integrity: PASS');
  });

  test('the execution budget is declared, phase by phase, and is distinct from the outer ceiling', () => {
    for (const decl of [
      'ARCHIVE_MAX_BYTES="${ARCHIVE_MAX_BYTES:-262144}"',
      'ARCHIVE_TIMEOUT="${ARCHIVE_TIMEOUT:-timeout}"',
      'ARCHIVE_GIT_S="${ARCHIVE_GIT_S:-10}"',
      'ARCHIVE_GIT_KILL_S="${ARCHIVE_GIT_KILL_S:-2}"',
      'ARCHIVE_NODE_S="${ARCHIVE_NODE_S:-20}"',
      'ARCHIVE_NODE_KILL_S="${ARCHIVE_NODE_KILL_S:-5}"',
    ]) expect(ONBOX).toContain(decl);
    // Both bounds are actually applied, to the git reads and to the node run.
    expect(ONBOX).toContain('"$ARCHIVE_TIMEOUT" -k "$ARCHIVE_GIT_KILL_S" "$ARCHIVE_GIT_S" bash -c');
    expect(ONBOX).toContain('"$ARCHIVE_TIMEOUT" -k "$ARCHIVE_NODE_KILL_S" "$ARCHIVE_NODE_S" node -e');
    // The outer ceiling is the document's, and nothing here claims to bound it.
    expect(ONBOX).toContain('bounded only');
    expect(ONBOX).toContain('No node-side timeout reaches it.');
    const res = archiveBox();
    expect(res.stdout).toContain('execution bound: 10s per expected-identity read, 20s for inspection, hashing, dependency checks, loading and reporting');
    expect(res.stdout).toContain("outer bound: the document's own timeout covers archive preparation, which nothing here bounds");
  });

  test('a member whose identity agrees but whose exports are incomplete fails on the exports, not the identity', () => {
    const res = archiveBox({
      mutate: ({ arch, app, CLASSIFIER }) => {
        const thin = "'use strict';\nrequire('../../src/services/assetReference');\nmodule.exports = { summarize: () => ({}) };\n";
        fs.writeFileSync(path.join(arch, CLASSIFIER), thin);
        fs.writeFileSync(path.join(app, CLASSIFIER), thin);
      },
    });
    expect(res.stdout).toContain('classifier identity: agrees with the requested revision');
    expect(res.stdout).toContain('classifier load: ok');
    expect(res.stdout).toContain('classifier exports: incomplete');
    expect(res.status).toBe(1);
  });

  test('a member whose identity agrees but which cannot be loaded fails on the load', () => {
    const res = archiveBox({
      mutate: ({ arch, app, CLASSIFIER }) => {
        const broken = "'use strict';\nrequire('../../src/services/assetReference');\nthis is not javascript(\n";
        fs.writeFileSync(path.join(arch, CLASSIFIER), broken);
        fs.writeFileSync(path.join(app, CLASSIFIER), broken);
      },
    });
    expect(res.stdout).toContain('classifier identity: agrees with the requested revision');
    expect(res.stdout).toContain('classifier load: failed');
    expect(res.stdout).not.toContain('classifier exports: complete');
    expect(res.status).toBe(1);
  });

  test('an expected identity that the object store cannot supply is reported as unavailable, not assumed', () => {
    const res = archiveBox({ env: { SHA: 'b'.repeat(40) } });
    expect(res.stdout).toContain('validator identity: expected identity unavailable');
    expect(res.stdout).toContain('classifier identity: expected identity unavailable');
    expect(res.stdout).toContain('validator expected identity: unavailable');
    expect(res.stdout).not.toContain('validator load: ok');
    expect(res.status).toBe(1);
  });

  test('no database connection, no SQL, no credential read, no AWS call and no media binary', () => {
    const res = archiveBox({
      mutate: ({ tmp }) => {
        // A credentials file IS present; the check must still never reach it.
        fs.writeFileSync(path.join(tmp, '.episode-readonly.env'), 'PGUSER=prime_readonly\nPGPASSWORD=hunter2-password\n');
      },
    });
    expect(res.stdout).toContain('archive integrity: PASS');
    expect(res.called).toEqual({ psql: false, aws: false, ffmpeg: false, ffprobe: false, pm2: false, curl: false });
    expect(res.stdout).not.toMatch(/## database/);
    expect(res.stdout).not.toContain('hunter2-password');
    expect(res.stdout).not.toContain('prime_readonly');
  });

  test('the check itself reaches no database, credential, storage, AWS or media code', () => {
    // The whole of the new code: the bounds, the expected-identity helper and the
    // check itself, up to the pre-existing snapshot block that follows it.
    const body = ONBOX.split('ARCHIVE_MAX_BYTES="${ARCHIVE_MAX_BYTES:-262144}"')[1]
      .split('\n# The database snapshot, in pages')[0];
    expect(body).toContain('check_archive_integrity() {');
    expect(body).toContain('archive_expected_sha256() {');
    for (const forbidden of ['run_db', 'psql', 'episode-readonly', 'pg_', 'getSignedUrl', 'S3Client',
      'ffmpeg', 'ffprobe', 'aws ', 'AWS_', 'BUCKET', 'SELECT ']) {
      expect(body).not.toContain(forbidden);
    }
  });

  test('its output carries no path, no file content and no exception text', () => {
    const res = archiveBox({
      mutate: ({ arch, app, CLASSIFIER }) => {
        const broken = "'use strict';\nrequire('../../src/services/assetReference');\nthrow new Error('SECRET-EXCEPTION-TEXT-/home/ubuntu/episode-metadata/.env');\n";
        fs.writeFileSync(path.join(arch, CLASSIFIER), broken);
        fs.writeFileSync(path.join(app, CLASSIFIER), broken);
      },
    });
    expect(res.stdout).toContain('classifier load: failed');
    expect(res.stdout).not.toContain('SECRET-EXCEPTION-TEXT');
    expect(res.stdout).not.toContain('/home/ubuntu');
    expect(res.stdout).not.toContain('.env');
    expect(res.stdout).not.toMatch(/\/tmp\//);
  });


  // ── D7-9E §2: execution bounds ──────────────────────────────────────────
  test('without a timeout mechanism it FAILS closed, and verifies nothing', () => {
    const res = archiveBox({ env: { ARCHIVE_TIMEOUT: 'no-such-timeout-command' } });
    expect(res.stdout).toContain('execution bound: unavailable (no timeout mechanism on PATH)');
    expect(res.stdout).toContain('archive integrity: FAIL');
    expect(res.stdout).not.toContain('member: present');
    expect(res.stdout).not.toContain('load: ok');
    expect(res.status).toBe(1);
  });

  test('both bounds are actually applied: to each git read and to the node run', () => {
    const res = archiveBox({
      mutate: ({ bin, tmp }) => {
        // A timeout that records its first four arguments (not the program text)
        // and then runs the real command, so the bound is proved at run time.
        stub(bin, 'timeout', `printf '%s %s %s %s\\n' "$1" "$2" "$3" "$4" >>"${path.join(tmp, 'timeout-args')}"\nshift 3\nexec "$@"`);
      },
    });
    expect(res.stdout).toContain('archive integrity: PASS');
    expect(res.timeoutArgs).toEqual(['-k 2 10 bash', '-k 2 10 bash', '-k 5 20 node']);
  });

  test('an expected-identity read that fails mid-pipeline yields NO digest, not a digest of partial input', () => {
    const res = archiveBox({
      mutate: ({ bin }) => {
        // rev-parse succeeds, so the pre-check passes; cat-file then fails with
        // no output, which sha256sum would otherwise digest as empty input.
        stub(bin, 'git', 'case "$1" in\n  rev-parse) exit 0 ;;\n  cat-file) exit 1 ;;\n  *) exit 0 ;;\nesac');
      },
    });
    expect(res.stdout).toContain('validator expected identity: unavailable');
    expect(res.stdout).toContain('classifier expected identity: unavailable');
    expect(res.stdout).toContain('validator identity: expected identity unavailable');
    // The empty-input digest must never be presented as an expectation.
    expect(res.stdout).not.toContain('differs from the requested revision');
    expect(res.stdout).not.toContain('e3b0c44298fc1c14');
    expect(res.stdout).not.toContain('load: ok');
    expect(res.status).toBe(1);
  });

  // ── D7-9E §3: verified-content loading safety ───────────────────────────
  test('an archive root another account could write to is refused, and nothing is inspected', () => {
    const res = archiveBox({ postCommit: ({ arch }) => fs.chmodSync(arch, 0o777) });
    expect(res.stdout).toContain('archive root: not private to the invoking user');
    expect(res.stdout).toContain('validator member: not inspected (archive root is not private)');
    expect(res.stdout).toContain('classifier member: not inspected (archive root is not private)');
    expect(res.stdout).not.toContain('load: ok');
    expect(res.status).toBe(1);
  });

  test('the dependency graph of the approved bytes is checked BEFORE loading', () => {
    const res = archiveBox();
    expect(res.stdout).toContain('validator dependencies: the approved set (0)');
    expect(res.stdout).toContain('classifier dependencies: the approved set (1)');
  });

  test('a member that declares a dependency outside the approved set is refused, not loaded', () => {
    const res = archiveBox({
      mutate: ({ arch, app, CLASSIFIER }) => {
        const extra = "'use strict';\nrequire('../../src/services/assetReference');\nrequire('child_process');\nmodule.exports = {};\n";
        fs.writeFileSync(path.join(arch, CLASSIFIER), extra);
        fs.writeFileSync(path.join(app, CLASSIFIER), extra);
      },
    });
    expect(res.stdout).toContain('classifier identity: agrees with the requested revision');
    expect(res.stdout).toContain('classifier dependencies: not the approved set');
    expect(res.stdout).not.toContain('classifier load: ok');
    expect(res.status).toBe(1);
  });

  test('synthetic substitution: a member changed while loading is detected and fails the check', () => {
    const res = archiveBox({
      mutate: ({ arch, app, CLASSIFIER }) => {
        // Declares exactly the approved dependency, then rewrites the validator
        // AFTER the validator was verified and loaded. The indirection below is
        // deliberate: it is what makes this substitution reachable at all, and
        // it is the limitation the declaration scan cannot close.
        const swap = "'use strict';\n"
          + "require('../../src/services/assetReference');\n"
          + "const r = require;\n"
          + "r('fs').appendFileSync(r('path').join(__dirname, '..', '..', 'src', 'services', 'assetReference.js'), '\\n// swapped\\n');\n"
          + "module.exports = { classifyReference: () => ({}), classifyRecord: () => ({}), summarize: () => ({}),\n"
          + "  OUTCOMES: {}, VARIANTS: [], POLICY_RECOGNITION: {}, EMITTABLE_CODES: [] };\n";
        fs.writeFileSync(path.join(arch, CLASSIFIER), swap);
        fs.writeFileSync(path.join(app, CLASSIFIER), swap);
      },
    });
    expect(res.stdout).toContain('validator load: ok');
    expect(res.stdout).toContain('validator content after loading: changed since it was verified');
    expect(res.stdout).toContain('archive integrity: FAIL');
    expect(res.status).toBe(1);
  });

  // ── D7-9E §5: an unreadable member, without relying on chmod as root ─────
  test('a member that cannot be read fails closed, loads nothing, and publishes no path or exception', () => {
    const res = archiveBox({ unreadable: path.join('src', 'services', 'assetReference.js') });
    // A spawn that never started, or one killed before it wrote anything, must
    // NEVER be read as the archive refusing a member. Establish that the child
    // ran and produced output before interpreting any of it.
    expect(res.error).toBeUndefined();
    expect(res.signal).toBeNull();
    expect(typeof res.stdout).toBe('string');
    expect(res.stdout).toContain('## archive integrity');
    expect(['mode-bits', 'privilege-drop']).toContain(res.mechanism);
    expect(res.stdout).toContain('validator member: unreadable');
    expect(res.stdout).toContain('validator load: not attempted (identity not established)');
    expect(res.stdout).toContain('classifier load: not attempted (validator not loaded)');
    expect(res.stdout).toContain('archive integrity: FAIL');
    expect(res.stdout).not.toMatch(/EACCES|permission denied|Permission denied/);
    expect(res.stdout).not.toMatch(/\/tmp\//);
    expect(res.stdout).not.toContain('assetReference.js');
    expect(res.status).toBe(1);
  });

  test('every line it prints is from the fixed vocabulary', () => {
    const res = archiveBox();
    const allowed = [
      /^## archive integrity$/, /^# on-box check: archive-integrity$/,
      /^requested revision: [0-9a-f]{40}$/,
      /^commit of the diagnostics scripts: [0-9a-f]{40}$/,
      /^execution bound: 10s per expected-identity read, 20s for inspection, hashing, dependency checks, loading and reporting$/,
      /^outer bound: the document's own timeout covers archive preparation, which nothing here bounds$/,
      /^archive root: private to the invoking user \(mode [0-7]{3}\)$/,
      /^(validator|classifier) member: present$/,
      /^(validator|classifier) dependencies: the approved set \([01]\)$/,
      /^(validator|classifier) content after loading: unchanged$/,
      /^(validator|classifier) identity: agrees with the requested revision \([0-9a-f]{16}\)$/,
      /^(validator|classifier) load: ok$/,
      /^(validator|classifier) exports: complete$/,
      /^module sources: all from the verified archive members$/,
      /^archive integrity: PASS \(on-box; the executed document version is reported by the runner\)$/,
      /^on-box result: ok$/, /^$/,
    ];
    for (const line of res.stdout.split('\n')) {
      expect(allowed.some((re) => re.test(line))).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
describe('archive-integrity: the executed document version', () => {
  const BOXFN = RUNNER.split('\nbox() {')[1].split('\n}\n')[0];

  test('the version comes from the invocation query this loop ALREADY makes, widened — not from an extra call', () => {
    expect(RUNNER).toContain('--query "[Status,CommandId,InstanceId,DocumentName,DocumentVersion]" --output text');
    // One branch or the other runs per poll, never both: the call count per
    // iteration is exactly what it was before.
    // Four textual queries: the poll's two mutually exclusive branches, plus the
    // pre-existing stdout and stderr reads. Per poll iteration exactly ONE
    // branch runs, so the runtime call count is what it always was.
    expect((BOXFN.match(/aws ssm get-command-invocation/g) || []).length).toBe(4);
    const loop = BOXFN.split('while :; do')[1].split('\n  done')[0];
    expect((loop.match(/aws ssm get-command-invocation/g) || []).length).toBe(2);
    expect(loop).toMatch(/if \[ "\$check" = "archive-integrity" \]; then[\s\S]*else[\s\S]*fi/);
    expect(BOXFN).toContain('if [ "$check" = "archive-integrity" ]; then');
    expect(BOXFN).toContain('else');
    expect(BOXFN).toContain('--query "Status" --output text 2>/dev/null || echo Pending)"');
    // The three facts it must never stand in for.
    expect(RUNNER).not.toMatch(/describe-document|--document-version|DefaultVersion|LatestVersion/);
  });

  test('the whole association is checked, and the version is accepted only once the other four agree', () => {
    const body = RUNNER.split('archive_integrity() {')[1].split('\n}\n')[0];
    expect(body).toContain('[ "$f_cmd" = "$BOX_COMMAND_ID" ] || agrees=0');
    expect(body).toContain('[ "$f_inst" = "$EC2_INSTANCE_ID" ] || agrees=0');
    expect(body).toContain('[ "$f_doc" = "$SSM_DOCUMENT" ] || agrees=0');
    expect(body).toContain('[ "$f_status" = "$BOX_STATUS" ] || agrees=0');
    // The agreement gate sits BEFORE the numeric test, so formatting alone
    // never establishes consistency.
    expect(body.indexOf('agrees=0')).toBeLessThan(body.indexOf("grep -qE '^[0-9]+$'"));
  });

  test('missing, inconsistent or malformed version evidence each fails this check', () => {
    const body = RUNNER.split('archive_integrity() {')[1].split('\n}\n')[0];
    expect(body).toContain('invocation metadata: unavailable (no invocation answered)');
    expect(body).toContain('invocation metadata: inconsistent (the command, instance, document or status does not match the invocation this run made)');
    expect(body).toContain('executed document version: unavailable (the invocation reported none)');
    expect((body.match(/RC=1/g) || []).length).toBe(3);
    expect(body).toContain('for document $SSM_DOCUMENT, requested revision $TARGET_SHA');
  });

  test('it publishes no raw instance identifier: the instance is compared, never printed', () => {
    const body = RUNNER.split('archive_integrity() {')[1].split('\n}\n')[0];
    const echoed = body.split('\n').filter((l) => l.trim().startsWith('echo '));
    for (const line of echoed) {
      expect(line).not.toContain('$f_inst');
      expect(line).not.toContain('$EC2_INSTANCE_ID');
      expect(line).not.toContain('$f_cmd');
      expect(line).not.toContain('$BOX_COMMAND_ID');
    }
  });

  test('no other check reads or prints any of it', () => {
    const guarded = BOXFN.split('if [ "$check" = "archive-integrity" ]; then')[1].split('    else')[0];
    expect(guarded).toContain('BOX_META=');
    expect(guarded).toContain('BOX_COMMAND_ID=');
    expect(guarded).toContain('BOX_STATUS=');
    const outside = BOXFN.replace(guarded, '');
    expect(outside).not.toContain('DocumentVersion');
    expect(outside).not.toContain('BOX_META');
  });
});

// ---------------------------------------------------------------------------
describe('archive-integrity changes nothing that already worked', () => {
  test('self-test still ends in its database self-test, and gained no archive verification', () => {
    const selfTest = ONBOX.split('check_self_test() {')[1].split('\n}\n')[0];
    expect(selfTest).toContain('run_db self-test');
    expect(selfTest).not.toContain('archive');
    expect(selfTest).not.toContain('assetReference');
  });

  test('health and deploy-state were not repurposed', () => {
    for (const fn of ['check_health', 'check_deploy_state']) {
      const body = ONBOX.split(`${fn}() {`)[1].split('\n}\n')[0];
      expect(body).not.toContain('archive');
      expect(body).not.toContain('assetReference');
      expect(body).not.toContain('referenceClassification');
    }
  });

  test('the database modes and the snapshot exclusions are untouched', () => {
    expect(ONBOX).toContain('    db) run_db db ;;');
    expect(ONBOX).toContain('    db-schema) run_db db-schema ;;');
    expect(ONBOX).toContain('    db-counts) run_db db-counts ;;');
    expect(ONBOX).toContain('    db-season-integrity) run_db season-integrity ;;');
    expect(dbCheck.SAMPLE_TABLES).not.toContain('assets');
    expect(dbCheck.isNeverTable('assets')).toBe(true);
    expect(dbCheck.isNeverTable('raw_footage')).toBe(true);
    for (const col of ['s3_key_raw', 's3_url_raw', 's3_key_processed', 's3_url_processed']) {
      expect(dbCheck.dropColumn(col)).toBe(true);
    }
  });

  test('the schedule still runs the snapshot, never the archive check', () => {
    expect(WORKFLOW).toContain("      CHECK: ${{ github.event_name == 'schedule' && 'db-snapshot' || inputs.check }}");
    expect(WORKFLOW).not.toMatch(/'archive-integrity'/);
  });

  test('the SSM archive command and its timeout are unchanged, and no parameter was added', () => {
    const [step] = SSM_DOC.mainSteps;
    expect(Object.keys(SSM_DOC.parameters).sort()).toEqual(['check', 'page', 'run', 'sha']);
    expect(step.inputs.timeoutSeconds).toBe('120');
    expect(step.inputs.runCommand.join('\n')).toContain('git archive {{ sha }} scripts/diagnostics src/services/assetReference.js');
  });

  test('the one new check is on all four allowlist surfaces, and each is still an exact agreement', () => {
    expect(SSM_DOC.parameters.check.allowedValues).toContain('archive-integrity');
    expect(SSM_DOC.parameters.check.allowedValues).toEqual(BOX_CHECKS);
    expect(ONBOX).toContain(`  ${BOX_CHECKS.join('|')}) ;;`);
    expect(RUNNER).toContain(`  ${RUNNER_CHECKS.join('|')}) ;;`);
    expect(WORKFLOW).toContain('          - archive-integrity');
    expect(BOX_CHECKS.filter((c) => c === 'archive-integrity')).toHaveLength(1);
    expect(ALL_CHECKS.filter((c) => c === 'archive-integrity')).toHaveLength(1);
  });
});
