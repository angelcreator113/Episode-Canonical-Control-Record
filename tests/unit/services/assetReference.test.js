/**
 * assetReference - semantic equivalence with the pre-extraction implementation.
 *
 * The functions in src/services/assetReference.js were MOVED, not rewritten:
 * their bodies came out of src/services/AssetService.js and
 * src/services/rawClipMedia.js at main c03e9ebf650aaa4ef3e3fd2becb17626d02e4af0
 * (blobs 55da2211ea4a... and ec48e645310d...). The only intended change is that
 * the captured module constant BUCKET_NAME is now an explicit argument.
 *
 * FROZEN_SOURCE below is those pre-extraction bodies verbatim, pinned by
 * sha256, instantiated here as a reference implementation. It exists ONLY in
 * this file and is never required by application code: it is the thing the
 * extraction is compared against, not a second runtime validator.
 *
 * Its one impurity is preserved exactly as it was: variantReference's lazy
 * require('./rawClipMedia'). The sandbox binds `require` to the frozen
 * source's own parsers, which is what that call resolved to before the move,
 * so no application module is loaded to run the reference.
 */

const crypto = require('crypto');
const R = require('../../../src/services/assetReference');

const FROZEN_SHA256 = 'cac1afee04256b155766ba2864e5bffb0ad0d213f1893c42034e11a7ce52bfaf';

