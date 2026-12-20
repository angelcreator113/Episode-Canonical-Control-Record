/**
 * Offline validation for Diagnostics C, D and E
 * (scripts/diagnostics/readiness.js, called from on-box.sh's health check).
 *
 * Nothing here touches production, AWS, a provider, a real worker, a real
 * media file or a real process: every observation is a synthetic fixture or a
 * mocked command. The on-box cases run the real script in a temp sandbox with
 * stubbed binaries, exactly as tests/unit/scripts/diagnostics.test.js does.
 *
 * Two things these tests exist to hold down.
 *
 *   UNKNOWN IS NOT ABSENT. An observation that could not be taken must never
 *   become a definite "no", "not found", "absent" or "0". Every failure mode -
 *   EACCES, a malformed list, a vanished process, a timed-out command - has a
 *   case here asserting it reports as unknown.
 *
 *   NOTHING PRIVATE LEAVES. A diagnostic that reads a process environment has
 *   leaked a secret here before (docs/audit/
 *   F-Deploy-1_Incident_pm2jlist_SecretExposure_2026-06-30.md), so every
 *   output path - including every failure path - is asserted to carry no
 *   environment value, credential, path, address or filename. The negative
 *   controls include secrets shaped like values the schema PERMITS, which a
 *   character-class filter alone would pass.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const DIAG = path.join(ROOT, 'scripts', 'diagnostics');
const R = require('../../../scripts/diagnostics/readiness');

const SHA = 'a'.repeat(40);
const NODE_DIR = path.dirname(process.execPath);
const MB = 1024 * 1024;
const GB = 1024 * MB;

// Values that must never reach a report, in the shapes a leak would take.
// The last three are the dangerous ones: each satisfies a format the schema
// permits somewhere, so only provenance and vocabulary keep them out.
const LEAKS = Object.freeze({
  DB_PASSWORD: 'hunter2-password',
  JWT_SECRET: 'jwt-secret-value-9f3a',
  ANTHROPIC_API_KEY: 'sk-ant-api03-abcdefghijkl',
  ELEVENLABS_API_KEY: 'el-key-abcdef123456',
  AWS_S3_BUCKET: 'prime-assets-live-2026',
  DB_HOST: 'db.internal.example.com',
  FFMPEG_PATH: '/opt/secret-place/ffmpeg',
});
const LEAK_VALUES = Object.values(LEAKS);
// A token that would pass the VERSION character class on its own.
const TOKEN_SHAPED_SECRET = 'sk-ant-api03-abcdef';

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'readiness-test-')); }
function stub(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  fs.chmodSync(p, 0o755);
  return p;
}

const fail = (code) => { const e = new Error(code); e.code = code; throw e; };
const DIR = Object.freeze({ mode: 0o040755, uid: 0, gid: 0, isDir: true });
const FILE = Object.freeze({ mode: 0o100755, uid: 0, gid: 0, isDir: false });

/** An io double. Every field defaults to "nothing is there, and we know it". */
function io(over = {}) {
  return {
    readFile: () => fail('ENOENT'),
    statMode: () => fail('ENOENT'),
    statOf: () => fail('ENOENT'),
    realpath: () => fail('ENOENT'),
    isExecutable: () => false,
    readDir: () => [],
    statfs: () => null,
    deviceOf: () => 1,
    run: () => { throw new Error('not run'); },
    platform: () => 'linux',
    env: () => ({ PATH: '/usr/bin:/bin' }),
    ...over,
  };
}

/** An io in which /usr/bin/{ffmpeg,ffprobe} are real, root-owned and trusted. */
function trustedIo(over = {}) {
  const bins = ['/usr/bin/ffmpeg', '/usr/bin/ffprobe'];
  return io({
    realpath: (p) => p,
    statOf: (p) => (bins.includes(p) ? FILE : DIR),
    isExecutable: (p) => bins.includes(p),
    run: (cmd) => {
      if (cmd === '/usr/bin/ffmpeg') return 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023';
      if (cmd === '/usr/bin/ffprobe') return 'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2000-2023';
      throw new Error('not run');
    },
    ...over,
  });
}

const environBuffer = (obj) => Buffer.from(`${Object.entries(obj).map(([k, v]) => `${k}=${v}`).join('\0')}\0`);
const pm2Json = (apps) => JSON.stringify(apps);
const apiApp = (over = {}) => ({ name: 'episode-api-prod-hotfix', pid: 4242, pm2_env: { status: 'online' }, ...over });
const workerApp = (over = {}) => ({ name: 'episode-worker', pid: 4243, pm2_env: { status: 'online' }, ...over });
/**
 * A /proc/<pid>/stat line whose comm deliberately contains spaces and
 * parentheses. Field 22 is starttime; after the last ')' the first token is
 * field 3, so starttime sits at index 19. Verified against a real
 * /proc/self/stat before this fixture was written.
 */
const statLine = (starttime) => [
  '4242', '(node (worker) x)', 'S',
  ...Array.from({ length: 18 }, (_, i) => String(i)),
  String(starttime), '123', '456',
].join(' ');

