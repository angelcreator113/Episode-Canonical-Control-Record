/**
 * tests/unit/bucketClassification.test.js — the bucket-config classifier.
 *
 * Synthetic inputs only. The module under test requires nothing, so this suite
 * opens no socket, touches no database, attempts no Redis connection and makes
 * no AWS call (Stage 3a decision C, no Redis exception).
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

describe('presence of all four variables', () => {
  it('distinguishes absent, empty and set', () => {
    expect(bc.classifyBucketConfiguration({ AWS_S3_BUCKET: APPROVED, S3_PRIMARY_BUCKET: '' }).presence)
      .toEqual({
        AWS_S3_BUCKET: 'set', S3_PRIMARY_BUCKET: 'empty',
        S3_ASSET_BUCKET: 'absent', S3_RAW_FOOTAGE_BUCKET: 'absent',
      });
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
