/**
 * Level 4 storage configuration: what the two bucket policies actually selected
 * when their modules were INITIALIZED (Evoni, 2026-12-23).
 *
 * Level 4 is the one level a request-time read cannot reach. `process.env` read
 * inside a handler describes the environment at that moment; the selection the
 * process is USING was fixed when the module was required. These tests drive the
 * real modules through jest.isolateModules, which is the existing pattern in
 * tests/unit/services/assetBucket.test.js, so each case is a genuine fresh
 * initialization rather than a simulation of one.
 *
 * What these tests do NOT establish: that the configuration is correct, that a
 * bucket exists or is reachable, that credentials permit anything, that signing
 * succeeds, or that stored references are compatible. Level 4 only.
 *
 * No real bucket, credential, network or media is involved: every value here is
 * synthetic.
 */

const SHARED = '../../../src/services/assetBucket';
const CATALOG = '../../../src/services/AssetService';

const KEYS = [
  'AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS',
];

/** Initialize one module fresh under exactly `env`, then restore the process env. */
function initWith(env, modulePath) {
  const saved = {};
  KEYS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; });
  Object.entries(env).forEach(([k, v]) => { process.env[k] = v; });
  let mod;
  try {
    jest.isolateModules(() => { mod = require(modulePath); });
  } finally {
    KEYS.forEach((k) => {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    });
  }
  return mod;
}

const shared = (env = {}) => initWith(env, SHARED);
const catalog = (env = {}) => initWith(env, CATALOG);

const CATALOG_DEFAULT = 'episode-metadata-assets-dev';

describe('level 4 - the shared resolver captures its selection and its provenance', () => {
  test.each([
    ['AWS_S3_BUCKET', { AWS_S3_BUCKET: 'alpha' }],
    ['S3_PRIMARY_BUCKET', { S3_PRIMARY_BUCKET: 'beta' }],
    ['S3_ASSET_BUCKET', { S3_ASSET_BUCKET: 'gamma' }],
  ])('a value in %s is a configured value', (_name, env) => {
    expect(shared(env).assetBucketSelectionProvenance()).toBe('a configured value');
  });

  test('its precedence is unchanged: earlier candidates win, in order', () => {
    const all = { AWS_S3_BUCKET: 'alpha', S3_PRIMARY_BUCKET: 'beta', S3_ASSET_BUCKET: 'gamma' };
    expect(shared(all).ASSET_BUCKET).toBe('alpha');
    expect(shared({ S3_PRIMARY_BUCKET: 'beta', S3_ASSET_BUCKET: 'gamma' }).ASSET_BUCKET).toBe('beta');
    expect(shared({ S3_ASSET_BUCKET: 'gamma' }).ASSET_BUCKET).toBe('gamma');
  });

  test('with nothing set there is no selection, and no invented default', () => {
    const m = shared({});
    expect(m.ASSET_BUCKET).toBeNull();
    expect(m.assetBucketSelectionProvenance()).toBe('no selection');
  });

  test("'its built-in default' is not reachable for this policy and is never returned", () => {
    for (const env of [{}, { AWS_S3_BUCKET: 'alpha' }, { S3_ASSET_BUCKET: 'gamma' }]) {
      expect(shared(env).assetBucketSelectionProvenance()).not.toBe('its built-in default');
    }
  });
});

describe('level 4 - the catalog captures its own, distinct selection', () => {
  test.each([
    ['AWS_S3_BUCKET', { AWS_S3_BUCKET: 'alpha' }],
    ['S3_ASSET_BUCKET', { S3_ASSET_BUCKET: 'gamma' }],
  ])('a value in %s is a configured value', (_name, env) => {
    expect(catalog(env).storageSelectionProvenance()).toBe('a configured value');
  });

  test('with nothing set it takes its built-in default, and says so', () => {
    expect(catalog({}).storageSelectionProvenance()).toBe('its built-in default');
  });

  test('it does not read the shared resolver\u2019s middle candidate', () => {
    // The policies are deliberately different. A value only in the shared
    // resolver's own variable leaves the catalog on its default.
    const m = catalog({ S3_PRIMARY_BUCKET: 'beta' });
    expect(m.storageSelectionProvenance()).toBe('its built-in default');
    expect(m.compareSelectionWith('beta')).toBe('different selected values');
    expect(m.compareSelectionWith(CATALOG_DEFAULT)).toBe('same selected value');
  });

  test("'no selection' is not reachable for this policy and is never returned", () => {
    for (const env of [{}, { AWS_S3_BUCKET: 'alpha' }, { S3_ASSET_BUCKET: 'gamma' }]) {
      expect(catalog(env).storageSelectionProvenance()).not.toBe('no selection');
    }
  });
});