/** Asserts a report body carries nothing it must not. */
function expectNoLeak(text) {
  for (const v of LEAK_VALUES) expect(text).not.toContain(v);
  expect(text).not.toContain(TOKEN_SHAPED_SECRET);
  // No absolute paths, no bucket-shaped hosts, no bare pids.
  expect(text).not.toMatch(/\/home\/|\/usr\/|\/opt\/|\/tmp\//);
  expect(text).not.toMatch(/\.amazonaws\.com|\.internal\./);
  expect(text).not.toMatch(/\b4242\b|\b4243\b/);
}

/** Every line is either a section heading, blank, or a schema-built line. */
function expectSchemaClean(lines) {
  for (const l of lines) {
    if (l === '' || l.startsWith('## ')) continue;
    expect(l).not.toContain('line withheld');
    const m = /^ {2}([^:]+): (.*)$/.exec(l);
    expect(m).not.toBeNull();
    const matcher = R.LABELS[m[1]];
    expect(matcher).toBeDefined();
    expect(matcher.test(m[2])).toBe(true);
  }
}

// ---------------------------------------------------------------------------

describe('the output schema is the first net', () => {
  test('a label outside the vocabulary cannot be printed', () => {
    expect(R.line('DB_PASSWORD', LEAKS.DB_PASSWORD)).toBe('  (line withheld: unknown label)');
    expect(R.line('FFMPEG_PATH', LEAKS.FFMPEG_PATH)).toBe('  (line withheld: unknown label)');
  });

  test('a known label with a value outside its matcher is withheld, value and all', () => {
    const out = R.line('ffmpeg on PATH (diagnostic shell)', '/usr/bin/ffmpeg');
    expect(out).toBe('  (line withheld: ffmpeg on PATH (diagnostic shell) failed its schema)');
    expect(out).not.toContain('/usr/bin');
  });

  test('every matcher refuses a long free-text value', () => {
    const hostile = `${LEAKS.DB_HOST} ${LEAKS.ANTHROPIC_API_KEY} ${LEAKS.FFMPEG_PATH}`;
    for (const label of Object.keys(R.LABELS)) {
      expect(R.line(label, hostile)).toContain('line withheld');
    }
  });

  test('a version value is only ever "<program> version <token>"', () => {
    expect(R.sanitizeVersion('ffmpeg version 6.1.1-3ubuntu5 Copyright', 'ffmpeg')).toBe('ffmpeg version 6.1.1-3ubuntu5');
    // Provenance: the first token must be the program's own name.
    expect(R.sanitizeVersion('evil version 1.0 x', 'ffmpeg')).toBe('unknown');
    // And the second must be the literal word "version".
    expect(R.sanitizeVersion(`ffmpeg ${TOKEN_SHAPED_SECRET} 6.1.1`, 'ffmpeg')).toBe('unknown');
    expect(R.sanitizeVersion('', 'ffmpeg')).toBe('unknown');
    expect(R.sanitizeVersion('ffmpeg version', 'ffmpeg')).toBe('unknown');
  });

  test('a capacity verdict may decline, and declining is not "met"', () => {
    expect(R.line('all inspected consumers at once', R.CANDIDATE_UNKNOWN))
      .toBe(`  all inspected consumers at once: ${R.CANDIDATE_UNKNOWN}`);
    // The plain margin labels may NOT decline: they are sound or unknown.
    expect(R.line('upload margin (200 MB) on the clip filesystem', R.CANDIDATE_UNKNOWN))
      .toContain('line withheld');
  });
});

describe('unknown is never converted into absent', () => {
  test('pathKind separates a definite absence from a refusal', () => {
    expect(R.pathKind('/x', io())).toBe('absent');                                   // ENOENT
    expect(R.pathKind('/x', io({ statOf: () => fail('ENOTDIR') }))).toBe('absent');
    expect(R.pathKind('/x', io({ statOf: () => fail('EACCES') }))).toBe('unknown');
    expect(R.pathKind('/x', io({ statOf: () => fail('ELOOP') }))).toBe('unknown');
    expect(R.pathKind('/x', io({ statOf: () => DIR }))).toBe('directory');
    expect(R.pathKind('/x', io({ statOf: () => FILE }))).toBe('file');
  });

  test('an executable that cannot be examined is unknown, not absent', () => {
    expect(R.statExecutable('/usr/bin/ffmpeg', io())).toBe('absent');
    expect(R.statExecutable('/usr/bin/ffmpeg', io({ statOf: () => fail('EACCES') }))).toBe('unknown');
  });

  test('a PATH search that could not be completed does not answer "no"', () => {
    const refused = R.resolveOnPath('ffmpeg', '/usr/bin:/bin', io({ statOf: () => fail('EACCES') }));
    expect(refused).toEqual({ path: null, certain: false });
    const reallyMissing = R.resolveOnPath('ffmpeg', '/usr/bin:/bin', io());
    expect(reallyMissing).toEqual({ path: null, certain: true });
    const found = R.resolveOnPath('ffmpeg', '/usr/bin:/bin', trustedIo());
    expect(found).toEqual({ path: '/usr/bin/ffmpeg', certain: true });
  });

  test('a pm2 list that is not a list makes every process unknown', () => {
    for (const bad of [null, 'null', '{}', 'not json', '']) {
      const parsed = (() => { try { return JSON.parse(bad); } catch { return null; } })();
      const c = R.classifyPm2List(parsed);
      expect(c.states['episode-api-prod-hotfix']).toBe('unknown');
      expect(c.states['episode-worker']).toBe('unknown');
      expect(c.pids).toEqual({});
      expect(c.listed).toBeNull();
    }
  });

  test('an empty list that really was read reports absence from it', () => {
    const c = R.classifyPm2List([]);
    expect(c.states['episode-worker']).toBe('not in the inspected list');
    expect(c.listed).toBe(0);
  });

  test('a directory that is missing differs from one that cannot be read', () => {
    expect(R.dirKb('/x', io())).toBe('absent');
    expect(R.dirKb('/x', io({ statOf: () => fail('EACCES') }))).toBeNull();
    expect(R.bytesToMb('absent')).toBe('not present');
    expect(R.bytesToMb(undefined)).toBe('unknown');
  });

  test('one unexaminable backup directory voids the total rather than shrinking it', () => {
    const over = { statOf: (p) => (p.endsWith('b') ? fail('EACCES') : DIR), run: () => '100\ttotal\n' };
    expect(R.dirsKb(['/h/a', '/h/b'], io(over))).toBeNull();
  });

  test('a sum with one unknown part is unknown, not a partial total', () => {
    expect(R.sumBytes([1, 2, 3])).toBe(6);
    expect(R.sumBytes([1, 'absent', 3])).toBe(4);
    expect(R.sumBytes([1, undefined, 3])).toBeUndefined();
  });
});

describe('environment classification follows JavaScript precedence', () => {
  test('absent, empty and set are distinguished, because "" is falsy', () => {
    const env = { A: 'x', B: '' };
    expect(R.classifyEnvValue(env, 'A')).toBe('set');
    expect(R.classifyEnvValue(env, 'B')).toBe('empty');
    expect(R.classifyEnvValue(env, 'C')).toBe('absent');
    expect(R.classifyEnvValue(null, 'A')).toBe('unknown');
  });

  test('a gate is on only on an exact match', () => {
    expect(R.classifyGate({ G: 'true' }, 'G', 'true')).toBe('on');
    expect(R.classifyGate({ G: 'TRUE' }, 'G', 'true')).toBe('on');
    expect(R.classifyGate({ G: '1' }, 'G', 'true')).toBe('not on');
    expect(R.classifyGate({ G: '' }, 'G', 'true')).toBe('empty');
    expect(R.classifyGate({}, 'G', 'true')).toBe('absent');
  });

  test('environ parsing survives a malformed buffer', () => {
    expect(R.parseEnviron(Buffer.from('=novalue\0\0A=1\0'))).toEqual({ A: '1' });
    expect(R.parseEnviron(null)).toBeNull();
  });
});

describe('the API process environment is a STARTUP environment, with limits', () => {
  const okStat = statLine('998877');
  const procIo = (over = {}) => io({
    readFile: (p) => {
      if (p === '/proc/4242/stat') return okStat;
      if (p === '/proc/4242/environ') return environBuffer({ FFMPEG_PATH: LEAKS.FFMPEG_PATH });
      if (p === '/proc/4242/cmdline') return Buffer.from('node\0src/server.js\0');
      return fail('ENOENT');
    },
    ...over,
  });

  test('a pid that is not in the list is not established', () => {
    expect(R.readProcEnviron(null, io()).why).toBe('no pid in the inspected list');
    expect(R.readProcEnviron(0, io()).why).toBe('no pid in the inspected list');
  });

  test('an unreadable environ is not established, not an absence', () => {
    const res = R.readProcEnviron(4242, procIo({
      readFile: (p) => (p === '/proc/4242/stat' ? okStat : fail('EACCES')),
    }));
    expect(res.env).toBeNull();
    expect(res.why).toBe('the process environment could not be read');
  });

  test('a start time that cannot be read means the identity is not established', () => {
    const res = R.readProcEnviron(4242, procIo({ readFile: () => fail('EACCES') }));
    expect(res.why).toBe('the process identity could not be established');
  });

  test('a pid reused by another process is reported as an identity change', () => {
    const res = R.readProcEnviron(4242, procIo({
      readFile: (p) => {
        if (p === '/proc/4242/stat') return okStat;
        if (p === '/proc/4242/environ') return environBuffer({ A: '1' });
        return Buffer.from('python3\0other.py\0');
      },
    }));
    expect(res.env).toBeNull();
    expect(res.why).toBe('the process identity changed during inspection');
  });

  test('a start time that changes mid-read is an identity change, even with the same cmdline', () => {
    // The pid was retired and reused by another node process while we read it.
    let reads = 0;
    const res = R.readProcEnviron(4242, procIo({
      readFile: (p) => {
        if (p === '/proc/4242/stat') { reads += 1; return statLine(reads === 1 ? '998877' : '999999'); }
        if (p === '/proc/4242/environ') return environBuffer({ A: '1' });
        return Buffer.from('node\0src/server.js\0');
      },
    }));
    expect(reads).toBe(2);
    expect(res.env).toBeNull();
    expect(res.why).toBe('the process identity changed during inspection');
  });

  test('a process that disappears mid-inspection is reported, not guessed', () => {
    const res = R.readProcEnviron(4242, procIo({
      readFile: (p) => {
        if (p === '/proc/4242/stat') return okStat;
        if (p === '/proc/4242/environ') return environBuffer({ A: '1' });
        return fail('ENOENT');
      },
    }));
    expect(res.why).toBe('the process disappeared during inspection');
  });

  test('the start time is field 22, counted past a comm with spaces and parentheses', () => {
    expect(R.parseStartTime(statLine('998877'))).toBe('998877');
    expect(R.parseStartTime('garbage')).toBeNull();
    expect(R.parseStartTime(null)).toBeNull();
  });

  test('a readable identity and environment are accepted', () => {
    const res = R.readProcEnviron(4242, procIo());
    expect(res.why).toBeNull();
    expect(R.classifyEnvValue(res.env, 'FFMPEG_PATH')).toBe('set');
  });

  test('every reason this section can give passes the output schema', () => {
    const reasons = [
      'no pid in the inspected list',
      'the process identity could not be established',
      'the process environment could not be read',
      'the process identity changed during inspection',
      'the process disappeared during inspection',
      'no worker process observed',
    ];
    const src = fs.readFileSync(path.join(DIAG, 'readiness.js'), 'utf8');
    for (const reason of reasons) {
      expect(src).toContain(`'${reason}'`);
      expect(R.line('observation', `not established (${reason})`))
        .toBe(`  observation: not established (${reason})`);
    }
    const produced = [...new Set([...src.matchAll(/why: '([^']+)'/g)].map((m) => m[1]))];
    expect(produced.sort()).toEqual([...reasons].sort());
  });
});

describe('Diagnostic C - media executable readiness', () => {
  test('an executable named by an environment variable is classified, never run', () => {
    const ran = [];
    const facts = R.gather(pm2Json([apiApp()]), {
      io: trustedIo({
        readFile: (p) => {
          if (p === '/proc/4242/stat') return statLine('1');
          if (p === '/proc/4242/environ') return environBuffer({ FFMPEG_PATH: LEAKS.FFMPEG_PATH });
          if (p === '/proc/4242/cmdline') return Buffer.from('node\0src/server.js\0');
          return fail('ENOENT');
        },
        run: (cmd, args) => { ran.push(cmd); return `${cmd.includes('ffprobe') ? 'ffprobe' : 'ffmpeg'} version 1.0 x`; },
      }),
    });
    const out = R.renderMedia(facts).join('\n');
    expect(out).toContain('FFMPEG_PATH (API process startup environment): set');
    expect(ran).not.toContain(LEAKS.FFMPEG_PATH);
    expectNoLeak(out);
  });

  test('a configured executable is statted but never run, and its state is reported', () => {
    const ran = [];
    const statted = [];
    const build = (configured, present) => R.gather(pm2Json([apiApp()]), {
      io: trustedIo({
        statOf: (p) => {
          statted.push(p);
          if (p === configured) return present ? { ...FILE, mode: 0o100644 } : fail('ENOENT');
          return ['/usr/bin/ffmpeg', '/usr/bin/ffprobe'].includes(p) ? FILE : DIR;
        },
        run: (cmd) => { ran.push(cmd); return 'ffmpeg version 6.1 x'; },
        readFile: (p) => {
          if (/\/stat$/.test(p)) return statLine('1');
          if (/\/environ$/.test(p)) return environBuffer({ FFMPEG_PATH: configured });
          if (/\/cmdline$/.test(p)) return Buffer.from('node\0x\0');
          return fail('ENOENT');
        },
      }),
    });

    const present = R.renderMedia(build(LEAKS.FFMPEG_PATH, true)).join('\n');
    expect(statted).toContain(LEAKS.FFMPEG_PATH);          // examined
    expect(ran).not.toContain(LEAKS.FFMPEG_PATH);          // but never executed
    expect(present).toContain('rawClipMedia resolution: configured, not executable');
    expectNoLeak(present);

    const missing = R.renderMedia(build(LEAKS.FFMPEG_PATH, false)).join('\n');
    expect(missing).toContain('rawClipMedia resolution: configured, missing');
    expectNoLeak(missing);
  });

  describe('executable trust is more than a directory prefix', () => {
    test('a trusted binary is root-owned, unwritable and really under a trusted prefix', () => {
      expect(R.trustExecutable('/usr/bin/ffmpeg', trustedIo())).toBe('trusted');
    });

    test('a symlink out of a trusted directory is untrusted, whatever its name says', () => {
      const sneaky = trustedIo({ realpath: () => '/home/ubuntu/bin/ffmpeg' });
      expect(R.trustExecutable('/usr/bin/ffmpeg', sneaky)).toBe('untrusted, outside a trusted directory');
    });

    test('a writable directory above the binary makes it untrusted', () => {
      const writableParent = trustedIo({
        statOf: (p) => (p === '/usr/bin' ? { ...DIR, mode: 0o040777 } : (p === '/usr/bin/ffmpeg' ? FILE : DIR)),
      });
      expect(R.trustExecutable('/usr/bin/ffmpeg', writableParent))
        .toBe('untrusted, a path component is writable or not root-owned');
    });

    test('a binary owned by somebody other than root is untrusted', () => {
      const notRoot = trustedIo({
        statOf: (p) => (p === '/usr/bin/ffmpeg' ? { ...FILE, uid: 1000 } : DIR),
      });
      expect(R.trustExecutable('/usr/bin/ffmpeg', notRoot))
        .toBe('untrusted, a path component is writable or not root-owned');
    });

    test('a path we cannot canonicalise or stat is unknown, and unknown is not run', () => {
      expect(R.trustExecutable('/usr/bin/ffmpeg', trustedIo({ realpath: () => fail('EACCES') }))).toBe('unknown');
      expect(R.trustExecutable('/usr/bin/ffmpeg', trustedIo({ statOf: () => fail('EACCES') }))).toBe('unknown');
      let ran = false;
      const out = R.probeVersion('/usr/bin/ffmpeg', trustedIo({
        realpath: () => fail('EACCES'),
        run: () => { ran = true; return 'ffmpeg version 1.0 x'; },
      }), 'ffmpeg');
      expect(out).toBe('unknown');
      expect(ran).toBe(false);
    });

    test('a relative or empty path is never trusted', () => {
      for (const p of ['', 'ffmpeg', '../ffmpeg', null]) {
        expect(R.trustExecutable(p, trustedIo())).toBe('untrusted, outside a trusted directory');
      }
    });
  });

  test('the Windows default is recognised as unresolvable on Linux', () => {
    const out = R.classifyMediaResolution({
      envValue: 'absent',
      fallback: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
      platform: 'linux',
      stat: () => 'absent',
      onPath: () => ({ path: null, certain: true }),
    });
    expect(out).toBe('windows default on this platform, cannot resolve');
    expect(R.line('ffmpegService resolution', out)).not.toContain('withheld');
  });

  test('a probe that times out becomes unknown, never a version', () => {
    const timedOut = trustedIo({
      run: () => { const e = new Error('ETIMEDOUT'); e.killed = true; e.stdout = `ffmpeg version ${TOKEN_SHAPED_SECRET}`; throw e; },
    });
    expect(R.probeVersion('/usr/bin/ffmpeg', timedOut, 'ffmpeg')).toBe('unknown');
  });

  test('a PATH lookup is access(X_OK) only and refuses a name with a slash', () => {
    const accessed = [];
    R.resolveOnPath('ffmpeg', '/usr/bin:/bin', io({
      statOf: (p) => { accessed.push(p); return FILE; },
      isExecutable: (p) => p === '/usr/bin/ffmpeg',
    }));
    expect(accessed).toContain('/usr/bin/ffmpeg');
    expect(R.resolveOnPath('../etc/passwd', '/usr/bin', io())).toEqual({ path: null, certain: true });
  });

  test("the worker's environment is read from the worker's own process, never the API's", () => {
    const facts = R.gather(pm2Json([apiApp(), workerApp()]), {
      io: trustedIo({
        readFile: (p) => {
          if (p === '/proc/4242/stat' || p === '/proc/4243/stat') return statLine('1');
          if (p === '/proc/4242/environ') return environBuffer({ FFMPEG_PATH: LEAKS.FFMPEG_PATH });
          if (p === '/proc/4243/environ') return environBuffer({ FFPROBE_PATH: LEAKS.FFMPEG_PATH });
          if (p === '/proc/4242/cmdline' || p === '/proc/4243/cmdline') return Buffer.from('node\0x\0');
          return fail('ENOENT');
        },
      }),
    });
    const out = R.renderMedia(facts).join('\n');
    // The API has FFMPEG_PATH and no FFPROBE_PATH; the worker is the reverse.
    expect(out).toContain('FFMPEG_PATH (API process startup environment): set');
    expect(out).toContain('FFPROBE_PATH (API process startup environment): absent');
    expect(out).toContain('FFMPEG_PATH (worker process startup environment): absent');
    expect(out).toContain('FFPROBE_PATH (worker process startup environment): set');
    expectNoLeak(out);
  });

  test('with no worker process the worker environment is not established, not empty', () => {
    const facts = R.gather(pm2Json([apiApp()]), { io: trustedIo() });
    const out = R.renderMedia(facts).join('\n');
    expect(out).toContain('worker process environment: not established (no worker process observed)');
    expect(out).not.toContain('(worker process startup environment)');
  });

  test('the ecosystem declaration is read from the deployed file, not assumed', () => {
    const declared = R.readEcosystemDeclarations('/app', io({
      readFile: () => "module.exports = { apps: [{ name: 'episode-voice-worker', env: { FFMPEG_PATH: '/x' } }] }",
    }));
    expect(declared).toEqual({ ffmpeg: 'set', voiceWorker: 'yes' });
    const plain = R.readEcosystemDeclarations('/app', io({ readFile: () => 'module.exports = { apps: [] }' }));
    expect(plain).toEqual({ ffmpeg: 'absent', voiceWorker: 'no' });
    // Unreadable is unknown, NOT a declaration of absence.
    expect(R.readEcosystemDeclarations('/app', io({ readFile: () => fail('EACCES') })))
      .toEqual({ ffmpeg: 'unknown', voiceWorker: 'unknown' });
    expect(R.readEcosystemDeclarations('/app', io())).toEqual({ ffmpeg: 'unknown', voiceWorker: 'unknown' });
  });

  test('the whole section renders clean with nothing available', () => {
    const lines = R.renderMedia(R.gather('null', { io: io() }));
    expectSchemaClean(lines);
    expect(lines.join('\n')).toContain('ffmpeg on PATH (diagnostic shell): no');
    expect(lines.join('\n')).toContain('ffmpeg probe trust: not applicable, nothing resolved');
  });
});

describe('Diagnostic D - worker readiness', () => {
  const facts = (over = {}, apps = [apiApp()]) => R.gather(pm2Json(apps), { io: trustedIo(over) });

  test('a registered API and absent workers are distinguished from unknown', () => {
    const out = R.renderWorker(facts()).join('\n');
    expect(out).toContain('episode-api-prod-hotfix: online');
    expect(out).toContain('episode-worker: not in the inspected list');
    expect(out).toContain('episode-voice-worker: not in the inspected list');
  });

  test('malformed process information is unknown, not an absence', () => {
    const out = R.renderWorker(R.gather('not json', { io: trustedIo() })).join('\n');
    expect(out).toContain('episode-worker: unknown');
    expect(out).not.toContain('episode-worker: not in the inspected list');
  });

  test('an unexpected status string is not passed through', () => {
    const c = R.classifyPm2List([{ name: 'episode-worker', pm2_env: { status: `evil ${LEAKS.DB_PASSWORD}` } }]);
    expect(c.states['episode-worker']).toBe('unknown');
  });

  test('gates are not inferred when the API environment is unavailable', () => {
    const out = R.renderWorker(facts()).join('\n');
    expect(out).toContain('GENERATION_WORKER_ENABLED (API process startup environment): unknown');
    expect(out).toContain('VOICE_FROM_FOOTAGE (API process startup environment): unknown');
  });

  test("the worker gate is read from the API environment and labelled as the API's", () => {
    const withEnv = facts({
      readFile: (p) => {
        if (p === '/proc/4242/stat') return statLine('1');
        if (p === '/proc/4242/environ') return environBuffer({ VOICE_FROM_FOOTAGE: 'on', VOICE_STUDIO: '', GENERATION_WORKER_ENABLED: 'yes' });
        if (p === '/proc/4242/cmdline') return Buffer.from('node\0x\0');
        return fail('ENOENT');
      },
    });
    const out = R.renderWorker(withEnv).join('\n');
    expect(out).toContain('VOICE_FROM_FOOTAGE (API process startup environment): on');
    expect(out).toContain('VOICE_STUDIO (API process startup environment): empty');
    expect(out).toContain('GENERATION_WORKER_ENABLED (API process startup environment): not on');
  });

  test('the credential file is described by metadata only', () => {
    expect(R.classifyCredentialFile({ state: 'present', mode: 0o100600 })).toBe('present, mode 600');
    expect(R.classifyCredentialFile({ state: 'absent' })).toBe('absent');
    expect(R.classifyCredentialFile({ state: 'unreadable' })).toBe('unreadable');
    expect(R.classifyCredentialFile({ state: 'unknown' })).toBe('unknown');
    expect(R.classifyCredentialFile({ state: 'present' })).toBe('present, mode unknown');
    const unreadable = R.gather(pm2Json([apiApp()]), {
      io: trustedIo({ statOf: () => DIR, statMode: () => fail('EACCES') }),
    });
    expect(R.renderWorker(unreadable).join('\n')).toContain('worker credential file: unreadable');
  });

  test('Redis is reported as TCP reachability, never as verified health', () => {
    const out = R.renderWorker(R.gather(pm2Json([apiApp()]), { io: trustedIo(), redis: 'TCP reachable' })).join('\n');
    expect(out).toContain('Redis on the configured port: TCP reachable');
    expect(out).not.toMatch(/redis (healthy|ok|up)/i);
    expect(out).toContain('pending historical work: not established (no queue or table was read)');
  });

  test('the startup decision is never claimed from what was inspected', () => {
    expect(R.renderWorker(facts()).join('\n'))
      .toContain('worker startup decision: not established (the worker environment and credential contents were not inspected)');
  });
});

describe('Diagnostic E - disk headroom', () => {
  const sized = (over = {}) => trustedIo({
    statOf: () => DIR,
    readDir: () => ['dist-backup-1', 'dist-backup-2'],
    statfs: () => ({ bavail: (2 * GB) / 4096, bsize: 4096 }),
    deviceOf: () => 64768,
    run: (cmd, args) => {
      if (/du$/.test(cmd) || cmd === 'du') {
        const dirs = args.filter((a) => !a.startsWith('-'));
        if (args.includes('-scxk')) return `${dirs.map((d) => `51200\t${d}`).join('\n')}\n102400\ttotal\n`;
        return `51200\t${dirs[0]}\n`;
      }
      throw new Error('not run');
    },
    ...over,
  });

  test('the declared thresholds still match their source files', () => {
    const clips = fs.readFileSync(path.join(ROOT, 'src', 'services', 'rawClipsService.js'), 'utf8');
    const routes = fs.readFileSync(path.join(ROOT, 'src', 'routes', 'rawClipRoutes.js'), 'utf8');
    const deploy = fs.readFileSync(path.join(ROOT, 'scripts', 'deploy', 'workflow-deploy.sh'), 'utf8');
    expect(routes).toContain('const DISK_MARGIN = 200 * 1024 * 1024');
    expect(clips).toContain('const MB = 1024 * 1024');
    expect(clips).toContain('KEY_MB_PER_SECOND = 1.2');
    expect(clips).toContain('KEY_MIN_BYTES = 200 * MB');
    expect(clips).toContain('KEY_MARGIN_BYTES = 500 * MB');
    expect(clips).toContain('KEY_UNKNOWN_SECONDS = 600');
    expect(deploy).toMatch(/BACKUP_KEEP=3\b/);
    expect(R.THRESHOLDS).toEqual({
      uploadMarginBytes: 200 * MB,
      keyMinBytes: 200 * MB,
      keyMarginBytes: 500 * MB,
      keyMbPerSecond: 1.2,
      keyUnknownSeconds: 600,
      backupKeep: 3,
    });
  });

  test('keyRoomNeeded matches the application formula', () => {
    expect(R.keyRoomNeeded(600)).toBe(Math.max(200 * MB, Math.ceil(600 * 1.2 * MB)) + 500 * MB);
    expect(R.keyRoomNeeded(1)).toBe(200 * MB + 500 * MB);
    expect(R.keyRoomNeeded()).toBe(R.keyRoomNeeded(600));
    expect(R.keyRoomNeeded(0)).toBe(R.keyRoomNeeded(600));
  });

  test('the upload and keying margins are weighed against the CLIP filesystem', () => {
    // Plenty of room on the application filesystem, almost none where clips go.
    const out = R.combineDiskConsumers({
      availableAppBytes: 100 * GB,
      availableClipBytes: 10 * MB,
      currentBundleBytes: 10 * MB,
      uploadMargin: R.THRESHOLDS.uploadMarginBytes,
      keyRoom: R.keyRoomNeeded(),
    });
    expect(out.upload).toBe('not met');
    expect(out.key).toBe('not met');
    expect(out.all).toBe('not met');
  });

  test('an unknown candidate build size prevents a capacity verdict, rather than passing it', () => {
    const roomy = R.combineDiskConsumers({
      availableAppBytes: 100 * GB,
      availableClipBytes: 100 * GB,
      currentBundleBytes: 50 * MB,
      uploadMargin: R.THRESHOLDS.uploadMarginBytes,
      keyRoom: R.keyRoomNeeded(),
    });
    expect(roomy.staging).toBe(R.CANDIDATE_UNKNOWN);
    expect(roomy.all).toBe(R.CANDIDATE_UNKNOWN);
    expect(roomy.staging).not.toBe('met');
    // But a lower bound that does NOT fit is a sound refusal.
    const tight = R.combineDiskConsumers({
      availableAppBytes: 10 * MB,
      availableClipBytes: 100 * GB,
      currentBundleBytes: 50 * MB,
      uploadMargin: R.THRESHOLDS.uploadMarginBytes,
      keyRoom: R.keyRoomNeeded(),
    });
    expect(tight.staging).toBe('not met');
    expect(tight.all).toBe('not met');
  });

  test('what is already on the disk is not counted as what a deploy needs', () => {
    const out = R.combineDiskConsumers({
      availableAppBytes: 100 * GB,
      availableClipBytes: 100 * GB,
      currentBundleBytes: 50 * MB,
      uploadMargin: R.THRESHOLDS.uploadMarginBytes,
      keyRoom: R.keyRoomNeeded(),
    });
    // One staging copy plus one new backup. NOT the bundle itself, and not the
    // existing backups: statfs has already subtracted those from "available".
    expect(out.incremental).toBe(100 * MB);
  });

  test('free space is never added across filesystems', () => {
    // Each consumer is weighed against the filesystem it lands on. Enough room
    // on the application filesystem cannot make up for none on the clip one.
    const split = R.combineDiskConsumers({
      availableAppBytes: 100 * GB,
      availableClipBytes: 1 * MB,
      currentBundleBytes: 1 * MB,
      uploadMargin: R.THRESHOLDS.uploadMarginBytes,
      keyRoom: R.keyRoomNeeded(),
    });
    expect(split.all).toBe('not met');
  });

  test('the boundary is exact in both directions', () => {
    const at = (clipFree) => R.combineDiskConsumers({
      availableAppBytes: 100 * GB,
      availableClipBytes: clipFree,
      currentBundleBytes: 1 * MB,
      uploadMargin: R.THRESHOLDS.uploadMarginBytes,
      keyRoom: R.keyRoomNeeded(),
    }).upload;
    expect(at(R.THRESHOLDS.uploadMarginBytes)).toBe('met');
    expect(at(R.THRESHOLDS.uploadMarginBytes - 1)).toBe('not met');
  });

  test('any unknown input makes every verdict unknown, never met', () => {
    for (const bad of [undefined, null, NaN, -1]) {
      const out = R.combineDiskConsumers({
        availableAppBytes: bad,
        availableClipBytes: bad,
        currentBundleBytes: bad,
        uploadMargin: R.THRESHOLDS.uploadMarginBytes,
        keyRoom: R.keyRoomNeeded(),
      });
      expect(Object.values(out).filter((v) => typeof v === 'string')).not.toContain('met');
      expect(out.upload).toBe('unknown');
      expect(out.all).toBe('unknown');
    }
  });

  test('the candidate build size is never claimed', () => {
    const out = R.renderDisk(R.gather(pm2Json([apiApp()]), { io: sized() })).join('\n');
    expect(out).toContain('candidate frontend build: not established (it is built on the runner, not here)');
    expect(out).toContain('incremental bytes for one deploy (lower bound):');
    expect(out).toContain(`all inspected consumers at once: ${R.CANDIDATE_UNKNOWN}`);
  });

  test('a missing directory is reported, and is not created', () => {
    const made = [];
    const absentTmp = sized({
      statOf: (p) => (p.includes('raw-clips') ? fail('ENOENT') : DIR),
      run: (cmd, args) => { made.push(args.join(' ')); return `51200\t${args[args.length - 1]}\n`; },
    });
    const facts = R.gather(pm2Json([apiApp()]), { io: absentTmp });
    const out = R.renderDisk(facts).join('\n');
    expect(out).toContain('clip temporary directory: absent');
    expect(out).toContain('clip temporary storage: not present');
    expect(out).toContain('available on the clip temporary filesystem: unknown');
    expect(made.join(' ')).not.toContain('mkdir');
    expect(R.dirKb('/x/raw-clips', absentTmp)).toBe('absent');
  });

  test('a du that overruns its time bound yields unknown, not a number', () => {
    const slow = sized({ run: () => { const e = new Error('ETIMEDOUT'); e.killed = true; throw e; } });
    expect(R.dirKb('/x', slow)).toBeNull();
    expect(R.renderDisk(R.gather(pm2Json([apiApp()]), { io: slow })).join('\n'))
      .toContain('current frontend bundle: unknown');
  });

  test('several backup directories are measured in one bounded command', () => {
    const calls = [];
    const many = sized({
      readDir: () => Array.from({ length: 9 }, (_, i) => `dist-backup-${i}`),
      run: (cmd, args, timeoutMs) => {
        calls.push({ args, timeoutMs });
        const dirs = args.filter((a) => !a.startsWith('-'));
        return args.includes('-scxk')
          ? `${dirs.map((d) => `1024\t${d}`).join('\n')}\n9216\ttotal\n`
          : `1024\t${dirs[0]}\n`;
      },
    });
    const facts = R.gather(pm2Json([apiApp()]), { io: many });
    expect(facts.backupCount).toBe(9);
    const grouped = calls.filter((c) => c.args.includes('-scxk'));
    expect(grouped).toHaveLength(1);
    expect(grouped[0].args.filter((a) => !a.startsWith('-'))).toHaveLength(9);
    for (const c of calls) expect(c.timeoutMs).toBeGreaterThan(0);
  });

  test('no backup directories is zero, but an unreadable home is unknown', () => {
    expect(R.dirsKb([], io())).toBe(0);
    const none = R.gather(pm2Json([apiApp()]), { io: sized({ readDir: () => [] }) });
    expect(none.backupCount).toBe(0);
    expect(R.renderDisk(none).join('\n')).toContain('frontend backup directories: 0');

    const refused = R.gather(pm2Json([apiApp()]), { io: sized({ readDir: () => fail('EACCES') }) });
    expect(refused.backupCount).toBeNull();
    const out = R.renderDisk(refused).join('\n');
    expect(out).toContain('frontend backup directories: unknown');
    expect(out).toContain('frontend backups total: unknown');
  });

  test('roots that cannot be inspected are unknown filesystems, not zero', () => {
    const out = R.renderDisk(R.gather(pm2Json([apiApp()]), { io: io({ statOf: () => fail('EACCES') }) })).join('\n');
    expect(out).toContain('distinct filesystems among the inspected roots: unknown');
  });

  test('the clip directory follows the application\'s TMPDIR when that is observable', () => {
    const seen = [];
    const withTmpdir = sized({
      statOf: (p) => { seen.push(p); return DIR; },
      readFile: (p) => {
        if (p === '/proc/4242/stat') return statLine('1');
        if (p === '/proc/4242/environ') return environBuffer({ TMPDIR: '/var/apptmp' });
        if (p === '/proc/4242/cmdline') return Buffer.from('node\0x\0');
        return fail('ENOENT');
      },
    });
    const facts = R.gather(pm2Json([apiApp()]), { io: withTmpdir });
    expect(facts.clipTmpScope).toBe('API process startup environment');
    expect(seen.some((p) => p === '/var/apptmp/raw-clips')).toBe(true);
    const out = R.renderDisk(facts).join('\n');
    expect(out).toContain('clip temporary directory scope: API process startup environment');
    expectNoLeak(out);
  });
});

describe('failure isolation and leak control across every path', () => {
  test('a renderer whose facts are hostile still returns schema-clean lines', () => {
    const hostile = {
      apiEnv: { FFMPEG_PATH: LEAKS.FFMPEG_PATH, DB_PASSWORD: LEAKS.DB_PASSWORD },
      workerEnv: { FFMPEG_PATH: LEAKS.FFMPEG_PATH },
      shellEnv: { PATH: LEAKS.FFMPEG_PATH, FFMPEG_PATH: LEAKS.FFMPEG_PATH },
      pm2: R.classifyPm2List([{ name: 'episode-worker', pm2_env: { status: LEAKS.DB_HOST } }]),
      stat: () => LEAKS.DB_HOST,
      onPath: () => ({ path: LEAKS.FFMPEG_PATH, certain: true }),
      platform: LEAKS.DB_HOST,
      ffmpegVersion: `ffmpeg version ${TOKEN_SHAPED_SECRET}`,
      ffmpegTrust: LEAKS.DB_HOST,
      ecosystemFfmpeg: LEAKS.AWS_S3_BUCKET,
      ecosystemVoiceWorker: LEAKS.AWS_S3_BUCKET,
      credentialFile: { state: 'present', mode: LEAKS.DB_PASSWORD },
      redis: LEAKS.DB_HOST,
      distinctFilesystems: LEAKS.DB_HOST,
      availableApp: LEAKS.DB_HOST,
      backupCount: LEAKS.DB_HOST,
      sizes: { backups: LEAKS.DB_HOST, currentBundle: LEAKS.DB_HOST },
    };
    for (const render of [R.renderMedia, R.renderWorker, R.renderDisk]) {
      const lines = render(hostile);
      expect(Array.isArray(lines)).toBe(true);
      expectNoLeak(lines.join('\n'));
    }
  });

  test('a version value that is really a key is refused twice over', () => {
    // 1. Provenance: the probe output must be "<program> version <token>".
    expect(R.sanitizeVersion(`ffmpeg ${TOKEN_SHAPED_SECRET} 6.1`, 'ffmpeg')).toBe('unknown');
    expect(R.sanitizeVersion(`${TOKEN_SHAPED_SECRET} version 1.0`, 'ffprobe')).toBe('unknown');
    // 2. And the schema: even a value with correct provenance whose token is
    // key-shaped rather than version-shaped is withheld by line() itself, so a
    // hostile fact reaching a renderer directly cannot print it either.
    expect(R.sanitizeVersion(`ffmpeg version ${TOKEN_SHAPED_SECRET}`, 'ffmpeg')).toBe('unknown');
    expect(R.line('ffmpeg version', `ffmpeg version ${TOKEN_SHAPED_SECRET}`))
      .toBe('  (line withheld: ffmpeg version failed its schema)');
    // A real build string still passes, with or without a git-build letter.
    expect(R.line('ffmpeg version', 'ffmpeg version 6.1.1-3ubuntu5')).toContain('6.1.1-3ubuntu5');
    expect(R.line('ffmpeg version', 'ffmpeg version n4.4.2')).toContain('n4.4.2');
    const lines = R.renderMedia({
      ffmpegVersion: `ffmpeg version ${TOKEN_SHAPED_SECRET}`,
      onPath: () => ({ path: null, certain: true }),
      stat: () => 'absent',
    });
    expectNoLeak(lines.join('\n'));
  });

  test('one failing section does not remove the other two', () => {
    const boom = new Proxy({}, { get(_t, prop) { if (prop === 'sizes') throw new Error(LEAKS.DB_PASSWORD); return undefined; } });
    const disk = R.renderDisk(boom);
    expect(disk).toHaveLength(1);
    expect(disk[0]).toBe('  observation: not established (the disk section could not be assembled)');
    expectNoLeak(disk.join('\n'));
    expect(R.renderWorker({}).length).toBeGreaterThan(1);
    expect(R.renderMedia({}).length).toBeGreaterThan(1);
  });

  test('an exception message, its stderr and its partial output never reach the report', () => {
    const leaky = trustedIo({
      run: () => {
        const e = new Error(`du: cannot read ${LEAKS.FFMPEG_PATH}: ${LEAKS.DB_PASSWORD}`);
        e.stderr = LEAKS.DB_HOST;
        e.stdout = `51200\t${LEAKS.FFMPEG_PATH}`;
        throw e;
      },
      statOf: () => DIR,
      statfs: () => ({ bavail: 1, bsize: 4096 }),
    });
    const text = R.report(pm2Json([apiApp()]), { io: leaky });
    expectNoLeak(text);
    expectSchemaClean(text.split('\n'));
  });

  test('a full environment of secrets produces a report carrying none of them', () => {
    const env = { ...LEAKS, NODE_ENV: 'production', VOICE_FROM_FOOTAGE: 'on', TMPDIR: '/opt/secret-place' };
    const text = R.report(pm2Json([apiApp(), workerApp()]), {
      io: trustedIo({
        statOf: () => DIR,
        readDir: () => ['dist-backup-1'],
        statfs: () => ({ bavail: (2 * GB) / 4096, bsize: 4096 }),
        run: (cmd, args) => (/du$/.test(cmd) ? `51200\t${args[args.length - 1]}\n51200\ttotal\n` : 'ffmpeg version 6.1 x'),
        readFile: (p) => {
          if (/\/stat$/.test(p)) return statLine('1');
          if (/\/environ$/.test(p)) return environBuffer(env);
          if (/\/cmdline$/.test(p)) return Buffer.from('node\0x\0');
          return fail('ENOENT');
        },
      }),
      home: '/home/ubuntu',
      appDir: '/home/ubuntu/episode-metadata',
      redis: 'TCP reachable',
    });
    expectNoLeak(text);
    expectSchemaClean(text.split('\n'));
    // And it still said something useful.
    expect(text).toContain('VOICE_FROM_FOOTAGE (API process startup environment): on');
  });

  test('every label in the vocabulary is exercised by at least one render', () => {
    const base = {
      apiEnv: { A: '1' },
      shellEnv: { PATH: '/usr/bin' },
      pm2: R.classifyPm2List([apiApp()]),
      stat: () => 'absent',
      onPath: () => ({ path: null, certain: true }),
      platform: 'linux',
      ffmpegTrust: 'trusted',
      ffprobeTrust: 'trusted',
      ffmpegVersion: 'ffmpeg version 6.1',
      ffprobeVersion: 'ffprobe version 6.1',
      ecosystemFfmpeg: 'absent',
      ecosystemVoiceWorker: 'no',
      credentialFile: { state: 'absent' },
      redis: 'not attempted',
      distinctFilesystems: 1,
      backupCount: 0,
      availableApp: GB,
      availableClipTmp: GB,
      clipTmpState: 'present',
      clipTmpScope: 'diagnostic shell',
      sizes: { backups: 0, currentBundle: MB, staging: 0, clipTmp: 0, exportTmp: 0 },
    };
    const emitted = new Set();
    for (const facts of [base, { ...base, workerEnv: { A: '1' } }]) {
      for (const render of [R.renderMedia, R.renderWorker, R.renderDisk]) {
        for (const l of render(facts)) {
          const m = /^ {2}([^:]+):/.exec(l);
          if (m) emitted.add(m[1]);
        }
      }
    }
    emitted.add('observation');
    expect([...Object.keys(R.LABELS)].filter((k) => !emitted.has(k))).toEqual([]);
  });
});

describe('on-box.sh health, with the readiness sections', () => {
  function box({ env = {}, setup, noNode = false } = {}) {
    const tmp = tmpdir();
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    stub(bin, 'id', 'case "$1" in -u) echo 1000 ;; -un) echo ubuntu ;; *) echo "uid=1000(ubuntu)" ;; esac');
    stub(bin, 'systemctl', 'echo active');
    stub(bin, 'curl', `printf '{"status":"healthy","database":"connected"}'; printf "\\n200"`);
    stub(bin, 'pm2', `echo '[{"name":"episode-api-prod-hotfix","pid":4242,"pm2_env":{"status":"online","restart_time":18,"DB_PASSWORD":"${LEAKS.DB_PASSWORD}"},"monit":{"memory":182452224,"cpu":0.4}}]'`);
    const app = path.join(tmp, 'app');
    fs.mkdirSync(path.join(app, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(app, 'frontend', 'dist'), { recursive: true });
    if (setup) setup({ tmp, bin, app });
    const res = spawnSync('bash', [path.join(DIAG, 'on-box.sh'), 'health', SHA], {
      env: {
        PATH: noNode ? `${bin}:/usr/bin:/bin` : `${bin}:${NODE_DIR}:/usr/bin:/bin`,
        HOME: tmp, NVM_DIR: path.join(tmp, 'nvm'),
        APP_DIR: app, NGINX_LOG_DIR: path.join(tmp, 'nginx'), ...env,
      },
      encoding: 'utf8',
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    return res;
  }

  test('every line of the existing health report is still produced', () => {
    const res = box();
    expect(res.status).toBe(0);
    for (const expected of [
      '# on-box check: health', '## box', 'time: ', 'uptime: ', 'load: ',
      '## processes (pm2)', 'episode-api-prod-hotfix: online; restarts 18',
      '## services', 'nginx: active', 'ssm agent:',
      '## api health', 'http status: 200', '"database":"connected"',
      'on-box result: ok',
    ]) expect(res.stdout).toContain(expected);
  });

  test('the three readiness sections are appended', () => {
    const res = box();
    expect(res.stdout).toContain('## media executables');
    expect(res.stdout).toContain('## worker readiness');
    expect(res.stdout).toContain('## disk headroom');
    expect(res.stdout).toContain('episode-worker: not in the inspected list');
    expect(res.stdout).toContain('candidate frontend build: not established');
  });

  test('the pm2 environment in the sandbox never reaches the output', () => {
    expectNoLeak(box().stdout);
  });

  test('pm2 failing is unknown, not an empty list of processes', () => {
    const res = box({ setup: ({ bin }) => stub(bin, 'pm2', 'echo "pm2 daemon not running" >&2; exit 1') });
    expect(res.stdout).toContain('episode-worker: unknown');
    expect(res.stdout).not.toContain('episode-worker: not in the inspected list');
    expectNoLeak(res.stdout);
  });

  test('readiness never changes the health verdict', () => {
    // The API is down: the verdict is 1 because of /health, and the readiness
    // sections neither rescue nor worsen it.
    const down = box({ setup: ({ bin }) => stub(bin, 'curl', 'echo "curl: (7) Failed to connect"; printf "\\n000"') });
    expect(down.status).toBe(1);
    expect(down.stdout).toContain('## disk headroom');

    // Readiness itself cannot run: node is shimmed so that ONLY the
    // readiness.js invocation fails, and everything else (including the inline
    // node that filters pm2 jlist) still works.
    const broken = box({ setup: ({ bin }) => stub(bin, 'node',
      `if [[ "$*" == *readiness.js* ]]; then echo "boom" >&2; exit 7; fi\nexec ${process.execPath} "$@"`) });
    expect(broken.status).toBe(0);
    expect(broken.stdout).toContain('episode-api-prod-hotfix: online; restarts 18');
    expect(broken.stdout).toContain('## readiness');
    expect(broken.stdout).toContain('observation: not established');
    expect(broken.stdout).not.toContain('## media executables');
    expect(broken.stdout).toContain('on-box result: ok');
    expectNoLeak(broken.stdout);
  });

  test('without node the sections report themselves as not established', () => {
    const res = box({ noNode: true });
    expect(res.stdout).toContain('## readiness');
    expect(res.stdout).toContain('observation: not established');
    expect(res.stdout).not.toContain('## media executables');
    // The non-zero verdict here is the PRE-EXISTING pm2 branch (health has
    // always reported "pm2 or node not on PATH" as a problem), not the new
    // block: the readiness notice never touches RC. The shimmed-node case
    // above is the control that isolates that.
    expect(res.stdout).toContain('pm2 or node not on PATH');
    expect(res.stdout).toContain('on-box result: problems found');
    expect(res.status).toBe(1);
    expectNoLeak(res.stdout);
  });

  test('both readiness commands are wall-clock bounded, and the bounds are applied', () => {
    const log = path.join(os.tmpdir(), `readiness-timeout-${process.pid}.log`);
    fs.rmSync(log, { force: true });
    const res = box({ setup: ({ bin }) => stub(bin, 'timeout',
      `printf '%s\\n' "$*" >> ${log}\nexec /usr/bin/timeout "$@"`) });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('## media executables');
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    fs.rmSync(log, { force: true });
    // SIGTERM then SIGKILL, so a child that ignores SIGTERM cannot outlive it.
    const readinessCall = calls.find((l) => l.includes('readiness.js'));
    expect(readinessCall).toMatch(/^-k \d+ \d+ .*node .*readiness\.js$/);
    expect(calls.find((l) => /pm2 jlist$/.test(l))).toMatch(/^-k \d+ \d+ pm2 jlist$/);
    // The Redis probe carries a kill grace too, so a shell that ignores
    // SIGTERM in a blocking connect() still cannot outlive its bound.
    expect(calls.some((l) => /^-k \d+ \d+ bash -c exec 3<>\/dev\/tcp\//.test(l))).toBe(true);
  });

  test('the output stays well below the SSM limit', () => {
    expect(Buffer.byteLength(box().stdout)).toBeLessThan(22000);
  });
});

describe('the rest of the diagnostic contract is untouched', () => {
  const ONBOX = fs.readFileSync(path.join(DIAG, 'on-box.sh'), 'utf8');
  const RUNNER = fs.readFileSync(path.join(DIAG, 'runner.sh'), 'utf8');
  const SSM = JSON.parse(fs.readFileSync(path.join(DIAG, 'ssm-document.json'), 'utf8'));
  const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'diagnostics.yml'), 'utf8');
  const SRC = fs.readFileSync(path.join(DIAG, 'readiness.js'), 'utf8');

  test('no new check name was introduced anywhere', () => {
    const expected = ['health', 'deploy-state', 'app-logs', 'worker-logs', 'nginx-logs', 'db', 'db-schema',
      'db-counts', 'db-season-integrity', 'self-test', 'db-snapshot'];
    expect(SSM.parameters.check.allowedValues).toEqual(expected);
    expect(ONBOX).toContain(`  ${expected.join('|')}) ;;`);
    expect(WORKFLOW).not.toContain('readiness');
    expect(RUNNER).not.toContain('readiness');
  });

  test('the scheduled snapshot path is unchanged', () => {
    expect(WORKFLOW).toContain("github.event_name == 'schedule' && 'db-snapshot'");
    expect(RUNNER).toContain('db-snapshot) snapshot ;;');
    expect(ONBOX).toContain('db-snapshot');
  });

  test('readiness.js is only reachable from the health check', () => {
    const calls = ONBOX.split('\n').filter((l) => l.includes('readiness.js') && !/^\s*#/.test(l));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('node "$HERE/readiness.js"');
    const healthStart = ONBOX.indexOf('check_health() {');
    const nextFn = ONBOX.indexOf('check_deploy_state() {');
    expect(healthStart).toBeGreaterThan(-1);
    expect(nextFn).toBeGreaterThan(healthStart);
    const at = ONBOX.indexOf('node "$HERE/readiness.js"');
    expect(at).toBeGreaterThan(healthStart);
    expect(at).toBeLessThan(nextFn);
  });

  test('the readiness block carries an explicit wall-clock ceiling inside the SSM budget', () => {
    const m = /bound=\(timeout -k (\d+) (\d+)\)/.exec(ONBOX);
    expect(m).not.toBeNull();
    const ceiling = Number(m[2]);
    const ssmTimeout = Number(SSM.mainSteps[0].inputs.timeoutSeconds);
    expect(ssmTimeout).toBe(120);
    const pm2Bound = /pm2_bound=\(timeout -k (\d+) (\d+)\)/.exec(ONBOX);
    expect(pm2Bound).not.toBeNull();
    const redis = /timeout -k (\d+) (\d+) bash -c "exec 3<>/.exec(ONBOX);
    expect(redis).not.toBeNull();
    // Conservative: a bound is only reached at ceiling + kill grace, because
    // -k sends SIGKILL that much later. Every one of the three carries a grace.
    const readinessWorst = ceiling + Number(m[1]);
    const pm2Worst = Number(pm2Bound[2]) + Number(pm2Bound[1]);
    const redisWorst = Number(redis[2]) + Number(redis[1]);
    // pm2 and readiness are two stages of ONE pipeline, so they run at the
    // same time; the pipeline ends when the later of the two is killed. The
    // Redis probe runs before the pipeline, so it adds.
    expect(pm2Worst).toBeLessThan(readinessWorst);
    const blockWorst = redisWorst + Math.max(readinessWorst, pm2Worst);
    // The pre-existing curl in the same check is the only other bounded command.
    const curlBound = Number(/curl -sS -m (\d+)/.exec(ONBOX)[1]);
    expect(blockWorst + curlBound).toBeLessThan(ssmTimeout);
    // Stated so a later change to any bound has to come back through here.
    expect(blockWorst).toBe(43);
    // And readiness.js's own internal bounds fit inside its ceiling:
    // two version probes plus five directory measurements.
    const probe = Number(/probeVersion\(resolvedPath, io, expectedName, timeoutMs = (\d+)\)/.exec(SRC)[1]);
    const du = Number(/function dirKb\(dir, io, timeoutMs = (\d+)\)/.exec(SRC)[1]);
    expect(2 * probe + 5 * du).toBeLessThanOrEqual(ceiling * 1000);
  });

  test('readiness.js starts no process manager, worker, queue or cleanup', () => {
    // The comments deliberately NAME the things this file must not do (for
    // example that `pm2 restart` without --update-env reuses a stored
    // environment), so the control is applied to the code, not the prose.
    const code = SRC
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1'))
      .join('\n');
    expect(code).toContain('function gather');
    for (const forbidden of ['pm2 start', 'pm2 restart', 'pm2 delete', 'rm -', 'unlink', 'rmdir',
      'mkdir', 'writeFile', 'createClient', 'lpush', 'getJobs', 'obliterate']) {
      expect(code).not.toContain(forbidden);
    }
  });

  test('no configuration variable is invented: only the three the caller sets are read', () => {
    const read = [...new Set([...SRC.matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1]))].sort();
    expect(read).toEqual(['HOME', 'READINESS_APP_DIR', 'READINESS_HOME', 'READINESS_REDIS']);
    for (const name of ['READINESS_HOME', 'READINESS_APP_DIR', 'READINESS_REDIS']) {
      expect(ONBOX).toContain(`${name}=`);
    }
    // CLIP_TMP_DIR is not an application variable, so it is not consulted.
    expect(SRC).not.toContain('CLIP_TMP_DIR');
    expect(ONBOX).not.toContain('CLIP_TMP_DIR');
  });
});
