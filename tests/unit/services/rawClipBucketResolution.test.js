'use strict';

/**
 * Per-clip bucket resolution (issue #4034, PR 1).
 *
 * A server's asset bucket has changed at least once. Clips uploaded before
 * the change still live in the older bucket, and the only record of which
 * bucket holds a clip is the hostname inside the URL stored on its row --
 * episode_raw_clips has no bucket column. So a signer that always used the
 * configured bucket would sign a correct signature against the wrong bucket
 * and hand the browser a 403.
 *
 * Reading that hostname is therefore necessary, and is also the risk: a
 * hostname out of a database row is input, not permission. These tests pin
 * both halves -- an older clip is found where it is, and a bucket nobody
 * approved is never signed for, however the row spells it.
 *
 * Nothing here contacts AWS: getSignedUrl is a recorder, which is also how
 * the bucket each call asked for can be read back.
 */

const CURRENT = 'current-asset-bucket';
const HISTORICAL = 'historical-asset-bucket';
const UNAPPROVED = 'some-other-bucket';
const KEY = 'episodes/ep/raw-clips/clip/original.mp4';

const calls = [];
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(async (client, command, options) => {
    calls.push({ bucket: command?.input?.Bucket, key: command?.input?.Key, expiresIn: options?.expiresIn });
    return `https://signed.example/${command?.input?.Key}`;
  }),
}));

const ENV = ['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS'];

/** Load media + assetBucket fresh under `env`, then put the environment back. */
function load(env = { AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: HISTORICAL }) {
  const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  ENV.forEach((k) => { delete process.env[k]; });
  Object.assign(process.env, env);
  let mods;
  jest.isolateModules(() => {
    mods = {
      media: require('../../../src/services/rawClipMedia'),
      bucket: require('../../../src/services/assetBucket'),
    };
  });
  ENV.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  return mods;
}

const urlIn = (bucket, region = 'us-east-1', key = KEY) =>
  `https://${bucket}.s3.${region}.amazonaws.com/${key}`;

beforeEach(() => { calls.length = 0; });

describe('the approved set', () => {
  test('it is the configured bucket plus the older ones named, and nothing else', () => {
    const { bucket } = load();
    expect(bucket.APPROVED_BUCKETS).toEqual([CURRENT, HISTORICAL]);
    expect(bucket.isApprovedBucket(CURRENT)).toBe(true);
    expect(bucket.isApprovedBucket(HISTORICAL)).toBe(true);
    expect(bucket.isApprovedBucket(UNAPPROVED)).toBe(false);
  });

  test('a server that names no older bucket approves only its configured one', () => {
    const { bucket } = load({ AWS_S3_BUCKET: CURRENT });
    expect(bucket.LEGACY_ASSET_BUCKETS).toEqual([]);
    expect(bucket.APPROVED_BUCKETS).toEqual([CURRENT]);
    expect(bucket.isApprovedBucket(HISTORICAL)).toBe(false);
  });

  test('several older buckets are read, spacing and case and blanks and repeats forgiven', () => {
    const { bucket } = load({ AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: ` ${HISTORICAL} , ,OLDER-STILL,${HISTORICAL}, ` });
    expect(bucket.APPROVED_BUCKETS).toEqual([CURRENT, HISTORICAL, 'older-still']);
  });

  test('nothing is approved, not even an empty name, when no bucket is configured at all', () => {
    const { bucket } = load({});
    expect(bucket.APPROVED_BUCKETS).toEqual([]);
    for (const nothing of ['', null, undefined, 0, false, {}, [], ['x']]) {
      expect(bucket.isApprovedBucket(nothing)).toBe(false);
    }
  });
});

describe('reading the bucket a stored URL names', () => {
  test('a recognised historical-bucket URL resolves to the historical bucket', () => {
    const { media } = load();
    expect(media.bucketFromStoredUrl(urlIn(HISTORICAL))).toBe(HISTORICAL);
    expect(media.bucketForStoredUrl(urlIn(HISTORICAL))).toBe(HISTORICAL);
  });

  test('a recognised current-bucket URL resolves to the current bucket', () => {
    const { media } = load();
    expect(media.bucketFromStoredUrl(urlIn(CURRENT))).toBe(CURRENT);
    expect(media.bucketForStoredUrl(urlIn(CURRENT))).toBe(CURRENT);
  });

  test('both host shapes this module writes are read: regional, and the older global one', () => {
    const { media } = load();
    expect(media.bucketForStoredUrl(urlIn(CURRENT, 'eu-west-2'))).toBe(CURRENT);
    expect(media.bucketForStoredUrl(`https://${CURRENT}.s3.amazonaws.com/${KEY}`)).toBe(CURRENT);
  });

  test('a host in capitals is still that bucket, because a hostname is case-insensitive', () => {
    const { media } = load();
    expect(media.bucketForStoredUrl(`HTTPS://${CURRENT.toUpperCase()}.S3.US-EAST-1.AMAZONAWS.COM/${KEY}`)).toBe(CURRENT);
  });

  test('a bucket name containing dots is read whole, not cut at the first dot', () => {
    const { media } = load({ AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: 'my.old.clips' });
    expect(media.bucketFromStoredUrl(`https://my.old.clips.s3.us-east-1.amazonaws.com/${KEY}`)).toBe('my.old.clips');
    expect(media.bucketForStoredUrl(`https://my.old.clips.s3.us-east-1.amazonaws.com/${KEY}`)).toBe('my.old.clips');
  });

  test('what this module writes is what this module reads back', () => {
    const { media } = load();
    expect(media.bucketForStoredUrl(media.publicUrl(KEY))).toBe(CURRENT);
  });
});