describe('level 4 - provenance is captured, never inferred from the value', () => {
  test('a value explicitly configured TO THE DEFAULT still reports configured', () => {
    // The case the whole design exists for: the result is identical to the
    // built-in default, so nothing about the result can distinguish them.
    const m = catalog({ AWS_S3_BUCKET: CATALOG_DEFAULT });
    expect(m.storageSelectionProvenance()).toBe('a configured value');
    expect(m.compareSelectionWith(CATALOG_DEFAULT)).toBe('same selected value');
    // …and the unconfigured process selects the same value by a different route.
    expect(catalog({}).storageSelectionProvenance()).toBe('its built-in default');
  });

  test('the same holds through the catalog\u2019s second candidate', () => {
    expect(catalog({ S3_ASSET_BUCKET: CATALOG_DEFAULT }).storageSelectionProvenance())
      .toBe('a configured value');
  });
});

describe('level 4 - existing truthiness semantics are preserved exactly', () => {
  test('an empty string is skipped, as `||` skipped it', () => {
    expect(shared({ AWS_S3_BUCKET: '', S3_PRIMARY_BUCKET: 'beta' }).ASSET_BUCKET).toBe('beta');
    expect(shared({ AWS_S3_BUCKET: '', S3_PRIMARY_BUCKET: '', S3_ASSET_BUCKET: '' })
      .assetBucketSelectionProvenance()).toBe('no selection');
    expect(catalog({ AWS_S3_BUCKET: '' }).storageSelectionProvenance()).toBe('its built-in default');
  });

  test('a whitespace-only value is truthy and IS selected, as before', () => {
    // Recorded rather than corrected: changing this would change behaviour.
    const m = shared({ AWS_S3_BUCKET: '   ', S3_PRIMARY_BUCKET: 'beta' });
    expect(m.ASSET_BUCKET).toBe('   ');
    expect(m.assetBucketSelectionProvenance()).toBe('a configured value');
  });

  test('the diagnostic comparison is EXACT: it normalizes neither value', () => {
    // The question is whether the two policies selected the same value, not
    // whether normalized representations of them would match. Normalizing here
    // would report agreement between two selections that are not the same.
    expect(catalog({ AWS_S3_BUCKET: 'Alpha' }).compareSelectionWith('alpha')).toBe('different selected values');
    expect(catalog({ AWS_S3_BUCKET: 'alpha' }).compareSelectionWith('ALPHA')).toBe('different selected values');
    expect(catalog({ AWS_S3_BUCKET: 'alpha' }).compareSelectionWith('alpha ')).toBe('different selected values');
    expect(catalog({ AWS_S3_BUCKET: ' alpha' }).compareSelectionWith('alpha')).toBe('different selected values');
    expect(catalog({ AWS_S3_BUCKET: 'alpha' }).compareSelectionWith('alpha')).toBe('same selected value');
  });

  test('legacy normalization and approval are untouched by that', () => {
    // Operational behaviour, deliberately unchanged: approval still folds case
    // the way it always did. Only the diagnostic comparison is exact.
    const m = shared({ AWS_S3_BUCKET: 'alpha', S3_LEGACY_ASSET_BUCKETS: ' Older-One , older-two ' });
    expect(m.LEGACY_ASSET_BUCKETS).toEqual(['older-one', 'older-two']);
    expect(m.isApprovedBucket('OLDER-ONE')).toBe(true);
  });
});

