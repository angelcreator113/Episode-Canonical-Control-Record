/**
 * tests/unit/bucketClassification.test.js — the bucket-config classifier.
 *
 * Synthetic inputs only. Since 2026-12-27 (Route A) the module under test
 * imports src/services/assetBucket, so it no longer requires nothing: that
 * import evaluates assetBucket's own two ambient reads at load. assetBucket has
 * zero require calls of its own and opens nothing, so this suite still opens no
 * socket, touches no database, attempts no Redis connection and makes no AWS
 * call (Stage 3a decision C, no Redis exception). Every classification below is
 * a PURE evaluation of a supplied synthetic object; the constants assetBucket
 * computed at initialization are never consulted, which the ambient-independence
 * tests at the end of this file assert directly rather than assume.
 *
 * The selector under test must mirror src/services/assetBucket.js exactly:
 *   for (const variable of ORDER) { const value = env[variable]; if (value) return value; }
 */

const bc = require('../../scripts/diagnostics/bucketClassification');

const FOOTAGE = 'episode-metadata-raw-footage-dev';
const APPROVED = 'episode-metadata-storage-dev';
const STRANGER = 'some-other-bucket-nobody-approved';
const SECRET = 'AKIAEXAMPLESYNTHETIC1';

describe('bucket selection categories', () => {
  it('reports the dedicated footage bucket as its own category', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: FOOTAGE }).asset)
      .toEqual({ selection: 'raw-footage-bucket', winning_variable: 'AWS_S3_BUCKET' });
  });

  it('reports an approved asset bucket distinctly', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED }).asset)
      .toEqual({ selection: 'other-approved-asset-bucket', winning_variable: 'S3_PRIMARY_BUCKET' });
  });

  it('refuses to treat an arbitrary non-empty name as approved', () => {
    expect(bc.classifyBucketConfiguration({ S3_ASSET_BUCKET: STRANGER }).asset.selection)
      .toBe('unapproved-or-unknown-bucket');
  });

  it('reports unset when no asset variable carries a value', () => {
    expect(bc.classifyBucketConfiguration({}).asset)
      .toEqual({ selection: 'unset', winning_variable: null });
  });

  it('reports indeterminate when there is no process data at all', () => {
    for (const bad of [null, undefined, [], 'string', 7]) {
      expect(bc.classifyBucketConfiguration(bad).asset.selection).toBe('indeterminate');
    }
  });
});

describe('runtime-semantic equivalence with assetBucket (regressions)', () => {
  // DEFECT 1 (corrected): a whitespace-only string is truthy, so `if (value)`
  // SELECTS it. The earlier spec wrongly asserted it was skipped.
  it('selects a truthy whitespace-only value instead of skipping it', () => {
    const f = bc.classifyBucketConfiguration({ AWS_S3_BUCKET: '   ', S3_ASSET_BUCKET: APPROVED });
    expect(f.asset).toEqual({ selection: 'unapproved-or-unknown-bucket', winning_variable: 'AWS_S3_BUCKET' });
  });

  // DEFECT 2 (corrected): isApprovedBucket lower-cases and does not trim, so a
  // padded approved name is a DIFFERENT name and must not be approved here.
  it('does not trim before the approved-bucket comparison', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: ` ${APPROVED} ` }).asset.selection)
      .toBe('unapproved-or-unknown-bucket');
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: ` ${FOOTAGE} ` }).asset.selection)
      .toBe('unapproved-or-unknown-bucket');
  });

  it('still matches case-insensitively, as isApprovedBucket does', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: APPROVED.toUpperCase() }).asset.selection)
      .toBe('other-approved-asset-bucket');
  });

  // DEFECT 3 (corrected): falsy values of any type are skipped by `if (value)`.
  it('skips falsy non-string values exactly as the application does', () => {
    for (const falsy of [0, false, NaN]) {
      const f = bc.classifyBucketConfiguration({ AWS_S3_BUCKET: falsy, S3_PRIMARY_BUCKET: APPROVED });
      expect(f.asset.winning_variable).toBe('S3_PRIMARY_BUCKET');
    }
  });

  it('fails closed on a truthy non-string while still naming the winner', () => {
    const f = bc.classifyBucketConfiguration({ AWS_S3_BUCKET: { a: 1 } });
    expect(f.asset).toEqual({ selection: 'indeterminate', winning_variable: 'AWS_S3_BUCKET' });
    expect(f.presence.AWS_S3_BUCKET).toBe('unknown');
  });

  it('skips an empty string, which is falsy', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: '', S3_ASSET_BUCKET: APPROVED }).asset.winning_variable)
      .toBe('S3_ASSET_BUCKET');
  });
});

