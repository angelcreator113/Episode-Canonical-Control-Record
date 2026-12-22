/**
 * Diagnostic B, offline catalog classification
 * (scripts/diagnostics/referenceClassification.js).
 *
 * What these tests are for, and what they are deliberately NOT for.
 *
 * The reference rules themselves already have an authority:
 * tests/unit/services/assetReference.test.js holds 23 tests that establish the
 * validator case for case, including its frozen equivalence with the
 * pre-extraction implementation and the raw/processed separation rule. Those
 * are not restated here. Repeating them would create a second, drifting
 * description of the same contract, which is the exact thing this diagnostic
 * exists to avoid.
 *
 * So the cases below use real records against the real validator, and assert
 * only what is this module's own: that the verdict is DELEGATED rather than
 * recomputed, that each verdict maps to the right diagnostic outcome, that a
 * diagnostic input problem is distinguished from a reference refusal, that the
 * output carries nothing but fixed allowlisted values, that the denominators
 * cannot be confused or quietly lose an outcome, and that importing and
 * running the module touches no runtime service.
 *
 * Every fixture here is synthetic. No production reference appears, no
 * database is reached and nothing is signed.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MODULE_PATH = path.join(__dirname, '../../../scripts/diagnostics/referenceClassification.js');
const VALIDATOR_PATH = '../../../src/services/assetReference';

const C = require('../../../scripts/diagnostics/referenceClassification');
const { DOWNLOAD_REFUSALS } = require('../../../src/services/assetReference');

// ── synthetic fixtures ──────────────────────────────────────────────────────
//
// A synthetic bucket, not a production one. The classifier never selects a
// bucket, so the name only has to be one the recognizer accepts (3-63 chars).
const BUCKET = 'diagnostic-b-fixture-bucket';
const OTHER_BUCKET = 'diagnostic-b-other-bucket';
const url = (bucket, key) => `https://${bucket}.s3.us-east-1.amazonaws.com/${key}`;

/** A supported synthetic policy context. `recognition` is what the CALLER was
 *  told, never something this module worked out for itself. */
const SUPPORTED = Object.freeze({ recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: BUCKET });
const UNKNOWN_POLICY = Object.freeze({ recognition: C.POLICY_RECOGNITION.UNKNOWN, bucket: BUCKET });
const UNSUPPORTED_POLICY = Object.freeze({ recognition: C.POLICY_RECOGNITION.UNSUPPORTED, bucket: BUCKET });
const NO_BUCKET = Object.freeze({ recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: '' });

const RAW_KEY = 'assets/raw/fixture.png';
const PROCESSED_KEY = 'assets/processed/fixture.png';

/** Only the four catalog columns this diagnostic reads. */
const record = (over = {}) => ({
  s3_key_raw: null, s3_url_raw: null, s3_key_processed: null, s3_url_processed: null, ...over,
});

/** Replaces a captured validator for one test, so an UNEXPECTED throw can be
 *  exercised. The module destructures its import at load, so a later spy on the
 *  module object would not reach the captured binding; an isolated registry
 *  with the import replaced does. Everything else stays the real validator. */
function withValidator(impl, fn) {
  let mod;
  jest.isolateModules(() => {
    jest.doMock(VALIDATOR_PATH, () => ({
      ...jest.requireActual(VALIDATOR_PATH),
      resolveVariantReference: impl,
    }));
    // eslint-disable-next-line global-require
    mod = require('../../../scripts/diagnostics/referenceClassification');
  });
  try {
    return fn(mod);
  } finally {
    jest.dontMock(VALIDATOR_PATH);
  }
}

describe('the verdict is the existing validator\'s, not a second implementation', () => {
  test('an accepted raw reference', () => {
    expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED))
      .toEqual({ variant: 'raw', outcome: 'accepted' });
  });

  test('an accepted processed reference, with an established and different original', () => {
    const r = record({ s3_key_raw: RAW_KEY, s3_key_processed: PROCESSED_KEY });
    expect(C.classifyReference(r, 'processed', SUPPORTED))
      .toEqual({ variant: 'processed', outcome: 'accepted' });
  });

  test('a missing raw reference is REFERENCE_MISSING, not an absent result', () => {
    expect(C.classifyReference(record(), 'raw', SUPPORTED))
      .toEqual({ variant: 'raw', outcome: 'refused', code: DOWNLOAD_REFUSALS.REFERENCE_MISSING });
  });

  test('a missing processed reference is REFERENCE_MISSING', () => {
    expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'processed', SUPPORTED))
      .toEqual({ variant: 'processed', outcome: 'refused', code: DOWNLOAD_REFUSALS.REFERENCE_MISSING });
  });

  test('a recognised URL with no key beside it is ACCEPTED: the catalog reconstructs the key', () => {
    // This is the catalog contract and NOT the footage contract, where the same
    // shape is refused. It is asserted here because getting it the other way
    // round is how a footage rule would leak into catalog classification.
    expect(C.classifyReference(record({ s3_url_raw: url(BUCKET, RAW_KEY) }), 'raw', SUPPORTED))
      .toEqual({ variant: 'raw', outcome: 'accepted' });
  });

  test('a URL this reader does not recognise is REFERENCE_NOT_RECOGNISED', () => {
    expect(C.classifyReference(record({ s3_url_raw: 'https://cdn.example.com/x.png' }), 'raw', SUPPORTED))
      .toEqual({ variant: 'raw', outcome: 'refused', code: DOWNLOAD_REFUSALS.NOT_RECOGNISED });
  });

  test('a URL naming another bucket is REFERENCE_MISMATCH: no legacy widening', () => {
    const r = record({ s3_key_raw: RAW_KEY, s3_url_raw: url(OTHER_BUCKET, RAW_KEY) });
    expect(C.classifyReference(r, 'raw', SUPPORTED))
      .toEqual({ variant: 'raw', outcome: 'refused', code: DOWNLOAD_REFUSALS.MISMATCH });
  });

  test('a key and a URL that disagree is REFERENCE_MISMATCH', () => {
    const r = record({ s3_key_raw: 'assets/raw/other.png', s3_url_raw: url(BUCKET, RAW_KEY) });
    expect(C.classifyReference(r, 'raw', SUPPORTED))
      .toEqual({ variant: 'raw', outcome: 'refused', code: DOWNLOAD_REFUSALS.MISMATCH });
  });

  test('a processed reference with NO original recorded is refused', () => {
    // resolveVariantReference carries this rule; variantReference does not. A
    // classifier that asked the narrower function would accept this record.
    expect(C.classifyReference(record({ s3_key_processed: PROCESSED_KEY }), 'processed', SUPPORTED))
      .toEqual({ variant: 'processed', outcome: 'refused', code: DOWNLOAD_REFUSALS.MISMATCH });
  });

  test('a processed reference whose original cannot be established is refused', () => {
    const r = record({ s3_key_processed: PROCESSED_KEY, s3_url_raw: 'https://cdn.example.com/x.png' });
    expect(C.classifyReference(r, 'processed', SUPPORTED))
      .toEqual({ variant: 'processed', outcome: 'refused', code: DOWNLOAD_REFUSALS.MISMATCH });
  });

  test('raw and processed naming the same object: raw accepted, processed refused', () => {
    const r = record({ s3_key_raw: RAW_KEY, s3_key_processed: RAW_KEY });
    expect(C.classifyReference(r, 'raw', SUPPORTED)).toEqual({ variant: 'raw', outcome: 'accepted' });
    expect(C.classifyReference(r, 'processed', SUPPORTED))
      .toEqual({ variant: 'processed', outcome: 'refused', code: DOWNLOAD_REFUSALS.MISMATCH });
  });

  test('the validator\'s own refusal precedence is reported, not re-derived', () => {
    // An unrecognised URL beside a disagreeing key: the validator answers
    // NOT_RECOGNISED because it checks recognition before agreement. The
    // classifier reports whichever code came back, so this asserts delegation
    // of ORDER as well as of verdict.
    const r = record({ s3_key_raw: RAW_KEY, s3_url_raw: 'https://cdn.example.com/x.png' });
    expect(C.classifyReference(r, 'raw', SUPPORTED).code).toBe(DOWNLOAD_REFUSALS.NOT_RECOGNISED);
  });
});