describe('level 4 - agreement compares values, never categories', () => {
  test('two different buckets report the SAME category and still differ', () => {
    // Both policies are configured, so both categories are identical; only a
    // value comparison can tell that the buckets are not the same.
    const c = catalog({ S3_ASSET_BUCKET: 'catalog-one' });
    const s = shared({ S3_PRIMARY_BUCKET: 'shared-two' });
    expect(c.storageSelectionProvenance()).toBe('a configured value');
    expect(s.assetBucketSelectionProvenance()).toBe('a configured value');
    expect(c.storageSelectionProvenance()).toBe(s.assetBucketSelectionProvenance());
    expect(c.compareSelectionWith(s.ASSET_BUCKET)).toBe('different selected values');    // the verdict
  });

  test('the same bucket in both is the same selected value', () => {
    const c = catalog({ AWS_S3_BUCKET: 'alpha' });
    const s = shared({ AWS_S3_BUCKET: 'alpha' });
    expect(c.compareSelectionWith(s.ASSET_BUCKET)).toBe('same selected value');
  });

  test('an ABSENT shared selection is its own answer, not a difference', () => {
    // The shared resolver ends in null, so it genuinely may select nothing.
    // "nothing selected" and "two values that differ" are different facts, and
    // the existing diagnostic vocabulary already separates them.
    const c = catalog({});
    const s = shared({});
    expect(s.ASSET_BUCKET).toBeNull();
    expect(c.compareSelectionWith(s.ASSET_BUCKET)).toBe('shared resolver has no selection while the catalog selects a value');
    expect(c.compareSelectionWith(undefined)).toBe('shared resolver has no selection while the catalog selects a value');
  });

  test("the verdict is never 'unknown': both selections were captured", () => {
    const REACHABLE = ['same selected value', 'different selected values',
      'shared resolver has no selection while the catalog selects a value'];
    for (const env of [{}, { AWS_S3_BUCKET: 'alpha' }, { S3_ASSET_BUCKET: 'gamma' }, { AWS_S3_BUCKET: '' }]) {
      const c = catalog(env);
      const sv = shared(env).ASSET_BUCKET;
      expect(REACHABLE).toContain(c.compareSelectionWith(sv));
      expect(c.compareSelectionWith(sv)).not.toBe('unknown');
    }
  });
});

describe('level 4 - a later environment change cannot alter what was captured', () => {
  test('changing process.env after initialization changes neither selection', () => {
    const c = catalog({ AWS_S3_BUCKET: 'at-init' });
    const s = shared({ AWS_S3_BUCKET: 'at-init' });
    const before = [c.storageSelectionProvenance(), s.assetBucketSelectionProvenance()];

    const saved = process.env.AWS_S3_BUCKET;
    process.env.AWS_S3_BUCKET = 'changed-afterwards';
    try {
      expect(c.storageSelectionProvenance()).toBe(before[0]);
      expect(s.assetBucketSelectionProvenance()).toBe(before[1]);
      expect(c.compareSelectionWith('at-init')).toBe('same selected value');
      expect(c.compareSelectionWith('changed-afterwards')).toBe('different selected values');
      // …and the verdict against the shared resolver's captured value is the
      // one captured at initialization, not one recomputed from the new env.
      expect(c.compareSelectionWith(s.ASSET_BUCKET)).toBe('same selected value');
      expect(s.ASSET_BUCKET).toBe('at-init');
    } finally {
      if (saved === undefined) delete process.env.AWS_S3_BUCKET; else process.env.AWS_S3_BUCKET = saved;
    }
  });

  test('unsetting the variable afterwards does not turn a selection into none', () => {
    const s = shared({ S3_ASSET_BUCKET: 'gamma' });
    const saved = process.env.S3_ASSET_BUCKET;
    delete process.env.S3_ASSET_BUCKET;
    try {
      expect(s.assetBucketSelectionProvenance()).toBe('a configured value');
    } finally {
      if (saved !== undefined) process.env.S3_ASSET_BUCKET = saved;
    }
  });
});

describe('level 4 - legacy configuration is reported without its contents', () => {
  test('configured legacy buckets report only that they are configured', () => {
    const s = shared({ AWS_S3_BUCKET: 'alpha', S3_LEGACY_ASSET_BUCKETS: 'older-one,older-two' });
    expect(s.legacyBucketSupportCategory()).toBe('configured');
    // Neither the names nor the count leave the module through the category.
    expect(s.legacyBucketSupportCategory()).not.toContain('older-one');
    expect(s.legacyBucketSupportCategory()).not.toContain('older-two');
    expect(s.legacyBucketSupportCategory()).not.toMatch(/[0-9]/);
    // The existing behaviour itself is unchanged.
    expect(s.LEGACY_ASSET_BUCKETS).toEqual(['older-one', 'older-two']);
    expect(s.isApprovedBucket('older-one')).toBe(true);
  });

  test('no legacy configuration reports none configured', () => {
    const s = shared({ AWS_S3_BUCKET: 'alpha' });
    expect(s.legacyBucketSupportCategory()).toBe('none configured');
    expect(s.LEGACY_ASSET_BUCKETS).toEqual([]);
    expect(s.isApprovedBucket('older-one')).toBe(false);
  });

  test('one category is used for any number of legacy buckets', () => {
    expect(shared({ S3_LEGACY_ASSET_BUCKETS: 'one' }).legacyBucketSupportCategory())
      .toBe(shared({ S3_LEGACY_ASSET_BUCKETS: 'one,two,three' }).legacyBucketSupportCategory());
  });
});