describe('precedence', () => {
  it('follows AWS_S3_BUCKET, then S3_PRIMARY_BUCKET, then S3_ASSET_BUCKET', () => {
    const all = { AWS_S3_BUCKET: APPROVED, S3_PRIMARY_BUCKET: FOOTAGE, S3_ASSET_BUCKET: STRANGER };
    expect(bc.classifyBucketConfiguration(all).asset.winning_variable).toBe('AWS_S3_BUCKET');
    delete all.AWS_S3_BUCKET;
    expect(bc.classifyBucketConfiguration(all).asset.winning_variable).toBe('S3_PRIMARY_BUCKET');
    delete all.S3_PRIMARY_BUCKET;
    expect(bc.classifyBucketConfiguration(all).asset.winning_variable).toBe('S3_ASSET_BUCKET');
  });

  it('never lets the footage variable act as a fourth asset fallback', () => {
    const f = bc.classifyBucketConfiguration({ S3_RAW_FOOTAGE_BUCKET: FOOTAGE });
    expect(f.asset).toEqual({ selection: 'unset', winning_variable: null });
    expect(f.footage).toEqual({ selection: 'raw-footage-bucket', winning_variable: 'S3_RAW_FOOTAGE_BUCKET' });
  });

  // The footage selector has no fallback: unset means a broken configuration.
  it('reports an absent or empty footage variable as unset, with no fallback', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: APPROVED }).footage)
      .toEqual({ selection: 'unset', winning_variable: null });
    expect(bc.classifyBucketConfiguration({ S3_RAW_FOOTAGE_BUCKET: '' }).footage)
      .toEqual({ selection: 'unset', winning_variable: null });
  });

  it('classifies a stranger in the footage variable as unapproved', () => {
    expect(bc.classifyBucketConfiguration({ S3_RAW_FOOTAGE_BUCKET: STRANGER }).footage.selection)
      .toBe('unapproved-or-unknown-bucket');
  });
});

describe('presence of all five nominated variables', () => {
  it('distinguishes absent, empty and set', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: APPROVED, S3_PRIMARY_BUCKET: '' }).presence)
      .toEqual({
        AWS_S3_BUCKET: 'set', S3_PRIMARY_BUCKET: 'empty',
        S3_ASSET_BUCKET: 'absent', S3_RAW_FOOTAGE_BUCKET: 'absent',
        S3_LEGACY_ASSET_BUCKETS: 'absent',
      });
  });

  it('nominates exactly these five variables, written out, not derived', () => {
    // Independent of the module's own exported list on purpose: if the contract
    // and this literal ever disagree, that is the change to look at.
    expect([...bc.ALL_VARIABLES].sort()).toEqual([
      'AWS_S3_BUCKET', 'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS',
      'S3_PRIMARY_BUCKET', 'S3_RAW_FOOTAGE_BUCKET',
    ]);
  });

  it('reports unknown for every variable when process data is missing', () => {
    const p = bc.classifyBucketConfiguration(null).presence;
    for (const v of bc.ALL_VARIABLES) expect(p[v]).toBe('unknown');
  });

  it('treats an explicit null as absent', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: null }).presence.AWS_S3_BUCKET).toBe('absent');
  });
});

