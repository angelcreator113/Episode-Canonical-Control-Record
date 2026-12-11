/**
 * Permissions modernization (Evoni, 2026-12-10). Three things are pinned:
 *
 *   1. The allow list in .claude/settings.json holds routine work only, and
 *      every pattern in it that a protected command could also match is still
 *      stopped by the shell guard. An allow rule does not switch the guard
 *      off: measured 2026-12-10 with Claude Code 2.1.341 in a scratch project
 *      (an allow rule for `touch *`, a PreToolUse hook that logged every call,
 *      refused one name and answered `ask` for another): the hook ran for the
 *      allowed command, its refusal stopped it, and its `ask` stopped it too.
 *      That measurement needs the Claude Code CLI, so it is recorded here and
 *      not re-run; what CI holds is the guard's answer for each such command.
 *   2. Cancelling an SSM command passes only when the session's transcript
 *      shows the session started that command.
 *   3. The local test database is not exempt from the database gate.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const HOOK = path.join(ROOT, '.claude', 'hooks', 'guard-dangerous-commands.js');
const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
const { allow, deny } = settings.permissions;

const decide = (command, { mode = 'default', transcript } = {}) => {
  const r = spawnSync(process.execPath, [HOOK], {
    // cwd: no repository, so no case depends on the branch CI has checked out.
    input: JSON.stringify({ tool_name: 'Bash', permission_mode: mode, cwd: os.tmpdir(), tool_input: { command }, transcript_path: transcript }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_REMOTE: '' },
  });
  if (r.status === 2) return 'deny';
  expect(r.status).toBe(0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'pass';
};

// Claude Code's rule syntax, as far as these rules use it: `*` is any text.
const matches = (rule, command) => {
  const m = /^Bash\((.*)\)$/.exec(rule);
  if (!m) return false;
  const re = new RegExp(`^${m[1].split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return re.test(command);
};
const allowed = (command) => allow.some((rule) => matches(rule, command));

describe('the allow list holds routine work only', () => {
  test.each([
    'npm test', 'npx jest tests/unit/guards', 'npx eslint src/app.js', 'cd frontend && npx vitest run src/pages',
    'git add src/app.js tests/unit/x.test.js', 'git commit -m "fix: x [skip-automerge]"',
    'git switch -c claude/issue-1-x', 'git push -u origin claude/issue-1-x', 'git push origin claude/issue-1-x',
    'gh pr view 4008', 'gh pr checks 4008', 'gh run view 1 --log-failed', 'gh issue view 12',
    'gh pr create --draft --title "x [skip-automerge]" --body-file body.md --base main',
    'gh workflow list', 'gh workflow view deploy.yml', 'gh run watch 1',
    'aws sts get-caller-identity', 'aws ssm describe-instance-information --region us-east-1',
    'aws ssm list-commands --instance-id i-016395bb5f7a51a0b', 'aws ssm get-command-invocation --command-id c --instance-id i',
    'aws ec2 describe-instances --instance-ids i-016395bb5f7a51a0b', 'aws elbv2 describe-target-health --target-group-arn arn',
    'aws rds describe-db-snapshots --db-instance-identifier episode-control-dev',
    // With no arguments too: a rule ending in ` *` does not match the bare command.
    'aws elbv2 describe-load-balancers', 'aws rds describe-db-instances', 'aws ec2 describe-instances', 'aws ec2 describe-security-groups',
  ])('pre-approved and passed by the guard: %s', (command) => {
    expect(allowed(command)).toBe(true);
    expect(decide(command)).toBe('pass');
    expect(decide(command, { mode: 'auto' })).toBe('pass');
  });

  test.each([
    'git merge origin/main', 'git push origin main', 'git push --force origin claude/x', 'git rebase origin/main',
    'git reset --hard origin/main', 'git checkout -- src/app.js', 'git clean -fd',
    'gh pr merge 1 --squash', 'gh pr create --title x', 'gh workflow run deploy.yml', 'gh api repos/o/r/pulls',
    'gh run rerun 1', 'gh secret set X', 'npm run migrate:undo', 'npm run migrate:up', 'npm install',
    'aws ssm send-command --instance-ids i-1 --document-name AWS-RunShellScript', 'aws ssm cancel-command --command-id c',
    'aws ssm start-session --target i-1', 'aws ssm get-parameter --name x --with-decryption', 'aws s3 ls', 'aws s3 cp a s3://b/a',
    'aws ec2 describe-instance-attribute --attribute userData --instance-id i-1', 'aws ec2 stop-instances --instance-ids i-1',
    'aws rds create-db-snapshot --db-snapshot-identifier agent-x', 'aws iam list-users', 'aws secretsmanager get-secret-value --secret-id x',
    'psql -c "select 1"', 'ssh box', 'pm2 restart episode-api',
  ])('not pre-approved: %s', (command) => {
    expect(allowed(command)).toBe(false);
  });

  test('no rule names a production tool, a merge, a force flag or a branch delete', () => {
    const text = allow.join('\n');
    expect(text).not.toMatch(/\b(psql|ssh|scp|pm2|sequelize|migrate)\b/);
    // aws: a fixed set of reads (2026-12-10). No send-command, no write, no
    // call that returns a secret, no service beyond these five.
    const aws = allow.filter((rule) => /^Bash\(aws /.test(rule));
    aws.forEach((rule) => expect(rule).toMatch(/^Bash\(aws (sts get-caller-identity|ssm (describe-instance-information|list-commands|list-command-invocations|get-command-invocation)|ec2 describe-(instances|instance-status|security-groups|security-group-rules)|elbv2 describe-(load-balancers|listeners|rules|target-groups|target-health)|rds describe-(db-instances|db-snapshots))( \*)?\)$/));
    expect(text).not.toMatch(/git (merge|rebase|reset|clean|restore|stash)/);
    expect(text).not.toMatch(/--force|\s-f\b|--delete|\s-d\b/);
    // gh: reads, and a draft pull request. Nothing that merges, runs, re-runs, edits or deletes.
    const gh = allow.filter((rule) => /^Bash\(gh /.test(rule));
    gh.forEach((rule) => expect(rule).toMatch(/^Bash\(gh (pr (view|list|checks|diff|status)|run (list|view|watch)|workflow (list|view)|issue (view|list)|pr create --draft )/));
  });

  test('every aws read rule has both forms: bare, and with arguments', () => {
    const aws = allow.filter((rule) => /^Bash\(aws /.test(rule));
    const bare = aws.filter((rule) => !/ \*\)$/.test(rule));
    expect(bare.length).toBeGreaterThan(0);
    expect(aws.length).toBe(bare.length * 2);
    bare.forEach((rule) => expect(aws).toContain(rule.replace(/\)$/, ' *)')));
  });

  test('git add is pre-approved for named paths; adding everything is denied', () => {
    expect(allowed('git add src/app.js')).toBe(true);
    expect(deny).toEqual(expect.arrayContaining(['Bash(git add .)', 'Bash(git add -A*)', 'Bash(git add --all*)', 'Bash(git add -u*)']));
  });

  // Commands a wildcard in an allow rule also matches. Deny rules come first
  // in Claude Code; where there is none, the guard's answer is what stops them.
  test.each([
    ['deny', 'git push origin claude/x --force'],
    ['deny', 'git push origin claude/x --force-with-lease'],
    ['deny', 'git push origin claude/x:main'],
    ['deny', 'git push -u origin claude/x; git push origin main'],
    ['deny', 'git push origin claude/x +claude/y'],
    ['ask', 'git push origin claude/x --delete'],
    ['ask', 'git push origin claude/x :claude/old'],
    ['ask', 'gh pr view 1; gh repo delete o/r --yes'],
    ['ask', 'gh pr create --draft --title x && gh secret set DEPLOY_KEY < key'],
    ['ask', 'npx jest tests/unit; aws s3 rm s3://bucket/x'],
    ['ask', 'npm test && psql -h db -c "DROP TABLE users"'],
    ['ask', 'aws ec2 describe-instances --instance-ids i-1; aws ec2 terminate-instances --instance-ids i-1'],
    ['ask', 'aws rds describe-db-snapshots --max-items 5 && aws rds delete-db-snapshot --db-snapshot-identifier s'],
    ['ask', 'aws ssm list-commands --max-items 5; aws ssm cancel-command --command-id 11111111-2222-3333-4444-555555555555'],
    ['deny', 'aws ssm get-command-invocation --command-id c --instance-id i; aws secretsmanager get-secret-value --secret-id x'],
    ['deny', 'aws sts get-caller-identity && aws configure export-credentials'],
    ['deny', 'git commit -m x; cat .env'],
    ['deny', 'npx eslint src; printenv'],
  ])('%s by the guard although an allow rule matches: %s', (want, command) => {
    expect(allowed(command)).toBe(true);
    expect(decide(command)).toBe(want);
    expect(decide(command, { mode: 'auto' })).toBe('deny');
  });
});

describe('cancelling an SSM command', () => {
  const ID = '0a1b2c3d-1111-2222-3333-444455556666';
  const OTHER = 'ffffffff-1111-2222-3333-444455556666';
  const cancel = (id) => `aws ssm cancel-command --command-id ${id}`;
  let dir;
  const transcript = (name, lines) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `${lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n`);
    return file;
  };
  const use = (id, command, name = 'Bash') => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: { command } }] } });
  const result = (id, content, extra = {}) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] } });
  const SEND = 'aws ssm send-command --instance-ids i-016395bb5f7a51a0b --document-name AWS-RunShellScript --parameters commands="pm2 status" --query Command.CommandId --output text';

  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-transcript-')); });
  afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  test('passes when the transcript shows this session started it, in every mode', () => {
    const file = transcript('own.jsonl', [use('t1', SEND), result('t1', `${ID}\n`)]);
    expect(decide(cancel(ID), { transcript: file })).toBe('pass');
    expect(decide(cancel(ID), { transcript: file, mode: 'auto' })).toBe('pass');
    expect(decide(cancel(ID.toUpperCase()), { transcript: file, mode: 'auto' })).toBe('pass');
  });

  test('reads a result given as text blocks, and skips a line that is not JSON', () => {
    const file = transcript('blocks.jsonl', ['{"type":"assistant","message":{"content":[{"type":"tool_use","id":"cut', use('t1', `cd /tmp && ${SEND}`),
      result('t1', [{ type: 'text', text: `{"Command": {"CommandId": "${ID}"}}` }])]);
    expect(decide(cancel(ID), { transcript: file, mode: 'auto' })).toBe('pass');
  });

  test.each([
    ['there is no transcript', () => undefined],
    ['the transcript file does not exist', () => path.join(dir, 'missing.jsonl')],
    ['the transcript holds another command id', () => transcript('other.jsonl', [use('t1', SEND), result('t1', OTHER)])],
    ['the id came from a call that was not send-command', () => transcript('listed.jsonl', [use('t1', 'aws ssm list-commands --max-results 5'), result('t1', ID)])],
    ['send-command is only words in another command', () => transcript('echo.jsonl', [use('t1', `echo "aws ssm send-command"; echo ${ID}`), result('t1', ID)])],
    ['the sending call itself printed the id', () => transcript('printed.jsonl', [use('t1', `${SEND}; echo ${ID}`), result('t1', `${OTHER}\n${ID}`)])],
    ['the id is in the command that was sent, not in its result', () => transcript('input.jsonl', [use('t1', `${SEND} --comment ${ID}`), result('t1', OTHER)])],
    ['the send-command call failed', () => transcript('failed.jsonl', [use('t1', SEND), result('t1', `error mentioning ${ID}`, { is_error: true })])],
    ['the result belongs to another tool', () => transcript('tool.jsonl', [use('t1', SEND, 'Read'), result('t1', ID)])],
  ])('stays gated when %s', (_name, make) => {
    const file = make();
    expect(decide(cancel(ID), { transcript: file })).toBe('ask');
    expect(decide(cancel(ID), { transcript: file, mode: 'auto' })).toBe('deny');
  });

  test('stays gated when the id is not written out, or more than one is given', () => {
    const file = transcript('own2.jsonl', [use('t1', SEND), result('t1', ID)]);
    expect(decide('aws ssm cancel-command --command-id $ID', { transcript: file })).toBe('ask');
    expect(decide('aws ssm cancel-command --command-id "$(cat id.txt)"', { transcript: file })).toBe('ask');
    expect(decide(`aws ssm cancel-command --command-id ${ID} --command-id ${OTHER}`, { transcript: file })).toBe('ask');
    expect(decide('aws ssm cancel-command', { transcript: file })).toBe('ask');
  });

  test('only cancelling is let through: every other gated command stays gated with the same transcript', () => {
    const file = transcript('own3.jsonl', [use('t1', SEND), result('t1', ID)]);
    expect(decide(`aws ssm cancel-command --command-id ${ID}; aws s3 rm s3://bucket/x`, { transcript: file })).toBe('ask');
    expect(decide('aws ec2 stop-instances --instance-ids i-1', { transcript: file })).toBe('ask');
    expect(decide('aws ssm delete-document --name x', { transcript: file })).toBe('ask');
  });
});

describe('a push that names no branch', () => {
  // The guard asks git which branch is checked out, and which it tracks, in
  // the directory the command runs in. Each case gets its own repository.
  let base;
  const git = (dir, ...args) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  };
  const repo = (name, branch, { tracks } = {}) => {
    const dir = path.join(base, name);
    fs.mkdirSync(dir);
    git(dir, 'init', '-q', '-b', branch);
    git(dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first');
    if (tracks) {
      git(dir, 'update-ref', `refs/remotes/origin/${tracks}`, 'HEAD');
      git(dir, 'config', 'remote.origin.url', 'https://example.invalid/x.git');
      git(dir, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
      git(dir, 'branch', `--set-upstream-to=origin/${tracks}`);
    }
    return dir;
  };
  const at = (cwd, command, mode = 'default') => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ tool_name: 'Bash', permission_mode: mode, cwd, tool_input: { command } }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_CODE_REMOTE: '' },
    });
    return r.status === 2 ? `deny: ${r.stderr.split('\n')[0]}` : 'pass';
  };

  beforeAll(() => { base = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-push-')); });
  afterAll(() => { fs.rmSync(base, { recursive: true, force: true }); });

  test.each(['main', 'dev'])('is refused while %s is checked out, in every mode and every spelling', (branch) => {
    const dir = repo(`on-${branch}`, branch);
    for (const command of ['git push', 'git push origin', 'git push -u origin', 'git push origin HEAD', 'git push origin @',
      'git push 2>&1 | tail -1', 'git push > push.log', 'git status; git push', 'git push -o ci.skip origin', 'git push --tags origin HEAD']) {
      expect([command, at(dir, command)]).toEqual([command, expect.stringMatching(new RegExp(`^deny: .*${branch} is checked out`))]);
      expect(at(dir, command, 'auto')).toMatch(/^deny/);
    }
  });

  test('is refused when the checked-out branch tracks main, as a branch made from origin/main does', () => {
    const dir = repo('tracks-main', 'claude/x', { tracks: 'main' });
    expect(at(dir, 'git push')).toMatch(/^deny: .*tracks main/);
    expect(at(dir, 'git push origin')).toMatch(/^deny: .*tracks main/);
    // Naming the branch, or HEAD, pushes claude/x to claude/x.
    expect(at(dir, 'git push -u origin claude/x')).toBe('pass');
    expect(at(dir, 'git push origin HEAD')).toBe('pass');
  });

  test('passes on a task branch, with or without its own upstream', () => {
    const plain = repo('task', 'claude/x');
    const own = repo('task-own', 'claude/y', { tracks: 'claude/y' });
    for (const dir of [plain, own]) {
      for (const command of ['git push', 'git push origin', 'git push origin HEAD', 'git push -u origin HEAD']) {
        expect([command, at(dir, command)]).toEqual([command, 'pass']);
      }
    }
  });

  test('git -C names the repository the push runs in', () => {
    const onMain = repo('c-main', 'main');
    const onTask = repo('c-task', 'claude/z');
    expect(at(onTask, `git -C ${onMain} push`)).toMatch(/^deny: .*main is checked out/);
    expect(at(onMain, `git -C ${onTask} push`)).toBe('pass');
  });

  test('outside a repository there is nothing to push, and nothing is refused', () => {
    const dir = path.join(base, 'not-a-repo');
    fs.mkdirSync(dir);
    expect(at(dir, 'git push')).toBe('pass');
  });

  test('a push that names a task branch never asks git, wherever it runs', () => {
    const dir = repo('named', 'main');
    expect(at(dir, 'git push -u origin claude/x')).toBe('pass');
    expect(at(dir, 'git push origin v1.2.3')).toBe('pass');
  });
});

describe('the local test database is not exempt', () => {
  test.each([
    'psql -h localhost -U postgres -c "DROP DATABASE IF EXISTS episode_metadata_test;"',
    'psql postgresql://postgres:postgres@localhost:5432/episode_metadata_test -c "TRUNCATE test_fixture"',
    'psql postgresql://postgres:postgres@127.0.0.1:5432/episode_metadata_test -f scripts/x.sql',
    'NODE_ENV=test npx sequelize-cli db:migrate:undo',
    'dropdb episode_metadata_test',
  ])('gated, and refused where a prompt may not reach Evoni: %s', (command) => {
    expect(decide(command)).toBe('ask');
    expect(decide(command, { mode: 'auto' })).toBe('deny');
  });
});