describe('what is refused', () => {
  const UNRECOGNISED = {
    'a host that is not S3 at all': 'https://cdn.example.com/clip.mp4',
    'a CloudFront host': 'https://d111111abcdef8.cloudfront.net/clip.mp4',
    'path-style S3, which this module never writes': `https://s3.us-east-1.amazonaws.com/${CURRENT}/${KEY}`,
    'a lookalike host with the S3 name as a suffix': `https://${CURRENT}.s3.amazonaws.com.evil.example/${KEY}`,
    'a lookalike host with the S3 name in the path': `https://evil.example/${CURRENT}.s3.amazonaws.com/${KEY}`,
    'a lookalike host with the S3 name as a subdomain label': `https://${CURRENT}.s3.amazonaws.com.co/${KEY}`,
    'plain http rather than https': `http://${CURRENT}.s3.us-east-1.amazonaws.com/${KEY}`,
    'a host carrying a port': `https://${CURRENT}.s3.us-east-1.amazonaws.com:8443/${KEY}`,
    'a URL carrying userinfo': `https://user:pass@${CURRENT}.s3.us-east-1.amazonaws.com/${KEY}`,
    'a stored URL carrying a signature': `${urlIn(CURRENT)}?X-Amz-Signature=deadbeef`,
    'a stored URL carrying a fragment': `${urlIn(CURRENT)}#frag`,
    'no bucket label before .s3': `https://s3.amazonaws.com/${KEY}`,
    'not a URL': 'not a url',
    'a bare key': KEY,
    'a protocol-relative URL': `//${CURRENT}.s3.amazonaws.com/${KEY}`,
  };

  test.each(Object.entries(UNRECOGNISED))('%s is not recognised, so nothing is signed for it', (_what, stored) => {
    const { media } = load();
    expect(media.bucketFromStoredUrl(stored)).toBeNull();
    expect(media.bucketForStoredUrl(stored)).toBeNull();
  });

  test.each([[null], [undefined], [''], [0], [false], [{}], [[]], [42], [Symbol.iterator.toString()]])(
    'a value that is not a stored URL string is never read as one: %p', (stored) => {
      const { media } = load();
      expect(media.bucketFromStoredUrl(stored)).toBeNull();
    },
  );

  test('a recognised URL naming an unapproved bucket is refused: the row is not permission', () => {
    const { media } = load();
    expect(media.bucketFromStoredUrl(urlIn(UNAPPROVED))).toBe(UNAPPROVED); // the host does say so
    expect(media.bucketForStoredUrl(urlIn(UNAPPROVED))).toBeNull();        // and it still may not be signed for
  });

  test('a bucket approved on one server is refused on a server that has not named it', () => {
    const { media } = load({ AWS_S3_BUCKET: CURRENT });
    expect(media.bucketForStoredUrl(urlIn(HISTORICAL))).toBeNull();
  });
});

describe('the fallback, and only where the existing contract has one', () => {
  test('a genuinely absent stored URL falls back to the configured bucket', () => {
    const { media } = load();
    for (const absent of [null, undefined, '']) expect(media.bucketForStoredUrl(absent)).toBe(CURRENT);
  });

  test('a malformed URL does NOT fall back: absent and unreadable are not the same thing', () => {
    const { media } = load();
    expect(media.bucketForStoredUrl('https://cdn.example.com/clip.mp4')).toBeNull();
    expect(media.bucketForStoredUrl('not a url')).toBeNull();
  });

  test('with no bucket configured, an absent URL throws the same 503 as before', () => {
    const { media, bucket } = load({});
    expect(() => media.bucketForStoredUrl(null)).toThrow(bucket.NO_BUCKET_MESSAGE);
    try { media.bucketForStoredUrl(null); } catch (err) { expect(err.status).toBe(503); }
  });
});