describe('output contract and cross-field invariants', () => {
  const facts = (src) => bc.classifyBucketConfiguration(src);

  it('accepts what the classifier itself produces', () => {
    for (const src of [
      {}, null, { AWS_S3_BUCKET: FOOTAGE }, { S3_PRIMARY_BUCKET: APPROVED },
      { S3_ASSET_BUCKET: STRANGER }, { S3_RAW_FOOTAGE_BUCKET: FOOTAGE },
      { AWS_S3_BUCKET: 0, S3_PRIMARY_BUCKET: APPROVED }, { AWS_S3_BUCKET: { a: 1 } },
      { AWS_S3_BUCKET: '   ' },
    ]) expect(bc.validateFacts(facts(src))).toBe(true);
  });

  it('rejects an unset selection that carries a winning variable', () => {
    const f = facts({});
    expect(bc.validateFacts({ ...f, asset: { selection: 'unset', winning_variable: 'AWS_S3_BUCKET' } })).toBe(false);
  });

  it('rejects an asset selection naming the footage variable', () => {
    const f = facts({ S3_RAW_FOOTAGE_BUCKET: FOOTAGE });
    expect(bc.validateFacts({ ...f, asset: { selection: 'raw-footage-bucket', winning_variable: 'S3_RAW_FOOTAGE_BUCKET' } })).toBe(false);
  });

  it('rejects a footage selection naming an asset variable', () => {
    const f = facts({ AWS_S3_BUCKET: FOOTAGE });
    expect(bc.validateFacts({ ...f, footage: { selection: 'raw-footage-bucket', winning_variable: 'AWS_S3_BUCKET' } })).toBe(false);
  });

  it('rejects a determinate selection whose winner is absent or empty', () => {
    const f = facts({});
    expect(bc.validateFacts({ ...f, asset: { selection: 'other-approved-asset-bucket', winning_variable: 'AWS_S3_BUCKET' } })).toBe(false);
    const g = facts({ AWS_S3_BUCKET: '' });
    expect(bc.validateFacts({ ...g, asset: { selection: 'other-approved-asset-bucket', winning_variable: 'AWS_S3_BUCKET' } })).toBe(false);
  });

  it('rejects a winner that a higher-priority set variable would have beaten', () => {
    const f = facts({ AWS_S3_BUCKET: APPROVED, S3_ASSET_BUCKET: APPROVED });
    expect(bc.validateFacts({ ...f, asset: { selection: 'other-approved-asset-bucket', winning_variable: 'S3_ASSET_BUCKET' } })).toBe(false);
  });

  it('rejects indeterminate that falsely asserts certainty', () => {
    const f = facts({ AWS_S3_BUCKET: APPROVED });
    expect(bc.validateFacts({ ...f, asset: { selection: 'indeterminate', winning_variable: 'AWS_S3_BUCKET' } })).toBe(false);
    const g = facts({});
    expect(bc.validateFacts({ ...g, asset: { selection: 'indeterminate', winning_variable: null } })).toBe(false);
  });

  it('rejects unexpected fields, bad types and unapproved categories', () => {
    const f = facts({ AWS_S3_BUCKET: FOOTAGE });
    expect(bc.validateFacts({ ...f, surprise: 'x' })).toBe(false);
    expect(bc.validateFacts({ ...f, asset: { selection: 'fine', winning_variable: null } })).toBe(false);
    expect(bc.validateFacts({ ...f, asset: { selection: 'unset' } })).toBe(false);
    expect(bc.validateFacts({ ...f, asset: { selection: 'unset', winning_variable: null, extra: 1 } })).toBe(false);
    expect(bc.validateFacts({ ...f, presence: {} })).toBe(false);
    expect(bc.validateFacts({ ...f, presence: { ...f.presence, AWS_S3_BUCKET: 'maybe' } })).toBe(false);
    expect(bc.validateFacts(null)).toBe(false);
    expect(bc.validateFacts([])).toBe(false);
  });

  it('discloses no bucket name and no unrelated value it was handed', () => {
    const out = JSON.stringify(facts({
      AWS_S3_BUCKET: FOOTAGE, S3_ASSET_BUCKET: STRANGER,
      S3_RAW_FOOTAGE_BUCKET: FOOTAGE, AWS_SECRET_ACCESS_KEY: SECRET,
    }));
    for (const leak of [FOOTAGE, APPROVED, STRANGER, SECRET, 'AWS_SECRET_ACCESS_KEY']) {
      expect(out).not.toContain(leak);
    }
  });
});

// ---------------------------------------------------------------------------
// The shared-policy extraction (Evoni, 2026-12-27, Route A). Promoted here from
// the standalone 30-case matrix so the coverage is permanent and runs with the
// rest of the suite. Synthetic configuration objects only.
// ---------------------------------------------------------------------------

describe('the public output contract, written out', () => {
  it('emits exactly these five facts, named literally', () => {
    const f = bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED });
    expect(Object.keys(f).sort()).toEqual([
      'asset', 'footage', 'footage_approval', 'legacy_support', 'presence',
    ]);
  });

  it('uses exactly these approval categories, named literally', () => {
    for (const category of ['approved-for-signing', 'not-approved-for-signing', 'indeterminate']) {
      expect(bc.APPROVAL.test(category)).toBe(true);
    }
    for (const wrong of ['approved', 'denied', 'unapproved', '', 'APPROVED-FOR-SIGNING']) {
      expect(bc.APPROVAL.test(wrong)).toBe(false);
    }
  });

  it('uses exactly these legacy-support categories, named literally', () => {
    for (const category of ['configured', 'none-configured', 'indeterminate']) {
      expect(bc.LEGACY_SUPPORT.test(category)).toBe(true);
    }
    for (const wrong of ['none configured', 'absent', 'empty', '']) {
      expect(bc.LEGACY_SUPPORT.test(wrong)).toBe(false);
    }
  });
});