describe('policy context is supplied, never selected', () => {
  test('an unknown policy is policy-unknown, not accepted and not refused', () => {
    const r = C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', UNKNOWN_POLICY);
    expect(r).toEqual({ variant: 'raw', outcome: 'policy-unknown' });
    expect(r.outcome).not.toBe('accepted');
    expect(r.outcome).not.toBe('refused');
  });

  test('an unsupported policy stays distinct from an unknown one', () => {
    expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', UNSUPPORTED_POLICY))
      .toEqual({ variant: 'raw', outcome: 'policy-unsupported' });
  });

  test('a supported policy with no bucket is policy-unknown: required context is absent', () => {
    expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', NO_BUCKET))
      .toEqual({ variant: 'raw', outcome: 'policy-unknown' });
  });

  test('a policy context that is not a readable object is policy-unknown', () => {
    for (const bad of [null, undefined, 'supported', 42, []]) {
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', bad).outcome)
        .toBe('policy-unknown');
    }
  });

  test('no bucket is taken from the environment when the policy carries none', () => {
    const saved = { ...process.env };
    process.env.AWS_S3_BUCKET = BUCKET;
    process.env.S3_PRIMARY_BUCKET = BUCKET;
    process.env.S3_ASSET_BUCKET = BUCKET;
    try {
      // Every one of those would make the reference resolvable if the module
      // read them. It does not, so the answer stays policy-unknown.
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', NO_BUCKET).outcome)
        .toBe('policy-unknown');
    } finally {
      for (const k of ['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']) {
        if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
      }
    }
  });

  test('recognition is an input, so a bucket alone does not make a policy supported', () => {
    expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', { bucket: BUCKET }).outcome)
      .toBe('policy-unknown');
  });
});

describe('a malformed diagnostic call is not a reference refusal', () => {
  test('a record that is not a usable container is input-unusable', () => {
    for (const bad of [null, undefined, 'a string', 7, [], () => {}]) {
      expect(C.classifyReference(bad, 'raw', SUPPORTED))
        .toEqual({ variant: 'raw', outcome: 'input-unusable' });
    }
  });

  test('an unsupported variant is input-unusable, and its name is not echoed back', () => {
    const r = C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'thumbnail', SUPPORTED);
    expect(r).toEqual({ variant: null, outcome: 'input-unusable' });
    expect(JSON.stringify(r)).not.toContain('thumbnail');
  });

  test('an inherited property name is never a supported variant', () => {
    // `'constructor' in VARIANT_COLUMNS` is true, and indexing by `valueOf` or
    // `__proto__` reaches an inherited member. Membership of a frozen list
    // holds only what was put in it, so each of these is unusable input.
    for (const name of ['constructor', '__proto__', 'proto', 'toString', 'valueOf', 'hasOwnProperty']) {
      const r = C.classifyReference(record({ s3_key_raw: RAW_KEY }), name, SUPPORTED);
      expect(r).toEqual({ variant: null, outcome: 'input-unusable' });
    }
  });

  test('a non-string variant is input-unusable', () => {
    for (const bad of [null, undefined, 0, {}, ['raw']]) {
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), bad, SUPPORTED).outcome)
        .toBe('input-unusable');
    }
  });

  test('input precedence: a malformed call outranks every policy problem', () => {
    // Both problems at once, three times over. The diagnostic input problem is
    // reported, because no reading of the policy could make the call
    // answerable. This precedence is this module's own and is separate from the
    // validator's refusal precedence, which it does not touch.
    for (const policy of [UNKNOWN_POLICY, UNSUPPORTED_POLICY, NO_BUCKET, null]) {
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'thumbnail', policy).outcome)
        .toBe('input-unusable');
      expect(C.classifyReference(null, 'raw', policy).outcome).toBe('input-unusable');
    }
  });

  test('policy precedence: unsupported outranks unknown when both could apply', () => {
    const both = { recognition: C.POLICY_RECOGNITION.UNSUPPORTED, bucket: '' };
    expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', both).outcome)
      .toBe('policy-unsupported');
  });
});

