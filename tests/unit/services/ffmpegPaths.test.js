/**
 * Shared FFmpeg/FFprobe executable resolution.
 *
 * These tests exercise real behaviour, not calls to mocks:
 *
 *   - the pure resolver is called directly with explicit (env, platform);
 *   - every load-order and process-isolation case runs the real services in a
 *     real child process against the real fluent-ffmpeg, and reads the path
 *     fluent-ffmpeg has actually cached through its own private resolver
 *     (_getFfmpegPath / _getFfprobePath), which is what the spawn path uses.
 *
 * The one mock-shaped test (configureFluentFfmpeg applying to a stub) is there
 * only to pin the pair of setter names; the child-process tests are what prove
 * the configuration actually takes effect.
 *
 * No network, no provider call, no S3, no real media here. One optional
 * synthetic-media test is in ffmpegPaths.media.test.js.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');
const paths = require('../../../src/services/ffmpegPaths');

const {
  resolveFfmpegPath,
  resolveFfprobePath,
  configureFluentFfmpeg,
  WINDOWS_FFMPEG,
  WINDOWS_FFPROBE,
  LINUX_FFMPEG,
  LINUX_FFPROBE,
  BARE_FFMPEG,
  BARE_FFPROBE,
} = paths;

// A child that loads the named repo-relative modules in order, then reports what
// fluent-ffmpeg resolves. Separate process per case, so one case cannot leave
// state behind for the next.
const PROBE = `
const path = require('path');
const REPO = ${JSON.stringify(REPO)};
const order = JSON.parse(process.env.PROBE_ORDER || '[]');
for (const m of order) { require(path.join(REPO, m)); }
const ffmpeg = require(path.join(REPO, 'node_modules', 'fluent-ffmpeg'));
const cmd = ffmpeg();
cmd._getFfmpegPath(function (e1, p1) {
  cmd._getFfprobePath(function (e2, p2) {
    process.stdout.write('RESULT' + JSON.stringify({
      ffmpeg: e1 ? 'ERR' : p1, ffprobe: e2 ? 'ERR' : p2,
    }));
  });
});
`;

function probe(order, extraEnv = {}) {
  const env = { ...process.env, PROBE_ORDER: JSON.stringify(order), ...extraEnv };
  const out = execFileSync(process.execPath, ['-e', PROBE], {
    env,
    cwd: REPO,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const marker = out.lastIndexOf('RESULT');
  if (marker === -1) throw new Error(`probe produced no result: ${out.slice(-400)}`);
  return JSON.parse(out.slice(marker + 'RESULT'.length));
}

const POST = 'src/services/postProcessingService';
const FFSVC = 'src/services/ffmpegService';

// Dependency availability is MEASURED, never taken from an environment flag: a
// CI flag says nothing about what is installed. ffmpeg and ffprobe are measured
// separately, because the presence of one does not establish the presence of
// the other and fluent-ffmpeg resolves them through different code paths
// (_getFfprobePath has a third stage that looks beside the ffmpeg it found).
// Same approach as ffmpegPaths.media.test.js: a real check of the real file.
const isExecutable = (p) => {
  if (typeof p !== 'string' || p === '') return false;
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch (err) {
    return false;   // ENOENT or EACCES; either way it is not usable here
  }
};
const onPath = (name) => (process.env.PATH || '')
  .split(path.delimiter)
  .filter(Boolean)
  .some((dir) => isExecutable(path.join(dir, name)));

const FFMPEG_AT_DEFAULT = isExecutable(resolveFfmpegPath());
const FFPROBE_AT_DEFAULT = isExecutable(resolveFfprobePath());
const FFMPEG_ON_PATH = onPath(BARE_FFMPEG);
const FFPROBE_ON_PATH = onPath(BARE_FFPROBE);
// Two different availabilities, deliberately not conflated: existence at the
// resolved path is what the policy's value points at, while discoverability on
// PATH is what fluent-ffmpeg's own search needs. A file can exist at
// /usr/bin/ffmpeg while PATH does not include /usr/bin, and vice versa.
const testWithFfmpegAtDefault = FFMPEG_AT_DEFAULT ? test : test.skip;
const testWithFfprobeAtDefault = FFPROBE_AT_DEFAULT ? test : test.skip;
const testWithBothOnPath = (FFMPEG_ON_PATH && FFPROBE_ON_PATH) ? test : test.skip;

// A directory that does not exist, used as a child's PATH to reproduce an
// environment with no ffmpeg discoverable. Nothing on the machine is renamed,
// removed or modified, and node itself is launched by absolute path.
const NO_BIN_DIR = path.join(REPO, 'tests', '.ffmpeg-absent-no-such-dir');

describe('ffmpegPaths — pure resolution policy', () => {
  test('Linux with no override keeps postProcessingService\'s existing absolute default', () => {
    expect(resolveFfmpegPath({}, 'linux')).toBe(LINUX_FFMPEG);
    expect(resolveFfprobePath({}, 'linux')).toBe(LINUX_FFPROBE);
    expect(LINUX_FFMPEG).toBe('/usr/bin/ffmpeg');
    expect(LINUX_FFPROBE).toBe('/usr/bin/ffprobe');
  });

  test('a platform outside the established contract falls back to PATH, not to /usr/bin', () => {
    // The repository's backend platforms are Linux and Windows (package.json
    // declares no `os`; the only other process.platform branches in src/ are
    // win32 ones). /usr/bin/ffmpeg does not exist on macOS, so claiming it
    // there would be a claim this repository has never established.
    for (const platform of ['darwin', 'freebsd', 'aix', 'sunos', 'openbsd']) {
      expect(resolveFfmpegPath({}, platform)).toBe(BARE_FFMPEG);
      expect(resolveFfprobePath({}, platform)).toBe(BARE_FFPROBE);
      expect(resolveFfmpegPath({}, platform)).not.toMatch(/^\//);
    }
  });

  test('no Windows executable path is ever produced on a non-Windows platform', () => {
    for (const platform of ['linux', 'darwin', 'freebsd', 'aix']) {
      for (const env of [{}, { FFMPEG_PATH: '', FFPROBE_PATH: '' }]) {
        expect(resolveFfmpegPath(env, platform)).not.toMatch(/\\|\.exe$/);
        expect(resolveFfprobePath(env, platform)).not.toMatch(/\\|\.exe$/);
      }
    }
  });

  test('Windows with no override keeps the existing Windows defaults', () => {
    expect(resolveFfmpegPath({}, 'win32')).toBe(WINDOWS_FFMPEG);
    expect(resolveFfprobePath({}, 'win32')).toBe(WINDOWS_FFPROBE);
  });

  test('an explicit FFMPEG_PATH override is used verbatim, on both platforms', () => {
    expect(resolveFfmpegPath({ FFMPEG_PATH: '/opt/ff/ffmpeg' }, 'linux')).toBe('/opt/ff/ffmpeg');
    expect(resolveFfmpegPath({ FFMPEG_PATH: 'D:\\tools\\ffmpeg.exe' }, 'win32')).toBe('D:\\tools\\ffmpeg.exe');
  });

  test('an explicit FFPROBE_PATH override is used verbatim and is independent of FFMPEG_PATH', () => {
    const env = { FFPROBE_PATH: '/opt/ff/ffprobe' };
    expect(resolveFfprobePath(env, 'linux')).toBe('/opt/ff/ffprobe');
    expect(resolveFfmpegPath(env, 'linux')).toBe(LINUX_FFMPEG);
  });

  test('both overrides configured are both honoured', () => {
    const env = { FFMPEG_PATH: '/a/ffmpeg', FFPROBE_PATH: '/b/ffprobe' };
    expect(resolveFfmpegPath(env, 'linux')).toBe('/a/ffmpeg');
    expect(resolveFfprobePath(env, 'linux')).toBe('/b/ffprobe');
  });

  test('an empty override means unset, matching every existing call site', () => {
    expect(resolveFfmpegPath({ FFMPEG_PATH: '' }, 'linux')).toBe(LINUX_FFMPEG);
    expect(resolveFfprobePath({ FFPROBE_PATH: '' }, 'linux')).toBe(LINUX_FFPROBE);
    expect(resolveFfmpegPath({ FFMPEG_PATH: '' }, 'win32')).toBe(WINDOWS_FFMPEG);
  });

  test('a non-string override is ignored rather than passed to spawn', () => {
    for (const bad of [undefined, null, 0, 1, {}, [], true]) {
      expect(resolveFfmpegPath({ FFMPEG_PATH: bad }, 'linux')).toBe(LINUX_FFMPEG);
      expect(resolveFfprobePath({ FFPROBE_PATH: bad }, 'linux')).toBe(LINUX_FFPROBE);
    }
  });

  test('a missing env object does not throw', () => {
    expect(resolveFfmpegPath(undefined, 'linux')).toBe(LINUX_FFMPEG);
    expect(resolveFfmpegPath(null, 'linux')).toBe(LINUX_FFMPEG);
  });

  test('an explicitly configured executable is never swapped for a fallback', () => {
    const nonsense = '/definitely/not/here/ffmpeg';
    expect(resolveFfmpegPath({ FFMPEG_PATH: nonsense }, 'linux')).toBe(nonsense);
    expect(resolveFfprobePath({ FFPROBE_PATH: nonsense }, 'linux')).toBe(nonsense);
  });

  test('resolution is pure: the same inputs give the same answer, with no I/O', () => {
    const env = { FFMPEG_PATH: '/x/ffmpeg' };
    const first = resolveFfmpegPath(env, 'linux');
    expect(resolveFfmpegPath(env, 'linux')).toBe(first);
    // Behavioural, not textual: Node records what a module actually imported.
    // An empty children list proves the module reached neither fs nor
    // child_process nor anything else, and unlike a source grep it cannot be
    // tripped by the word "require" appearing in the file's own documentation.
    const id = require.resolve('../../../src/services/ffmpegPaths');
    expect(require.cache[id]).toBeDefined();
    expect(require.cache[id].children.map((c) => c.id)).toEqual([]);
  });

  test('ffmpeg and ffprobe are resolved by one policy, not two', () => {
    for (const platform of ['linux', 'win32']) {
      for (const env of [{}, { FFMPEG_PATH: '/a/x', FFPROBE_PATH: '/a/y' }]) {
        const m = resolveFfmpegPath(env, platform);
        const p = resolveFfprobePath(env, platform);
        // Same shape: both overridden, or both default, never one of each.
        expect(Boolean(env.FFMPEG_PATH) === (m === env.FFMPEG_PATH)).toBe(true);
        expect(Boolean(env.FFPROBE_PATH) === (p === env.FFPROBE_PATH)).toBe(true);
      }
    }
  });
});

describe('ffmpegPaths — applying the policy to fluent-ffmpeg', () => {
  test('configureFluentFfmpeg sets both paths and reports what it applied', () => {
    const calls = [];
    const stub = {
      setFfmpegPath: (p) => calls.push(['ffmpeg', p]),
      setFfprobePath: (p) => calls.push(['ffprobe', p]),
    };
    const applied = configureFluentFfmpeg(stub, { FFMPEG_PATH: '/a/ffmpeg' }, 'linux');
    expect(calls).toEqual([['ffmpeg', '/a/ffmpeg'], ['ffprobe', LINUX_FFPROBE]]);
    expect(applied).toEqual({ ffmpegPath: '/a/ffmpeg', ffprobePath: LINUX_FFPROBE });
  });

  test('calling it twice writes the same values, so two callers cannot conflict', () => {
    const calls = [];
    const stub = {
      setFfmpegPath: (p) => calls.push(p),
      setFfprobePath: (p) => calls.push(p),
    };
    const a = configureFluentFfmpeg(stub, {}, 'linux');
    const b = configureFluentFfmpeg(stub, {}, 'linux');
    expect(a).toEqual(b);
    expect(calls).toEqual([LINUX_FFMPEG, LINUX_FFPROBE, LINUX_FFMPEG, LINUX_FFPROBE]);
  });

  test('one writer, two convergent initializations: four setter calls, all equal', () => {
    // Measured against the real fluent-ffmpeg module, with the real services, in
    // a real process. "One shared writer" is not "one initialization": both
    // services call the helper at module load, so a process that loads both
    // initializes twice. It is safe because every call writes the same values.
    const script = `
const path = require('path');
const REPO = ${JSON.stringify(REPO)};
const ffmpeg = require(path.join(REPO, 'node_modules', 'fluent-ffmpeg'));
const calls = [];
const realM = ffmpeg.setFfmpegPath.bind(ffmpeg);
const realP = ffmpeg.setFfprobePath.bind(ffmpeg);
ffmpeg.setFfmpegPath = function (p) { calls.push(['ffmpeg', p]); return realM(p); };
ffmpeg.setFfprobePath = function (p) { calls.push(['ffprobe', p]); return realP(p); };
require(path.join(REPO, 'src/services/postProcessingService'));
const afterFirst = calls.length;
require(path.join(REPO, 'src/services/ffmpegService'));
const afterSecond = calls.length;
require(path.join(REPO, 'src/services/postProcessingService'));
require(path.join(REPO, 'src/services/ffmpegService'));
process.stdout.write('RESULT' + JSON.stringify({
  afterFirst: afterFirst, afterSecond: afterSecond, afterRerequire: calls.length, calls: calls,
}));
`;
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: REPO, encoding: 'utf8', timeout: 170000, maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, FFMPEG_PATH: '', FFPROBE_PATH: '' },
    });
    const marker = out.lastIndexOf('RESULT');
    expect(marker).toBeGreaterThan(-1);
    const r = JSON.parse(out.slice(marker + 'RESULT'.length));
    expect(r.afterFirst).toBe(2);          // one service -> one initialization
    expect(r.afterSecond).toBe(4);         // both services -> two initializations
    expect(r.afterRerequire).toBe(4);      // the module cache caps it there
    expect(r.calls).toEqual([
      ['ffmpeg', LINUX_FFMPEG], ['ffprobe', LINUX_FFPROBE],
      ['ffmpeg', LINUX_FFMPEG], ['ffprobe', LINUX_FFPROBE],
    ]);
  });

  test('no production code changes FFMPEG_PATH or FFPROBE_PATH after startup', () => {
    // The only way two initializations could disagree is an environment change
    // between them. Nothing under src/ assigns to any process.env variable.
    const writes = (() => {
      try {
        return execFileSync('grep', [
          '-rnE', 'process\\.env\\.[A-Z_]+\\s*=[^=]', '--include=*.js', 'src/',
        ], { cwd: REPO, encoding: 'utf8', timeout: 30000 });
      } catch (err) {
        if (err.status === 1) return '';
        throw err;
      }
    })();
    expect(writes.split('\n').filter(Boolean)).toEqual([]);
  });

  test('it does not read fluent-ffmpeg state back', () => {
    const src = require('fs').readFileSync(
      path.join(REPO, 'src/services/ffmpegPaths.js'), 'utf8',
    );
    expect(src).not.toMatch(/_getFfmpegPath|_getFfprobePath|_forgetPaths/);
  });
});

describe('ffmpegPaths — only one module may write fluent-ffmpeg paths', () => {
  const grep = (args) => {
    try {
      return execFileSync('grep', args, { cwd: REPO, encoding: 'utf8', timeout: 30000 });
    } catch (err) {
      if (err.status === 1) return ''; // grep: no match
      throw err;
    }
  };

  test('no application file outside ffmpegPaths.js calls the setters', () => {
    const hits = grep(['-rn', '-e', 'setFfmpegPath', '-e', 'setFfprobePath', '--include=*.js', 'src/'])
      .split('\n')
      .filter(Boolean)
      .filter((l) => !l.startsWith('src/services/ffmpegPaths.js:'));
    expect(hits).toEqual([]);
  });

  test('no application file outside ffmpegPaths.js names a Windows executable', () => {
    // A literal ffmpeg.exe / ffprobe.exe is how both defects were written: the
    // C:\ffmpeg default and the repository-local bin directory. Matching the
    // executable name catches both, where matching the drive letter catches
    // only one of them.
    const hits = grep(['-rn', '-e', 'ffmpeg\\.exe', '-e', 'ffprobe\\.exe', '--include=*.js', 'src/'])
      .split('\n')
      .filter(Boolean)
      .filter((l) => !l.startsWith('src/services/ffmpegPaths.js:'));
    expect(hits).toEqual([]);
  });

  test('the four bare-name spawn sites still resolve an override with a bare fallback', () => {
    // These four services are outside this correction. What has to stay true is
    // their resolution shape -- operator override first, bare name second, PATH
    // doing the lookup -- not their bytes. Pinning them to a Basis blob would
    // make any authorized future change to an unrelated service fail this suite
    // for no media-resolution reason, so the requirement is asserted directly.
    // Every executable constant in these files, not merely one of them: a file
    // that resolves two and hardcodes one must fail.
    const assigns = /\b(?:FFMPEG|FFPROBE)[A-Z_]*\s*=/;
    const shape = /\b(?:FFMPEG|FFPROBE)[A-Z_]*\s*=\s*process\.env\.FF(?:MPEG|PROBE)_PATH\s*\|\|\s*'ff(?:mpeg|probe)'/;
    for (const [f, expected] of [
      ['src/services/episodeEditService.js', 1],
      ['src/services/rawClipMedia.js', 2],
      ['src/services/rawClipMultipart.js', 2],
      ['src/services/voiceStudioService.js', 1],
    ]) {
      const lines = require('fs').readFileSync(path.join(REPO, f), 'utf8')
        .split('\n').filter((l) => assigns.test(l));
      expect(lines.length).toBe(expected);
      for (const l of lines) {
        expect(l).toMatch(shape);
        expect(l).not.toMatch(/\.exe/);   // no Windows executable name
        expect(l).not.toMatch(/:\\/);     // no drive-lettered path
      }
    }
  });

  test('videoRenderer still relies on fluent-ffmpeg\'s own resolution', () => {
    // The worker entrypoint is deliberately untouched: it configures nothing, so
    // fluent resolves natively there. That is a behavioural requirement and is
    // asserted as one rather than as a Basis blob, because videoRenderer carries
    // its own open obligation (an unhandled Redis rejection at module load) and
    // fixing that must not fail an FFmpeg suite.
    const renderer = require('fs').readFileSync(
      path.join(REPO, 'src/workers/videoRenderer.js'), 'utf8',
    );
    expect(renderer).toMatch(/require\('fluent-ffmpeg'\)/);
    expect(renderer).not.toMatch(/setFfmpegPath|setFfprobePath|ffmpegPaths/);
  });

  test('both services that configure fluent-ffmpeg go through the shared policy', () => {
    // A new module may require fluent-ffmpeg; what it may not do is write the
    // shared cache itself. The setter guard above enforces that globally, and
    // this pins the two services that do configure it to the shared helper.
    for (const f of ['src/services/ffmpegService.js', 'src/services/postProcessingService.js']) {
      const src = require('fs').readFileSync(path.join(REPO, f), 'utf8');
      expect(src).toMatch(/require\('\.\/ffmpegPaths'\)/);
      expect(src).toMatch(/configureFluentFfmpeg\(ffmpeg\)/);
    }
  });
});

describe('ffmpegPaths — real load order inside one process', () => {
  jest.setTimeout(180000);

  test('with nothing loaded, fluent-ffmpeg uses its own PATH search', () => {
    // Category B: actual executable discovery. Asserted in both environments
    // and separately per executable, rather than skipped. Where the executable
    // is on PATH, fluent finds a real one; where it is not, fluent's which()
    // caches the empty string — which is exactly why ffmpegService's old
    // Windows default was fatal on Linux, and why the shared policy supplies an
    // absolute default instead of relying on this search.
    const native = probe([]);

    if (FFMPEG_ON_PATH) {
      expect(isExecutable(native.ffmpeg)).toBe(true);
      expect(path.basename(native.ffmpeg)).toBe(BARE_FFMPEG);
    } else {
      expect(native.ffmpeg).toBe('');
    }

    if (FFPROBE_ON_PATH) {
      expect(isExecutable(native.ffprobe)).toBe(true);
      expect(path.basename(native.ffprobe)).toBe(BARE_FFPROBE);
    } else {
      // Off PATH, fluent's third stage looks beside the ffmpeg it found: the
      // answer is that neighbour if it is real, and the empty string otherwise.
      const beside = native.ffmpeg
        ? path.join(path.dirname(native.ffmpeg), BARE_FFPROBE) : null;
      expect([isExecutable(beside) ? beside : '']).toContain(native.ffprobe);
    }
  });

  testWithBothOnPath('with both discoverable on PATH, the search finds real executables', () => {
    // The stronger claim, and it needs discoverability on PATH rather than mere
    // existence at the resolved path: this is fluent-ffmpeg's own which() search.
    const native = probe([]);
    expect(isExecutable(native.ffmpeg)).toBe(true);
    expect(isExecutable(native.ffprobe)).toBe(true);
  });

  test('loading postProcessingService alone configures the system executable', () => {
    expect(probe([POST])).toEqual({ ffmpeg: LINUX_FFMPEG, ffprobe: LINUX_FFPROBE });
  });

  test('loading ffmpegService alone no longer configures a Windows path on Linux', () => {
    expect(probe([FFSVC])).toEqual({ ffmpeg: LINUX_FFMPEG, ffprobe: LINUX_FFPROBE });
  });

  test('postProcessingService then ffmpegService leaves the configuration intact', () => {
    expect(probe([POST, FFSVC])).toEqual({ ffmpeg: LINUX_FFMPEG, ffprobe: LINUX_FFPROBE });
  });

  test('ffmpegService then postProcessingService gives the same result', () => {
    expect(probe([FFSVC, POST])).toEqual({ ffmpeg: LINUX_FFMPEG, ffprobe: LINUX_FFPROBE });
  });

  test('a late lazy require of ffmpegService cannot change what is configured', () => {
    // This is the real youtubeService path: load the API's post-processing
    // service first, then youtubeService, then the lazy require it performs in
    // processScenes (youtubeService.js:361).
    const lazy = `
const path = require('path');
const REPO = ${JSON.stringify(REPO)};
require(path.join(REPO, ${JSON.stringify(POST)}));
const ffmpeg = require(path.join(REPO, 'node_modules', 'fluent-ffmpeg'));
function read() {
  return new Promise(function (res) {
    const cmd = ffmpeg();
    cmd._getFfmpegPath(function (e1, p1) {
      cmd._getFfprobePath(function (e2, p2) { res({ ffmpeg: e1 ? 'ERR' : p1, ffprobe: e2 ? 'ERR' : p2 }); });
    });
  });
}
(async function () {
  const before = await read();
  require(path.join(REPO, 'src/services/youtubeService'));
  require(path.join(REPO, ${JSON.stringify(FFSVC)}));
  const after = await read();
  process.stdout.write('RESULT' + JSON.stringify({ before: before, after: after }));
})();
`;
    const out = execFileSync(process.execPath, ['-e', lazy], {
      cwd: REPO, encoding: 'utf8', timeout: 170000, maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const marker = out.lastIndexOf('RESULT');
    expect(marker).toBeGreaterThan(-1);
    const { before, after } = JSON.parse(out.slice(marker + 'RESULT'.length));
    expect(before).toEqual({ ffmpeg: LINUX_FFMPEG, ffprobe: LINUX_FFPROBE });
    expect(after).toEqual(before);
  });

  test('an operator override reaches fluent-ffmpeg whichever module loads', () => {
    const over = { FFMPEG_PATH: '/usr/bin/ffmpeg', FFPROBE_PATH: '/usr/bin/ffprobe' };
    expect(probe([FFSVC], over)).toEqual({ ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe' });
    expect(probe([POST], over)).toEqual({ ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe' });
  });

  test('an override that does not exist is not silently replaced', () => {
    // fluent-ffmpeg only existence-checks FFMPEG_PATH when nothing has called
    // the setter. Because we always configure it, the operator's value stands.
    const over = { FFMPEG_PATH: '/nope/ffmpeg', FFPROBE_PATH: '/nope/ffprobe' };
    expect(probe([POST], over)).toEqual({ ffmpeg: '/nope/ffmpeg', ffprobe: '/nope/ffprobe' });
  });
});

describe('ffmpegPaths — separate processes initialize independently', () => {
  jest.setTimeout(180000);

  test('one process with an override does not affect another without one', () => {
    const withOverride = probe([POST], { FFMPEG_PATH: '/usr/bin/ffmpeg', FFPROBE_PATH: '/usr/bin/ffprobe' });
    const without = probe([POST], { FFMPEG_PATH: '', FFPROBE_PATH: '' });
    expect(withOverride).toEqual({ ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe' });
    expect(without).toEqual({ ffmpeg: LINUX_FFMPEG, ffprobe: LINUX_FFPROBE });
  });

  // videoRenderer requires fluent-ffmpeg but calls no setter, and nothing calls
  // sceneRefinementQueue.registerWorker, so the worker resolves by
  // fluent-ffmpeg's own PATH search. videoRenderer itself is NOT loaded here: it
  // requires videoQueue, which opens a Bull/Redis connection at module load, and
  // with no Redis the rejection is uncaught and kills the process. Requiring
  // fluent-ffmpeg alone models exactly the worker's fluent state — a consumer
  // that sets nothing — and the structural assertion above is what pins
  // videoRenderer itself. The reads below then measure what happens when
  // postProcessingService loads in the same process, which is what T2 would
  // cause. Native discovery and the configured policy are reported separately,
  // because they are two different things and only coincide where the
  // executables are discoverable on PATH.
  function workerShaped(extraEnv = {}) {
    const script = `
const path = require('path');
const REPO = ${JSON.stringify(REPO)};
const ffmpeg = require(path.join(REPO, 'node_modules', 'fluent-ffmpeg'));
const read = () => new Promise(function (res) {
  const c = ffmpeg();
  c._getFfmpegPath(function (e1, p1) {
    c._getFfprobePath(function (e2, p2) { res({ ffmpeg: e1 ? 'ERR' : p1, ffprobe: e2 ? 'ERR' : p2 }); });
  });
});
(async function () {
  const native = await read();
  require(path.join(REPO, 'src/services/postProcessingService'));
  const afterLoad = await read();
  process.stdout.write('RESULT' + JSON.stringify({ native: native, afterLoad: afterLoad }));
})();
`;
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: REPO, encoding: 'utf8', timeout: 170000, maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, FFMPEG_PATH: '', FFPROBE_PATH: '', ...extraEnv },
    });
    const marker = out.lastIndexOf('RESULT');
    if (marker === -1) throw new Error(`worker probe produced no result: ${out.slice(-400)}`);
    return JSON.parse(out.slice(marker + 'RESULT'.length));
  }

  test('once postProcessingService loads, the worker takes the shared policy', () => {
    // Category A: deterministic policy, true with or without an installed
    // executable, because the helper writes its value into fluent's cache
    // unconditionally. This is the T2-relevant fact.
    const { afterLoad } = workerShaped();
    expect(afterLoad).toEqual({ ffmpeg: resolveFfmpegPath(), ffprobe: resolveFfprobePath() });
  });

  test('with nothing discoverable on PATH, the policy still applies and native discovery does not', () => {
    // The dependency-absent case, reproduced in a bounded child given a PATH
    // that contains no ffmpeg. Nothing on the machine is renamed or removed.
    // Native discovery and the policy are deliberately NOT asserted to be equal
    // here: that is the whole point of supplying an absolute default.
    const { native, afterLoad } = workerShaped({ PATH: NO_BIN_DIR });
    expect(native).toEqual({ ffmpeg: '', ffprobe: '' });
    expect(afterLoad).toEqual({ ffmpeg: resolveFfmpegPath(), ffprobe: resolveFfprobePath() });
  });

  testWithBothOnPath('where both are discoverable on PATH, the policy matches native discovery', () => {
    // Category B: only meaningful where fluent's own search can find them. A
    // worker that relied on native discovery sees no change when
    // postProcessingService joins its process. Gated on PATH discoverability,
    // not on existence at the resolved path: those are different facts.
    const { native, afterLoad } = workerShaped();
    expect(isExecutable(native.ffmpeg)).toBe(true);
    expect(isExecutable(native.ffprobe)).toBe(true);
    expect(afterLoad).toEqual(native);
  });
});

describe('VideoProcessingService — executable resolution', () => {
  const load = () => {
    let mod;
    jest.isolateModules(() => { mod = require('../../../src/services/VideoProcessingService'); });
    return mod;
  };

  test('it no longer points at a repository-local executable that does not exist', () => {
    const svc = load();
    expect(svc.ffmpegPath).not.toMatch(/[\\/]bin[\\/]ffmpeg\.exe$/);
    expect(svc.ffprobePath).not.toMatch(/[\\/]bin[\\/]ffprobe\.exe$/);
    expect(require('fs').existsSync(path.join(REPO, 'bin'))).toBe(false);
  });

  test('it resolves by the shared policy', () => {
    const svc = load();
    expect(svc.ffmpegPath).toBe(resolveFfmpegPath());
    expect(svc.ffprobePath).toBe(resolveFfprobePath());
    expect(svc.getFfmpegCommand()).toBe(resolveFfmpegPath());
  });

  testWithFfmpegAtDefault('where ffmpeg is installed at the resolved path, it is a real executable', () => {
    // Category B. Gated on ffmpeg alone: the presence of ffprobe is a separate
    // fact and is asserted separately below.
    expect(isExecutable(load().ffmpegPath)).toBe(true);
  });

  testWithFfprobeAtDefault('where ffprobe is installed at the resolved path, it is a real executable', () => {
    expect(isExecutable(load().ffprobePath)).toBe(true);
  });

  test('an operator override reaches it', () => {
    const saved = process.env.FFMPEG_PATH;
    process.env.FFMPEG_PATH = '/opt/custom/ffmpeg';
    try {
      expect(load().ffmpegPath).toBe('/opt/custom/ffmpeg');
    } finally {
      if (saved === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = saved;
    }
  });
});