describe('footage approval: direct, legacy, nonapproval, indeterminate', () => {
  it('DIRECT: the footage bucket selected as the asset bucket is approved', () => {
    const f = bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: FOOTAGE });
    expect(f.asset.selection).toBe('raw-footage-bucket');
    expect(f.footage_approval).toBe('approved-for-signing');
  });

  it('LEGACY: naming it in the legacy list approves it', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: FOOTAGE })
      .footage_approval).toBe('approved-for-signing');
  });

  it('LEGACY: padded and mixed case still approves, matching the parser', () => {
    expect(bc.classifyBucketConfiguration({
      S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: '  Episode-Metadata-Raw-Footage-Dev ',
    }).footage_approval).toBe('approved-for-signing');
  });

  it('LEGACY: among several entries, with stray separators', () => {
    expect(bc.classifyBucketConfiguration({
      S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: ',a,,' + FOOTAGE + ',b,',
    }).footage_approval).toBe('approved-for-signing');
  });

  it('NONAPPROVAL: an asset bucket with no legacy list does not approve it', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED })
      .footage_approval).toBe('not-approved-for-signing');
  });

  it('NONAPPROVAL: a legacy list naming other buckets does not approve it', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: 'a,b' })
      .footage_approval).toBe('not-approved-for-signing');
  });

  it('NONAPPROVAL: an observed configuration that sets nothing approves nothing', () => {
    // An env object with entries but no bucket variables IS a real observation.
    expect(bc.classifyBucketConfiguration({ PATH: '/usr/bin' })
      .footage_approval).toBe('not-approved-for-signing');
  });

  it('INDETERMINATE: no configuration source at all', () => {
    expect(bc.classifyBucketConfiguration(null).footage_approval).toBe('indeterminate');
  });

  it('INDETERMINATE: a legacy value that is not a parsable string', () => {
    const f = bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: 42 });
    expect(f.legacy_support).toBe('indeterminate');
    expect(f.footage_approval).toBe('indeterminate');
  });

  it('INDETERMINATE: an asset selection this module cannot classify', () => {
    const f = bc.classifyBucketConfiguration({ AWS_S3_BUCKET: {} });
    expect(f.asset.selection).toBe('indeterminate');
    expect(f.footage_approval).toBe('indeterminate');
  });

  it('the footage selector is independent of the asset chain', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_RAW_FOOTAGE_BUCKET: FOOTAGE }).footage)
      .toEqual({ selection: 'raw-footage-bucket', winning_variable: 'S3_RAW_FOOTAGE_BUCKET' });
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED }).footage.selection).toBe('unset');
  });

  it('a footage variable that is set does not by itself grant signing approval', () => {
    // The footage selector and the signer's approved set are different things.
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_RAW_FOOTAGE_BUCKET: FOOTAGE })
      .footage_approval).toBe('not-approved-for-signing');
  });
});

describe('an observed-empty legacy value is not an unobserved one', () => {
  it('absent reads as none-configured', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED }).legacy_support).toBe('none-configured');
  });

  it('empty, whitespace and separators only read as none-configured', () => {
    for (const value of ['', '   ', ',,,', ' , , ']) {
      expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: value })
        .legacy_support).toBe('none-configured');
    }
  });

  it('configured reads as configured', () => {
    expect(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: 'a' })
      .legacy_support).toBe('configured');
  });

  it('no source at all reads as indeterminate, never none-configured', () => {
    expect(bc.classifyBucketConfiguration(null).legacy_support).toBe('indeterminate');
  });
});

describe('incomplete evidence never becomes a definitive refusal', () => {
  it('every unclassifiable input yields indeterminate, not not-approved-for-signing', () => {
    for (const source of [null, undefined, 'a string', 42, [], true]) {
      expect(bc.classifyBucketConfiguration(source).footage_approval).toBe('indeterminate');
    }
  });

  it('a partially unreadable configuration does not refuse on the readable part', () => {
    // The legacy value could not be parsed, so the approved set is unknown even
    // though the asset selection was classified.
    const f = bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: { a: 1 } });
    expect(f.asset.selection).toBe('other-approved-asset-bucket');
    expect(f.footage_approval).toBe('indeterminate');
  });
});