describe('only allowlisted values leave this module', () => {
  const SENTINEL = 'SENSITIVE-SENTINEL-c0ffee';

  test('a tagged error carrying an unexpected code is classifier-error, not a refusal', () => {
    const thrown = Object.assign(new Error('x'), { downloadRefusal: true, code: 'MADE_UP_CODE' });
    withValidator(() => { throw thrown; }, (mod) => {
      const r = mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED);
      expect(r).toEqual({ variant: 'raw', outcome: 'classifier-error' });
      expect(JSON.stringify(r)).not.toContain('MADE_UP_CODE');
    });
  });

  test('an UNTAGGED error carrying a recognised code is classifier-error', () => {
    // The tag is necessary; the code alone is not sufficient.
    const thrown = Object.assign(new Error('x'), { code: DOWNLOAD_REFUSALS.MISMATCH });
    withValidator(() => { throw thrown; }, (mod) => {
      expect(mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED))
        .toEqual({ variant: 'raw', outcome: 'classifier-error' });
    });
  });

  test('a tagged error whose downloadRefusal is merely truthy is classifier-error', () => {
    const thrown = Object.assign(new Error('x'), { downloadRefusal: 1, code: DOWNLOAD_REFUSALS.MISMATCH });
    withValidator(() => { throw thrown; }, (mod) => {
      expect(mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED).outcome)
        .toBe('classifier-error');
    });
  });

  test('an unexpected validator failure is classifier-error and carries nothing out', () => {
    const thrown = Object.assign(new TypeError(`boom ${SENTINEL}`), { key: SENTINEL, bucket: SENTINEL });
    withValidator(() => { throw thrown; }, (mod) => {
      const r = mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED);
      expect(r).toEqual({ variant: 'raw', outcome: 'classifier-error' });
      expect(JSON.stringify(r)).not.toContain(SENTINEL);
      expect(JSON.stringify(r)).not.toContain('TypeError');
      expect(JSON.stringify(r)).not.toContain('boom');
    });
  });

  test('a tagged refusal carrying sentinels emits the code and nothing else', () => {
    const thrown = Object.assign(new Error(SENTINEL), {
      downloadRefusal: true,
      code: DOWNLOAD_REFUSALS.MISMATCH,
      publicMessage: SENTINEL,
      storedUrl: SENTINEL,
      resolvedKey: SENTINEL,
    });
    withValidator(() => { throw thrown; }, (mod) => {
      const r = mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED);
      expect(r).toEqual({ variant: 'raw', outcome: 'refused', code: DOWNLOAD_REFUSALS.MISMATCH });
      expect(JSON.stringify(r)).not.toContain(SENTINEL);
      expect(Object.keys(r).sort()).toEqual(['code', 'outcome', 'variant']);
    });
  });

  test('a thrown value that is not an error at all is classifier-error', () => {
    for (const thrown of [SENTINEL, null, undefined, 42, { downloadRefusal: true }]) {
      withValidator(() => { throw thrown; }, (mod) => {
        const r = mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED);
        expect(r.outcome).toBe('classifier-error');
        expect(JSON.stringify(r)).not.toContain(SENTINEL);
      });
    }
  });

  test('a throwing getter on the thrown value cannot escape as an exception', () => {
    const thrown = {};
    Object.defineProperty(thrown, 'downloadRefusal', { get() { throw new Error(SENTINEL); } });
    withValidator(() => { throw thrown; }, (mod) => {
      const r = mod.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED);
      expect(r).toEqual({ variant: 'raw', outcome: 'classifier-error' });
      expect(JSON.stringify(r)).not.toContain(SENTINEL);
    });
  });

  test('sentinels in the record and the policy never reach the output', () => {
    const r = record({
      s3_key_raw: `${SENTINEL}/raw.png`,
      s3_url_raw: url(BUCKET, `${SENTINEL}/raw.png`),
      s3_key_processed: `${SENTINEL}/processed.png`,
      id: SENTINEL,
      file_name: SENTINEL,
    });
    const policy = { recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: BUCKET, note: SENTINEL };
    const results = C.classifyRecord(r, policy);
    const serialized = JSON.stringify([results, C.summarize([results])]);
    expect(serialized).not.toContain(SENTINEL);
    expect(serialized).not.toContain(BUCKET);
    expect(serialized).not.toContain('raw.png');
    // The resolved key really was produced inside the validator and discarded:
    // the raw reference is accepted, which is only possible if it resolved.
    expect(results.raw.outcome).toBe('accepted');
  });

  test('every result holds only fixed fields, across every outcome', () => {
    const cases = [
      [record({ s3_key_raw: RAW_KEY }), 'raw', SUPPORTED],
      [record(), 'raw', SUPPORTED],
      [record({ s3_key_raw: RAW_KEY }), 'raw', UNKNOWN_POLICY],
      [record({ s3_key_raw: RAW_KEY }), 'raw', UNSUPPORTED_POLICY],
      [record({ s3_key_raw: RAW_KEY }), 'nope', SUPPORTED],
    ];
    for (const [rec, variant, policy] of cases) {
      const r = C.classifyReference(rec, variant, policy);
      for (const k of Object.keys(r)) expect(['variant', 'outcome', 'code']).toContain(k);
      expect([...C.VARIANTS, null]).toContain(r.variant);
      expect(Object.values(C.OUTCOMES)).toContain(r.outcome);
      if ('code' in r) expect(C.EMITTABLE_CODES).toContain(r.code);
    }
  });

  test('the emittable codes are the validator\'s own constants, and only the three reachable ones', () => {
    expect(C.EMITTABLE_CODES).toEqual([
      DOWNLOAD_REFUSALS.REFERENCE_MISSING,
      DOWNLOAD_REFUSALS.NOT_RECOGNISED,
      DOWNLOAD_REFUSALS.MISMATCH,
    ]);
    // The three raised in AssetService before the validator is reached are not
    // reference verdicts and must never be emitted by this diagnostic.
    for (const unreachable of [
      DOWNLOAD_REFUSALS.NOT_AUTHORIZED,
      DOWNLOAD_REFUSALS.UNKNOWN_VARIANT,
      DOWNLOAD_REFUSALS.ASSET_NOT_FOUND,
    ]) {
      expect(C.EMITTABLE_CODES).not.toContain(unreachable);
    }
  });
});