// String.raw, not a plain template: the frozen bodies contain regex escapes
// (/^\//, \.s3) that a template literal would silently eat, which would make
// the reference a different implementation from the one it claims to be.
const FROZEN_SOURCE = String.raw`const S3_VIRTUAL_HOST = /^([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\.s3(?:\.([a-z0-9-]{1,32}))?\.amazonaws\.com$/;
function bucketFromStoredUrl(stored) {
  if (typeof stored !== 'string' || stored === '') return null;
  let parsed;
  try { parsed = new URL(stored); } catch { return null; }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port) return null;
  if (parsed.search || parsed.hash) return null;
  const match = S3_VIRTUAL_HOST.exec(parsed.hostname);
  return match ? match[1] : null;
}
function keyFromStoredUrl(stored) {
  if (bucketFromStoredUrl(stored) === null) return null;
  let parsed;
  try { parsed = new URL(stored); } catch { return null; }
  try { return decodeURIComponent(parsed.pathname.replace(/^\//, '')); } catch { return null; }
}
const DOWNLOAD_REFUSALS = Object.freeze({
  NOT_AUTHORIZED: 'DOWNLOAD_NOT_AUTHORIZED',
  UNKNOWN_VARIANT: 'DOWNLOAD_VARIANT_NOT_SUPPORTED',
  ASSET_NOT_FOUND: 'ASSET_NOT_FOUND',
  REFERENCE_MISSING: 'REFERENCE_MISSING',
  NOT_RECOGNISED: 'REFERENCE_NOT_RECOGNISED',
  MISMATCH: 'REFERENCE_MISMATCH',
});
/** What each refusal is allowed to say out loud. No code below ever puts a
 *  storage key, a stored URL, a signed link or a file name in a message. */
const REFUSAL_MESSAGES = Object.freeze({
  [DOWNLOAD_REFUSALS.NOT_AUTHORIZED]: 'Forbidden',
  [DOWNLOAD_REFUSALS.UNKNOWN_VARIANT]: 'Invalid download type',
  [DOWNLOAD_REFUSALS.ASSET_NOT_FOUND]: 'Asset not found',
  [DOWNLOAD_REFUSALS.REFERENCE_MISSING]: 'That download is not available',
  [DOWNLOAD_REFUSALS.NOT_RECOGNISED]: 'That download is not available',
  [DOWNLOAD_REFUSALS.MISMATCH]: 'That download is not available',
});
const REFUSAL_STATUS = Object.freeze({
  [DOWNLOAD_REFUSALS.NOT_AUTHORIZED]: 403,
  [DOWNLOAD_REFUSALS.UNKNOWN_VARIANT]: 400,
  [DOWNLOAD_REFUSALS.ASSET_NOT_FOUND]: 404,
  [DOWNLOAD_REFUSALS.REFERENCE_MISSING]: 404,
  [DOWNLOAD_REFUSALS.NOT_RECOGNISED]: 404,
  [DOWNLOAD_REFUSALS.MISMATCH]: 404,
});
function downloadRefusal(code) {
  const err = new Error(REFUSAL_MESSAGES[code]);
  err.downloadRefusal = true;
  err.code = code;
  err.status = REFUSAL_STATUS[code];
  err.publicMessage = REFUSAL_MESSAGES[code];
  return err;
}
const VARIANT_COLUMNS = Object.freeze({
  raw: Object.freeze({ key: 's3_key_raw', url: 's3_url_raw' }),
  processed: Object.freeze({ key: 's3_key_processed', url: 's3_url_processed' }),
});
function variantReference(asset, variant) {
  const { keyFromStoredUrl, bucketFromStoredUrl } = require('./rawClipMedia');
  const columns = VARIANT_COLUMNS[variant];
  const storedKey = asset[columns.key];
  const storedUrl = asset[columns.url];
  const hasKey = typeof storedKey === 'string' && storedKey !== '';
  const hasUrl = typeof storedUrl === 'string' && storedUrl !== '';
  if (!hasKey && !hasUrl) throw downloadRefusal(DOWNLOAD_REFUSALS.REFERENCE_MISSING);
  let fromUrl = null;
  if (hasUrl) {
    fromUrl = keyFromStoredUrl(storedUrl);
    if (fromUrl === null) throw downloadRefusal(DOWNLOAD_REFUSALS.NOT_RECOGNISED);
    if (bucketFromStoredUrl(storedUrl) !== BUCKET_NAME) {
      throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
    }
  }
  if (hasKey && hasUrl && fromUrl !== storedKey) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  return { bucket: BUCKET_NAME, key: hasKey ? storedKey : fromUrl };
}
const NO_ORIGINAL = Symbol('no original');
/** An original IS recorded, but what it names cannot be established. */
const ORIGINAL_UNESTABLISHED = Symbol('original unestablished');
function originalReference(asset) {
  const hasKey = typeof asset.s3_key_raw === 'string' && asset.s3_key_raw !== '';
  const hasUrl = typeof asset.s3_url_raw === 'string' && asset.s3_url_raw !== '';
  if (!hasKey && !hasUrl) return NO_ORIGINAL;
  try {
    return variantReference(asset, 'raw');
  } catch (error) {
    if (error && error.downloadRefusal) return ORIGINAL_UNESTABLISHED;
    throw error;
  }
}
function resolveVariantReference(asset, variant) {
  const wanted = variantReference(asset, variant);
  if (variant !== 'processed') return wanted.key;
  const original = originalReference(asset);
  if (original === NO_ORIGINAL || original === ORIGINAL_UNESTABLISHED) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  if (original.bucket === wanted.bucket && original.key === wanted.key) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  return wanted.key;
}
`;

/** The pre-extraction implementation, built from the frozen bytes. */
function preExtraction(BUCKET_NAME) {
  const build = new Function('BUCKET_NAME', `
    const require = (id) => {
      if (id === './rawClipMedia') return { keyFromStoredUrl, bucketFromStoredUrl };
      throw new Error('the frozen reference must not load ' + id);
    };
    ${FROZEN_SOURCE}
    return {
      S3_VIRTUAL_HOST, bucketFromStoredUrl, keyFromStoredUrl,
      DOWNLOAD_REFUSALS, REFUSAL_MESSAGES, REFUSAL_STATUS, downloadRefusal,
      VARIANT_COLUMNS, NO_ORIGINAL, ORIGINAL_UNESTABLISHED,
      variantReference, originalReference, resolveVariantReference,
    };
  `);
  return build(BUCKET_NAME);
}

const BUCKET = 'episode-metadata-assets-dev';
const OLD = preExtraction(BUCKET);

/** What one call did: a value, or the refusal's whole observable shape. */
const outcome = (fn) => {
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    return {
      ok: false,
      code: error.code,
      status: error.status,
      message: error.message,
      publicMessage: error.publicMessage,
      downloadRefusal: error.downloadRefusal,
      name: error.name,
    };
  }
};

