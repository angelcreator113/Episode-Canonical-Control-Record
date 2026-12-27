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
      'no generation worker process observed',
      'no voice worker process observed',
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
    expect(present).toContain('rawClipMedia ffmpeg resolution: configured, not executable');
    expectNoLeak(present);

    const missing = R.renderMedia(build(LEAKS.FFMPEG_PATH, false)).join('\n');
    expect(missing).toContain('rawClipMedia ffmpeg resolution: configured, missing');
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
    expect(R.line('ffmpegService ffmpeg resolution', out)).not.toContain('withheld');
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
    expect(out).toContain('FFMPEG_PATH (generation worker process startup environment): absent');
    expect(out).toContain('FFPROBE_PATH (generation worker process startup environment): set');
    expectNoLeak(out);
  });

  test('with no worker process the worker environment is not established, not empty', () => {
    const facts = R.gather(pm2Json([apiApp()]), { io: trustedIo() });
    const out = R.renderMedia(facts).join('\n');
    expect(out).toContain('generation worker process environment: not established (no generation worker process observed)');
    expect(out).not.toContain('(generation worker process startup environment)');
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

// ---------------------------------------------------------------------------
// Diagnostic C, policy recognition (D5-3B).
//
// The question these cases exist for: WHICH application is being described?
// The box may be running the pre-correction application long after main carries
// the shared resolver, so the diagnostic must recognize the deployed source
// rather than assume, and must never turn "I could not tell" into a verdict.
//
// Recognition is by EXACT SOURCE IDENTITY, not by markers. A consumer file can
// keep every marker while the resolver underneath changes, and markers also
// occur in comments and in code that never runs: the cases below plant exactly
// those shapes and require "unsupported".
//
// None of this establishes what a RUNNING process has loaded. That limit is
// asserted too, because it is the one a reader is most likely to forget.
// ---------------------------------------------------------------------------

const APP = '/home/ubuntu/episode-metadata';
const SRC = 'src/services';
const PATHS = Object.freeze({
  shared: `${SRC}/ffmpegPaths.js`,
  ffmpegService: `${SRC}/ffmpegService.js`,
  postProcessingService: `${SRC}/postProcessingService.js`,
  VideoProcessingService: `${SRC}/VideoProcessingService.js`,
});

/** The registered digest for one (file, policy) pair, read from the table. */
function digestFor(source, policy) {
  const hit = Object.entries(R.POLICY_IDENTITIES)
    .find(([, v]) => v.source === source && v.policy === policy);
  expect(hit).toBeDefined();
  return hit[0];
}

const PRE = Object.freeze({
  ffmpegService: digestFor(PATHS.ffmpegService, 'pre-correction'),
  postProcessingService: digestFor(PATHS.postProcessingService, 'pre-correction'),
  VideoProcessingService: digestFor(PATHS.VideoProcessingService, 'pre-correction'),
});
const NEW = Object.freeze({
  shared: digestFor(PATHS.shared, 'shared policy'),
  ffmpegService: digestFor(PATHS.ffmpegService, 'shared policy'),
  postProcessingService: digestFor(PATHS.postProcessingService, 'shared policy'),
  VideoProcessingService: digestFor(PATHS.VideoProcessingService, 'shared policy'),
});

/**
 * An io whose policy-source reads are scripted per relative path. The real io
 * anchors its walk to descriptors, which a double cannot simulate - those
 * properties are asserted against the REAL filesystem further down. This double
 * exists to drive the recognition LOGIC deterministically.
 *
 *   a string          the file's bytes
 *   a digest value    shorthand: the bytes are opaque, the hash is this digest
 *   'absent'          ENOENT from openReadAt
 *   an Error          thrown by openReadAt
 *   { kind: ... }     returned by openReadAt verbatim (nonregular/oversize/...)
 *
 * `openedWith` records every (path, ceiling) pair so a case can assert that an
 * oversized file was rejected without its contents being read, and that a
 * refused relative path never reached openReadAt at all.
 *
 * By default statAt agrees with the identity openReadAt reported, so the
 * whole-observation consistency pass is satisfied; a case that wants an
 * inconsistency overrides statAt or rootId.
 */
function policyIo(script, over = {}) {
  const openedWith = [];
  const idsSeen = new Map();
  const idFor = (rel, buf) => ({
    dev: 1,
    ino: 1000 + R.POLICY_SOURCES.indexOf(rel),
    size: buf.length,
    mtimeMs: 1700000000000,
  });
  const base = io({
    rootId: () => ({ dev: 1, ino: 7 }),
    statAt: (appDir, rel) => {
      const id = idsSeen.get(rel);
      if (!id) return fail('ENOENT');
      return { kind: 'file', id };
    },
    openReadAt: (appDir, rel, maxBytes) => {
      openedWith.push({ path: `${appDir}/${rel}`, maxBytes });
      const entry = Object.prototype.hasOwnProperty.call(script, rel) ? script[rel] : 'absent';
      if (entry === 'absent') return fail('ENOENT');
      if (entry instanceof Error) throw entry;
      if (entry && typeof entry === 'object' && entry.kind) return entry;
      const buf = Buffer.from(String(entry));
      const id = idFor(rel, buf);
      idsSeen.set(rel, id);
      return { kind: 'file', bytes: buf, id };
    },
    hash: (buf) => {
      if (over.hash) return over.hash(buf);
      const text = buf.toString();
      // A scripted case may name its digest directly as the file's content.
      if (/^[0-9a-f]{64}$/.test(text)) return text;
      return require('crypto').createHash('sha256').update(buf).digest('hex');
    },
    ...over,
  });
  base.openedWith = openedWith;
  base.idsSeen = idsSeen;
  return base;
}

const recognize = (script, over) => R.recognizeMediaPolicy(APP, policyIo(script, over));

describe('Diagnostic C - which application policy is deployed', () => {
  test('a recognized pre-correction checkout is established from its consumers, not from a missing file', () => {
    const got = recognize({
      [PATHS.ffmpegService]: PRE.ffmpegService,
      [PATHS.postProcessingService]: PRE.postProcessingService,
      [PATHS.VideoProcessingService]: PRE.VideoProcessingService,
      // ffmpegPaths.js is absent, and that absence is corroboration only: the
      // three identities above are what establish the verdict.
    });
    expect(got.policy).toBe('established, pre-correction');
    expect(got.files[PATHS.shared]).toBe('absent');
  });

  test('absence of ffmpegPaths.js ALONE never establishes the old policy', () => {
    const eacces = () => Object.assign(new Error('EACCES'), { code: 'EACCES' });
    // ffmpegPaths.js is DEFINITELY absent (ENOENT, not a refusal), and every
    // consumer is unreadable. The absence is the only evidence there is, and
    // it must not be enough: the three consumer identities are what establish
    // the old policy, and none of them was obtained.
    const unreadable = recognize({
      [PATHS.ffmpegService]: eacces(),
      [PATHS.postProcessingService]: eacces(),
      [PATHS.VideoProcessingService]: eacces(),
    });
    expect(unreadable.files[PATHS.shared]).toBe('absent');
    expect(unreadable.files[PATHS.ffmpegService]).toBe('unknown');
    expect(unreadable.policy).toBe('unknown');

    // Same absence, consumers READ but not recognized: unsupported, not old.
    const unknownSource = recognize({
      [PATHS.ffmpegService]: 'something else entirely',
      [PATHS.postProcessingService]: 'something else entirely too',
      [PATHS.VideoProcessingService]: 'and a third',
    });
    expect(unknownSource.files[PATHS.shared]).toBe('absent');
    expect(unknownSource.policy).toBe('unsupported');

    // And with the whole file set definitely absent, there is nothing to go on.
    const empty = recognize({});
    expect(empty.policy).toBe('unknown');
    for (const rel of R.POLICY_SOURCES) expect(empty.files[rel]).toBe('absent');
  });

  test('a recognized corrected checkout is established from all four identities', () => {
    const got = recognize({
      [PATHS.shared]: NEW.shared,
      [PATHS.ffmpegService]: NEW.ffmpegService,
      [PATHS.postProcessingService]: NEW.postProcessingService,
      [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
    });
    expect(got.policy).toBe('established, shared policy');
  });

  describe('markers are not evidence', () => {
    const MARKERS = [
      "const { configureFluentFfmpeg } = require('./ffmpegPaths');\nconfigureFluentFfmpeg(ffmpeg);\n",
      "// require('./ffmpegPaths') - configureFluentFfmpeg(ffmpeg) - resolveFfmpegPath()\n",
      "if (false) { const { resolveFfmpegPath } = require('./ffmpegPaths'); resolveFfmpegPath(); }\n",
      "function unrelated() { return configureFluentFfmpeg(ffmpeg); }\nmodule.exports = {};\n",
    ];
    test.each(MARKERS.map((m, i) => [i, m]))(
      'consumer source carrying the shared markers (%i) is unsupported, not shared policy',
      (_i, body) => {
        const got = recognize({
          [PATHS.shared]: NEW.shared,
          [PATHS.ffmpegService]: body,
          [PATHS.postProcessingService]: NEW.postProcessingService,
          [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
        });
        expect(got.policy).toBe('unsupported');
        expect(got.files[PATHS.ffmpegService]).toBe('unsupported');
      },
    );

    test('a changed resolver with every consumer marker intact is unsupported', () => {
      // The exact failure markers cannot catch: consumers untouched, resolver
      // rewritten. Identity catches it; a marker scan would call this shared.
      const got = recognize({
        [PATHS.shared]: "module.exports = { resolveFfmpegPath: () => '/somewhere/else/ffmpeg' };\n",
        [PATHS.ffmpegService]: NEW.ffmpegService,
        [PATHS.postProcessingService]: NEW.postProcessingService,
        [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
      });
      expect(got.policy).toBe('unsupported');
      expect(got.files[PATHS.shared]).toBe('unsupported');
    });
  });

  describe('inconsistent evidence is never an established verdict', () => {
    test('old and new consumers together are mixed or inconsistent', () => {
      expect(recognize({
        [PATHS.shared]: NEW.shared,
        [PATHS.ffmpegService]: PRE.ffmpegService,
        [PATHS.postProcessingService]: NEW.postProcessingService,
        [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
      }).policy).toBe('mixed or inconsistent');
    });

    test('shared consumers with no resolver file are mixed or inconsistent', () => {
      expect(recognize({
        [PATHS.ffmpegService]: NEW.ffmpegService,
        [PATHS.postProcessingService]: NEW.postProcessingService,
        [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
      }).policy).toBe('mixed or inconsistent');
    });

    test('pre-correction consumers with a resolver file present are mixed or inconsistent', () => {
      expect(recognize({
        [PATHS.shared]: NEW.shared,
        [PATHS.ffmpegService]: PRE.ffmpegService,
        [PATHS.postProcessingService]: PRE.postProcessingService,
        [PATHS.VideoProcessingService]: PRE.VideoProcessingService,
      }).policy).toBe('mixed or inconsistent');
    });

    test("one file's known bytes under another file's name is not a policy", () => {
      const got = recognize({
        [PATHS.shared]: NEW.shared,
        [PATHS.ffmpegService]: NEW.postProcessingService,   // right bytes, wrong name
        [PATHS.postProcessingService]: NEW.postProcessingService,
        [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
      });
      expect(got.policy).toBe('mixed or inconsistent');
      expect(got.files[PATHS.ffmpegService]).toBe('inconsistent');
    });

    test('one unreadable consumer keeps an otherwise recognized checkout off "established"', () => {
      const got = recognize({
        [PATHS.shared]: NEW.shared,
        [PATHS.ffmpegService]: Object.assign(new Error('EACCES'), { code: 'EACCES' }),
        [PATHS.postProcessingService]: NEW.postProcessingService,
        [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
      });
      expect(got.policy).toBe('unknown');
      expect(got.files[PATHS.ffmpegService]).toBe('unknown');
    });
  });

  describe('the read is bounded, and bounded before it reads', () => {
    test('an oversized file is rejected without its contents being read', () => {
      const scriptIo = policyIo({
        [PATHS.shared]: { kind: 'oversize' },
        [PATHS.ffmpegService]: NEW.ffmpegService,
        [PATHS.postProcessingService]: NEW.postProcessingService,
        [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
      });
      const got = R.recognizeMediaPolicy(APP, scriptIo);
      expect(got.files[PATHS.shared]).toBe('unknown');
      expect(got.policy).toBe('unknown');
      // Every open carried a ceiling, and never one above the per-file limit.
      for (const o of scriptIo.openedWith) {
        expect(typeof o.maxBytes).toBe('number');
        expect(o.maxBytes).toBeLessThanOrEqual(R.POLICY_LIMITS.perFileBytes);
        expect(o.maxBytes).toBeGreaterThan(0);
      }
    });

    test.each([['nonregular'], ['changed'], ['truncated'], ['symlink']])(
      'a %s target is unknown, never bytes',
      (kind) => {
        const got = recognize({
          [PATHS.shared]: { kind },
          [PATHS.ffmpegService]: NEW.ffmpegService,
          [PATHS.postProcessingService]: NEW.postProcessingService,
          [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
        });
        expect(got.files[PATHS.shared]).toBe('unknown');
        expect(got.policy).toBe('unknown');
      },
    );

    test('a relative path that climbs out of the tree is refused before any open', () => {
      const scriptIo = policyIo({});
      for (const bad of ['../../etc/passwd', '/etc/passwd', 'src/../../etc/passwd',
        'src//services/x.js', 'src/./x.js', '']) {
        expect(R.readPolicySource(APP, bad, scriptIo, 1024)).toEqual({ state: 'unknown' });
        expect(R.statPolicySource(APP, bad, scriptIo)).toEqual({ state: 'unknown' });
        expect(R.safeRelative(bad)).toBe(false);
      }
      expect(R.readPolicySource('relative/dir', PATHS.shared, scriptIo, 1024))
        .toEqual({ state: 'unknown' });
      expect(scriptIo.openedWith).toEqual([]);
    });

    test('an io that cannot do an anchored read, or cannot hash, answers unknown', () => {
      expect(R.recognizeMediaPolicy(APP, io()).policy).toBe('unknown');
      expect(R.readPolicySource(APP, PATHS.shared, io(), 1024)).toEqual({ state: 'unknown' });
      expect(R.statPolicySource(APP, PATHS.shared, io())).toEqual({ state: 'unknown' });
    });

    test('the aggregate ceiling is enforced across the file set', () => {
      const big = 'x'.repeat(R.POLICY_LIMITS.perFileBytes - 1);
      const scriptIo = policyIo({
        [PATHS.shared]: big,
        [PATHS.ffmpegService]: big,
        [PATHS.postProcessingService]: big,
        [PATHS.VideoProcessingService]: big,
      });
      R.recognizeMediaPolicy(APP, scriptIo);
      const asked = scriptIo.openedWith.reduce((a, o) => a + o.maxBytes, 0);
      expect(asked).toBeLessThanOrEqual(
        R.POLICY_LIMITS.aggregateBytes + R.POLICY_LIMITS.perFileBytes,
      );
    });
  });

  describe('the real checkout, and the identities that pin it', () => {
    test('this working tree is recognized as the shared policy', () => {
      expect(R.recognizeMediaPolicy(ROOT, R.defaultIo()).policy)
        .toBe('established, shared policy');
    });

    test('the shared-policy identities still match the real files, byte for byte', () => {
      const crypto = require('crypto');
      for (const [key, rel] of Object.entries(PATHS)) {
        const bytes = fs.readFileSync(path.join(ROOT, rel));
        const digest = crypto.createHash('sha256').update(bytes).digest('hex');
        expect(R.POLICY_IDENTITIES[digest]).toEqual({ source: rel, policy: 'shared policy' });
        expect(digest).toBe(NEW[key === 'shared' ? 'shared' : key]);
      }
    });

    test('the pre-correction identities are registered, distinct, and not the current files', () => {
      const pre = Object.values(PRE);
      expect(new Set(pre).size).toBe(3);
      for (const d of pre) expect(Object.values(NEW)).not.toContain(d);
      // A short, explicit list - not a registry of every commit.
      expect(Object.keys(R.POLICY_IDENTITIES).length).toBe(7);
      expect(R.POLICY_SOURCES).toHaveLength(4);
    });
  });

  test('policy recognition does not go through the unbounded ecosystem reader', () => {
    // readEcosystemDeclarations still uses the plain readFile - a pre-existing,
    // separately recorded limitation. Recognition must not depend on it: an io
    // whose readFile always throws still produces a full verdict.
    const noReadFile = policyIo({
      [PATHS.shared]: NEW.shared,
      [PATHS.ffmpegService]: NEW.ffmpegService,
      [PATHS.postProcessingService]: NEW.postProcessingService,
      [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
    }, { readFile: () => fail('EACCES') });
    expect(R.recognizeMediaPolicy(APP, noReadFile).policy).toBe('established, shared policy');
    // ... and the reverse: a readable ecosystem file does not make a policy.
    const onlyEcosystem = policyIo({}, {
      readFile: () => "module.exports = { apps: [{ env: { FFMPEG_PATH: '/x' } }] }",
    });
    expect(R.recognizeMediaPolicy(APP, onlyEcosystem).policy).toBe('unknown');
    expect(R.readEcosystemDeclarations('/app', onlyEcosystem)).toEqual({ ffmpeg: 'set', voiceWorker: 'no' });
  });

  test('a recognized source policy still leaves the running process unknown', () => {
    const lines = R.renderMedia({
      ...R.gather('null', { io: io(), appDir: APP }),
      mediaPolicy: 'established, shared policy',
    });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    expect(text).toContain('deployed media policy: established, shared policy');
    expect(text).toContain(
      "media policy scope: recognized application source files, not the running process's loaded modules",
    );
    // Nothing anywhere claims the loaded modules were established.
    expect(text).not.toMatch(/loaded module[^s]/);
    expect(text).not.toContain('running process: ');
  });
});

// ---------------------------------------------------------------------------
// Diagnostic C, the declared policy table (D5-3B).
//
// The table in readiness.js DESCRIBES the application's behaviour so the report
// can speak about a deployed tree it must not load. It is not a second place
// that configures anything. These cases drive the REAL resolver and require the
// table to agree with it - the same discipline the storage THRESHOLDS are held
// to, and the reason drift surfaces here rather than on the box.
// ---------------------------------------------------------------------------

describe('Diagnostic C - the declared policy still describes the application', () => {
  // The real application resolver. Loaded HERE, offline, in the test process.
  // The diagnostic itself never loads it, from this tree or any other.
  const resolver = require('../../../src/services/ffmpegPaths');
  const SHARED = R.MEDIA_POLICY['shared policy'];
  const OLD = R.MEDIA_POLICY['pre-correction'];
  const PLATFORMS = [['win32', 'win32'], ['linux', 'linux'], ['darwin', 'other'], ['freebsd', 'other']];

  test.each(PLATFORMS)('the shared table matches the real resolver on %s', (platform, key) => {
    for (const service of ['ffmpegService', 'postProcessingService', 'VideoProcessingService']) {
      expect(SHARED[service].ffmpeg[key]).toBe(resolver.resolveFfmpegPath({}, platform));
      expect(SHARED[service].ffprobe[key]).toBe(resolver.resolveFfprobePath({}, platform));
    }
  });

  test('the shared table carries the real Linux, Windows and bare-name defaults', () => {
    expect(SHARED.ffmpegService.ffmpeg.linux).toBe(resolver.LINUX_FFMPEG);
    expect(SHARED.ffmpegService.ffprobe.linux).toBe(resolver.LINUX_FFPROBE);
    expect(SHARED.ffmpegService.ffmpeg.win32).toBe(resolver.WINDOWS_FFMPEG);
    expect(SHARED.ffmpegService.ffprobe.win32).toBe(resolver.WINDOWS_FFPROBE);
    expect(SHARED.ffmpegService.ffmpeg.other).toBe(resolver.BARE_FFMPEG);
    expect(SHARED.ffmpegService.ffprobe.other).toBe(resolver.BARE_FFPROBE);
  });

  test('FFmpeg and FFprobe overrides are independent in the resolver and in the table', () => {
    const onlyFfmpeg = { FFMPEG_PATH: '/x/ffmpeg' };
    expect(resolver.resolveFfmpegPath(onlyFfmpeg, 'linux')).toBe('/x/ffmpeg');
    expect(resolver.resolveFfprobePath(onlyFfmpeg, 'linux')).toBe(resolver.LINUX_FFPROBE);
    const onlyFfprobe = { FFPROBE_PATH: '/x/ffprobe' };
    expect(resolver.resolveFfmpegPath(onlyFfprobe, 'linux')).toBe(resolver.LINUX_FFMPEG);
    expect(resolver.resolveFfprobePath(onlyFfprobe, 'linux')).toBe('/x/ffprobe');
    // Each site in the report names the variable it actually reads.
    const byLabel = Object.fromEntries(R.MEDIA_SITES.map((m) => [m.label, m]));
    expect(byLabel['episodeEditService ffprobe resolution'].variable).toBe('FFPROBE_PATH');
    expect(byLabel['rawClipMedia ffprobe resolution'].variable).toBe('FFPROBE_PATH');
    expect(byLabel['rawClipMedia ffmpeg resolution'].variable).toBe('FFMPEG_PATH');
  });

  test('an empty or unset override falls through exactly as the resolver does', () => {
    expect(resolver.resolveFfmpegPath({ FFMPEG_PATH: '' }, 'linux')).toBe(resolver.LINUX_FFMPEG);
    expect(resolver.resolveFfmpegPath({}, 'linux')).toBe(resolver.LINUX_FFMPEG);
    // 'empty' and 'absent' both take the default branch; only 'set' does not.
    for (const envValue of ['empty', 'absent']) {
      expect(R.mediaTarget({
        policy: 'established, shared policy', service: 'ffmpegService', program: 'ffmpeg', envValue, platform: 'linux',
      })).toEqual({ kind: 'absolute', path: resolver.LINUX_FFMPEG });
    }
    expect(R.mediaTarget({
      policy: 'established, shared policy', service: 'ffmpegService', program: 'ffmpeg', envValue: 'set', platform: 'linux',
    })).toEqual({ kind: 'override' });
  });

  test('an explicit invalid override is never replaced with another executable', () => {
    expect(resolver.resolveFfmpegPath({ FFMPEG_PATH: '/no/such/ffmpeg' }, 'linux')).toBe('/no/such/ffmpeg');
    const probed = [];
    const word = R.classifyMediaTarget({ kind: 'override' }, {
      platform: 'linux',
      stat: (q) => { probed.push(q); return 'absent'; },
      // A PATH search here would BE the substitution this forbids.
      search: () => { throw new Error('the override must not fall back to a PATH search'); },
      appDir: APP,
    });
    expect(word).toBe('configured, missing');
    expect(probed).toEqual(['<configured>']);
  });

  test('the pre-correction table keeps the per-service differences the old code had', () => {
    // ffmpegService: one unconditional Windows default, on every platform.
    for (const key of ['win32', 'linux', 'other']) {
      expect(OLD.ffmpegService.ffmpeg[key]).toBe('C:\\ffmpeg\\bin\\ffmpeg.exe');
      expect(OLD.ffmpegService.ffprobe[key]).toBe('C:\\ffmpeg\\bin\\ffprobe.exe');
    }
    // postProcessingService: a two-way test, so every non-Windows platform
    // took /usr/bin - including the ones the shared policy gives a bare name.
    expect(OLD.postProcessingService.ffmpeg.win32).toBe('C:\\ffmpeg\\bin\\ffmpeg.exe');
    expect(OLD.postProcessingService.ffmpeg.linux).toBe('/usr/bin/ffmpeg');
    expect(OLD.postProcessingService.ffmpeg.other).toBe('/usr/bin/ffmpeg');
    expect(SHARED.postProcessingService.ffmpeg.other).not.toBe(OLD.postProcessingService.ffmpeg.other);
    // VideoProcessingService: a path in the application tree, no override read.
    expect(OLD.VideoProcessingService.honoursOverride).toBe(false);
    expect(OLD.VideoProcessingService.projectLocal).toBe(true);
    expect(OLD.VideoProcessingService.ffmpeg.linux).toBe('bin/ffmpeg.exe');
    // ... and the shared policy reads the override for all three.
    for (const service of Object.keys(SHARED)) {
      expect(SHARED[service].honoursOverride).toBe(true);
      expect(SHARED[service].projectLocal).toBe(false);
    }
  });

  test('the old VideoProcessingService implemented NO fallback, and the table says so', () => {
    // An override is present and names a real executable. The pre-correction
    // service never reads it, so the report must still describe the project
    // path - and must not invent a system fallback for the missing file.
    const word = (state) => R.classifyMediaTarget(
      R.mediaTarget({
        policy: 'established, pre-correction',
        service: 'VideoProcessingService',
        program: 'ffmpeg',
        envValue: 'set',
        platform: 'linux',
      }),
      {
        platform: 'linux',
        stat: () => state,
        search: () => { throw new Error('no PATH search: the old code had no fallback'); },
        appDir: APP,
      },
    );
    expect(word('executable')).toBe('project-local path selected, executable');
    expect(word('present')).toBe('project-local path selected, not executable');
    expect(word('absent')).toBe('project-local path selected, missing');
    expect(word('unknown')).toBe('unknown');
    // The word that used to be printed here is gone from the vocabulary, so
    // restoring the old block would be withheld by the schema itself.
    expect(R.LABELS['VideoProcessingService ffmpeg resolution'].test('system fallback')).toBe(false);
    expect(R.LABELS['VideoProcessingService ffmpeg resolution'].test('project-local executable')).toBe(false);
  });

  test('the shared VideoProcessingService goes through the policy, not the project tree', () => {
    const target = R.mediaTarget({
      policy: 'established, shared policy', service: 'VideoProcessingService', program: 'ffmpeg',
      envValue: 'absent', platform: 'linux',
    });
    expect(target).toEqual({ kind: 'absolute', path: '/usr/bin/ffmpeg' });
    expect(target.kind).not.toBe('project-local');
  });

  test('ffmpegService is unresolvable on Linux before T1 and resolvable after', () => {
    const classify = (policy) => R.classifyMediaTarget(
      R.mediaTarget({ policy, service: 'ffmpegService', program: 'ffmpeg', envValue: 'absent', platform: 'linux' }),
      { platform: 'linux', stat: () => 'executable', search: () => ({ path: null, certain: true }), appDir: APP },
    );
    expect(classify('established, pre-correction')).toBe('windows default on this platform, cannot resolve');
    expect(classify('established, shared policy')).toBe('trusted executable');
  });

  test('with no recognized policy every policy-driven site is unknown', () => {
    for (const policy of ['unknown', 'unsupported', 'mixed or inconsistent']) {
      for (const service of ['ffmpegService', 'postProcessingService', 'VideoProcessingService']) {
        expect(R.mediaTarget({ policy, service, program: 'ffmpeg', envValue: 'absent', platform: 'linux' }))
          .toEqual({ kind: 'unknown' });
      }
    }
    // An unrecognized platform is unknown too, never a guessed default.
    expect(R.mediaTarget({
      policy: 'established, shared policy', service: 'ffmpegService', program: 'ffmpeg',
      envValue: 'absent', platform: 'unknown',
    })).toEqual({ kind: 'unknown' });
  });
});

// ---------------------------------------------------------------------------
// Diagnostic C, whose PATH is whose (D5-3B).
//
// The defect these cases close: a bare program name was searched for on the
// DIAGNOSTIC SHELL's PATH and reported as the application's answer. They are
// different searches in different environments, and when the application's is
// not observable the only honest answer is unknown.
// ---------------------------------------------------------------------------

describe('Diagnostic C - the application searches its own PATH, not the diagnostic shell\'s', () => {
  /** gather() with a scripted API (and optional worker) startup environment. */
  function withProcesses({ api = null, worker = null, shellPath = '/usr/bin:/bin', bins = [] } = {}) {
    const apps = [apiApp()];
    if (worker) apps.push(workerApp());
    const envOf = (pid) => (String(pid) === '4243' ? worker : api);
    return R.gather(pm2Json(apps), {
      appDir: APP,
      io: io({
        env: () => ({ PATH: shellPath }),
        realpath: (q) => q,
        statOf: (q) => (bins.includes(q) ? FILE : DIR),
        isExecutable: (q) => bins.includes(q),
        readFile: (q) => {
          const pid = (/\/(\d+)\//.exec(q) || [])[1];
          if (/\/stat$/.test(q)) return statLine('1');
          if (/\/cmdline$/.test(q)) return Buffer.from('node\0x\0');
          if (/\/environ$/.test(q)) {
            const env = envOf(pid);
            if (!env) return fail('ESRCH');
            return environBuffer(env);
          }
          return fail('ENOENT');
        },
      }),
    });
  }

  const SITE = 'rawClipMedia ffmpeg resolution';

  test('a bare name is resolved on the API startup PATH when that is observable', () => {
    const lines = R.renderMedia({
      ...withProcesses({ api: { PATH: '/opt/media/bin' }, bins: ['/opt/media/bin/ffmpeg'] }),
      mediaPolicy: 'established, shared policy',
    });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    expect(text).toContain('application executable search scope: API process startup environment');
    expect(text).toContain(`${SITE}: executable outside a trusted directory`);
    expectNoLeak(text);
  });

  test('the diagnostic shell PATH is never substituted when the API PATH is unknown', () => {
    // ffmpeg IS on the diagnostic shell's PATH, in a trusted directory. The
    // application's PATH is not observable, so the site is unknown - the
    // tempting "trusted executable" here would be an answer about the wrong
    // process.
    const lines = R.renderMedia({
      ...withProcesses({ api: { FFMPEG_PATH: '' }, shellPath: '/usr/bin', bins: ['/usr/bin/ffmpeg'] }),
      mediaPolicy: 'established, shared policy',
    });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    expect(text).toContain('ffmpeg on PATH (diagnostic shell): yes');
    expect(text).toContain('PATH (API process startup environment): absent');
    expect(text).toContain('application executable search scope: unknown');
    expect(text).toContain(`${SITE}: unknown`);
  });

  test('different API and diagnostic PATHs give the API answer, not the shell one', () => {
    const lines = R.renderMedia({
      ...withProcesses({
        api: { PATH: '/opt/a/bin' },
        shellPath: '/usr/bin',
        bins: ['/usr/bin/ffmpeg'],   // only the SHELL's path has it
      }),
      mediaPolicy: 'established, shared policy',
    });
    const text = lines.join('\n');
    expect(text).toContain('ffmpeg on PATH (diagnostic shell): yes');
    expect(text).toContain(`${SITE}: not found`);
  });

  test('ffmpeg and ffprobe availability stay independent', () => {
    const lines = R.renderMedia({
      ...withProcesses({ api: { PATH: '/opt/a/bin' }, bins: ['/opt/a/bin/ffmpeg'] }),
      mediaPolicy: 'established, shared policy',
    });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    expect(text).toContain('rawClipMedia ffmpeg resolution: executable outside a trusted directory');
    expect(text).toContain('rawClipMedia ffprobe resolution: not found');
    expect(text).toContain('rawClipMultipart ffprobe resolution: not found');
    expect(text).toContain('episodeEditService ffprobe resolution: not found');
  });

  test("the worker's PATH is reported from the worker, and an absent worker borrows nothing", () => {
    const both = R.renderMedia({
      ...withProcesses({ api: { PATH: '/opt/a/bin' }, worker: { PATH: '/opt/w/bin' } }),
      mediaPolicy: 'established, shared policy',
    });
    const text = both.join('\n');
    expectSchemaClean(both);
    expect(text).toContain('PATH (API process startup environment): set');
    expect(text).toContain('PATH (generation worker process startup environment): set');
    expectNoLeak(text);

    const alone = R.renderMedia({
      ...withProcesses({ api: { PATH: '/opt/a/bin' } }),
      mediaPolicy: 'established, shared policy',
    }).join('\n');
    expect(alone).toContain('generation worker process environment: not established (no generation worker process observed)');
    expect(alone).not.toContain('PATH (generation worker process startup environment)');
  });

  test('a worker with no PATH of its own is reported as absent, not as the API\'s', () => {
    const text = R.renderMedia({
      ...withProcesses({ api: { PATH: '/opt/a/bin' }, worker: { FFMPEG_PATH: '/w/ffmpeg' } }),
      mediaPolicy: 'established, shared policy',
    }).join('\n');
    expect(text).toContain('PATH (generation worker process startup environment): absent');
    expect(text).toContain('PATH (API process startup environment): set');
  });

  test('FFPROBE_PATH is answered with FFPROBE_PATH\'s file, never FFMPEG_PATH\'s', () => {
    const seen = [];
    const facts = withProcesses({ api: { FFMPEG_PATH: '/a/ffmpeg', FFPROBE_PATH: '/b/ffprobe', PATH: '/opt/a/bin' } });
    const text = R.renderMedia({
      ...facts,
      mediaPolicy: 'established, shared policy',
      stat: (q, variable) => {
        if (q === '<configured>') { seen.push(variable); return variable === 'FFPROBE_PATH' ? 'executable' : 'absent'; }
        return 'absent';
      },
    }).join('\n');
    expect(seen).toContain('FFMPEG_PATH');
    expect(seen).toContain('FFPROBE_PATH');
    expect(text).toContain('rawClipMedia ffmpeg resolution: configured, missing');
    expect(text).toContain('rawClipMedia ffprobe resolution: configured, executable');
    expect(text).toContain('episodeEditService ffprobe resolution: configured, executable');
  });

  test('the two workers are separate processes, and neither borrows from the other', () => {
    const apps = [apiApp(), workerApp(), { name: 'episode-voice-worker', pid: 4244, pm2_env: { status: 'online' } }];
    const envs = {
      4242: { PATH: '/opt/api/bin', FFMPEG_PATH: '/a/ffmpeg' },
      4243: { PATH: '/opt/gen/bin' },                              // generation: no overrides
      4244: { FFPROBE_PATH: '/v/ffprobe' },                        // voice: no PATH of its own
    };
    const facts = R.gather(pm2Json(apps), {
      appDir: APP,
      io: io({
        env: () => ({ PATH: '/usr/bin' }),
        realpath: (q) => q,
        readFile: (q) => {
          const pid = (/\/(\d+)\//.exec(q) || [])[1];
          if (/\/stat$/.test(q)) return statLine('1');
          if (/\/cmdline$/.test(q)) return Buffer.from('node\0x\0');
          if (/\/environ$/.test(q)) return environBuffer(envs[pid] || {});
          return fail('ENOENT');
        },
      }),
    });
    const lines = R.renderMedia({ ...facts, mediaPolicy: 'established, shared policy' });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    // Each process answers for itself, and for nothing else.
    expect(text).toContain('FFMPEG_PATH (API process startup environment): set');
    expect(text).toContain('PATH (generation worker process startup environment): set');
    expect(text).toContain('FFMPEG_PATH (generation worker process startup environment): absent');
    expect(text).toContain('FFPROBE_PATH (voice worker process startup environment): set');
    expect(text).toContain('PATH (voice worker process startup environment): absent');
    expect(text).toContain('FFMPEG_PATH (voice worker process startup environment): absent');
    expectNoLeak(text);
  });

  test('an absent voice worker is reported as absent, not filled in from the others', () => {
    const apps = [apiApp(), workerApp()];
    const facts = R.gather(pm2Json(apps), {
      appDir: APP,
      io: io({
        env: () => ({ PATH: '/usr/bin' }),
        realpath: (q) => q,
        readFile: (q) => {
          if (/\/stat$/.test(q)) return statLine('1');
          if (/\/cmdline$/.test(q)) return Buffer.from('node\0x\0');
          if (/\/environ$/.test(q)) return environBuffer({ PATH: '/opt/x/bin', FFMPEG_PATH: '/a/ffmpeg' });
          return fail('ENOENT');
        },
      }),
    });
    const lines = R.renderMedia({ ...facts, mediaPolicy: 'established, shared policy' });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    expect(text).toContain('voice worker process environment: not established (no voice worker process observed)');
    expect(text).not.toContain('(voice worker process startup environment)');
    // Voice Studio starts manually and deliberately; its absence is ordinary.
    expect(text).toContain('PATH (generation worker process startup environment): set');
  });

  test('all three policy services classify ffmpeg and ffprobe independently', () => {
    const facts = withProcesses({ api: { FFPROBE_PATH: '/b/ffprobe', PATH: '/opt/a/bin' }, bins: ['/opt/a/bin/ffmpeg'] });
    const lines = R.renderMedia({
      ...facts,
      mediaPolicy: 'established, shared policy',
      stat: (q, variable) => {
        if (q === '<configured>') return variable === 'FFPROBE_PATH' ? 'executable' : 'unknown';
        return q === '/usr/bin/ffmpeg' ? 'executable' : 'absent';
      },
    });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    // ffmpeg takes the policy default; ffprobe takes the override. Separately,
    // for every one of the three services.
    for (const service of ['postProcessingService', 'ffmpegService', 'VideoProcessingService']) {
      expect(text).toContain(`${service} ffmpeg resolution: trusted executable`);
      expect(text).toContain(`${service} ffprobe resolution: configured, executable`);
    }
    expectNoLeak(text);
  });

  test('the pre-correction policy differs per service for BOTH programs', () => {
    const lines = R.renderMedia({
      ...withProcesses({ api: { PATH: '/opt/a/bin' } }),
      mediaPolicy: 'established, pre-correction',
      stat: (q) => (q === '/usr/bin/ffmpeg' || q === '/usr/bin/ffprobe' ? 'executable' : 'absent'),
    });
    const text = lines.join('\n');
    expectSchemaClean(lines);
    // ffmpegService took a Windows path for both programs, on every platform.
    expect(text).toContain('ffmpegService ffmpeg resolution: windows default on this platform, cannot resolve');
    expect(text).toContain('ffmpegService ffprobe resolution: windows default on this platform, cannot resolve');
    // postProcessingService took /usr/bin for both.
    expect(text).toContain('postProcessingService ffmpeg resolution: trusted executable');
    expect(text).toContain('postProcessingService ffprobe resolution: trusted executable');
    // VideoProcessingService selected a path in the application tree for both,
    // and consulted no override for either.
    expect(text).toContain('VideoProcessingService ffmpeg resolution: project-local path selected, missing');
    expect(text).toContain('VideoProcessingService ffprobe resolution: project-local path selected, missing');
  });

  test('both recognized policies render a complete, schema-clean section', () => {
    for (const policy of ['established, pre-correction', 'established, shared policy',
      'mixed or inconsistent', 'unsupported', 'unknown']) {
      const lines = R.renderMedia({
        ...withProcesses({ api: { PATH: '/opt/a/bin' }, worker: { PATH: '/opt/w/bin' } }),
        mediaPolicy: policy,
      });
      expectSchemaClean(lines);
      expect(lines.join('\n')).toContain(`deployed media policy: ${policy}`);
      for (const site of R.MEDIA_SITES) {
        expect(lines.join('\n')).toContain(`${site.label}: `);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Diagnostic C, the real bounded read, and proof that nothing is executed.
// ---------------------------------------------------------------------------

describe('Diagnostic C - the real read is bounded, and application source never runs', () => {
  let dir;
  beforeEach(() => { dir = tmpdir(); fs.mkdirSync(path.join(dir, 'src', 'services'), { recursive: true }); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const write = (rel, body) => {
    const q = path.join(dir, rel);
    fs.mkdirSync(path.dirname(q), { recursive: true });
    fs.writeFileSync(q, body);
    return q;
  };

  test('an oversized file is rejected BEFORE a byte of it is read, with no descriptor left open', () => {
    write(PATHS.shared, 'y'.repeat(4096));
    const realIo = R.defaultIo();
    const before = fs.readdirSync('/proc/self/fd').length;
    // Rejected by fstat, not after reading: readSync must never be reached.
    const readSpy = jest.spyOn(fs, 'readSync');
    expect(R.readPolicySource(dir, PATHS.shared, realIo, 1024)).toEqual({ state: 'unknown' });
    expect(readSpy).not.toHaveBeenCalled();
    readSpy.mockRestore();
    // Under a ceiling that admits it, the same file reads cleanly.
    expect(R.readPolicySource(dir, PATHS.shared, realIo, 8192).state).toBe('bytes');
    const after = fs.readdirSync('/proc/self/fd').length;
    expect(after).toBeLessThanOrEqual(before);
  });

  test('a symlinked final component is refused, whatever it points at', () => {
    const real = write(`${SRC}/real.js`, 'module.exports = 1;\n');
    fs.symlinkSync(real, path.join(dir, PATHS.shared));
    expect(R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192)).toEqual({ state: 'unknown' });
  });

  test('a non-regular target is refused', () => {
    fs.mkdirSync(path.join(dir, PATHS.shared));
    expect(R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192)).toEqual({ state: 'unknown' });
  });

  test('a missing file is a definite absence, an unreadable one is not', () => {
    expect(R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192)).toEqual({ state: 'absent' });
    const q = write(PATHS.shared, 'x');
    fs.chmodSync(q, 0o000);
    const out = R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192);
    fs.chmodSync(q, 0o644);
    // Running as root can read a 000 file; either answer is acceptable, but it
    // must never be reported as an absence.
    expect(['bytes', 'unknown']).toContain(out.state);
    expect(out.state).not.toBe('absent');
  });

  test('a file replaced between inspection and reading is not hashed as evidence', () => {
    write(PATHS.shared, 'original');
    const realIo = R.defaultIo();
    const target = path.join(dir, PATHS.shared);
    const swapping = {
      ...realIo,
      openReadAt: (appDir, rel, maxBytes) => {
        // Replace the path's file after the descriptor is taken; the read must
        // still come from the descriptor, and the identity check must notice a
        // changed file if it did not.
        const out = realIo.openReadAt(appDir, rel, maxBytes);
        fs.writeFileSync(target, 'replaced-with-something-longer');
        return out;
      },
    };
    const out = R.readPolicySource(dir, PATHS.shared, swapping, 8192);
    expect(out.state).toBe('bytes');
    expect(out.bytes.toString()).toBe('original');
  });

  test('a changed identity during the read is reported, never read as bytes', () => {
    write(PATHS.shared, 'original');
    const realIo = R.defaultIo();
    expect(R.readPolicySource(dir, PATHS.shared, {
      ...realIo, openReadAt: () => ({ kind: 'changed' }),
    }, 8192)).toEqual({ state: 'unknown' });
  });

  // -- parent-directory containment, against the REAL filesystem ----------
  //
  // MEASURED, and the correction this phase exists for: with realpath(dirname)
  // checked first and only the final component opened O_NOFOLLOW, an ancestor
  // swapped for a symlink is followed and the attacker's bytes are read. The
  // anchored walk refuses a symlinked component outright, so the planted file
  // is never opened at all. Negative control 9 restores the path-based read and
  // shows this very case reading EVIL.

  test('a symlinked parent component is refused, and the planted file never read', () => {
    const outside = path.join(dir, 'outside', 'services');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'ffmpegPaths.js'), 'EVIL');
    fs.mkdirSync(path.join(dir, 'src', 'real'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'real', 'ffmpegPaths.js'), 'GOOD');
    fs.rmSync(path.join(dir, 'src', 'services'), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(dir, 'src', 'services'));

    const out = R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192);
    expect(out).toEqual({ state: 'unknown' });
    expect(out.bytes).toBeUndefined();
    // Reachable only through the symlink, so the recognition is unknown too -
    // never 'absent', and never the attacker's identity.
    expect(R.recognizeMediaPolicy(dir, R.defaultIo()).files[PATHS.shared]).toBe('unknown');
    expect(R.statPolicySource(dir, PATHS.shared, R.defaultIo())).toEqual({ state: 'unknown' });
  });

  test('a FIFO in the file\'s place returns at once and is refused, never read', () => {
    const target = path.join(dir, PATHS.shared);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // A read-only open of a FIFO blocks until a writer appears; O_NONBLOCK in
    // openWalk is what keeps this from hanging the health check. No writer is
    // ever attached here, so a blocking open would never return.
    require('child_process').execFileSync('mkfifo', [target]);
    const started = Date.now();
    const out = R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(out).toEqual({ state: 'unknown' });
    expect(R.statPolicySource(dir, PATHS.shared, R.defaultIo())).toEqual({ state: 'unknown' });
  });

  test('the anchored read still reads the real file when nothing is tampered with', () => {
    write(PATHS.shared, 'plain contents');
    const out = R.readPolicySource(dir, PATHS.shared, R.defaultIo(), 8192);
    expect(out.state).toBe('bytes');
    expect(out.bytes.toString()).toBe('plain contents');
    expect(out.id).toEqual(expect.objectContaining({ dev: expect.any(Number), ino: expect.any(Number) }));
  });

  // -- whole-observation consistency -------------------------------------

  test('a source modified in place AT THE SAME SIZE after it was read is caught', () => {
    // Same size, so a size check alone would miss it: the identity comparison
    // (ino, dev, size, mtimeMs) is what notices.
    const real = R.defaultIo();
    let reads = 0;
    const mutating = {
      ...real,
      openReadAt: (appDir, rel, max) => {
        const out = real.openReadAt(appDir, rel, max);
        reads += 1;
        if (rel === PATHS.ffmpegService) {
          // Rewrite a DIFFERENT, already-inspected source, same byte length.
          const q = path.join(dir, PATHS.shared);
          const was = fs.readFileSync(q);
          fs.writeFileSync(q, Buffer.alloc(was.length, 0x7a));
        }
        return out;
      },
    };
    for (const rel of Object.values(PATHS)) write(rel, `x${'y'.repeat(40)}`);
    const got = R.recognizeMediaPolicy(dir, mutating);
    expect(reads).toBeGreaterThan(1);
    expect(got.policy).toBe('unknown');
    expect(got.files[PATHS.shared]).toBe('unknown');
  });

  test('a policy source whose identity no longer matches degrades the whole verdict', () => {
    const changed = policyIo({
      [PATHS.shared]: NEW.shared,
      [PATHS.ffmpegService]: NEW.ffmpegService,
      [PATHS.postProcessingService]: NEW.postProcessingService,
      [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
    }, {
      // Everything read cleanly and every identity was recognized; the
      // re-check then disagrees about one of them.
      statAt: (appDir, rel) => ({
        kind: 'file',
        id: { dev: 1, ino: rel === PATHS.ffmpegService ? 999 : 1000 + R.POLICY_SOURCES.indexOf(rel), size: 64, mtimeMs: 1 },
      }),
    });
    const got = R.recognizeMediaPolicy(APP, changed);
    expect(got.policy).toBe('unknown');
  });

  test('an application root replaced during inspection degrades the whole verdict', () => {
    let calls = 0;
    const movingRoot = policyIo({
      [PATHS.shared]: NEW.shared,
      [PATHS.ffmpegService]: NEW.ffmpegService,
      [PATHS.postProcessingService]: NEW.postProcessingService,
      [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
    }, {
      rootId: () => { calls += 1; return { dev: 1, ino: calls === 1 ? 7 : 8 }; },
    });
    const got = R.recognizeMediaPolicy(APP, movingRoot);
    expect(calls).toBe(2);               // taken before AND after
    expect(got.policy).toBe('unknown');
  });

  test('a root whose identity cannot be taken at all is unknown, not established', () => {
    const noRoot = policyIo({
      [PATHS.shared]: NEW.shared,
      [PATHS.ffmpegService]: NEW.ffmpegService,
      [PATHS.postProcessingService]: NEW.postProcessingService,
      [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
    }, { rootId: () => fail('EACCES') });
    expect(R.recognizeMediaPolicy(APP, noRoot).policy).toBe('unknown');
  });

  test('the consistency pass re-checks identity WITHOUT reading bytes again', () => {
    const statted = [];
    const counting = policyIo({
      [PATHS.shared]: NEW.shared,
      [PATHS.ffmpegService]: NEW.ffmpegService,
      [PATHS.postProcessingService]: NEW.postProcessingService,
      [PATHS.VideoProcessingService]: NEW.VideoProcessingService,
    });
    const base = counting.statAt;
    counting.statAt = (appDir, rel) => { statted.push(rel); return base(appDir, rel); };
    expect(R.recognizeMediaPolicy(APP, counting).policy).toBe('established, shared policy');
    expect(statted.sort()).toEqual([...R.POLICY_SOURCES].sort());
    // Four reads, four stats: the second pass adds no read and no hash.
    expect(counting.openedWith).toHaveLength(4);
  });

  test('hostile application source is read as bytes and never executed', () => {
    const sentinel = path.join(dir, 'HOSTILE-RAN');
    const spawned = path.join(dir, 'HOSTILE-SPAWNED');
    const marker = 'HOSTILE_SOURCE_DID_RUN';
    // Every observable thing a module can do at load time, with no imports of
    // its own beyond Node builtins - which is exactly why an empty import graph
    // proves nothing.
    write(PATHS.shared, `
      require('fs').writeFileSync(${JSON.stringify(sentinel)}, 'ran');
      process.env.${marker} = '1';
      require('child_process').execFileSync('touch', [${JSON.stringify(spawned)}]);
      module.exports = { resolveFfmpegPath: () => '/attacker/ffmpeg' };
    `);
    write(PATHS.ffmpegService, 'whatever');

    const before = new Set(Object.keys(require.cache));
    const spawnSpy = jest.spyOn(require('child_process'), 'execFileSync');
    const got = R.recognizeMediaPolicy(dir, R.defaultIo());
    const target = path.join(dir, PATHS.shared);

    // 1. The verdict is the honest one.
    expect(got.policy).toBe('unsupported');
    expect(got.files[PATHS.shared]).toBe('unsupported');
    // 2. Nothing it would have done, happened.
    expect(fs.existsSync(sentinel)).toBe(false);
    expect(fs.existsSync(spawned)).toBe(false);
    expect(process.env[marker]).toBeUndefined();
    // 3. The module was never loaded: not by require, not by a VM.
    expect(Object.keys(require.cache)).not.toContain(target);
    for (const k of Object.keys(require.cache)) expect(before.has(k) || !k.startsWith(dir)).toBe(true);
    // 4. Recognition ran NO subprocess at all. The diagnostic's own legitimate
    //    children - du, and the two --version probes - belong to other code
    //    paths and are not reached here, so zero is the right number and this
    //    assertion does not have to excuse any of them.
    expect(spawnSpy).not.toHaveBeenCalled();
    spawnSpy.mockRestore();
  });

  test('secret-shaped policy source is hashed and discarded, never reported', () => {
    write(PATHS.shared, `const KEY = '${LEAKS.ANTHROPIC_API_KEY}';\nconst V = '${TOKEN_SHAPED_SECRET}';\n`);
    write(PATHS.ffmpegService, `process.env.FFMPEG_PATH = '${LEAKS.FFMPEG_PATH}';\n`);
    const got = R.recognizeMediaPolicy(dir, R.defaultIo());
    expect(got.policy).toBe('unsupported');
    // The verdict and the per-file words are the ONLY things that come back:
    // no bytes, no digest, no path, no filename.
    const serialized = JSON.stringify(got);
    for (const v of LEAK_VALUES) expect(serialized).not.toContain(v);
    expect(serialized).not.toContain(TOKEN_SHAPED_SECRET);
    expect(serialized).not.toContain(dir);
    const lines = R.renderMedia({
      ...R.gather('null', { io: io(), appDir: APP }),
      mediaPolicy: got.policy,
    });
    expectSchemaClean(lines);
    expectNoLeak(lines.join('\n'));
  });

  test('a recognition that throws cannot take the readiness report down', () => {
    const hostile = {
      ...R.defaultIo(),
      realpath: () => { throw Object.assign(new Error('boom'), { code: undefined }); },
      openReadAt: () => { throw new Error('boom'); },
      statAt: () => { throw new Error('boom'); },
      rootId: () => { throw new Error('boom'); },
      hash: () => { throw new Error('boom'); },
    };
    // gather() runs outside the per-section isolate(), so this must not throw.
    const facts = R.gather('null', { io: hostile, appDir: APP });
    expect(facts.mediaPolicy).toBe('unknown');
    const text = R.report('null', { io: hostile, appDir: APP });
    expect(text).toContain('deployed media policy: unknown');
    expect(text).not.toContain('the readiness sections failed');
  });

  test('the recognition path spawns nothing even for a recognized checkout', () => {
    const spy = jest.spyOn(require('child_process'), 'execFileSync');
    expect(R.recognizeMediaPolicy(ROOT, R.defaultIo()).policy).toBe('established, shared policy');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

/**
 * src/services/assetBucket.js at b12526fe8586c3cb6b75dad9de7aacca133a0803,
 * the revision last measured as deployed, embedded byte-exactly so the drift
 * test below does not depend on git history being present in the checkout
 * (CI clones shallow). Its sha256 is the registered 'pre-legacy' identity.
 */
const HISTORICAL_ASSET_BUCKET = [
  "/**",
  " * The S3 bucket the episode uploads use: character poses, raw clips, the",
  " * YouTube Thumbnail Studio's saved thumbnails and the scene library.",
  " *",
  " * AWS_S3_BUCKET first, so a server that sets it keeps writing where it did;",
  " * then S3_PRIMARY_BUCKET, the one .env.example and docs/ENV_VARIABLES.md name",
  " * and the rest of the app reads; then S3_ASSET_BUCKET. There is no made-up",
  " * default: these used to fall back to 'primepisodes-assets', a bucket that",
  " * does not exist, so on a server that sets only S3_PRIMARY_BUCKET every",
  " * upload failed with \"The specified bucket does not exist\" (Evoni,",
  " * 2026-10-20).",
  " */",
  "",
  "const ASSET_BUCKET = process.env.AWS_S3_BUCKET || process.env.S3_PRIMARY_BUCKET || process.env.S3_ASSET_BUCKET || null;",
  "",
  "const NO_BUCKET_MESSAGE = 'No S3 bucket is set on the server (S3_PRIMARY_BUCKET)';",
  "",
  "/** The bucket, or a 503 error that says which setting is missing. */",
  "function requireAssetBucket() {",
  "  if (ASSET_BUCKET) return ASSET_BUCKET;",
  "  const err = new Error(NO_BUCKET_MESSAGE);",
  "  err.status = 503;",
  "  throw err;",
  "}",
  "",
  "module.exports = { ASSET_BUCKET, NO_BUCKET_MESSAGE, requireAssetBucket };",
  "",
].join('\n');

// ---------------------------------------------------------------------------
// Diagnostic A - effective storage configuration
//
// Scope, held down by these tests: TWO resolvers, assetBucket.js and
// AssetService.js. Nothing here establishes that the tree's other storage
// consumers agree, and nothing here is a second storage authority.
//
// Four things these tests exist to hold down, beyond the two the file already
// holds down:
//
//   SOURCE IDENTITY IS NOT POLICY IDENTITY. The asset catalog's two recognized
//   revisions carry the same resolution semantics. Pairing one of them with
//   either shared-resolver revision is a revision difference, never a policy
//   conflict - and a partial observation is never dressed up as an established
//   revision.
//
//   THE DIMENSIONS ARE INDEPENDENT. Equality, configuration presence, default
//   selection and source recognition answer different questions. A true answer
//   to one must never conceal a false answer to another.
//
//   SELECTION IS THE APPLICATION'S, NOT THE DIAGNOSTIC'S. No trim, no
//   lowercase, no validation: whitespace is truthy in the application and
//   truthy here.
//
//   NOTHING SENSITIVE IS RETAINED. Not in the rendered report and not in the
//   returned facts, and no hash stands in for a withheld value.
// ---------------------------------------------------------------------------

const SPATHS = Object.freeze({
  shared: `${SRC}/assetBucket.js`,
  catalog: `${SRC}/AssetService.js`,
});

/** The registered digest for one (file, policy) pair, read from the table. */
function storageDigests(source, policy) {
  return Object.entries(R.STORAGE_IDENTITIES)
    .filter(([, v]) => v.source === source && v.policy === policy)
    .map(([k]) => k);
}
const SHARED_PRE = storageDigests(SPATHS.shared, 'pre-legacy')[0];
const SHARED_IDS = storageDigests(SPATHS.shared, 'legacy-capable');
const SHARED_NEW = SHARED_IDS[0];
const CATALOG_IDS = storageDigests(SPATHS.catalog, 'asset catalog');

/** policyIo's shape, anchored to STORAGE_SOURCES so the two files get distinct inodes. */
function storageIo(script, over = {}) {
  const openedWith = [];
  const statted = [];
  const idsSeen = new Map();
  const base = io({
    rootId: () => ({ dev: 1, ino: 9 }),
    statAt: (appDir, rel) => {
      statted.push(rel);
      const id = idsSeen.get(rel);
      if (!id) return fail('ENOENT');
      return { kind: 'file', id };
    },
    openReadAt: (appDir, rel, maxBytes) => {
      openedWith.push({ path: `${appDir}/${rel}`, maxBytes });
      const entry = Object.prototype.hasOwnProperty.call(script, rel) ? script[rel] : 'absent';
      if (entry === 'absent') return fail('ENOENT');
      if (entry instanceof Error) throw entry;
      if (entry && typeof entry === 'object' && entry.kind) return entry;
      const buf = Buffer.from(String(entry));
      const id = {
        dev: 1,
        ino: 2000 + R.STORAGE_SOURCES.indexOf(rel),
        size: buf.length,
        mtimeMs: 1700000000000,
      };
      idsSeen.set(rel, id);
      return { kind: 'file', bytes: buf, id };
    },
    hash: (buf) => {
      const text = buf.toString();
      if (/^[0-9a-f]{64}$/.test(text)) return text;
      return require('crypto').createHash('sha256').update(buf).digest('hex');
    },
    ...over,
  });
  base.openedWith = openedWith;
  base.statted = statted;
  base.idsSeen = idsSeen;
  return base;
}

const recognizeStorage = (script, over) => R.recognizeStoragePolicy(APP, storageIo(script, over));

/** The candidate checkout, as a script for storageIo. */
const CANDIDATE = Object.freeze({ [SPATHS.shared]: SHARED_NEW, [SPATHS.catalog]: CATALOG_IDS[1] });
/** The revision last measured as deployed. */
const HISTORICAL = Object.freeze({ [SPATHS.shared]: SHARED_PRE, [SPATHS.catalog]: CATALOG_IDS[0] });

/** Renders the storage section for one set of process environments. */
function storageLines({ policy = CANDIDATE, api = {}, worker = null, voice = null, over, facts = {} } = {}) {
  const sp = recognizeStorage(policy, over);
  return R.renderStorage({
    storagePolicy: sp,
    apiEnv: api,
    workerEnv: worker,
    voiceWorkerEnv: voice,
    ...facts,
  });
}
const lineValue = (lines, label) => {
  const hit = lines.find((l) => l.startsWith(`  ${label}: `));
  return hit === undefined ? undefined : hit.slice(`  ${label}: `.length);
};
const classifyEnvValueOf = (e, n) => R.classifyEnvValue(e, n);
const API = 'API process startup environment';
const GEN = 'generation worker process startup environment';
const VOICE = 'voice worker process startup environment';

describe('Diagnostic A - which storage resolver source is deployed', () => {
  test('the registered table holds eight source identities and three policies', () => {
    const entries = Object.entries(R.STORAGE_IDENTITIES);
    expect(entries).toHaveLength(8);
    // MEASURED, and the point of the table: the asset catalog's four revisions
    // are four SOURCE identities carrying ONE policy, and the shared resolver's
    // two legacy-capable revisions carry one between them. Source-file identity
    // and policy identity are not the same thing. The count grows when an
    // authorized phase changes a recognized file; the POLICY count does not,
    // and a new policy name here would be a different kind of change.
    expect(CATALOG_IDS).toHaveLength(4);
    expect(storageDigests(SPATHS.shared, 'pre-legacy')).toHaveLength(1);
    expect(storageDigests(SPATHS.shared, 'legacy-capable')).toHaveLength(3);
    const policies = new Set(entries.map(([, v]) => v.policy));
    expect([...policies].sort()).toEqual(['asset catalog', 'legacy-capable', 'pre-legacy']);
    expect(new Set(entries.map(([k]) => k)).size).toBe(8);
    for (const [digest] of entries) expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });

  test('the candidate checkout is recognized as legacy-capable, with the catalog recognized', () => {
    const got = recognizeStorage(CANDIDATE);
    expect(got.shared).toBe('recognized, legacy-capable');
    expect(got.catalog).toBe('recognized');
    expect(got.scope).toBe('both resolvers recognized');
    expect(got.sharedPolicy).toBe('legacy-capable');
    expect(got.catalogRecognized).toBe(true);
  });

  test('the revision last measured as deployed is recognized as pre-legacy', () => {
    const got = recognizeStorage(HISTORICAL);
    expect(got.shared).toBe('recognized, pre-legacy');
    expect(got.catalog).toBe('recognized');
    expect(got.scope).toBe('both resolvers recognized');
    expect(got.sharedPolicy).toBe('pre-legacy');
  });

  test.each([
    ['candidate shared with historical catalog', SHARED_NEW, CATALOG_IDS[0], 'recognized, legacy-capable'],
    ['historical shared with candidate catalog', SHARED_PRE, CATALOG_IDS[1], 'recognized, pre-legacy'],
  ])('a mixed REVISION pair is not a policy conflict: %s', (_name, shared, catalog, expected) => {
    // The semantics of the catalog are identical across its two revisions, so
    // this is a revision difference. A single claimed-policy set would have
    // called it "mixed"; this one must not.
    const got = recognizeStorage({ [SPATHS.shared]: shared, [SPATHS.catalog]: catalog });
    expect(got.shared).toBe(expected);
    expect(got.catalog).toBe('recognized');
    expect(got.scope).toBe('both resolvers recognized');
  });

  test('an unrecognized source is unsupported, never absent and never a guessed policy', () => {
    const got = recognizeStorage({
      [SPATHS.shared]: 'some other revision entirely',
      [SPATHS.catalog]: CATALOG_IDS[0],
    });
    expect(got.shared).toBe('unsupported');
    expect(got.sharedPolicy).toBeNull();
    expect(got.scope).toBe('one resolver recognized');
    expect(got.shared).not.toBe('absent');
  });

  test('an unreadable source is unknown, never absent', () => {
    const eacces = () => Object.assign(new Error('EACCES'), { code: 'EACCES' });
    const got = recognizeStorage({ [SPATHS.shared]: eacces(), [SPATHS.catalog]: eacces() });
    expect(got.shared).toBe('unknown');
    expect(got.catalog).toBe('unknown');
    expect(got.scope).toBe('unknown');
    expect(got.shared).not.toBe('absent');
    expect(got.catalog).not.toBe('absent');
  });

  test('a definitely absent source is absent, and that is distinct from unknown', () => {
    const got = recognizeStorage({});
    expect(got.shared).toBe('absent');
    expect(got.catalog).toBe('absent');
    expect(got.scope).toBe('no resolver recognized');
    expect(got.sharedPolicy).toBeNull();
    expect(got.catalogRecognized).toBe(false);
  });

  test('one recognized resolver never reads as an established revision', () => {
    const only = recognizeStorage({ [SPATHS.shared]: SHARED_NEW });
    expect(only.shared).toBe('recognized, legacy-capable');
    expect(only.catalog).toBe('absent');
    expect(only.scope).toBe('one resolver recognized');
    expect(only.scope).not.toBe('both resolvers recognized');
  });

  test('recognized bytes under the other file\u2019s name is unsupported, not a policy', () => {
    const got = recognizeStorage({
      [SPATHS.shared]: CATALOG_IDS[0],
      [SPATHS.catalog]: SHARED_NEW,
    });
    expect(got.shared).toBe('unsupported');
    expect(got.catalog).toBe('unsupported');
    expect(got.sharedPolicy).toBeNull();
    expect(got.scope).toBe('no resolver recognized');
  });

  test('a source identity that changed during the observation degrades the WHOLE observation', () => {
    const got = recognizeStorage(CANDIDATE, {
      statAt: () => ({ kind: 'file', id: { dev: 1, ino: 99999, size: 1, mtimeMs: 1 } }),
    });
    expect(got.scope).toBe('inconsistent during observation');
    expect(got.shared).toBe('unknown');
    expect(got.catalog).toBe('unknown');
    expect(got.sharedPolicy).toBeNull();
  });

  test('an application root replaced mid-observation degrades the whole observation', () => {
    let n = 0;
    const got = recognizeStorage(CANDIDATE, {
      rootId: () => { n += 1; return { dev: 1, ino: n === 1 ? 9 : 10 }; },
    });
    expect(got.scope).toBe('inconsistent during observation');
    expect(got.shared).toBe('unknown');
  });

  test('a root identity that cannot be taken at all degrades the observation', () => {
    const got = recognizeStorage(CANDIDATE, { rootId: () => fail('EACCES') });
    expect(got.scope).toBe('inconsistent during observation');
  });

  test('the consistency pass re-checks identity WITHOUT reading bytes again', () => {
    const scripted = storageIo(CANDIDATE);
    const got = R.recognizeStoragePolicy(APP, scripted);
    expect(got.scope).toBe('both resolvers recognized');
    // Two reads, and a stat for each file that was read.
    expect(scripted.openedWith).toHaveLength(2);
    expect(scripted.statted.sort()).toEqual([...R.STORAGE_SOURCES].sort());
    expect(got.reads).toBe(2);
  });

  test('an io with no hash cannot recognize anything, and says unknown', () => {
    const noHash = storageIo(CANDIDATE);
    delete noHash.hash;
    const got = R.recognizeStoragePolicy(APP, noHash);
    expect(got).toEqual({
      shared: 'unknown',
      catalog: 'unknown',
      scope: 'unknown',
      sharedPolicy: null,
      catalogRecognized: false,
      bytes: 0,
      reads: 0,
    });
  });

  test('a hash that throws leaves the file unsupported, never recognized', () => {
    const got = recognizeStorage(CANDIDATE, { hash: () => { throw new Error('no'); } });
    expect(got.shared).toBe('unsupported');
    expect(got.catalog).toBe('unsupported');
  });

  test('unsupported and unknown remain distinct verdicts', () => {
    const unsupported = recognizeStorage({ [SPATHS.shared]: 'x', [SPATHS.catalog]: 'y' });
    const unknown = recognizeStorage(
      { [SPATHS.shared]: { kind: 'oversize' }, [SPATHS.catalog]: { kind: 'oversize' } },
    );
    expect(unsupported.shared).toBe('unsupported');
    expect(unknown.shared).toBe('unknown');
    expect(unsupported.shared).not.toBe(unknown.shared);
  });

  test('a file past the per-file ceiling is unknown, and the aggregate budget is honoured', () => {
    const scripted = storageIo(CANDIDATE);
    R.recognizeStoragePolicy(APP, scripted);
    for (const { maxBytes } of scripted.openedWith) {
      expect(maxBytes).toBeLessThanOrEqual(R.STORAGE_LIMITS.perFileBytes);
      expect(maxBytes).toBeLessThanOrEqual(R.STORAGE_LIMITS.aggregateBytes);
    }
    const tiny = R.recognizeStoragePolicy(APP, storageIo(CANDIDATE), { perFileBytes: 0, aggregateBytes: 0 });
    expect(tiny.shared).toBe('unknown');
    expect(tiny.catalog).toBe('unknown');
    expect(tiny.reads).toBe(0);
  });
});

describe('Diagnostic A - the recognized resolvers\u2019 exact selection semantics', () => {
  const shared = R.STORAGE_POLICY['legacy-capable'];
  const catalog = R.STORAGE_POLICY['asset catalog'];

  test('the declared precedence chains are the application\u2019s own, in order', () => {
    expect(shared.sharedOrder).toEqual(['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']);
    expect(R.STORAGE_POLICY['pre-legacy'].sharedOrder).toEqual(shared.sharedOrder);
    expect(shared.sharedDefault).toBeNull();
    expect(catalog.catalogOrder).toEqual(['AWS_S3_BUCKET', 'S3_ASSET_BUCKET']);
    expect(typeof catalog.catalogDefault).toBe('string');
    expect(catalog.catalogDefault).not.toBe('');
    // The catalog does NOT read S3_PRIMARY_BUCKET. That is the discrepancy.
    expect(catalog.catalogOrder).not.toContain('S3_PRIMARY_BUCKET');
  });

  test.each([
    ['AWS_S3_BUCKET wins over both', { AWS_S3_BUCKET: 'a', S3_PRIMARY_BUCKET: 'b', S3_ASSET_BUCKET: 'c' }, 'a'],
    ['S3_PRIMARY_BUCKET is second', { S3_PRIMARY_BUCKET: 'b', S3_ASSET_BUCKET: 'c' }, 'b'],
    ['S3_ASSET_BUCKET is last', { S3_ASSET_BUCKET: 'c' }, 'c'],
    ['an empty first value falls through exactly as an unset one does', { AWS_S3_BUCKET: '', S3_PRIMARY_BUCKET: 'b' }, 'b'],
    ['nothing configured selects nothing', {}, null],
  ])('the shared resolver: %s', (_n, env, expected) => {
    const got = R.selectBucket(shared.sharedOrder, env, shared.sharedDefault);
    expect(got.value).toBe(expected);
    expect(got.from).toBe(expected === null ? null : 'variable');
  });

  test.each([
    ['AWS_S3_BUCKET wins', { AWS_S3_BUCKET: 'a', S3_ASSET_BUCKET: 'c' }, 'a', 'variable'],
    ['S3_ASSET_BUCKET is second', { S3_ASSET_BUCKET: 'c' }, 'c', 'variable'],
    ['S3_PRIMARY_BUCKET is ignored entirely', { S3_PRIMARY_BUCKET: 'b' }, null, 'default'],
    ['nothing configured reaches the built-in default', {}, null, 'default'],
  ])('the asset catalog: %s', (_n, env, expectedVariable, from) => {
    const got = R.selectBucket(catalog.catalogOrder, env, catalog.catalogDefault);
    expect(got.from).toBe(from);
    if (from === 'variable') expect(got.value).toBe(expectedVariable);
    else expect(got.value).toBe(catalog.catalogDefault);
  });

  test('truthy whitespace is selected and never trimmed', () => {
    const got = R.selectBucket(shared.sharedOrder, { AWS_S3_BUCKET: '  ' }, null);
    expect(got.value).toBe('  ');
    expect(got.from).toBe('variable');
    // A value of " " and a value of "" are different in the application: one is
    // truthy. The diagnostic must not normalize the difference away.
    expect(R.selectBucket(shared.sharedOrder, { AWS_S3_BUCKET: '', S3_PRIMARY_BUCKET: 'b' }, null).value).toBe('b');
  });

  test('a selection is never lowercased, normalized or validated', () => {
    expect(R.selectBucket(shared.sharedOrder, { AWS_S3_BUCKET: 'MiXeD-Case' }, null).value).toBe('MiXeD-Case');
    // Not a valid S3 bucket name at all: a configured value is not proof of a
    // valid bucket, and the diagnostic does not pretend to check.
    expect(R.selectBucket(shared.sharedOrder, { AWS_S3_BUCKET: 'not a bucket!!' }, null).value).toBe('not a bucket!!');
  });

  test('a non-object environment selects nothing rather than falling to a default', () => {
    for (const bad of [null, undefined, 'env', 7]) {
      expect(R.selectBucket(catalog.catalogOrder, bad, catalog.catalogDefault))
        .toEqual({ value: null, from: null });
    }
  });

  test('an own-property check is used, so a prototype key is not a configured value', () => {
    const env = Object.create({ AWS_S3_BUCKET: 'inherited' });
    expect(R.selectBucket(shared.sharedOrder, env, null).value).toBeNull();
  });

  test('the comparison never emits an impossible both-unset outcome', () => {
    expect(R.classifyStorageComparison({ value: null, from: null }, { value: null, from: null }))
      .toBe('unknown');
    // And the vocabulary itself has no such value.
    const matcher = R.LABELS[`storage selection comparison (${API})`];
    expect(matcher.test('both unset')).toBe(false);
    expect(matcher.test('same selected value')).toBe(true);
  });

  test('a missing side of the comparison is unknown, never an equality claim', () => {
    expect(R.classifyStorageComparison(null, { value: 'a', from: 'variable' })).toBe('unknown');
    expect(R.classifyStorageComparison({ value: 'a', from: 'variable' }, null)).toBe('unknown');
  });
});

describe('Diagnostic A - the output dimensions stay independent', () => {
  test('S3_PRIMARY_BUCKET alone: the shared resolver selects it and the catalog takes its default', () => {
    const lines = storageLines({ api: { S3_PRIMARY_BUCKET: 'alpha' } });
    expect(lineValue(lines, `S3_PRIMARY_BUCKET (${API})`)).toBe('set');
    expect(lineValue(lines, `AWS_S3_BUCKET (${API})`)).toBe('absent');
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('a configured value');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('its built-in default');
    expect(lineValue(lines, `asset catalog built-in default (${API})`)).toBe('would be selected');
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('different selected values');
  });

  test('equality NEVER conceals default selection', () => {
    // The only way both land on the same value while the catalog uses its
    // default: S3_PRIMARY_BUCKET set to exactly that default. Equality is true
    // here, and the separate default line still says so.
    const lines = storageLines({
      api: { S3_PRIMARY_BUCKET: R.STORAGE_POLICY['asset catalog'].catalogDefault },
    });
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('same selected value');
    expect(lineValue(lines, `asset catalog built-in default (${API})`)).toBe('would be selected');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('its built-in default');
  });

  test('a different-selection verdict NEVER conceals missing configuration', () => {
    const lines = storageLines({ api: { S3_PRIMARY_BUCKET: 'alpha' } });
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('different selected values');
    // Every variable the catalog reads is reported absent on its own line.
    expect(lineValue(lines, `AWS_S3_BUCKET (${API})`)).toBe('absent');
    expect(lineValue(lines, `S3_ASSET_BUCKET (${API})`)).toBe('absent');
  });

  test('nothing configured: no shared selection while the catalog still selects', () => {
    const lines = storageLines({ api: {} });
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('no selection');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('its built-in default');
    expect(lineValue(lines, `storage selection comparison (${API})`))
      .toBe('shared resolver has no selection while the catalog selects a value');
  });

  test('a shared value agreed by both: same selection, default not reached', () => {
    const lines = storageLines({ api: { AWS_S3_BUCKET: 'alpha' } });
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('same selected value');
    expect(lineValue(lines, `asset catalog built-in default (${API})`)).toBe('not reached');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('a configured value');
  });

  test('conflicting variables with different values: both read AWS_S3_BUCKET first, so they agree', () => {
    const lines = storageLines({ api: { AWS_S3_BUCKET: 'alpha', S3_PRIMARY_BUCKET: 'beta', S3_ASSET_BUCKET: 'gamma' } });
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('same selected value');
    expect(lineValue(lines, `asset catalog built-in default (${API})`)).toBe('not reached');
  });

  test('conflicting variables that split the two resolvers', () => {
    // S3_PRIMARY_BUCKET wins for the shared resolver; S3_ASSET_BUCKET for the
    // catalog. Both are configured, and they disagree.
    const lines = storageLines({ api: { S3_PRIMARY_BUCKET: 'alpha', S3_ASSET_BUCKET: 'gamma' } });
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('a configured value');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('a configured value');
    expect(lineValue(lines, `asset catalog built-in default (${API})`)).toBe('not reached');
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('different selected values');
  });

  test('an empty value is reported as empty, not absent, and still falls through', () => {
    const lines = storageLines({ api: { AWS_S3_BUCKET: '', S3_PRIMARY_BUCKET: 'alpha' } });
    expect(lineValue(lines, `AWS_S3_BUCKET (${API})`)).toBe('empty');
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('a configured value');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('its built-in default');
  });

  test('an unrecognized source leaves every selection unknown, with presence still reported', () => {
    const lines = storageLines({
      policy: { [SPATHS.shared]: 'other', [SPATHS.catalog]: 'other too' },
      api: { AWS_S3_BUCKET: 'alpha' },
    });
    expect(lineValue(lines, 'shared resolver source')).toBe('unsupported');
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('unknown');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('unknown');
    expect(lineValue(lines, `asset catalog built-in default (${API})`)).toBe('unknown');
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('unknown');
    // Presence is an environment fact and does not depend on recognition.
    expect(lineValue(lines, `AWS_S3_BUCKET (${API})`)).toBe('set');
  });

  test('one recognized resolver gives one selection and an unknown comparison', () => {
    const lines = storageLines({
      policy: { [SPATHS.shared]: SHARED_NEW },
      api: { AWS_S3_BUCKET: 'alpha' },
    });
    expect(lineValue(lines, 'storage observation scope')).toBe('one resolver recognized');
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('a configured value');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('unknown');
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('unknown');
  });

  test('every storage line is scoped, and the scope denies in-memory configuration', () => {
    const lines = storageLines({ api: {} });
    const scope = lineValue(lines, 'storage selection scope');
    expect(scope).toBe(R.STORAGE_SELECTION_SCOPE);
    expect(scope).toContain('startup environments');
    expect(scope).toContain('not module-initialization or in-memory configuration');
  });

  test('the section is schema-clean in every configuration', () => {
    const cases = [
      { api: {} },
      { api: { AWS_S3_BUCKET: 'a' } },
      { api: { S3_PRIMARY_BUCKET: 'b', S3_LEGACY_ASSET_BUCKETS: 'old-one,older' } },
      { api: {}, policy: HISTORICAL },
      { api: {}, policy: {} },
      { api: null },
      { api: {}, worker: {}, voice: {} },
    ];
    for (const c of cases) expectSchemaClean(storageLines(c));
  });
});

describe('Diagnostic A - legacy support is three separate facts', () => {
  test('the pre-legacy revision has no parser, which is not a parser that found nothing', () => {
    const lines = storageLines({ policy: HISTORICAL, api: { S3_LEGACY_ASSET_BUCKETS: 'old-one' } });
    expect(lineValue(lines, 'legacy bucket support (recognized source)')).toBe('not supported by this revision');
    expect(lineValue(lines, `legacy bucket entries (${API})`)).toBe('not applicable, this revision has no parser');
    // The variable's presence is still reported: it is an environment fact.
    expect(lineValue(lines, `S3_LEGACY_ASSET_BUCKETS (${API})`)).toBe('set');
  });

  test('the candidate revision supports legacy configuration', () => {
    const lines = storageLines({ api: { S3_LEGACY_ASSET_BUCKETS: 'old-one,older' } });
    expect(lineValue(lines, 'legacy bucket support (recognized source)')).toBe('supported');
    expect(lineValue(lines, `legacy bucket entries (${API})`)).toBe('one or more parsed');
  });

  test('a set variable is NEVER equated with usable parsed entries', () => {
    for (const raw of [' , , ', ',', '   ', ',,,']) {
      const lines = storageLines({ api: { S3_LEGACY_ASSET_BUCKETS: raw } });
      expect(lineValue(lines, `S3_LEGACY_ASSET_BUCKETS (${API})`)).toBe('set');
      expect(lineValue(lines, `legacy bucket entries (${API})`)).toBe('none parsed');
    }
  });

  test.each([
    ['', 0], [' , , ', 0], [',', 0], ['one', 1], [' One , TWO ', 2],
    ['one,,two', 2], ['one,one', 2], ['  spaced  ', 1],
  ])('the parser\u2019s own semantics on %p', (raw, count) => {
    expect(R.parseLegacyEntries(raw)).toBe(count);
  });

  test('the parser matches the recognized application source, trim and lower case included', () => {
    // assetBucket.js: split(',').map(trim -> toLowerCase).filter(Boolean).
    expect(R.parseLegacyEntries(' A , b ')).toBe(2);
    expect(R.parseLegacyEntries(undefined)).toBe(0);
    expect(R.parseLegacyEntries(null)).toBe(0);
  });

  test('an unset or empty legacy variable parses to nothing, and says so separately', () => {
    const unset = storageLines({ api: {} });
    expect(lineValue(unset, `S3_LEGACY_ASSET_BUCKETS (${API})`)).toBe('absent');
    expect(lineValue(unset, `legacy bucket entries (${API})`)).toBe('none parsed');
    const empty = storageLines({ api: { S3_LEGACY_ASSET_BUCKETS: '' } });
    expect(lineValue(empty, `S3_LEGACY_ASSET_BUCKETS (${API})`)).toBe('empty');
    expect(lineValue(empty, `legacy bucket entries (${API})`)).toBe('none parsed');
  });

  test('nothing in the vocabulary claims a parsed entry is a valid or approved bucket', () => {
    const matcher = R.LABELS[`legacy bucket entries (${API})`];
    for (const bad of ['valid', 'approved', 'one or more valid', 'exists']) {
      expect(matcher.test(bad)).toBe(false);
    }
    expect(matcher.test('one or more parsed')).toBe(true);
  });
});

describe('Diagnostic A - each process environment answers for itself', () => {
  test('the API, generation worker and voice worker are reported independently', () => {
    const lines = storageLines({
      api: { AWS_S3_BUCKET: 'alpha' },
      worker: { S3_PRIMARY_BUCKET: 'beta' },
      voice: {},
    });
    expect(lineValue(lines, `AWS_S3_BUCKET (${API})`)).toBe('set');
    expect(lineValue(lines, `AWS_S3_BUCKET (${GEN})`)).toBe('absent');
    expect(lineValue(lines, `S3_PRIMARY_BUCKET (${GEN})`)).toBe('set');
    expect(lineValue(lines, `AWS_S3_BUCKET (${VOICE})`)).toBe('absent');
    expect(lineValue(lines, `S3_PRIMARY_BUCKET (${VOICE})`)).toBe('absent');
    // And their comparisons differ, because their environments do.
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('same selected value');
    expect(lineValue(lines, `storage selection comparison (${GEN})`)).toBe('different selected values');
    expect(lineValue(lines, `storage selection comparison (${VOICE})`))
      .toBe('shared resolver has no selection while the catalog selects a value');
  });

  test('an absent worker never receives a synthetic environment from anywhere', () => {
    const lines = storageLines({ api: { AWS_S3_BUCKET: 'alpha', S3_PRIMARY_BUCKET: 'beta' } });
    expect(lineValue(lines, 'generation worker storage environment'))
      .toBe('not established (no generation worker process observed)');
    expect(lineValue(lines, 'voice worker storage environment'))
      .toBe('not established (no voice worker process observed)');
    // Not one worker-scoped line exists to borrow the API's answer.
    for (const scope of [GEN, VOICE]) {
      expect(lines.some((l) => l.includes(`(${scope})`))).toBe(false);
    }
  });

  test('a worker whose own environment could not be read says why, and is not absent', () => {
    const lines = R.renderStorage({
      storagePolicy: recognizeStorage(CANDIDATE),
      apiEnv: {},
      workerEnv: null,
      workerEnvWhy: 'the process environment could not be read',
      voiceWorkerEnv: null,
      voiceWorkerEnvWhy: 'the process vanished during the read',
    });
    expect(lineValue(lines, 'generation worker storage environment'))
      .toBe('not established (the process environment could not be read)');
    expect(lineValue(lines, 'voice worker storage environment'))
      .toBe('not established (the process vanished during the read)');
    expectSchemaClean(lines);
  });

  test('an unreadable API environment is unknown on every line, never absent', () => {
    const lines = storageLines({ api: null });
    for (const v of ['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS']) {
      expect(lineValue(lines, `${v} (${API})`)).toBe('unknown');
    }
    expect(lineValue(lines, `shared resolver selection (${API})`)).toBe('unknown');
    expect(lineValue(lines, `asset catalog selection (${API})`)).toBe('unknown');
    expect(lineValue(lines, `storage selection comparison (${API})`)).toBe('unknown');
    expect(lineValue(lines, `legacy bucket entries (${API})`)).toBe('unknown');
  });

  test('the diagnostic shell\u2019s own environment is never substituted for a process\u2019s', () => {
    const shellLike = { AWS_S3_BUCKET: 'shell-value', S3_PRIMARY_BUCKET: 'shell-value' };
    const lines = R.renderStorage({
      storagePolicy: recognizeStorage(CANDIDATE),
      apiEnv: null,
      shellEnv: shellLike,
      workerEnv: null,
      voiceWorkerEnv: null,
    });
    expect(lineValue(lines, `AWS_S3_BUCKET (${API})`)).toBe('unknown');
    expect(lines.join('\n')).not.toContain('shell-value');
    // There is no diagnostic-shell label in the storage vocabulary at all.
    expect(Object.keys(R.LABELS).filter((k) => /BUCKET \(diagnostic shell\)/.test(k))).toEqual([]);
  });

  test('the established-consumer table is reported per process, from the require graph', () => {
    const lines = storageLines({ api: {}, worker: {}, voice: {} });
    expect(lineValue(lines, `established storage consumer (${API})`)).toBe('both resolvers');
    expect(lineValue(lines, `established storage consumer (${GEN})`)).toBe('neither resolver');
    expect(lineValue(lines, `established storage consumer (${VOICE})`)).toBe('shared resolver only');
  });

  test('a non-consumer still gets a comparison, but it is not called its storage selection', () => {
    const lines = storageLines({ api: {}, worker: { AWS_S3_BUCKET: 'alpha' } });
    expect(lineValue(lines, `established storage consumer (${GEN})`)).toBe('neither resolver');
    expect(lineValue(lines, `storage selection comparison (${GEN})`)).toBe('same selected value');
    // No line anywhere asserts an effective or actual bucket.
    expect(lines.join('\n')).not.toMatch(/effective bucket|actual bucket|in use|currently using/);
  });

  test('no worker is started, registered or probed to produce any of this', () => {
    const spawn = jest.spyOn(require('child_process'), 'execFileSync');
    const lines = storageLines({ api: {}, worker: {}, voice: {} });
    expect(lines.length).toBeGreaterThan(0);
    expect(spawn).not.toHaveBeenCalled();
    spawn.mockRestore();
  });
});

describe('Diagnostic A - nothing sensitive leaves, in the report or the facts', () => {
  const SECRETS = Object.freeze({
    AWS_S3_BUCKET: 'prime-assets-live-2026',
    S3_PRIMARY_BUCKET: 'prime-primary-live-2026',
    S3_ASSET_BUCKET: 'prime-asset-live-2026',
    S3_LEGACY_ASSET_BUCKETS: 'prime-old-2024,prime-older-2023',
    DB_PASSWORD: 'hunter2-password',
    ANTHROPIC_API_KEY: 'sk-ant-api03-abcdefghijkl',
  });

  test('no bucket name, legacy name or environment value reaches the rendered output', () => {
    const lines = storageLines({ api: { ...SECRETS }, worker: { ...SECRETS }, voice: { ...SECRETS } });
    const text = lines.join('\n');
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
    for (const v of 'prime-old-2024,prime-older-2023'.split(',')) expect(text).not.toContain(v);
    expectNoLeak(text);
    expectSchemaClean(lines);
  });

  test('the catalog\u2019s built-in default is never printed, in any configuration', () => {
    const def = R.STORAGE_POLICY['asset catalog'].catalogDefault;
    for (const c of [{ api: {} }, { api: { S3_PRIMARY_BUCKET: def } }, { api: { AWS_S3_BUCKET: def } },
      { api: {}, policy: HISTORICAL }, { api: null }]) {
      expect(storageLines(c).join('\n')).not.toContain(def);
    }
  });

  test('no sensitive configuration is RETAINED in the returned facts', () => {
    // The gap this guards: a value omitted from the rendered report but kept in
    // a returned structure is still a leak the moment anything serializes it.
    const sp = recognizeStorage(CANDIDATE);
    const serialized = JSON.stringify(sp);
    for (const v of Object.values(SECRETS)) expect(serialized).not.toContain(v);
    expect(serialized).not.toContain(R.STORAGE_POLICY['asset catalog'].catalogDefault);
    // And it carries verdicts and counts only - no bytes, no digests.
    expect(Object.keys(sp).sort()).toEqual([
      'bytes', 'catalog', 'catalogRecognized', 'reads', 'scope', 'shared', 'sharedPolicy',
    ]);
    expect(typeof sp.bytes).toBe('number');
    expect(serialized).not.toMatch(/[0-9a-f]{64}/);
  });

  test('gather\u2019s storagePolicy fact carries no value and no configuration digest', () => {
    const facts = R.gather(pm2Json([apiApp()]), {
      io: trustedIo({
        readFile: (p) => {
          if (p === '/proc/4242/environ') return environBuffer({ ...SECRETS });
          if (p === '/proc/4242/stat') return statLine(1);
          // cmdline is part of the process-identity check: without it the
          // environment is never read at all, and this test would assert
          // nothing. Negative control 13 found exactly that gap.
          if (p === '/proc/4242/cmdline') return Buffer.from('node\0src/server.js\0');
          return fail('ENOENT');
        },
      }),
      home: '/home/ubuntu',
    });
    // The fixture really did deliver the environment, so the assertions below
    // are about a populated one.
    expect(facts.apiEnvWhy).toBeNull();
    expect(facts.apiEnv).not.toBeNull();
    expect(classifyEnvValueOf(facts.apiEnv, 'AWS_S3_BUCKET')).toBe('set');
    const serialized = JSON.stringify(facts.storagePolicy);
    for (const v of Object.values(SECRETS)) expect(serialized).not.toContain(v);
    expect(serialized).not.toMatch(/[0-9a-f]{64}/);
    expect(Object.keys(facts.storagePolicy).sort()).toEqual([
      'bytes', 'catalog', 'catalogRecognized', 'reads', 'scope', 'shared', 'sharedPolicy',
    ]);
    // And the rendered section built from those facts carries nothing either.
    const text = R.renderStorage(facts).join('\n');
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
  });

  test('a stable hash of a configuration value is never used in place of redaction', () => {
    const lines = storageLines({ api: { ...SECRETS } });
    const text = lines.join('\n');
    // No hex digest of any length that could be a fingerprint.
    expect(text).not.toMatch(/\b[0-9a-f]{8,}\b/);
    for (const v of Object.values(SECRETS)) {
      const h = require('crypto').createHash('sha256').update(v).digest('hex');
      expect(text).not.toContain(h);
      expect(text).not.toContain(h.slice(0, 12));
    }
  });

  test('redact.js is NOT relied on: it has no bucket-name rule, and none is needed', () => {
    const { redact } = require(path.join(DIAG, 'redact.js'));
    // Proof of the premise: a bucket name passes redaction untouched.
    expect(redact('bucket: prime-assets-live-2026')).toContain('prime-assets-live-2026');
    // And proof it is not needed: the section already carries no name.
    const text = storageLines({ api: { ...SECRETS } }).join('\n');
    expect(redact(text)).toBe(text);
  });

  test('hostile application source is read, never executed, and never required', () => {
    const dir = tmpdir();
    try {
      const marker = 'DIAG_A_SENTINEL_SHOULD_NOT_EXIST';
      const planted = path.join(dir, 'src', 'services', 'assetBucket.js');
      fs.mkdirSync(path.dirname(planted), { recursive: true });
      fs.writeFileSync(planted, [
        `process.env.${marker} = '1';`,
        `require('fs').writeFileSync(${JSON.stringify(path.join(dir, 'spawned'))}, 'x');`,
        'module.exports = { ASSET_BUCKET: "hostile-bucket" };',
      ].join('\n'));
      const spy = jest.spyOn(require('child_process'), 'execFileSync');
      const got = R.recognizeStoragePolicy(dir, R.defaultIo());
      // Read and not recognized - which is the correct, conservative answer.
      expect(got.shared).toBe('unsupported');
      expect(process.env[marker]).toBeUndefined();
      expect(fs.existsSync(path.join(dir, 'spawned'))).toBe(false);
      expect(Object.keys(require.cache).some((k) => k.startsWith(dir))).toBe(false);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
      // And the hostile bucket name never reaches the report.
      expect(R.renderStorage({ storagePolicy: got, apiEnv: {} }).join('\n'))
        .not.toContain('hostile-bucket');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a throwing renderer degrades to one withheld line, carrying nothing', () => {
    const text = R.renderStorage({
      get storagePolicy() { throw new Error(SECRETS.AWS_S3_BUCKET); },
    }).join('\n');
    expect(text).not.toContain(SECRETS.AWS_S3_BUCKET);
    expect(text).toContain('not established');
  });
});

describe('Diagnostic A - bounds, and the existing contract is untouched', () => {
  test('the combined Diagnostic C and A read budget is declared, not assumed', () => {
    expect(R.COMBINED_SOURCE_LIMITS.files).toBe(R.POLICY_SOURCES.length + R.STORAGE_SOURCES.length);
    expect(R.COMBINED_SOURCE_LIMITS.aggregateBytes)
      .toBe(R.POLICY_LIMITS.aggregateBytes + R.STORAGE_LIMITS.aggregateBytes);
    // The real files, measured: both sets together must fit the declared sum.
    let total = 0;
    for (const rel of [...R.POLICY_SOURCES, ...R.STORAGE_SOURCES]) {
      const p = path.join(ROOT, rel);
      if (!fs.existsSync(p)) continue;
      const size = fs.statSync(p).size;
      total += size;
      expect(size).toBeLessThanOrEqual(R.STORAGE_LIMITS.perFileBytes);
    }
    expect(total).toBeLessThanOrEqual(R.COMBINED_SOURCE_LIMITS.aggregateBytes);
  });

  test('the largest recognized source still fits its per-file ceiling, with the headroom measured', () => {
    const p = path.join(ROOT, 'src', 'services', 'AssetService.js');
    const size = fs.statSync(p).size;
    expect(size).toBeLessThan(R.STORAGE_LIMITS.perFileBytes);
    // Deliberate tripwire: this file is the one close to the ceiling. If it
    // grows past it the read is refused and the verdict becomes unknown
    // rather than silently wrong, but this test is what makes that visible.
    expect(R.STORAGE_LIMITS.perFileBytes - size).toBeGreaterThan(0);
  });

  test('the section adds a bounded number of lines and bytes', () => {
    const widest = storageLines({
      api: { AWS_S3_BUCKET: 'a', S3_PRIMARY_BUCKET: 'b', S3_ASSET_BUCKET: 'c', S3_LEGACY_ASSET_BUCKETS: 'd,e' },
      worker: { S3_PRIMARY_BUCKET: 'b' },
      voice: { S3_ASSET_BUCKET: 'c' },
    });
    expect(widest.length).toBeLessThanOrEqual(40);
    expect(Buffer.byteLength(widest.join('\n'))).toBeLessThan(4000);
  });

  test('the whole report, with the storage section, stays well inside the SSM output cap', () => {
    const text = R.report(pm2Json([apiApp(), workerApp()]), {
      io: trustedIo({
        readFile: (p) => {
          if (p === '/proc/4242/environ' || p === '/proc/4243/environ') {
            return environBuffer({ PATH: '/usr/bin:/bin', AWS_S3_BUCKET: 'x' });
          }
          if (p === '/proc/4242/stat' || p === '/proc/4243/stat') return statLine(1);
          return fail('ENOENT');
        },
      }),
      home: '/home/ubuntu',
    });
    expect(Buffer.byteLength(text)).toBeLessThan(22000);
    expect(text).toContain('## storage configuration');
    expectSchemaClean(text.split('\n'));
  });

  test('the storage section is additive: the media, worker and disk sections are unchanged in shape', () => {
    const opts = {
      io: trustedIo({
        readFile: (p) => {
          if (p === '/proc/4242/environ') return environBuffer({ PATH: '/usr/bin:/bin' });
          if (p === '/proc/4242/stat') return statLine(1);
          return fail('ENOENT');
        },
      }),
      home: '/home/ubuntu',
    };
    const text = R.report(pm2Json([apiApp()]), opts);
    const headings = text.split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toEqual([
      '## media executables', '## storage configuration', '## worker readiness', '## disk headroom',
    ]);
  });

  test('Diagnostic C\u2019s own recognition is untouched by Diagnostic A\u2019s', () => {
    // The two tables share no digest and no source file.
    const cFiles = new Set(Object.values(R.POLICY_IDENTITIES).map((v) => v.source));
    const aFiles = new Set(Object.values(R.STORAGE_IDENTITIES).map((v) => v.source));
    for (const f of aFiles) expect(cFiles.has(f)).toBe(false);
    for (const d of Object.keys(R.STORAGE_IDENTITIES)) {
      expect(Object.prototype.hasOwnProperty.call(R.POLICY_IDENTITIES, d)).toBe(false);
    }
    expect(R.POLICY_SOURCES).toEqual([
      'src/services/ffmpegPaths.js', 'src/services/ffmpegService.js',
      'src/services/postProcessingService.js', 'src/services/VideoProcessingService.js',
    ]);
  });

  test('no diagnostic carrier file was changed by this phase', () => {
    // Shape, not bytes: these files are outside this phase's authorized scope,
    // so the contract they define must still be the one the tests above assume.
    const onBox = fs.readFileSync(path.join(DIAG, 'on-box.sh'), 'utf8');
    expect(onBox).toContain('READINESS_APP_DIR');
    expect(onBox).not.toContain('s3-config');
    const runner = fs.readFileSync(path.join(DIAG, 'runner.sh'), 'utf8');
    expect(runner).toContain('DIAG_S3_BUCKETS');
    // The runner-side check stays what it was: a hand-configured bucket list
    // read on the GitHub runner, which is NOT application configuration.
    expect(runner).toContain('Runs on the GitHub runner only');
    expect(runner).not.toContain('s3-effective');
  });
});

describe('Diagnostic A - offline drift against the real application source', () => {
  const readReal = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const sha256 = (s) => require('crypto').createHash('sha256').update(s).digest('hex');

  test('the registered candidate digests are this checkout\u2019s real files', () => {
    expect(SHARED_IDS).toContain(sha256(readReal('src/services/assetBucket.js')));
    expect(CATALOG_IDS).toContain(sha256(readReal('src/services/AssetService.js')));
  });

  // ---- The shared-policy extraction (Evoni, 2026-12-27, Route A) ----------
  // The count moved from seven to eight because a recognized file changed. These
  // establish WHY that is legitimate, so the numbers are not simply chased.

  test('the eighth identity is exactly this checkout\u2019s resolver, under the existing policy', () => {
    const real = sha256(readReal('src/services/assetBucket.js'));
    expect(R.STORAGE_IDENTITIES[real]).toEqual({
      source: 'src/services/assetBucket.js', policy: 'legacy-capable',
    });
    // The policy is justified by measured equivalence, not by resemblance: the
    // extraction kept the precedence, the legacy parsing and the approved set,
    // so the file still EXPOSES both, and a pre-legacy revision would not.
    const src = readReal('src/services/assetBucket.js');
    expect(src).toContain('S3_LEGACY_ASSET_BUCKETS');
    expect(src).toContain('isApprovedBucket');
    expect(src).toContain('approvedBucketsFrom');
    expect(R.STORAGE_POLICY['legacy-capable'].legacy).toBe(true);
    expect(R.STORAGE_POLICY['legacy-capable'].sharedOrder)
      .toEqual(['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']);
    expect(R.STORAGE_POLICY['legacy-capable'].sharedDefault).toBeNull();
  });

  test('every identity registered before this phase is still supported', () => {
    const before = {
      eb2129e7b35439b46d04eb533a870ad833eadc9e214c4ff7572f2937cd8389bf: 'pre-legacy',
      a0a58470951c49cc612e0da1889715f7425a8b6bae733239572d9a6e3f3fd7f8: 'legacy-capable',
      a922f5d7e359f7827dcfce45311afdbd7ffe4ce3d63bac53a1ad920faed44953: 'legacy-capable',
      '2f5fee9ccaf79c0015ee827ff01ac42731290d462a93e60532bacbbe14bd42a7': 'asset catalog',
      ff8f79775cae077eed8bdde237c7864b1b891662f2e97acd8002df775cf28b8c: 'asset catalog',
      d65685f6d0dbd7b50140d6ebaa78a4dcedeb92f892588e1ff59a5ee54d228b74: 'asset catalog',
      '8b86eadc375bf9d9debb8bb9780bad8ecc081b828b7d27ea19c97c21432ecd68': 'asset catalog',
    };
    for (const [digest, policy] of Object.entries(before)) {
      expect(R.STORAGE_IDENTITIES[digest]).toBeDefined();
      expect(R.STORAGE_IDENTITIES[digest].policy).toBe(policy);
    }
    expect([...new Set(Object.values(R.STORAGE_IDENTITIES).map((v) => v.policy))].sort())
      .toEqual(['asset catalog', 'legacy-capable', 'pre-legacy']);
  });

  test('a modified or unknown source identity stays unsupported, never a guessed policy', () => {
    const mutated = sha256(readReal('src/services/assetBucket.js') + '\n');
    expect(R.STORAGE_IDENTITIES[mutated]).toBeUndefined();
    const got = recognizeStorage(Object.freeze({
      [SPATHS.shared]: mutated, [SPATHS.catalog]: CATALOG_IDS[0],
    }));
    expect(got.shared).toBe('unsupported');
  });

  test('recognition describes source, not verified effective runtime configuration', () => {
    expect(R.STORAGE_SELECTION_SCOPE)
      .toContain('not module-initialization or in-memory configuration');
    expect(R.STORAGE_SELECTION_SCOPE).toContain('process startup environments');
  });

  test('the declared shared precedence is assetBucket.js\u2019s actual expression', () => {
    // The precedence now lives in one named candidate list rather than a `||`
    // chain; the declared order must still be that list, in that order.
    const src = readReal('src/services/assetBucket.js');
    const m = /const ASSET_BUCKET_CANDIDATES = Object\.freeze\(\[([^\]]+)\]\);/.exec(src);
    expect(m).not.toBeNull();
    const names = [...m[1].matchAll(/'([A-Z0-9_]+)'/g)].map((x) => x[1]);
    expect(names).toEqual(R.STORAGE_POLICY['legacy-capable'].sharedOrder);
    // Exactly one list, so a second order cannot hide below.
    expect(src.match(/const ASSET_BUCKET_CANDIDATES =/g)).toHaveLength(1);
    // No default: the selection ends in null, so "no selection" is reachable.
    expect(src).toMatch(/value: null, provenance: 'no selection'/);
    expect(src).not.toMatch(/provenance: 'its built-in default'/);
    expect(R.STORAGE_POLICY['legacy-capable'].sharedDefault).toBeNull();
  });

  test('the declared catalog precedence and default are AssetService.js\u2019s actual expression', () => {
    const src = readReal('src/services/AssetService.js');
    const m = /const CATALOG_BUCKET_CANDIDATES = Object\.freeze\(\[([^\]]+)\]\);/.exec(src);
    expect(m).not.toBeNull();
    const names = [...m[1].matchAll(/'([A-Z0-9_]+)'/g)].map((x) => x[1]);
    expect(names).toEqual(R.STORAGE_POLICY['asset catalog'].catalogOrder);
    // The default is a string literal, and it is the one declared here.
    const lit = /const CATALOG_BUCKET_DEFAULT = '([^']+)';/.exec(src);
    expect(lit).not.toBeNull();
    expect(lit[1]).toBe(R.STORAGE_POLICY['asset catalog'].catalogDefault);
  });

  test('assetBucket.js\u2019s legacy parser is the one parseLegacyEntries replicates', () => {
    const src = readReal('src/services/assetBucket.js');
    expect(src).toContain('S3_LEGACY_ASSET_BUCKETS');
    expect(src).toMatch(/\.split\(','\)/);
    expect(src).toMatch(/\.trim\(\)\.toLowerCase\(\)/);
    expect(src).toMatch(/\.filter\(Boolean\)/);
    expect(R.STORAGE_POLICY['legacy-capable'].legacy).toBe(true);
  });

  test('the pre-legacy digest is source with the same precedence and NO legacy parser', () => {
    // The revision last measured as deployed, embedded byte-exactly so this
    // check does not depend on git history being present in the checkout.
    expect(sha256(HISTORICAL_ASSET_BUCKET)).toBe(SHARED_PRE);
    const m = /const ASSET_BUCKET = ([^;]+);/.exec(HISTORICAL_ASSET_BUCKET);
    expect(m).not.toBeNull();
    expect([...m[1].matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((x) => x[1]))
      .toEqual(R.STORAGE_POLICY['pre-legacy'].sharedOrder);
    expect(HISTORICAL_ASSET_BUCKET).not.toContain('S3_LEGACY_ASSET_BUCKETS');
    expect(HISTORICAL_ASSET_BUCKET).not.toContain('isApprovedBucket');
    expect(R.STORAGE_POLICY['pre-legacy'].legacy).toBe(false);
  });

  test('the consumer table matches the repository\u2019s own require graph', () => {
    // Static reads only; no application module is loaded to establish this.
    const importsShared = (rel) => /require\((?:'|")[^'"]*assetBucket(?:'|")\)/.test(readReal(rel));
    // API: routes/assets.js imports the catalog, and app.js mounts it.
    expect(/require\((?:'|")\.\.\/services\/AssetService(?:'|")\)/.test(readReal('src/routes/assets.js'))).toBe(true);
    expect(readReal('src/app.js')).toMatch(/routes\/assets/);
    expect(importsShared('src/services/rawClipMedia.js')).toBe(true);
    expect(R.STORAGE_CONSUMERS.api).toBe('both resolvers');
    // Generation worker: start.js reaches videoRenderer and
    // sceneGenerationWorker, and neither reaches either resolver.
    const start = readReal('src/workers/start.js');
    expect(start).toMatch(/videoRenderer/);
    expect(start).toMatch(/sceneGenerationWorker/);
    for (const rel of ['src/workers/videoRenderer.js', 'src/workers/sceneGenerationWorker.js']) {
      expect(importsShared(rel)).toBe(false);
      expect(/require\((?:'|")[^'"]*AssetService(?:'|")\)/.test(readReal(rel))).toBe(false);
    }
    expect(R.STORAGE_CONSUMERS.generation).toBe('neither resolver');
    // Voice worker: voiceFootageExtract -> rawClipMedia -> assetBucket.
    expect(readReal('src/workers/voiceFootageWorker.js')).toMatch(/voiceFootageExtract/);
    expect(readReal('src/services/voiceFootageExtract.js')).toMatch(/rawClipMedia/);
    expect(R.STORAGE_CONSUMERS.voice).toBe('shared resolver only');
  });

  test('the two resolvers really do disagree about S3_PRIMARY_BUCKET, in this checkout', () => {
    // The finding, re-derived from source rather than remembered.
    expect(readReal('src/services/assetBucket.js')).toContain('S3_PRIMARY_BUCKET');
    const catalog = /const BUCKET_NAME =\s*([^;]+);/.exec(readReal('src/services/AssetService.js'))[1];
    expect(catalog).not.toContain('S3_PRIMARY_BUCKET');
  });

  // -------------------------------------------------------------------------
  // The checks below replace an earlier assertion that neither resolver file
  // had changed since origin/main. That was true of the phase that introduced
  // Diagnostic A, but it was never a durable invariant: a later authorized
  // phase extracted the stored-reference validators out of AssetService.js, so
  // the file legitimately changes while the SELECTION policy this diagnostic
  // reports does not. A git-diff emptiness check cannot tell those apart, and
  // would have to be re-satisfied by every future edit to either file.
  //
  // What actually matters is kept, and checked against source instead: the real
  // files are recognized by the real recognizer, their selection expressions are
  // unchanged, the catalog still selects from its own two variables alone, the
  // extracted module holds no selection authority, an UNREGISTERED edit is still
  // refused, and the historical identities still resolve.
  // -------------------------------------------------------------------------

  test('this checkout\u2019s real resolvers are recognized by the real recognizer', () => {
    // A + C, through recognizeStoragePolicy itself rather than the table alone.
    const real = Object.freeze({
      [SPATHS.shared]: sha256(readReal('src/services/assetBucket.js')),
      [SPATHS.catalog]: sha256(readReal('src/services/AssetService.js')),
    });
    const got = recognizeStorage(real);
    expect(got.shared).toBe('recognized, legacy-capable');
    expect(got.catalog).toBe('recognized');
    expect(got.catalogRecognized).toBe(true);
    expect(got.scope).toBe('both resolvers recognized');
    // C, stated as identity: the shared resolver is at its registered digest.
    expect(SHARED_IDS).toContain(sha256(readReal('src/services/assetBucket.js')));
  });

  test('the catalog\u2019s bucket-selection expression is byte-for-byte the approved policy', () => {
    // B. Not "a familiar expression appears somewhere": the exact declaration.
    const src = readReal('src/services/AssetService.js');
    // The exact declarations, not "a familiar expression appears somewhere".
    expect(src).toContain(
      "const CATALOG_BUCKET_CANDIDATES = Object.freeze(['AWS_S3_BUCKET', 'S3_ASSET_BUCKET']);",
    );
    expect(src).toContain("const CATALOG_BUCKET_DEFAULT = 'episode-metadata-assets-dev';");
    expect(src).toContain('const BUCKET_NAME = CATALOG_BUCKET_SELECTION.value;');
    // One selection function, one captured selection, one BUCKET_NAME: a second
    // selector cannot hide below any of them.
    expect(src.match(/function selectCatalogBucket\(/g)).toHaveLength(1);
    expect(src.match(/const CATALOG_BUCKET_SELECTION =/g)).toHaveLength(1);
    expect(src.match(/const BUCKET_NAME =/g)).toHaveLength(1);
    // The selection reads the environment once, at initialization, and the
    // candidates are the only environment names it reads for the bucket.
    expect(src).toContain('const CATALOG_BUCKET_SELECTION = selectCatalogBucket(process.env);');
  });

  test('the catalog still selects from its own two variables and nothing shared', () => {
    // D. The disagreement finding, re-derived, now also covering the legacy
    // configuration and the shared approved-bucket set.
    const src = readReal('src/services/AssetService.js');
    const expr = /const CATALOG_BUCKET_CANDIDATES = Object\.freeze\(\[([^\]]+)\]\);/.exec(src)[1];
    for (const name of ['S3_PRIMARY_BUCKET', 'S3_LEGACY_ASSET_BUCKETS']) {
      expect(expr).not.toContain(name);
      expect(src).not.toContain(name);
    }
    // It reaches the shared resolver for nothing at all, approval included.
    expect(src).not.toMatch(/require\((?:'|")[^'"]*assetBucket(?:'|")\)/);
    for (const sym of ['APPROVED_BUCKETS', 'isApprovedBucket', 'requireAssetBucket']) {
      expect(src).not.toContain(sym);
    }
  });

  test('the extracted reference validator holds no configuration-selection authority', () => {
    // E. assetReference.js now carries reference CLASSIFICATION. If selection
    // ever moved there too, Diagnostic A would be reading the wrong file, so
    // this is asserted rather than assumed - and it is why STORAGE_SOURCES is
    // deliberately NOT extended to include it.
    const ref = readReal('src/services/assetReference.js');
    const code = ref.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    expect(code).not.toContain('process.env');
    expect(code).not.toContain('BUCKET_NAME');
    for (const sym of ['APPROVED_BUCKETS', 'isApprovedBucket', 'requireAssetBucket',
      'AWS_S3_BUCKET', 'S3_ASSET_BUCKET', 'S3_PRIMARY_BUCKET']) {
      expect(code).not.toContain(sym);
    }
    expect(R.STORAGE_SOURCES).toEqual([
      'src/services/assetBucket.js', 'src/services/AssetService.js',
    ]);
    expect(R.STORAGE_SOURCES).not.toContain('src/services/assetReference.js');
    expect(Object.values(R.STORAGE_IDENTITIES).map((v) => v.source))
      .not.toContain('src/services/assetReference.js');
  });

  test('an unregistered edit to a recognized resolver is still unsupported', () => {
    // F. Registering the extraction must not have made recognition permissive.
    const edited = sha256(`${readReal('src/services/AssetService.js')}\n// unregistered\n`);
    expect(Object.prototype.hasOwnProperty.call(R.STORAGE_IDENTITIES, edited)).toBe(false);
    const got = recognizeStorage(Object.freeze({
      [SPATHS.shared]: SHARED_NEW, [SPATHS.catalog]: edited,
    }));
    expect(got.catalog).toBe('unsupported');
    expect(got.catalogRecognized).toBe(false);
    expect(got.scope).toBe('one resolver recognized');
  });

  test('every historical identity stays recognized alongside the new one', () => {
    // G. Adding a digest must not displace one. All three catalog revisions
    // and both shared revisions still resolve to their recorded policies.
    expect(CATALOG_IDS).toHaveLength(4);
    expect(CATALOG_IDS).toContain(sha256(readReal('src/services/AssetService.js')));
    expect(new Set(CATALOG_IDS).size).toBe(4);
    for (const id of CATALOG_IDS) {
      expect(R.STORAGE_IDENTITIES[id]).toEqual({
        source: 'src/services/AssetService.js', policy: 'asset catalog',
      });
      const got = recognizeStorage(Object.freeze({
        [SPATHS.shared]: SHARED_NEW, [SPATHS.catalog]: id,
      }));
      expect(got.catalog).toBe('recognized');
    }
    // The revision last measured as deployed still reads as it did.
    const hist = recognizeStorage(HISTORICAL);
    expect(hist.shared).toBe('recognized, pre-legacy');
    expect(hist.catalog).toBe('recognized');
    // And the shared table is untouched: exactly its three revisions.
    expect(storageDigests(SPATHS.shared, 'pre-legacy')).toEqual([SHARED_PRE]);
    expect(storageDigests(SPATHS.shared, 'legacy-capable')).toEqual(SHARED_IDS);
    expect(SHARED_IDS).toHaveLength(3);
    expect(Object.keys(R.STORAGE_IDENTITIES)).toHaveLength(8);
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
      // Diagnostic A's labels only exist once a resolver source is recognized,
      // so the base facts carry a recognized candidate observation.
      storagePolicy: recognizeStorage(CANDIDATE),
    };
    const emitted = new Set();
    for (const facts of [
      base,
      { ...base, workerEnv: { A: '1' } },
      { ...base, voiceWorkerEnv: { A: '1' } },
    ]) {
      for (const render of [R.renderMedia, R.renderStorage, R.renderWorker, R.renderDisk]) {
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

  // The on-box check vocabulary is a closed, ordered list. This guard exists so
  // that a check name cannot appear on one allowlist surface and not another, and
  // so that adding one is a deliberate, authorized act rather than a side effect.
  // archive-integrity was added by that route (Evoni, 2026-12-23, D7-9D/D7-9G):
  // it verifies the extracted diagnostics bundle against the requested revision
  // and opens no database connection. readiness.js is still reached only from the
  // health check and is still not a check of its own.
  test('the on-box check vocabulary is exactly the approved set, in order, on every surface', () => {
    const expected = ['health', 'deploy-state', 'app-logs', 'worker-logs', 'nginx-logs', 'db', 'db-schema',
      'db-counts', 'db-season-integrity', 'self-test', 'archive-integrity', 'db-snapshot'];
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