describe('the summary counts, with denominators that cannot be confused', () => {
  const accepted = record({ s3_key_raw: RAW_KEY, s3_key_processed: PROCESSED_KEY });
  const rawOnly = record({ s3_key_raw: RAW_KEY });
  const nothing = record();

  test('raw and processed have separate denominators, each equal to the record count', () => {
    const s = C.summarize([accepted, rawOnly, nothing].map((r) => C.classifyRecord(r, SUPPORTED)));
    expect(s.records).toBe(3);
    expect(s.variants.raw.total).toBe(3);
    expect(s.variants.processed.total).toBe(3);
    expect(s.skipped).toBe(0);
  });

  test('mixed accepted and refused outcomes are counted per variant', () => {
    const s = C.summarize([accepted, rawOnly, nothing].map((r) => C.classifyRecord(r, SUPPORTED)));
    expect(s.variants.raw.accepted).toBe(2);
    expect(s.variants.raw.refused).toBe(1);
    expect(s.variants.processed.accepted).toBe(1);
    expect(s.variants.processed.refused).toBe(2);
    expect(s.refusalCodes.raw[DOWNLOAD_REFUSALS.REFERENCE_MISSING]).toBe(1);
    expect(s.refusalCodes.processed[DOWNLOAD_REFUSALS.REFERENCE_MISSING]).toBe(2);
  });

  test('each variant\'s outcome counts sum to its total: nothing leaves the denominator', () => {
    const results = [
      C.classifyRecord(accepted, SUPPORTED),
      C.classifyRecord(rawOnly, SUPPORTED),
      C.classifyRecord(nothing, UNKNOWN_POLICY),
      C.classifyRecord(accepted, UNSUPPORTED_POLICY),
      C.classifyRecord(null, SUPPORTED),
    ];
    const s = C.summarize(results);
    for (const variant of C.VARIANTS) {
      const t = s.variants[variant];
      const sum = Object.values(C.OUTCOMES).reduce((n, o) => n + t[o], 0);
      expect(sum).toBe(t.total);
      expect(t.total).toBe(s.records);
      const codeSum = Object.values(s.refusalCodes[variant]).reduce((n, v) => n + v, 0);
      expect(codeSum).toBe(t.refused);
    }
  });

  test('unknown, unsupported, unusable and classifier-error are all retained', () => {
    const errored = withValidator(() => { throw new TypeError('x'); },
      (mod) => mod.classifyRecord(record({ s3_key_raw: RAW_KEY }), SUPPORTED));
    const s = C.summarize([
      C.classifyRecord(nothing, UNKNOWN_POLICY),
      C.classifyRecord(nothing, UNSUPPORTED_POLICY),
      C.classifyRecord('not a record', SUPPORTED),
      errored,
    ]);
    expect(s.records).toBe(4);
    expect(s.variants.raw['policy-unknown']).toBe(1);
    expect(s.variants.raw['policy-unsupported']).toBe(1);
    expect(s.variants.raw['input-unusable']).toBe(1);
    expect(s.variants.raw['classifier-error']).toBe(1);
    expect(s.variants.raw.accepted).toBe(0);
    expect(s.variants.raw.refused).toBe(0);
  });

  test('an empty input counts nothing and invents nothing', () => {
    const s = C.summarize([]);
    expect(s.records).toBe(0);
    expect(s.skipped).toBe(0);
    for (const variant of C.VARIANTS) {
      expect(s.variants[variant].total).toBe(0);
      for (const o of Object.values(C.OUTCOMES)) expect(s.variants[variant][o]).toBe(0);
    }
  });

  test('a non-array input counts nothing rather than guessing', () => {
    for (const bad of [null, undefined, 'x', 3, {}]) expect(C.summarize(bad).records).toBe(0);
  });

  test('an unreadable entry is skipped and NOT given an invented outcome', () => {
    const s = C.summarize([
      C.classifyRecord(accepted, SUPPORTED),
      null,
      { raw: { variant: 'raw', outcome: 'made-up' }, processed: { variant: 'processed', outcome: 'accepted' } },
      { raw: { variant: 'raw', outcome: 'accepted' } },
    ]);
    expect(s.records).toBe(1);
    expect(s.skipped).toBe(3);
    expect(s.variants.raw.total).toBe(1);
    const sum = Object.values(C.OUTCOMES).reduce((n, o) => n + s.variants.raw[o], 0);
    expect(sum).toBe(1);
  });

  test('record-level and variant-level totals are reported separately, never summed', () => {
    const s = C.summarize([accepted, rawOnly].map((r) => C.classifyRecord(r, SUPPORTED)));
    expect(s.records).toBe(2);
    expect(s.variants.raw.total + s.variants.processed.total).toBe(4);
    // There is no field holding 4: a combined variant figure would read as a
    // record count and double every record.
    expect(Object.keys(s).sort()).toEqual(['records', 'refusalCodes', 'skipped', 'variants']);
  });

  test('the summary holds only numbers and the fixed variant and code names', () => {
    const s = C.summarize([C.classifyRecord(accepted, SUPPORTED)]);
    expect(typeof s.records).toBe('number');
    for (const variant of C.VARIANTS) {
      for (const v of Object.values(s.variants[variant])) expect(typeof v).toBe('number');
      for (const v of Object.values(s.refusalCodes[variant])) expect(typeof v).toBe('number');
    }
    expect(Object.keys(s.variants).sort()).toEqual(['processed', 'raw']);
  });
});

describe('classifyRecord covers both variants, every time', () => {
  test('both variants are always present, so neither denominator can go short', () => {
    for (const policy of [SUPPORTED, UNKNOWN_POLICY, UNSUPPORTED_POLICY, NO_BUCKET, null]) {
      const r = C.classifyRecord(record({ s3_key_raw: RAW_KEY }), policy);
      expect(Object.keys(r).sort()).toEqual(['processed', 'raw']);
      expect(r.raw.variant).toBe('raw');
      expect(r.processed.variant).toBe('processed');
    }
  });

  test('one record can hold one acceptable and one refused reference', () => {
    const r = C.classifyRecord(record({ s3_key_raw: RAW_KEY }), SUPPORTED);
    expect(r.raw.outcome).toBe('accepted');
    expect(r.processed.outcome).toBe('refused');
  });
});

