/**
 * Task #1909 — step 1 of scripts/check-schema-agreement.js sees writes
 * through a loaded record.
 *
 * Runs the checker on its fixture (tests/fixtures/schema-agreement-step1/
 * loadedRecordWrites.js) with --step1-src, reads the JSON report, and checks
 * that each pattern is reported (names starting fx_hit_) and nothing else is
 * (names starting fx_miss_). Static read: the models load on a Sequelize
 * instance that never connects. No database.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const FIXTURE = 'tests/fixtures/schema-agreement-step1';

let hits;
beforeAll(() => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'schema-agreement-')), 'report.json');
  execFileSync(process.execPath, ['scripts/check-schema-agreement.js', '--step1-src', FIXTURE, '--json', out], {
    cwd: ROOT,
    stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'test' },
  });
  hits = JSON.parse(fs.readFileSync(out, 'utf8')).step1.hits
    .map((h) => ({ file: h.file, key: `${h.model}.${h.method}\t${h.clause}\t${h.name}`, name: h.name }));
}, 60000);

test('every hit is in the fixture', () => {
  expect(hits.length).toBeGreaterThan(0);
  for (const h of hits) expect(h.file).toBe(`${FIXTURE}/loadedRecordWrites.js`);
});

test.each([
  ['x.update(values) on a findByPk row', 'ThumbnailComposition.instance.update\tvalues\tfx_hit_update'],
  ['x.attr = ... then x.save() on a findOne row', 'ThumbnailComposition.instance.save\tassigned\tfx_hit_assigned'],
  ['x.update() in for (const x of await Model.findAll())', 'ThumbnailComposition.instance.update\tvalues\tfx_hit_loop'],
  ['x.attr = ...; x.save() in for (const x of rows), rows from findAll', 'ThumbnailComposition.instance.save\tassigned\tfx_hit_list_assigned'],
  ['x.update(values) on a row from create', 'ThumbnailComposition.instance.update\tvalues\tfx_hit_created'],
])('reports %s', (_what, key) => {
  expect(hits.map((h) => h.key)).toContain(key);
});

test('reports nothing declared, nothing assigned after the last save or with no save, nothing shadowed, no plain object', () => {
  expect(hits.filter((h) => !h.name.startsWith('fx_hit_'))).toEqual([]);
  expect(hits.map((h) => h.name).sort()).toEqual([
    'fx_hit_assigned', 'fx_hit_created', 'fx_hit_list_assigned', 'fx_hit_loop', 'fx_hit_update',
  ]);
});

// ---------------------------------------------------------------------------
// Inherited-property keys. The walker's per-file maps were plain objects keyed
// by identifiers taken from the source, so a source key of toString (or
// constructor, or valueOf) resolved to the inherited Object.prototype member:
// `(allProps[k] = allProps[k] || []).push(...)` then called .push on a
// function and the whole run died with
//   TypeError: allProps[k].push is not a function
// This is not hypothetical -- three legitimate coercion fixtures added for D8
// ({ toString: () => '...' }) triggered it 29 times in CI, failing both
// schema-agreement suites and the Route Validation check, while the checker
// itself was unmodified. The fixtures are correct and are kept; the maps are
// now null-prototype.
// ---------------------------------------------------------------------------
describe('a source key that collides with Object.prototype', () => {
  const COLLIDING = `
    // Object properties whose keys are inherited members.
    const coerce = { toString: () => 'x', valueOf: () => 1, constructor: 'not a function' };
    const nested = { hasOwnProperty: false, isPrototypeOf: null, propertyIsEnumerable: 0 };
    // A variable and a function declaration under the same names.
    const toString = () => 'shadowed';
    function valueOf() { return 2; }
    // A default parameter under an inherited name, which feeds the other map.
    const take = (toString = 'dflt', constructor = 'dflt2') => [toString, constructor];
    module.exports = { coerce, nested, toString, valueOf, take };
  `;

  let out;
  let status;
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-agreement-proto-'));
    const src = path.join(dir, 'src');
    fs.mkdirSync(src);
    // The ordinary fixture, so this also proves ordinary processing survives.
    fs.copyFileSync(path.join(ROOT, FIXTURE, 'loadedRecordWrites.js'), path.join(src, 'loadedRecordWrites.js'));
    fs.writeFileSync(path.join(src, 'prototypeKeys.js'), COLLIDING);
    out = path.join(dir, 'report.json');
    try {
      execFileSync(process.execPath, ['scripts/check-schema-agreement.js', '--step1-src', path.relative(ROOT, src), '--json', out], {
        cwd: ROOT, stdio: 'pipe', env: { ...process.env, NODE_ENV: 'test' },
      });
      status = 0;
    } catch (e) {
      status = e.status;
      status_stderr = `${e.stdout || ''}${e.stderr || ''}`;
    }
  }, 60000);

  let status_stderr = '';

  test('the walk does not die on the inherited member', () => {
    // The precise failure this guards against.
    expect(status_stderr).not.toContain('push is not a function');
    expect(status_stderr).not.toContain('TypeError');
    expect(status).toBe(0);
  });

  test('ordinary schema processing is unaffected: the fixture hits are still reported', () => {
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    const names = report.step1.hits.map((h) => h.name).sort();
    expect(names).toEqual(['fx_hit_assigned', 'fx_hit_created', 'fx_hit_list_assigned', 'fx_hit_loop', 'fx_hit_update']);
  });

  test('the colliding file contributes no hit of its own: reporting is unchanged, not widened', () => {
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    expect(report.step1.hits.filter((h) => h.file.endsWith('prototypeKeys.js'))).toEqual([]);
    expect(report.step1.hits.filter((h) => !h.name.startsWith('fx_hit_'))).toEqual([]);
  });
});