describe('signing against an explicit bucket', () => {
  test('an approved bucket is used verbatim, with the key and life the caller gave', async () => {
    const { media } = load();
    const url = await media.signedUrl(KEY, 600, HISTORICAL);
    expect(calls).toEqual([{ bucket: HISTORICAL, key: KEY, expiresIn: 600 }]);
    expect(url).toBe(`https://signed.example/${KEY}`);
  });

  test('a clip is signed against the bucket its own row points at', async () => {
    const { media } = load();
    for (const stored of [urlIn(HISTORICAL), urlIn(CURRENT)]) {
      await media.signedUrl(KEY, 600, media.bucketForStoredUrl(stored));
    }
    expect(calls.map((c) => c.bucket)).toEqual([HISTORICAL, CURRENT]);
  });

  test('an unapproved bucket is refused and nothing is signed', async () => {
    const { media, bucket } = load();
    expect(() => media.signedUrl(KEY, 600, UNAPPROVED)).toThrow(bucket.UNAPPROVED_BUCKET_MESSAGE);
    try { media.signedUrl(KEY, 600, UNAPPROVED); } catch (err) { expect(err.status).toBe(400); }
    expect(calls).toEqual([]);
  });

  test('a bucket that is not a string is refused rather than coerced', async () => {
    const { media } = load();
    for (const bad of [{}, [], 7, true, 'http://evil.example', `${CURRENT}/../${UNAPPROVED}`]) {
      expect(() => media.signedUrl(KEY, 600, bad)).toThrow();
    }
    expect(calls).toEqual([]);
  });
});

describe('the existing signing behaviour is preserved', () => {
  test('called as before, the signer is unchanged: same default life, same bucket, same return', async () => {
    const { media } = load();
    const url = await media.signedUrl(KEY);
    expect(calls).toEqual([{ bucket: CURRENT, key: KEY, expiresIn: 15 * 60 }]);
    expect(media.SIGNED_URL_SECONDS).toBe(15 * 60);
    expect(url).toBe(`https://signed.example/${KEY}`);
  });

  test('a caller asking for another life still gets it; an explicit null bucket means the configured one', async () => {
    const { media } = load();
    await media.signedUrl(KEY, 30);
    await media.signedUrl(KEY, 30, null);
    expect(calls).toEqual([
      { bucket: CURRENT, key: KEY, expiresIn: 30 },
      { bucket: CURRENT, key: KEY, expiresIn: 30 },
    ]);
  });

  test('the raw-clip reader still keeps its own ten minutes through the one signer', async () => {
    let multipart;
    const saved = process.env.AWS_S3_BUCKET;
    process.env.AWS_S3_BUCKET = CURRENT;
    jest.isolateModules(() => { multipart = require('../../../src/services/rawClipMultipart'); });
    if (saved === undefined) delete process.env.AWS_S3_BUCKET; else process.env.AWS_S3_BUCKET = saved;
    await multipart.readLink('raw-clips/x/part-1.mp4');
    expect(calls).toEqual([{ bucket: CURRENT, key: 'raw-clips/x/part-1.mp4', expiresIn: 10 * 60 }]);
    expect(multipart.signedUrl).toBeUndefined(); // still exactly one signer
  });

  test('signing stays a local computation: no AWS call is made to produce a link', async () => {
    const { media } = load();
    // The S3 client is asked for nothing: a signature is local SigV4, so two
    // links mean two local computations and zero sends.
    const send = jest.spyOn(media.getS3(), 'send').mockImplementation(() => {
      throw new Error('signing must not call AWS');
    });
    try {
      await Promise.all([media.signedUrl(KEY), media.signedUrl(KEY, 600, HISTORICAL)]);
      expect(calls).toHaveLength(2);
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
    }
  });
});