describe('the offline execution boundary', () => {
  const source = fs.readFileSync(MODULE_PATH, 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  test('its only require is the pure validator', () => {
    const requires = code.match(/require\(['"][^'"]+['"]\)/g) || [];
    expect(requires).toEqual(["require('../../src/services/assetReference')"]);
  });

  test('no runtime service, client or application module is imported', () => {
    for (const forbidden of [
      'AssetService', 'assetBucket', 'rawClipMedia', 'rawClipsService',
      '@aws-sdk', 'ioredis', 'redis', 'bull', 'sequelize', '../models', 'dotenv',
      'child_process', 'fluent-ffmpeg', 'sharp', 'axios', 'node-fetch',
    ]) {
      expect(code).not.toContain(forbidden);
    }
  });

  test('it reads no environment, writes no file and opens no socket', () => {
    for (const forbidden of ['process.env', 'writeFile', 'readFile', 'createWriteStream', 'http', 'net.', 'fetch(']) {
      expect(code).not.toContain(forbidden);
    }
  });

  test('it defines no CLI entry point', () => {
    expect(code).not.toContain('require.main');
    expect(code).not.toContain('process.argv');
    expect(code).not.toContain('process.stdout');
  });

  test('importing and running it loads exactly two modules, with an empty environment', () => {
    // Measured in a real child process rather than inside Jest, whose module
    // registry is not require.cache, so the count here is the actual one.
    const probe = `
      const m = require(${JSON.stringify(MODULE_PATH)});
      const loaded = Object.keys(require.cache).filter((k) => !k.startsWith('node:'));
      const r = m.classifyRecord(
        { s3_key_raw: ${JSON.stringify(RAW_KEY)}, s3_url_raw: null, s3_key_processed: null, s3_url_processed: null },
        { recognition: 'supported', bucket: ${JSON.stringify(BUCKET)} },
      );
      process.stdout.write(JSON.stringify({
        loaded: loaded.map((k) => k.split('/').pop()).sort(),
        envCount: Object.keys(process.env).length,
        raw: r.raw.outcome,
      }));
    `;
    const run = spawnSync(process.execPath, ['-e', probe], { env: {}, encoding: 'utf8', timeout: 20000 });
    expect(run.status).toBe(0);
    const out = JSON.parse(run.stdout);
    expect(out.loaded).toEqual(['assetReference.js', 'referenceClassification.js']);
    expect(out.envCount).toBe(0);
    expect(out.raw).toBe('accepted');
  });

  test('classifying makes no network, filesystem or process call', () => {
    const net = require('net');
    const dns = require('dns');
    const http = require('http');
    const https = require('https');
    const spies = [
      jest.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => { throw new Error('net'); }),
      jest.spyOn(dns, 'lookup').mockImplementation(() => { throw new Error('dns'); }),
      jest.spyOn(http, 'request').mockImplementation(() => { throw new Error('http'); }),
      jest.spyOn(https, 'request').mockImplementation(() => { throw new Error('https'); }),
      jest.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('fs'); }),
      jest.spyOn(fs, 'readFileSync').mockImplementation(() => { throw new Error('fs'); }),
    ];
    try {
      const out = C.classifyRecord(record({ s3_key_raw: RAW_KEY, s3_url_raw: url(BUCKET, RAW_KEY) }), SUPPORTED);
      expect(out.raw.outcome).toBe('accepted');
      C.summarize([out]);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  test('the exported surface is exactly what is used', () => {
    expect(Object.keys(C).sort()).toEqual([
      'EMITTABLE_CODES', 'OUTCOMES', 'POLICY_RECOGNITION', 'VARIANTS',
      'classifyRecord', 'classifyReference', 'summarize',
    ]);
    expect(C.VARIANTS).toEqual(['raw', 'processed']);
    expect(Object.isFrozen(C.VARIANTS)).toBe(true);
    expect(Object.isFrozen(C.OUTCOMES)).toBe(true);
    expect(Object.isFrozen(C.EMITTABLE_CODES)).toBe(true);
  });

  test('it holds no copy of Diagnostic A\'s source identities and computes no digest', () => {
    expect(code).not.toContain('STORAGE_IDENTITIES');
    expect(code).not.toContain('STORAGE_SOURCES');
    expect(code).not.toContain('createHash');
    expect(code).not.toContain('sha256');
    expect(code.match(/[0-9a-f]{64}/g)).toBeNull();
  });

  test('it holds no bucket name, precedence chain or legacy widening of its own', () => {
    for (const forbidden of [
      'episode-metadata-assets-dev', 'AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET',
      'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS', 'APPROVED_BUCKETS', 'isApprovedBucket',
    ]) {
      expect(code).not.toContain(forbidden);
    }
  });

  test('it restates none of the validator\'s rules', () => {
    for (const forbidden of [
      'amazonaws', 'decodeURIComponent', 'new URL(', 'VARIANT_COLUMNS',
      's3_key_raw', 's3_url_raw', 's3_key_processed', 's3_url_processed',
      'variantReference(', 'originalReference', 'NO_ORIGINAL', 'ORIGINAL_UNESTABLISHED',
    ]) {
      expect(code).not.toContain(forbidden);
    }
    // The three emittable codes come from the validator's exported constants,
    // never written out again as literals.
    expect(code).not.toContain("'REFERENCE_MISSING'");
    expect(code).not.toContain("'REFERENCE_NOT_RECOGNISED'");
    expect(code).not.toContain("'REFERENCE_MISMATCH'");
  });

  test('it classifies no footage reference', () => {
    for (const forbidden of ['s3_key_cutout', 'url_cutout', 'thumbnail_key', 'thumbnail_url', 'MEDIA_REFERENCES']) {
      expect(code).not.toContain(forbidden);
    }
  });

  test('it implements no naming-shape classifier', () => {
    expect(code).not.toContain('SHAPES');
    expect(code).not.toContain('shape');
    expect(code).not.toContain('randomUUID');
  });

  test('it implements no scan completeness or pagination machinery', () => {
    for (const forbidden of ['truncated', 'complete', 'cursor', 'offset', 'LIMIT', 'pagination']) {
      expect(code).not.toContain(forbidden);
    }
  });
});

/**
 * Hostile-input containment: the R-1 to R-4 corrections of phase D7-4B-R2.
 *
 * Everything below describes one boundary: untrusted objects reach this module,
 * and nothing they do may escape it, be believed, or move a counter it has not
 * earned. The inputs here are synthetic and offline; the sentinel never names a
 * real bucket, key, asset or person.
 */
describe('a hostile input object is contained, not believed', () => {
  const SENTINEL = 'SENSITIVE-SENTINEL-c0ffee';
  const throwingGetter = () => { throw new Error(SENTINEL); };

  /** An own, enumerable property whose getter throws when read. */
  const withThrowingOwn = (base, name) => {
    const object = { ...base };
    Object.defineProperty(object, name, { get: throwingGetter, enumerable: true, configurable: true });
    return object;
  };

  const classification = (variant, outcome, code) => (
    code === undefined ? { variant, outcome } : { variant, outcome, code }
  );
  const acceptedRaw = () => classification('raw', C.OUTCOMES.ACCEPTED);
  const acceptedProcessed = () => classification('processed', C.OUTCOMES.ACCEPTED);
  const pair = (raw, processed) => ({ raw, processed });

  /** No counter moved, and the entry was reported rather than dropped. */
  const expectSkippedOnly = (summary, skipped = 1) => {
    expect(summary.records).toBe(0);
    expect(summary.skipped).toBe(skipped);
    for (const variant of C.VARIANTS) {
      expect(summary.variants[variant].total).toBe(0);
      for (const outcome of Object.values(C.OUTCOMES)) {
        expect(summary.variants[variant][outcome]).toBe(0);
      }
      for (const code of C.EMITTABLE_CODES) expect(summary.refusalCodes[variant][code]).toBe(0);
    }
  };

  describe('R-1: an exception from a caller-supplied read never escapes', () => {
    test('a throwing policy recognition getter is policy-unknown, not a thrown error', () => {
      const policy = withThrowingOwn({ bucket: BUCKET }, 'recognition');
      expect(() => C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy)).not.toThrow();
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNKNOWN });
    });

    test('a throwing policy bucket getter is policy-unknown, not a thrown error', () => {
      const policy = withThrowingOwn({ recognition: C.POLICY_RECOGNITION.SUPPORTED }, 'bucket');
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNKNOWN });
    });

    test('a throwing own-property inspection is inside the boundary, not around it', () => {
      // hasOwnProperty runs a proxy trap, so the inspection itself can throw.
      const policy = new Proxy(
        { recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: BUCKET },
        { getOwnPropertyDescriptor: throwingGetter, has: throwingGetter },
      );
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNKNOWN });
    });

    test('a throwing record getter remains classifier-error, as before', () => {
      // Unchanged behaviour: this read happens inside the validator call, which
      // the existing try already covers. Recorded here so the two paths are
      // visibly distinct rather than accidentally alike.
      const hostile = withThrowingOwn(record(), 's3_key_raw');
      expect(C.classifyReference(hostile, 'raw', SUPPORTED))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.CLASSIFIER_ERROR });
    });

    test.each(['raw', 'processed'])('a throwing %s entry getter skips the pair', (name) => {
      const entry = withThrowingOwn(pair(acceptedRaw(), acceptedProcessed()), name);
      expect(() => C.summarize([entry])).not.toThrow();
      expectSkippedOnly(C.summarize([entry]));
    });

    test.each(['variant', 'outcome', 'code'])('a throwing inner %s getter skips the pair', (name) => {
      const hostile = withThrowingOwn({ variant: 'raw', outcome: C.OUTCOMES.REFUSED }, name);
      expect(() => C.summarize([pair(hostile, acceptedProcessed())])).not.toThrow();
      expectSkippedOnly(C.summarize([pair(hostile, acceptedProcessed())]));
    });

    test('an element accessor that throws skips that position only', () => {
      const entries = new Proxy([pair(acceptedRaw(), acceptedProcessed()), null, pair(acceptedRaw(), acceptedProcessed())], {
        get(target, key) {
          if (key === '1') throwingGetter();
          return target[key];
        },
      });
      const summary = C.summarize(entries);
      expect(summary.records).toBe(2);
      expect(summary.skipped).toBe(1);
      expect(summary.variants.raw.accepted).toBe(2);
    });

    test('no thrown message, name or stack reaches the output', () => {
      const policy = withThrowingOwn({ bucket: BUCKET }, 'recognition');
      const entry = withThrowingOwn(pair(acceptedRaw(), acceptedProcessed()), 'raw');
      const serialized = JSON.stringify([
        C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy),
        C.summarize([entry]),
      ]);
      expect(serialized).not.toContain(SENTINEL);
      expect(serialized).not.toContain('Error');
      expect(serialized).not.toContain('at Object');
    });
  });

  describe('R-2: only an object\'s OWN properties establish anything', () => {
    test('an inherited recognition and bucket do not establish a supported policy', () => {
      const policy = Object.create({ recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: BUCKET });
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNKNOWN });
    });

    test('an inherited recognition with an own bucket is still policy-unknown', () => {
      const policy = Object.assign(Object.create({ recognition: C.POLICY_RECOGNITION.SUPPORTED }), { bucket: BUCKET });
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNKNOWN });
    });

    test('an inherited unsupported recognition does not report policy-unsupported', () => {
      // policy-unsupported is a specific claim about what the caller was told.
      // Inheriting the word is not being told it.
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', Object.create({ recognition: C.POLICY_RECOGNITION.UNSUPPORTED })))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNKNOWN });
    });

    test('an EXPLICIT unsupported recognition needs no bucket to be reported', () => {
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', { recognition: C.POLICY_RECOGNITION.UNSUPPORTED }))
        .toEqual({ variant: 'raw', outcome: C.OUTCOMES.POLICY_UNSUPPORTED });
    });

    test('explicit recognition precedence is unchanged for ordinary inputs', () => {
      const asset = record({ s3_key_raw: RAW_KEY });
      expect(C.classifyReference(asset, 'raw', UNSUPPORTED_POLICY).outcome).toBe(C.OUTCOMES.POLICY_UNSUPPORTED);
      expect(C.classifyReference(asset, 'raw', UNKNOWN_POLICY).outcome).toBe(C.OUTCOMES.POLICY_UNKNOWN);
      expect(C.classifyReference(asset, 'raw', NO_BUCKET).outcome).toBe(C.OUTCOMES.POLICY_UNKNOWN);
      expect(C.classifyReference(asset, 'raw', SUPPORTED).outcome).toBe(C.OUTCOMES.ACCEPTED);
    });

    test('inherited raw and processed classifications are not countable', () => {
      expectSkippedOnly(C.summarize([Object.create(pair(acceptedRaw(), acceptedProcessed()))]));
    });

    test.each(['variant', 'outcome'])('an inherited inner %s is not countable', (name) => {
      const own = { variant: 'raw', outcome: C.OUTCOMES.ACCEPTED };
      delete own[name];
      const hostile = Object.assign(Object.create({ [name]: name === 'variant' ? 'raw' : C.OUTCOMES.ACCEPTED }), own);
      expectSkippedOnly(C.summarize([pair(hostile, acceptedProcessed())]));
    });

    test('an inherited refusal code cannot satisfy reconciliation', () => {
      const hostile = Object.assign(
        Object.create({ code: DOWNLOAD_REFUSALS.REFERENCE_MISSING }),
        { variant: 'raw', outcome: C.OUTCOMES.REFUSED },
      );
      expectSkippedOnly(C.summarize([pair(hostile, acceptedProcessed())]));
    });

    test('the whitespace-only bucket contract is preserved, not normalised', () => {
      // The application applies plain truthiness to its bucket selection: no
      // trim, no lowercase, no name check. Validating here would describe a
      // bucket the application would not have chosen.
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', { recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: '   ' }).outcome)
        .toBe(C.OUTCOMES.ACCEPTED);
    });

    test('a bucket named exactly like an outcome is a bucket, not an outcome', () => {
      // The policy reader reports its verdict in a field of its own, so a
      // bucket literally called 'policy-unknown' cannot be mistaken for one.
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', { recognition: C.POLICY_RECOGNITION.SUPPORTED, bucket: C.OUTCOMES.POLICY_UNKNOWN }).outcome)
        .toBe(C.OUTCOMES.ACCEPTED);
    });
  });

  describe('R-3: a mislabelled classification pair is rejected whole', () => {
    test('swapped variant labels count for neither variant', () => {
      expectSkippedOnly(C.summarize([pair(classification('processed', C.OUTCOMES.ACCEPTED), classification('raw', C.OUTCOMES.ACCEPTED))]));
    });

    test.each(['raw', 'processed'])('a missing %s label is not countable', (name) => {
      const entry = pair(acceptedRaw(), acceptedProcessed());
      delete entry[name].variant;
      expectSkippedOnly(C.summarize([entry]));
    });

    test('a null inner variant label is not countable', () => {
      expectSkippedOnly(C.summarize([pair(classification(null, C.OUTCOMES.INPUT_UNUSABLE), acceptedProcessed())]));
    });

    test('a valid raw half is not counted when the processed half is malformed', () => {
      expectSkippedOnly(C.summarize([pair(acceptedRaw(), classification('processed', C.OUTCOMES.REFUSED))]));
    });

    test('a valid processed half is not counted when the raw half is malformed', () => {
      expectSkippedOnly(C.summarize([pair(classification('raw', C.OUTCOMES.REFUSED), acceptedProcessed())]));
    });

    test('a pair rejected on its SECOND variant leaves no partial increment', () => {
      // The whole pair is validated before any counter moves, so the raw half
      // of a pair whose processed half is bad must not survive in the tally.
      const summary = C.summarize([pair(acceptedRaw(), classification('raw', C.OUTCOMES.ACCEPTED))]);
      expectSkippedOnly(summary);
      expect(summary.variants.raw.accepted).toBe(0);
    });
  });

  describe('R-4: a refusal is counted only with its allowlisted code', () => {
    test('a refusal with no code at all is not countable', () => {
      expectSkippedOnly(C.summarize([pair(classification('raw', C.OUTCOMES.REFUSED), acceptedProcessed())]));
    });

    test('a refusal carrying an unknown code is not countable', () => {
      expectSkippedOnly(C.summarize([pair(classification('raw', C.OUTCOMES.REFUSED, 'NOT_ON_THE_LIST'), acceptedProcessed())]));
    });

    test('a refusal code is never invented to make a pair countable', () => {
      const summary = C.summarize([pair(classification('raw', C.OUTCOMES.REFUSED), acceptedProcessed())]);
      for (const code of C.EMITTABLE_CODES) expect(summary.refusalCodes.raw[code]).toBe(0);
    });

    test.each([
      C.OUTCOMES.ACCEPTED,
      C.OUTCOMES.POLICY_UNKNOWN,
      C.OUTCOMES.POLICY_UNSUPPORTED,
      C.OUTCOMES.INPUT_UNUSABLE,
      C.OUTCOMES.CLASSIFIER_ERROR,
    ])('an unexpected code on a %s classification makes the pair malformed', (outcome) => {
      // Not silently discarded while the pair is counted as sound.
      expectSkippedOnly(C.summarize([pair(classification('raw', outcome, DOWNLOAD_REFUSALS.REFERENCE_MISSING), acceptedProcessed())]));
    });

    test('classifier-produced refusals still reconcile exactly', () => {
      const refused = C.classifyRecord(record({ s3_key_processed: PROCESSED_KEY }), SUPPORTED);
      const summary = C.summarize([refused]);
      expect(summary.records).toBe(1);
      expect(summary.variants.processed.refused).toBe(1);
      expect(summary.refusalCodes.processed[DOWNLOAD_REFUSALS.MISMATCH]).toBe(1);
      expect(Object.values(summary.refusalCodes.processed).reduce((a, b) => a + b, 0))
        .toBe(summary.variants.processed.refused);
    });
  });

  describe('a validated value is the value that gets counted', () => {
    test('the policy bucket is read exactly once', () => {
      // A getter is free to answer differently on a second read. Validating one
      // value and then passing another would classify against a bucket that was
      // never checked, so the snapshot is taken once and reused.
      let reads = 0;
      const policy = { recognition: C.POLICY_RECOGNITION.SUPPORTED };
      Object.defineProperty(policy, 'bucket', {
        get() { reads += 1; return reads === 1 ? BUCKET : OTHER_BUCKET; },
        enumerable: true,
      });
      expect(C.classifyReference(record({ s3_key_raw: RAW_KEY }), 'raw', policy).outcome).toBe(C.OUTCOMES.ACCEPTED);
      expect(reads).toBe(1);
    });

    test('a bucket that changes on re-read cannot smuggle a second bucket in', () => {
      let reads = 0;
      const policy = { recognition: C.POLICY_RECOGNITION.SUPPORTED };
      Object.defineProperty(policy, 'bucket', {
        get() { reads += 1; return reads === 1 ? BUCKET : SENTINEL; },
        enumerable: true,
      });
      const asset = record({ s3_key_raw: RAW_KEY, s3_url_raw: url(BUCKET, RAW_KEY) });
      expect(C.classifyReference(asset, 'raw', policy).outcome).toBe(C.OUTCOMES.ACCEPTED);
      expect(reads).toBe(1);
    });

    test('each aggregation property is read exactly once per entry', () => {
      const counts = { variant: 0, outcome: 0, code: 0 };
      const hostile = {};
      Object.defineProperty(hostile, 'variant', { get() { counts.variant += 1; return 'raw'; }, enumerable: true });
      Object.defineProperty(hostile, 'outcome', { get() { counts.outcome += 1; return C.OUTCOMES.ACCEPTED; }, enumerable: true });
      expect(C.summarize([pair(hostile, acceptedProcessed())]).records).toBe(1);
      expect(counts.variant).toBe(1);
      expect(counts.outcome).toBe(1);
    });

    test('an outcome that changes on re-read cannot be counted twice or elsewhere', () => {
      let reads = 0;
      const hostile = { variant: 'raw' };
      Object.defineProperty(hostile, 'outcome', {
        get() { reads += 1; return reads === 1 ? C.OUTCOMES.ACCEPTED : C.OUTCOMES.REFUSED; },
        enumerable: true,
      });
      const summary = C.summarize([pair(hostile, acceptedProcessed())]);
      expect(reads).toBe(1);
      expect(summary.variants.raw.accepted).toBe(1);
      expect(summary.variants.raw.refused).toBe(0);
      expect(summary.variants.raw.total).toBe(1);
    });
  });

  describe('denominators survive every hostile batch', () => {
    const valid = () => pair(acceptedRaw(), acceptedProcessed());

    const expectInvariants = (summary, supplied) => {
      expect(summary.records + summary.skipped).toBe(supplied);
      for (const variant of C.VARIANTS) {
        const tally = summary.variants[variant];
        expect(tally.total).toBe(summary.records);
        expect(Object.values(C.OUTCOMES).reduce((sum, outcome) => sum + tally[outcome], 0)).toBe(tally.total);
        expect(Object.values(summary.refusalCodes[variant]).reduce((a, b) => a + b, 0)).toBe(tally.refused);
      }
    };

    test('malformed entries before, between and after valid ones', () => {
      const entries = [null, valid(), { raw: acceptedRaw() }, valid(), 'not-an-object', undefined];
      const summary = C.summarize(entries);
      expect(summary.records).toBe(2);
      expect(summary.skipped).toBe(4);
      expectInvariants(summary, entries.length);
    });

    test('sparse array positions count as skipped, and the rest still count', () => {
      const entries = [];
      entries[0] = valid();
      entries[3] = valid();
      const summary = C.summarize(entries);
      expect(summary.records).toBe(2);
      expect(summary.skipped).toBe(2);
      expectInvariants(summary, 4);
    });

    test('a refused classifier-produced batch reconciles by code', () => {
      const entries = [
        C.classifyRecord(record({ s3_key_raw: RAW_KEY }), SUPPORTED),
        C.classifyRecord(record(), SUPPORTED),
        C.classifyRecord(record({ s3_key_processed: PROCESSED_KEY }), SUPPORTED),
      ];
      const summary = C.summarize(entries);
      expect(summary.records).toBe(3);
      expectInvariants(summary, entries.length);
    });

    test('a hostile batch moves no counter it has not earned', () => {
      const entries = [
        valid(),
        pair(classification('processed', C.OUTCOMES.ACCEPTED), classification('raw', C.OUTCOMES.ACCEPTED)),
        pair(classification('raw', C.OUTCOMES.REFUSED), acceptedProcessed()),
        pair(classification('raw', C.OUTCOMES.ACCEPTED, 'SURPRISE'), acceptedProcessed()),
        Object.create(valid()),
        valid(),
      ];
      const summary = C.summarize(entries);
      expect(summary.records).toBe(2);
      expect(summary.skipped).toBe(4);
      expectInvariants(summary, entries.length);
    });

    test('an evaluated input-unusable record stays distinct from a malformed input', () => {
      // One is a measurement; the other is the absence of one.
      const evaluated = C.summarize([C.classifyRecord('not-a-record', SUPPORTED)]);
      expect(evaluated.records).toBe(1);
      expect(evaluated.skipped).toBe(0);
      expect(evaluated.variants.raw['input-unusable']).toBe(1);
      expect(evaluated.variants.processed['input-unusable']).toBe(1);

      const malformed = C.summarize(['not-a-record']);
      expect(malformed.records).toBe(0);
      expect(malformed.skipped).toBe(1);
      expect(malformed.variants.raw['input-unusable']).toBe(0);
    });
  });

  describe('the summary stays a fixed-schema, counts-only output', () => {
    const hostileBatch = [
      { raw: { variant: 'raw', outcome: SENTINEL }, processed: acceptedProcessed() },
      { raw: { variant: 'raw', outcome: C.OUTCOMES.REFUSED, code: SENTINEL }, processed: acceptedProcessed() },
      { raw: { variant: '__proto__', outcome: C.OUTCOMES.ACCEPTED }, processed: acceptedProcessed() },
      { raw: { variant: 'raw', outcome: '__proto__' }, processed: acceptedProcessed() },
      { raw: { variant: 'raw', outcome: 'constructor' }, processed: acceptedProcessed() },
      { raw: { variant: 'raw', outcome: C.OUTCOMES.ACCEPTED, key: SENTINEL, url: SENTINEL, bucket: SENTINEL }, processed: acceptedProcessed() },
      // Prototype-sourced data, built without a literal __proto__ key: an
      // Object.prototype member name used as a literal key collides with the
      // schema-agreement collector's property-name-indexed accumulator.
      Object.assign(Object.create({ polluted: true }), { raw: acceptedRaw(), processed: acceptedProcessed() }),
    ];

    test('no hostile entry adds, renames or removes an output field', () => {
      const summary = C.summarize(hostileBatch);
      expect(Object.keys(summary)).toEqual(['records', 'skipped', 'variants', 'refusalCodes']);
      for (const variant of C.VARIANTS) {
        expect(Object.keys(summary.variants[variant]))
          .toEqual(['total', ...Object.values(C.OUTCOMES)]);
        expect(Object.keys(summary.refusalCodes[variant])).toEqual([...C.EMITTABLE_CODES]);
      }
    });

    test('every value in the summary is a number', () => {
      const summary = C.summarize(hostileBatch);
      const numbers = [summary.records, summary.skipped];
      for (const variant of C.VARIANTS) {
        numbers.push(...Object.values(summary.variants[variant]), ...Object.values(summary.refusalCodes[variant]));
      }
      expect(numbers.every((value) => typeof value === 'number' && Number.isFinite(value))).toBe(true);
    });

    test('no sentinel, key, url or bucket name reaches serialized output', () => {
      const serialized = JSON.stringify(C.summarize(hostileBatch));
      for (const secret of [SENTINEL, BUCKET, OTHER_BUCKET, RAW_KEY, PROCESSED_KEY]) {
        expect(serialized).not.toContain(secret);
      }
    });

    test('no prototype is mutated by any hostile entry', () => {
      C.summarize(hostileBatch);
      expect({}.polluted).toBeUndefined();
      expect(Object.getOwnPropertyNames(Object.prototype)).not.toContain('records');
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'total')).toBe(false);
    });
  });
});