describe('the frozen reference is the real pre-extraction implementation', () => {
  test('its bytes still hash to the recorded digest', () => {
    expect(crypto.createHash('sha256').update(FROZEN_SOURCE).digest('hex')).toBe(FROZEN_SHA256);
  });

  test('it carries the pre-extraction shape: a captured constant and the lazy require', () => {
    expect(FROZEN_SOURCE).toContain("const { keyFromStoredUrl, bucketFromStoredUrl } = require('./rawClipMedia');");
    expect(FROZEN_SOURCE).toContain('if (bucketFromStoredUrl(storedUrl) !== BUCKET_NAME) {');
    expect(FROZEN_SOURCE).toContain('return { bucket: BUCKET_NAME, key: hasKey ? storedKey : fromUrl };');
    expect(FROZEN_SOURCE).toContain('function variantReference(asset, variant) {');
    expect(FROZEN_SOURCE).toContain('function originalReference(asset) {');
    expect(FROZEN_SOURCE).toContain('function resolveVariantReference(asset, variant) {');
  });

  test('the extracted module no longer captures a constant or requires a service', () => {
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', '..', 'src', 'services', 'assetReference.js'), 'utf8');
    const code = src.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    expect(code).not.toMatch(/\brequire\s*\(/);
    expect(code).not.toMatch(/process\.env/);
    expect(code).not.toMatch(/BUCKET_NAME/);
    expect(code).not.toMatch(/new S3Client|getSignedUrl|GetObjectCommand/);
    expect(code).not.toMatch(/readFileSync|sequelize|Queue|fetch\(/);
  });

  test('it loads with every application module and the AWS SDK poisoned', () => {
    // require.cache is not Jest's registry, so counting it proves nothing here.
    // This asserts the claim itself: the module is usable without the service
    // architecture. Anything it secretly reached for would throw on load.
    const poison = [
      './AssetService', './rawClipMedia', './rawClipsService', './assetBucket',
      '../models', '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner',
      'sequelize', 'bull', 'ioredis',
    ];
    jest.isolateModules(() => {
      for (const id of poison) {
        jest.doMock(id, () => { throw new Error(`assetReference must not load ${id}`); }, { virtual: true });
      }
      const fresh = require('../../../src/services/assetReference');
      expect(typeof fresh.resolveVariantReference).toBe('function');
      expect(fresh.resolveVariantReference({ s3_key_raw: 'a/b.png' }, 'raw', BUCKET)).toBe('a/b.png');
    });
    jest.dontMock('./AssetService');
    jest.resetModules();
  });

  test('it runs with no process.env at all', () => {
    const saved = process.env;
    try {
      process.env = Object.create(null);
      jest.resetModules();
      const fresh = require('../../../src/services/assetReference');
      expect(fresh.bucketFromStoredUrl(`https://${BUCKET}.s3.amazonaws.com/a/b.png`)).toBe(BUCKET);
      expect(fresh.resolveVariantReference({ s3_key_raw: 'a/b.png' }, 'raw', BUCKET)).toBe('a/b.png');
    } finally {
      process.env = saved;
      jest.resetModules();
    }
  });
});

// ── the differential matrix ────────────────────────────────────────────────
//
// Every case runs through BOTH implementations and the two outcomes must be
// deeply equal: the returned bucket and key, success versus refusal, and the
// refusal's exact code, status, message and tag. A case is named for what it
// is, never for what it "should" be: where the original behaviour is
// surprising it is preserved, and the surprise is recorded beside it.

/** An object whose string form is a valid stored URL, without a literal
 *  `toString:` key anywhere in this file. */
const stringifiesTo = (text) => {
  const o = {};
  Object.defineProperty(o, 'toString', { value: () => text });
  return o;
};

const URL_REGION = `https://${BUCKET}.s3.us-east-1.amazonaws.com`;
const URL_PLAIN = `https://${BUCKET}.s3.amazonaws.com`;
const OTHER = 'episode-metadata-assets-prod';

/** Both implementations on the same row, compared on everything observable. */
const bothVariant = (asset, variant = 'raw') => {
  const was = outcome(() => OLD.variantReference(asset, variant));
  const now = outcome(() => R.variantReference(asset, variant, BUCKET));
  expect(now).toEqual(was);
  return now;
};

const bothResolve = (asset, variant) => {
  const was = outcome(() => OLD.resolveVariantReference(asset, variant));
  const now = outcome(() => R.resolveVariantReference(asset, variant, BUCKET));
  expect(now).toEqual(was);
  return now;
};

const bothOriginal = (asset) => {
  const was = outcome(() => OLD.originalReference(asset));
  const now = outcome(() => R.originalReference(asset, BUCKET));
  // Symbols are identity-compared, so match on which symbol it is by name.
  const shape = (o) => (o.ok && typeof o.value === 'symbol'
    ? { ...o, value: String(o.value) } : o);
  expect(shape(now)).toEqual(shape(was));
  // Shaped, so a caller can assert on which sentinel came back by name.
  return shape(now);
};

describe('the two stored-URL parsers agree, case for case', () => {
  const cases = [
    ['virtual-hosted, no region', `${URL_PLAIN}/clips/a.mp4`],
    ['virtual-hosted, with region', `${URL_REGION}/clips/a.mp4`],
    ['another bucket, recognised host', `https://${OTHER}.s3.amazonaws.com/clips/a.mp4`],
    ['path-style', 'https://s3.us-east-1.amazonaws.com/' + BUCKET + '/clips/a.mp4'],
    ['CloudFront host', 'https://d111111abcdef8.cloudfront.net/clips/a.mp4'],
    ['http, not https', `http://${BUCKET}.s3.amazonaws.com/clips/a.mp4`],
    ['explicit port', `https://${BUCKET}.s3.amazonaws.com:443/clips/a.mp4`],
    ['userinfo', `https://u:p@${BUCKET}.s3.amazonaws.com/clips/a.mp4`],
    ['query string (a presigned URL always has one)', `${URL_PLAIN}/clips/a.mp4?X-Amz-Signature=deadbeef`],
    ['bare query marker', `${URL_PLAIN}/clips/a.mp4?`],
    ['fragment', `${URL_PLAIN}/clips/a.mp4#top`],
    ['empty path', URL_PLAIN],
    ['root path only', `${URL_PLAIN}/`],
    ['percent-encoded space', `${URL_PLAIN}/clips/a%20b.mp4`],
    ['encoded slash in the key', `${URL_PLAIN}/clips/a%2Fb.mp4`],
    ['double encoding', `${URL_PLAIN}/clips/a%2520b.mp4`],
    ['malformed percent escape', `${URL_PLAIN}/clips/a%2.mp4`],
    ['lone percent', `${URL_PLAIN}/clips/%`],
    ['a key that itself contains .com/', `${URL_PLAIN}/clips/site.com/a.mp4`],
    ['uppercase host', `https://${BUCKET.toUpperCase()}.S3.AMAZONAWS.COM/clips/a.mp4`],
    ['not a URL at all', 'clips/a.mp4'],
    ['empty string', ''],
    ['whitespace only', '   '],
    ['null', null],
    ['undefined', undefined],
    ['a number', 12345],
    // Built with defineProperty, not an object literal with a `toString:` key:
    // scripts/check-schema-agreement.js keys a plain object by property name, so
    // a literal key that is an Object.prototype member crashes it. Same class of
    // pre-existing fragility as the `valueOf` finding recorded in D6-2 (F5).
    ['an object that stringifies to a valid URL', stringifiesTo(`${URL_PLAIN}/clips/a.mp4`)],
  ];

  test.each(cases)('bucketFromStoredUrl: %s', (_name, input) => {
    expect(R.bucketFromStoredUrl(input)).toEqual(OLD.bucketFromStoredUrl(input));
  });

  test.each(cases)('keyFromStoredUrl: %s', (_name, input) => {
    expect(R.keyFromStoredUrl(input)).toEqual(OLD.keyFromStoredUrl(input));
  });

  test('the key is returned with its case intact, byte for byte', () => {
    // Gap found by negative control 13: every other key fixture here is
    // lowercase, so lowercasing the decoded key was a no-op and went
    // undetected. S3 keys are case-sensitive, so this matters.
    const MIXED = 'Clips/LaLa-Closet/Episode_02/Final_CUT.MP4';
    const stored = `${URL_PLAIN}/${MIXED}`;
    expect(R.keyFromStoredUrl(stored)).toBe(MIXED);
    expect(OLD.keyFromStoredUrl(stored)).toBe(MIXED);
    // And through the validator: a mixed-case key and its URL still agree.
    expect(bothVariant({ s3_key_raw: MIXED, s3_url_raw: stored })).toEqual({
      ok: true, value: { bucket: BUCKET, key: MIXED },
    });
    // A row whose key differs from the URL only in case is a MISMATCH.
    expect(bothVariant({ s3_key_raw: MIXED.toLowerCase(), s3_url_raw: stored }))
      .toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH' });
    // Percent-encoded uppercase decodes to uppercase, not folded.
    expect(R.keyFromStoredUrl(`${URL_PLAIN}/a%20B.MP4`)).toBe('a B.MP4');
  });

  test('the host pattern itself is the same regular expression', () => {
    expect(R.S3_VIRTUAL_HOST.source).toBe(OLD.S3_VIRTUAL_HOST.source);
    expect(R.S3_VIRTUAL_HOST.flags).toBe(OLD.S3_VIRTUAL_HOST.flags);
  });

  test('two surprises are preserved, not corrected', () => {
    // 1. An uppercase host parses: new URL lowercases the hostname, so a URL
    //    written with a shouting host still names the bucket. Nothing in
    //    either implementation lowercases the bucket afterwards.
    const shouted = `https://${BUCKET.toUpperCase()}.S3.AMAZONAWS.COM/clips/a.mp4`;
    expect(OLD.bucketFromStoredUrl(shouted)).toBe(BUCKET);
    expect(R.bucketFromStoredUrl(shouted)).toBe(BUCKET);
    // 2. An encoded slash decodes into the key, so the key gains a separator
    //    it did not have in the URL path. Both do this; neither re-encodes.
    expect(R.keyFromStoredUrl(`${URL_PLAIN}/clips/a%2Fb.mp4`)).toBe('clips/a/b.mp4');
    expect(OLD.keyFromStoredUrl(`${URL_PLAIN}/clips/a%2Fb.mp4`)).toBe('clips/a/b.mp4');
  });
});

describe('variantReference agrees on every reference shape', () => {
  const rows = [
    ['key only', { s3_key_raw: 'clips/a.mp4' }],
    ['URL only, no region', { s3_url_raw: `${URL_PLAIN}/clips/a.mp4` }],
    ['URL only, with region', { s3_url_raw: `${URL_REGION}/clips/a.mp4` }],
    ['key and URL that agree', { s3_key_raw: 'clips/a.mp4', s3_url_raw: `${URL_PLAIN}/clips/a.mp4` }],
    ['key and URL that disagree', { s3_key_raw: 'clips/b.mp4', s3_url_raw: `${URL_PLAIN}/clips/a.mp4` }],
    ['key and an encoded URL that decodes to it', { s3_key_raw: 'clips/a b.mp4', s3_url_raw: `${URL_PLAIN}/clips/a%20b.mp4` }],
    ['key and an encoded URL that does not', { s3_key_raw: 'clips/a%20b.mp4', s3_url_raw: `${URL_PLAIN}/clips/a%20b.mp4` }],
    ['URL naming another bucket', { s3_url_raw: `https://${OTHER}.s3.amazonaws.com/clips/a.mp4` }],
    ['key plus a URL naming another bucket', { s3_key_raw: 'clips/a.mp4', s3_url_raw: `https://${OTHER}.s3.amazonaws.com/clips/a.mp4` }],
    ['URL this reader does not recognise', { s3_url_raw: 'https://cdn.example.com/clips/a.mp4' }],
    ['key plus an unrecognised URL', { s3_key_raw: 'clips/a.mp4', s3_url_raw: 'https://cdn.example.com/clips/a.mp4' }],
    ['a persisted presigned URL', { s3_url_raw: `${URL_PLAIN}/clips/a.mp4?X-Amz-Signature=deadbeef` }],
    ['neither', {}],
    ['both empty strings', { s3_key_raw: '', s3_url_raw: '' }],
    ['empty key, usable URL', { s3_key_raw: '', s3_url_raw: `${URL_PLAIN}/clips/a.mp4` }],
    ['usable key, empty URL', { s3_key_raw: 'clips/a.mp4', s3_url_raw: '' }],
    ['whitespace key', { s3_key_raw: '   ' }],
    ['whitespace URL', { s3_url_raw: '   ' }],
    ['both null', { s3_key_raw: null, s3_url_raw: null }],
    ['non-string key', { s3_key_raw: 42 }],
    ['non-string URL', { s3_url_raw: 42 }],
    ['non-string key with a usable URL', { s3_key_raw: 42, s3_url_raw: `${URL_PLAIN}/clips/a.mp4` }],
    ['boolean false key', { s3_key_raw: false }],
    ['array key', { s3_key_raw: ['clips/a.mp4'] }],
    ['two faults at once: unrecognised URL AND a disagreeing key',
      { s3_key_raw: 'clips/b.mp4', s3_url_raw: 'https://cdn.example.com/clips/a.mp4' }],
    ['two faults at once: wrong bucket AND a disagreeing key',
      { s3_key_raw: 'clips/b.mp4', s3_url_raw: `https://${OTHER}.s3.amazonaws.com/clips/a.mp4` }],
  ];

  test.each(rows)('raw: %s', (_name, asset) => { bothVariant(asset, 'raw'); });

  test.each(rows)('processed: %s', (_name, asset) => {
    const moved = {};
    if ('s3_key_raw' in asset) moved.s3_key_processed = asset.s3_key_raw;
    if ('s3_url_raw' in asset) moved.s3_url_processed = asset.s3_url_raw;
    bothVariant(moved, 'processed');
  });

  test('precedence: an unrecognised URL is answered before a key disagreement', () => {
    const out = bothVariant({ s3_key_raw: 'clips/b.mp4', s3_url_raw: 'https://cdn.example.com/clips/a.mp4' });
    expect(out).toMatchObject({ ok: false, code: 'REFERENCE_NOT_RECOGNISED', status: 404 });
  });

  test('precedence: a wrong bucket is answered before a key disagreement', () => {
    const out = bothVariant({ s3_key_raw: 'clips/b.mp4', s3_url_raw: `https://${OTHER}.s3.amazonaws.com/clips/a.mp4` });
    expect(out).toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH', status: 404 });
  });

  test('the comparison is case-SENSITIVE: a mixed-case configured bucket refuses', () => {
    // Gap found by negative control 1: every other fixture here uses a
    // lowercase bucket, and new URL lowercases the host, so case folding could
    // not change any verdict. This case can: the stored host arrives lowercased
    // and the configured bucket does not, so a strict comparison refuses and a
    // folded one would accept. Both implementations refuse. Preserved, not
    // corrected - and a real consequence: were AWS_S3_BUCKET ever set with a
    // capital letter, every URL-bearing row would be refused.
    const MIXED = 'Episode-Metadata-Assets-Dev';
    const asset = { s3_url_raw: `https://${MIXED}.s3.amazonaws.com/clips/a.mp4` };
    const was = outcome(() => preExtraction(MIXED).variantReference(asset, 'raw'));
    const now = outcome(() => R.variantReference(asset, 'raw', MIXED));
    expect(now).toEqual(was);
    expect(now).toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH', status: 404 });
    // And with a key beside it, the key/URL rule is never reached.
    const withKey = { ...asset, s3_key_raw: 'clips/a.mp4' };
    const was2 = outcome(() => preExtraction(MIXED).variantReference(withKey, 'raw'));
    const now2 = outcome(() => R.variantReference(withKey, 'raw', MIXED));
    expect(now2).toEqual(was2);
    expect(now2).toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH' });
    // A lowercase configured bucket accepts the same row.
    expect(outcome(() => R.variantReference(asset, 'raw', BUCKET))).toMatchObject({ ok: true });
  });

  test('bucket comparison is case-sensitive, in both', () => {
    const shouted = { s3_url_raw: `https://${BUCKET.toUpperCase()}.S3.AMAZONAWS.COM/clips/a.mp4` };
    // new URL lowercases the host, so this one MATCHES. The case sensitivity
    // shows where the stored host differs in a character the parser keeps.
    expect(bothVariant(shouted)).toMatchObject({ ok: true });
    const mixedBucket = { s3_url_raw: 'https://Episode-Metadata-Assets-Dev.s3.amazonaws.com/clips/a.mp4' };
    expect(bothVariant(mixedBucket)).toMatchObject({ ok: true });
    // A genuinely different bucket is refused by both.
    expect(bothVariant({ s3_url_raw: `https://${OTHER}.s3.amazonaws.com/clips/a.mp4` }))
      .toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH' });
  });

  test('an unsupported variant fails the same way in both, at the same boundary', () => {
    // VARIANT_COLUMNS has no entry, so the lookup throws a TypeError before any
    // refusal is constructed. The service never reaches here: DOWNLOAD_VARIANTS
    // guards it first. Preserved, and recorded as a surprise.
    const was = outcome(() => OLD.variantReference({ s3_key_raw: 'a' }, 'thumbnail'));
    const now = outcome(() => R.variantReference({ s3_key_raw: 'a' }, 'thumbnail', BUCKET));
    expect(now.ok).toBe(false);
    expect(now.name).toBe('TypeError');
    expect(now.name).toBe(was.name);
    expect(now.downloadRefusal).toBeUndefined();
    expect(was.downloadRefusal).toBeUndefined();
  });

  test('the refusal taxonomy is identical, value for value', () => {
    expect(R.DOWNLOAD_REFUSALS).toEqual(OLD.DOWNLOAD_REFUSALS);
    expect(R.REFUSAL_MESSAGES).toEqual(OLD.REFUSAL_MESSAGES);
    expect(R.REFUSAL_STATUS).toEqual(OLD.REFUSAL_STATUS);
    expect(R.VARIANT_COLUMNS).toEqual(OLD.VARIANT_COLUMNS);
    expect(Object.isFrozen(R.DOWNLOAD_REFUSALS)).toBe(true);
    expect(Object.isFrozen(R.REFUSAL_STATUS)).toBe(true);
    expect(Object.isFrozen(R.VARIANT_COLUMNS)).toBe(true);
    expect(R.REFUSAL_STATUS[R.DOWNLOAD_REFUSALS.NOT_AUTHORIZED]).toBe(403);
    expect(R.REFUSAL_STATUS[R.DOWNLOAD_REFUSALS.UNKNOWN_VARIANT]).toBe(400);
    for (const code of ['ASSET_NOT_FOUND', 'REFERENCE_MISSING', 'NOT_RECOGNISED', 'MISMATCH']) {
      expect(R.REFUSAL_STATUS[R.DOWNLOAD_REFUSALS[code]]).toBe(404);
    }
  });

  test('a refusal built here is tagged exactly as before', () => {
    const a = OLD.downloadRefusal(OLD.DOWNLOAD_REFUSALS.MISMATCH);
    const b = R.downloadRefusal(R.DOWNLOAD_REFUSALS.MISMATCH);
    expect([b.code, b.status, b.message, b.publicMessage, b.downloadRefusal])
      .toEqual([a.code, a.status, a.message, a.publicMessage, a.downloadRefusal]);
    expect(b.downloadRefusal).toBe(true);
  });
});

describe('raw/processed separation is preserved exactly', () => {
  const RAW = 'clips/original.mp4';
  const PROC = 'clips/processed.mp4';

  test('no original recorded at all: both refuse the processed download', () => {
    const out = bothResolve({ s3_key_processed: PROC }, 'processed');
    expect(out).toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH', status: 404 });
  });

  test('an original recorded but not establishable: both refuse', () => {
    const rows = [
      { s3_key_raw: 'clips/x.mp4', s3_url_raw: `${URL_PLAIN}/clips/y.mp4`, s3_key_processed: PROC },
      { s3_url_raw: 'https://cdn.example.com/clips/x.mp4', s3_key_processed: PROC },
      { s3_url_raw: `https://${OTHER}.s3.amazonaws.com/clips/x.mp4`, s3_key_processed: PROC },
      { s3_url_raw: `${URL_PLAIN}/clips/x.mp4?X-Amz-Signature=beef`, s3_key_processed: PROC },
    ];
    for (const row of rows) {
      expect(bothResolve(row, 'processed')).toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH' });
      expect(bothOriginal(row)).toMatchObject({ ok: true, value: 'Symbol(original unestablished)' });
    }
  });

  test('distinct, established raw and processed: both serve the processed key', () => {
    const rows = [
      { s3_key_raw: RAW, s3_key_processed: PROC },
      { s3_url_raw: `${URL_PLAIN}/${RAW}`, s3_key_processed: PROC },
      { s3_key_raw: RAW, s3_url_processed: `${URL_PLAIN}/${PROC}` },
      { s3_url_raw: `${URL_PLAIN}/${RAW}`, s3_url_processed: `${URL_REGION}/${PROC}` },
      { s3_key_raw: RAW, s3_url_raw: `${URL_PLAIN}/${RAW}`, s3_key_processed: PROC, s3_url_processed: `${URL_PLAIN}/${PROC}` },
    ];
    for (const row of rows) expect(bothResolve(row, 'processed')).toEqual({ ok: true, value: PROC });
  });

  test('identical resolved identities, however each was recorded: both refuse', () => {
    const rows = [
      { s3_key_raw: RAW, s3_key_processed: RAW },
      { s3_url_raw: `${URL_PLAIN}/${RAW}`, s3_key_processed: RAW },
      { s3_key_raw: RAW, s3_url_processed: `${URL_PLAIN}/${RAW}` },
      { s3_url_raw: `${URL_PLAIN}/${RAW}`, s3_url_processed: `${URL_REGION}/${RAW}` },
      { s3_url_raw: `${URL_PLAIN}/clips/a%20b.mp4`, s3_key_processed: 'clips/a b.mp4' },
    ];
    for (const row of rows) {
      expect(bothResolve(row, 'processed')).toMatchObject({ ok: false, code: 'REFERENCE_MISMATCH' });
    }
  });

  test('a raw request never consults the original at all', () => {
    // Same row, both variants: raw is served, processed is refused for sameness.
    const row = { s3_key_raw: RAW, s3_key_processed: RAW };
    expect(bothResolve(row, 'raw')).toEqual({ ok: true, value: RAW });
    expect(bothResolve(row, 'processed')).toMatchObject({ ok: false });
  });

  test('a refused processed request never yields the original key', () => {
    const rows = [
      { s3_key_processed: PROC },
      { s3_key_raw: RAW, s3_key_processed: RAW },
      { s3_url_raw: 'https://cdn.example.com/x', s3_key_processed: PROC },
      { s3_key_raw: RAW },
    ];
    for (const row of rows) {
      const out = bothResolve(row, 'processed');
      expect(out.ok).toBe(false);
      expect(JSON.stringify(out)).not.toContain(RAW);
    }
  });

  test('originalReference answers the three states identically', () => {
    expect(bothOriginal({})).toMatchObject({ ok: true, value: 'Symbol(no original)' });
    expect(bothOriginal({ s3_key_raw: '', s3_url_raw: '' })).toMatchObject({ ok: true, value: 'Symbol(no original)' });
    expect(bothOriginal({ s3_key_raw: RAW })).toEqual({ ok: true, value: { bucket: BUCKET, key: RAW } });
    expect(bothOriginal({ s3_key_raw: 'a', s3_url_raw: `${URL_PLAIN}/b` }))
      .toMatchObject({ ok: true, value: 'Symbol(original unestablished)' });
  });

  test('the two sentinels are distinct symbols in both', () => {
    expect(typeof R.NO_ORIGINAL).toBe('symbol');
    expect(typeof R.ORIGINAL_UNESTABLISHED).toBe('symbol');
    expect(R.NO_ORIGINAL).not.toBe(R.ORIGINAL_UNESTABLISHED);
    expect(String(R.NO_ORIGINAL)).toBe(String(OLD.NO_ORIGINAL));
    expect(String(R.ORIGINAL_UNESTABLISHED)).toBe(String(OLD.ORIGINAL_UNESTABLISHED));
  });
});