describe('level 4 - existing approval and reference behaviour is unchanged', () => {
  test('approval still covers the configured bucket and its legacy buckets, and nothing else', () => {
    const s = shared({ AWS_S3_BUCKET: 'alpha', S3_LEGACY_ASSET_BUCKETS: 'older-one' });
    expect(s.APPROVED_BUCKETS).toEqual(['alpha', 'older-one']);
    expect(s.isApprovedBucket('alpha')).toBe(true);
    expect(s.isApprovedBucket('older-one')).toBe(true);
    expect(s.isApprovedBucket('someone-elses')).toBe(false);
    expect(s.isApprovedBucket('')).toBe(false);
    expect(s.isApprovedBucket(null)).toBe(false);
  });

  test('requireAssetBucket still refuses when nothing is configured', () => {
    const s = shared({});
    expect(() => s.requireAssetBucket()).toThrow();
    expect(shared({ AWS_S3_BUCKET: 'alpha' }).requireAssetBucket()).toBe('alpha');
  });

  test('the pure reference validator is untouched by any of this', () => {
    const ref = require('../../../src/services/assetReference');
    expect(typeof ref.resolveVariantReference).toBe('function');
    expect(Object.keys(ref.VARIANT_COLUMNS).length).toBeGreaterThan(0);
    // Raw and processed remain distinct columns: no fallback is introduced here.
    expect(ref.VARIANT_COLUMNS.raw).not.toEqual(ref.VARIANT_COLUMNS.processed);
  });
});

describe('level 4 - nothing protected is returned', () => {
  const ALLOWED_CATALOG = ['a configured value', 'its built-in default'];
  const ALLOWED_SHARED = ['a configured value', 'no selection'];
  const ALLOWED_LEGACY = ['configured', 'none configured'];

  test('every reachable category is from the fixed allowlist, in every case', () => {
    const cases = [
      {}, { AWS_S3_BUCKET: 'alpha' }, { S3_PRIMARY_BUCKET: 'beta' }, { S3_ASSET_BUCKET: 'gamma' },
      { AWS_S3_BUCKET: '' }, { AWS_S3_BUCKET: CATALOG_DEFAULT },
      { AWS_S3_BUCKET: 'alpha', S3_LEGACY_ASSET_BUCKETS: 'older-one' },
    ];
    for (const env of cases) {
      expect(ALLOWED_CATALOG).toContain(catalog(env).storageSelectionProvenance());
      const s = shared(env);
      expect(ALLOWED_SHARED).toContain(s.assetBucketSelectionProvenance());
      expect(ALLOWED_LEGACY).toContain(s.legacyBucketSupportCategory());
    }
  });

  test('no accessor returns a bucket name, and none was added', () => {
    const secret = 'a-bucket-name-that-must-not-escape';
    const c = catalog({ AWS_S3_BUCKET: secret });
    const s = shared({ AWS_S3_BUCKET: secret, S3_LEGACY_ASSET_BUCKETS: 'older-secret' });
    const reported = [
      c.storageSelectionProvenance(),
      s.assetBucketSelectionProvenance(),
      s.legacyBucketSupportCategory(),
      c.compareSelectionWith(secret),
    ].join(' | ');
    expect(reported).not.toContain(secret);
    expect(reported).not.toContain('older-secret');
    // The catalog's own value has no accessor at all.
    expect(c.BUCKET_NAME).toBeUndefined();
    expect(typeof c.storageSelectionValue).toBe('undefined');
    expect(typeof c.selectsSameBucketAs).toBe('undefined');
    expect(typeof s.assetBucketSelectionValue).toBe('undefined');
  });
});