describe('the shared implementation is used, not reproduced', () => {
  const ab = require('../../src/services/assetBucket');

  it('the precedence order is the application constant, by identity', () => {
    expect(bc.ASSET_BUCKET_ORDER).toBe(ab.ASSET_BUCKET_CANDIDATES);
  });

  it('approval agrees with the application calculation in every shape', () => {
    for (const env of [
      { S3_PRIMARY_BUCKET: APPROVED },
      { S3_PRIMARY_BUCKET: FOOTAGE },
      { S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: FOOTAGE },
      { S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: STRANGER },
      { AWS_S3_BUCKET: STRANGER, S3_LEGACY_ASSET_BUCKETS: FOOTAGE },
    ]) {
      const expected = ab.approvedBucketsFrom(env).includes(FOOTAGE)
        ? 'approved-for-signing' : 'not-approved-for-signing';
      expect(bc.classifyBucketConfiguration(env).footage_approval).toBe(expected);
    }
  });

  it('a bucket the application would refuse to sign for is not approved here', () => {
    const env = { S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: STRANGER };
    expect(ab.approvedBucketsFrom(env)).not.toContain(FOOTAGE);
    expect(bc.classifyBucketConfiguration(env).footage_approval).toBe('not-approved-for-signing');
  });
});

describe('no protected value reaches the output', () => {
  it('no bucket name, and nothing else supplied, appears in the facts', () => {
    const env = {
      AWS_S3_BUCKET: APPROVED, S3_RAW_FOOTAGE_BUCKET: FOOTAGE,
      S3_LEGACY_ASSET_BUCKETS: FOOTAGE + ',' + STRANGER, AWS_SECRET_ACCESS_KEY: SECRET,
    };
    const out = JSON.stringify(bc.classifyBucketConfiguration(env));
    for (const leak of [APPROVED, FOOTAGE, STRANGER, SECRET]) expect(out).not.toContain(leak);
  });

  it('the output does not vary with how many legacy buckets are configured', () => {
    const one = JSON.stringify(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: 'a' }));
    const many = JSON.stringify(bc.classifyBucketConfiguration({ S3_PRIMARY_BUCKET: APPROVED, S3_LEGACY_ASSET_BUCKETS: 'a,b,c,d,e' }));
    expect(one).toBe(many);
  });
});

describe('classification does not depend on the runner own configuration', () => {
  const KEYS = ['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS'];
  const withAmbient = (ambient, fn) => {
    const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    KEYS.forEach((k) => { delete process.env[k]; });
    Object.assign(process.env, ambient);
    try { return fn(); } finally {
      KEYS.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
    }
  };
  const SUBJECT = Object.freeze({ S3_PRIMARY_BUCKET: APPROVED });

  it('an already loaded classifier ignores a hostile ambient configuration', () => {
    const before = JSON.stringify(bc.classifyBucketConfiguration(SUBJECT));
    const during = withAmbient(
      { AWS_S3_BUCKET: FOOTAGE, S3_LEGACY_ASSET_BUCKETS: FOOTAGE },
      () => JSON.stringify(bc.classifyBucketConfiguration(SUBJECT)),
    );
    expect(during).toBe(before);
    expect(JSON.parse(during).footage_approval).toBe('not-approved-for-signing');
  });

  it('a classifier loaded UNDER a hostile ambient configuration behaves the same', () => {
    // assetBucket reads its ambient configuration at initialization, so this
    // loads both modules fresh with the footage bucket ambiently approved. The
    // verdict for the supplied object must not move.
    const out = withAmbient({ AWS_S3_BUCKET: FOOTAGE, S3_LEGACY_ASSET_BUCKETS: FOOTAGE }, () => {
      let fresh;
      jest.isolateModules(() => { fresh = require('../../scripts/diagnostics/bucketClassification'); });
      return JSON.stringify(fresh.classifyBucketConfiguration(SUBJECT));
    });
    expect(JSON.parse(out).footage_approval).toBe('not-approved-for-signing');
    expect(out).toBe(JSON.stringify(bc.classifyBucketConfiguration(SUBJECT)));
  });
});