describe('nothing stored is changed, and nothing sensitive is written out', () => {
  test('the stored URL handed in is returned to the caller untouched', () => {
    const { media } = load();
    for (const stored of [urlIn(HISTORICAL), urlIn(CURRENT), urlIn(UNAPPROVED), 'not a url']) {
      const before = String(stored);
      media.bucketFromStoredUrl(stored);
      media.bucketForStoredUrl(stored);
      expect(stored).toBe(before);
    }
  });

  test('the key is passed through exactly, never re-encoded or trimmed', async () => {
    const { media } = load();
    const awkward = 'episodes/ep 1/raw-clips/clip+a/original (1).mp4';
    await media.signedUrl(awkward, 600, HISTORICAL);
    expect(calls[0].key).toBe(awkward);
  });

  test('resolving a bucket is pure: it reads no object, writes nothing, logs nothing', async () => {
    const { media } = load();
    const spies = ['log', 'error', 'warn', 'info', 'debug'].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    try {
      media.bucketFromStoredUrl(urlIn(HISTORICAL));
      media.bucketForStoredUrl(urlIn(UNAPPROVED));
      media.bucketForStoredUrl('not a url');
      await media.signedUrl(KEY, 600, HISTORICAL);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  test('the refusal message names no bucket, key or URL', () => {
    const { bucket } = load();
    expect(bucket.UNAPPROVED_BUCKET_MESSAGE).toBe('That bucket is not one this server may sign for');
    expect(bucket.UNAPPROVED_BUCKET_MESSAGE).not.toMatch(/https?:|amazonaws|episodes\//);
  });

  test('publicUrl is untouched: it still writes the unsigned form the rows already hold', () => {
    const { media } = load();
    expect(media.publicUrl(KEY)).toBe(`https://${CURRENT}.s3.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com/${KEY}`);
    expect(media.publicUrl(KEY)).not.toMatch(/X-Amz-/);
  });
});

// ── D7-2: the parsers moved out of this module, and its surface did not ────
describe('the stored-URL readers still arrive through this module', () => {
  test('both parsers are still exported, and still work, under every env', () => {
    const signedShape = `https://${CURRENT}.s3.amazonaws.com/${KEY}` + '?X-Amz-Signature=x';
    for (const env of [
      { AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: HISTORICAL },
      { AWS_S3_BUCKET: CURRENT },
      {},
    ]) {
      const { media } = load(env);
      expect(typeof media.bucketFromStoredUrl).toBe('function');
      expect(typeof media.keyFromStoredUrl).toBe('function');
      expect(typeof media.bucketForStoredUrl).toBe('function');
      // Parsing does not depend on configuration, and never did.
      expect(media.bucketFromStoredUrl(`https://${HISTORICAL}.s3.amazonaws.com/${KEY}`)).toBe(HISTORICAL);
      expect(media.keyFromStoredUrl(`https://${HISTORICAL}.s3.amazonaws.com/${KEY}`)).toBe(KEY);
      expect(media.bucketFromStoredUrl('https://cdn.example.com/x')).toBeNull();
      expect(media.keyFromStoredUrl('https://cdn.example.com/x')).toBeNull();
      // A stored value carrying a signature is still refused, not read.
      expect(media.bucketFromStoredUrl(signedShape)).toBeNull();
    }
  });

  test('they are the very functions the extracted module defines, not copies', () => {
    // Both must be taken from the SAME module registry: load() isolates, so
    // comparing across isolations compares two instances of the same source.
    let media; let ref;
    jest.isolateModules(() => {
      media = require('../../../src/services/rawClipMedia');
      ref = require('../../../src/services/assetReference');
    });
    expect(media.bucketFromStoredUrl).toBe(ref.bucketFromStoredUrl);
    expect(media.keyFromStoredUrl).toBe(ref.keyFromStoredUrl);
  });

  test('this module holds no second copy of the host pattern or the parsers', () => {
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services/rawClipMedia.js'), 'utf8');
    const code = src.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    expect(code).not.toMatch(/S3_VIRTUAL_HOST\s*=/);
    expect(code).not.toMatch(/function bucketFromStoredUrl/);
    expect(code).not.toMatch(/function keyFromStoredUrl/);
    // bucketForStoredUrl stays here: it is the one that asks about approval.
    expect(code).toMatch(/function bucketForStoredUrl/);
  });

  test('approval and legacy behaviour are unchanged, and still answered here', () => {
    const { media } = load({ AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: HISTORICAL });
    expect(media.bucketForStoredUrl(`https://${CURRENT}.s3.amazonaws.com/${KEY}`)).toBe(CURRENT);
    expect(media.bucketForStoredUrl(`https://${HISTORICAL}.s3.amazonaws.com/${KEY}`)).toBe(HISTORICAL);
    expect(media.bucketForStoredUrl(`https://${UNAPPROVED}.s3.amazonaws.com/${KEY}`)).toBeNull();
    expect(media.bucketForStoredUrl('https://cdn.example.com/x')).toBeNull();
    expect(media.bucketForStoredUrl(null)).toBe(CURRENT);
    expect(media.bucketForStoredUrl('')).toBe(CURRENT);
  });

  test('the signing-time approval check is still in place', async () => {
    const { media, bucket } = load({ AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: HISTORICAL });
    calls.length = 0;
    // signedUrl throws synchronously, before any promise exists, exactly as the
    // suite above already pins it.
    expect(() => media.signedUrl(KEY, 60, UNAPPROVED)).toThrow(bucket.UNAPPROVED_BUCKET_MESSAGE);
    expect(calls).toHaveLength(0);
    await expect(media.signedUrl(KEY, 60, HISTORICAL)).resolves.toContain('signed.example');
    expect(calls.pop()).toMatchObject({ bucket: HISTORICAL, key: KEY, expiresIn: 60 });
  });
});
