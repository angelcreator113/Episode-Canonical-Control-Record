'use strict';

/**
 * Issue #4034, PR 2a: the clip rows a browser gets.
 *
 * Every stored media reference on a clip row is served as a short-lived signed
 * GET rather than the stored public URL, and only when the row's own two
 * halves agree: the stored URL's host must name a bucket this server may sign
 * for, and the stored URL's path must be the key THAT ROW holds FOR THAT SAME
 * FIELD. Raw footage, the cut-out and the thumbnail are checked one at a time,
 * and nothing is ever substituted for a reference that fails.
 *
 * What these tests pin, beyond the happy path: a failure on one field leaves
 * the others and the rest of the row alone; the three S3 keys never leave;
 * cutout_stored answers "is the FILE there", not "did the link sign"; the
 * video expiry comes from the clip's own length, floored and capped; the log
 * line carries no key, URL or credential and is printed once per call; and no
 * input row is mutated.
 *
 * Nothing here contacts AWS. getSignedUrl is a recorder, which is also the
 * only way to read back the bucket, key and expiry each call asked for.
 */

const CURRENT = 'current-asset-bucket';
const HISTORICAL = 'historical-asset-bucket';
const UNAPPROVED = 'some-other-bucket';

const RAW_KEY = 'episodes/ep-1/raw-clips/clip-1/original.mp4';
const CUT_KEY = 'episodes/ep-1/raw-clips/clip-1/cutout-20261211-ab12.webm';
const THUMB_KEY = 'episodes/ep-1/raw-clips/clip-1/thumbnail.jpg';

const calls = [];
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(async (client, command, options) => {
    calls.push({ bucket: command?.input?.Bucket, key: command?.input?.Key, expiresIn: options?.expiresIn });
    return `https://signed.example/${command?.input?.Bucket}/${command?.input?.Key}?X-Amz-Signature=deadbeef`;
  }),
}));

const ENV_KEYS = ['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET', 'S3_LEGACY_ASSET_BUCKETS'];

/**
 * The service and the signer loaded fresh under one environment. The approved
 * set is read once, when assetBucket is first required, so each environment
 * needs its own module registry.
 */
function load(env = { AWS_S3_BUCKET: CURRENT, S3_LEGACY_ASSET_BUCKETS: HISTORICAL }) {
  const saved = {};
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env);
  let clips;
  let media;
  let multipart;
  jest.isolateModules(() => {
    clips = require('../../../src/services/rawClipsService');
    media = require('../../../src/services/rawClipMedia');
    multipart = require('../../../src/services/rawClipMultipart');
  });
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  // playable requires rawClipMedia lazily, which would resolve from the outer
  // registry (the environment is already back by then), so this environment's
  // own resolver is handed in -- the same seam the service offers production
  // code for nothing and tests for this.
  return { media, multipart, clips: { ...clips, playable: (rows, opts = {}) => clips.playable(rows, { media, ...opts }) } };
}

const publicUrl = (bucket, key) => `https://${bucket}.s3.us-east-1.amazonaws.com/${key}`;

/** A whole clip row as the database hands one over. */
const row = (over = {}) => ({
  id: 'clip-1',
  episode_id: 'ep-1',
  performer: 'lala',
  label: 'Closet take 1',
  beat_number: 3,
  key_status: 'done',
  duration_seconds: 42,
  width: 1080,
  height: 1920,
  url_raw: publicUrl(CURRENT, RAW_KEY),
  s3_key_raw: RAW_KEY,
  url_cutout: publicUrl(CURRENT, CUT_KEY),
  s3_key_cutout: CUT_KEY,
  thumbnail_url: publicUrl(CURRENT, THUMB_KEY),
  thumbnail_key: THUMB_KEY,
  ...over,
});

const FIFTEEN = 15 * 60;
const HOUR = 60 * 60;

let errors;
beforeEach(() => {
  calls.length = 0;
  errors = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

describe('#4034 PR 2a: a reference that checks out is signed', () => {
  test('a row on the configured bucket: all three signed, against that bucket and the row\'s own keys', async () => {
    const { clips } = load();
    const out = await clips.playable(row());
    expect(calls).toEqual([
      { bucket: CURRENT, key: RAW_KEY, expiresIn: FIFTEEN },
      { bucket: CURRENT, key: CUT_KEY, expiresIn: FIFTEEN },
      { bucket: CURRENT, key: THUMB_KEY, expiresIn: FIFTEEN },
    ]);
    expect(out.url_raw).toBe(`https://signed.example/${CURRENT}/${RAW_KEY}?X-Amz-Signature=deadbeef`);
    expect(out.url_cutout).toContain(CUT_KEY);
    expect(out.thumbnail_url).toContain(THUMB_KEY);
    expect(out.raw_unavailable).toBeUndefined();
    expect(out.cutout_unavailable).toBeUndefined();
    expect(out.thumbnail_unavailable).toBeUndefined();
  });

  test('a row on an approved historical bucket signs against THAT bucket, not the configured one', async () => {
    const { clips } = load();
    const out = await clips.playable(row({
      url_raw: publicUrl(HISTORICAL, RAW_KEY),
      url_cutout: publicUrl(HISTORICAL, CUT_KEY),
      thumbnail_url: publicUrl(HISTORICAL, THUMB_KEY),
    }));
    expect(calls.map((c) => c.bucket)).toEqual([HISTORICAL, HISTORICAL, HISTORICAL]);
    expect(out.url_raw).toContain(HISTORICAL);
  });

  test('a region-less host is recognised too (that is what the resolver writes for one)', async () => {
    const { clips } = load();
    await clips.playable(row({ url_raw: `https://${CURRENT}.s3.amazonaws.com/${RAW_KEY}` }));
    expect(calls[0]).toEqual({ bucket: CURRENT, key: RAW_KEY, expiresIn: FIFTEEN });
  });

  test('the rest of the row comes through untouched', async () => {
    const { clips } = load();
    const out = await clips.playable(row());
    expect(out).toMatchObject({
      id: 'clip-1', episode_id: 'ep-1', performer: 'lala', label: 'Closet take 1',
      beat_number: 3, key_status: 'done', duration_seconds: 42, width: 1080, height: 1920,
    });
  });

  test('a list is signed row by row, and a single row answers as a single row', async () => {
    const { clips } = load();
    const list = await clips.playable([row(), row({ id: 'clip-2', s3_key_cutout: null, url_cutout: null })]);
    expect(Array.isArray(list)).toBe(true);
    expect(list).toHaveLength(2);
    expect(list[0].url_raw).toContain(RAW_KEY);
    expect(list[1].url_cutout).toBeNull();
    const single = await clips.playable(row());
    expect(Array.isArray(single)).toBe(false);
    expect(single.id).toBe('clip-1');
  });

  test('null, undefined and an empty list are answered in kind, with nothing signed', async () => {
    const { clips } = load();
    expect(await clips.playable(null)).toBeNull();
    expect(await clips.playable(undefined)).toBeUndefined();
    expect(await clips.playable([])).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('#4034 PR 2a: a reference that does not check out is refused, not guessed at', () => {
  test('an unapproved bucket: that field null with BUCKET_NOT_APPROVED, nothing substituted', async () => {
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    const out = await clips.playable(row({
      url_raw: publicUrl(UNAPPROVED, RAW_KEY),
      url_cutout: publicUrl(UNAPPROVED, CUT_KEY),
      thumbnail_url: publicUrl(UNAPPROVED, THUMB_KEY),
    }));
    expect(out.url_raw).toBeNull();
    expect(out.url_cutout).toBeNull();
    expect(out.thumbnail_url).toBeNull();
    expect(out.raw_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(out.cutout_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(out.thumbnail_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(calls).toEqual([]);
  });

  test('with the legacy bucket unset, a historical row is refused rather than signed elsewhere', async () => {
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    const out = await clips.playable(row({ url_raw: publicUrl(HISTORICAL, RAW_KEY) }));
    expect(out.url_raw).toBeNull();
    expect(out.raw_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(calls.map((c) => c.key)).not.toContain(RAW_KEY);
  });

  test.each([
    ['a path-style URL', `https://s3.us-east-1.amazonaws.com/${CURRENT}/${RAW_KEY}`],
    ['a CloudFront host', `https://d111111abcdef8.cloudfront.net/${RAW_KEY}`],
    ['plain http', `http://${CURRENT}.s3.us-east-1.amazonaws.com/${RAW_KEY}`],
    ['a signature already in the row', `${publicUrl(CURRENT, RAW_KEY)}?X-Amz-Signature=abc`],
    ['a fragment', `${publicUrl(CURRENT, RAW_KEY)}#frag`],
    ['credentials in the host', `https://user:pw@${CURRENT}.s3.us-east-1.amazonaws.com/${RAW_KEY}`],
    ['a port', `https://${CURRENT}.s3.us-east-1.amazonaws.com:8443/${RAW_KEY}`],
    ['a look-alike domain', `https://${CURRENT}.s3.us-east-1.amazonaws.com.evil.test/${RAW_KEY}`],
    ['not a URL at all', 'not a url'],
  ])('%s is REFERENCE_NOT_RECOGNISED and signs nothing', async (_name, stored) => {
    const { clips } = load();
    const out = await clips.playable(row({ url_raw: stored, url_cutout: null, s3_key_cutout: null, thumbnail_url: null, thumbnail_key: null }));
    expect(out.url_raw).toBeNull();
    expect(out.raw_unavailable).toBe('REFERENCE_NOT_RECOGNISED');
    expect(calls).toEqual([]);
  });

  test('a stored URL whose path is not that row\'s key: REFERENCE_MISMATCH, and the key is not signed', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ url_raw: publicUrl(CURRENT, 'episodes/ep-9/raw-clips/clip-9/original.mp4') }));
    expect(out.url_raw).toBeNull();
    expect(out.raw_unavailable).toBe('REFERENCE_MISMATCH');
    expect(calls.map((c) => c.key)).not.toContain(RAW_KEY);
  });

  test('the cut-out\'s URL carrying the RAW key is a mismatch: the two are never crossed', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ url_cutout: publicUrl(CURRENT, RAW_KEY) }));
    expect(out.url_cutout).toBeNull();
    expect(out.cutout_unavailable).toBe('REFERENCE_MISMATCH');
    // The raw field signed normally, and nothing signed the raw key twice.
    expect(out.url_raw).toContain(RAW_KEY);
    expect(calls.filter((c) => c.key === RAW_KEY)).toHaveLength(1);
  });

  test('a URL present with no key cannot be checked, so it is a mismatch', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ s3_key_raw: null }));
    expect(out.url_raw).toBeNull();
    expect(out.raw_unavailable).toBe('REFERENCE_MISMATCH');
  });

  test('one field failing leaves the other two and the row alone', async () => {
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    const out = await clips.playable(row({ url_cutout: publicUrl(UNAPPROVED, CUT_KEY) }));
    expect(out.cutout_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(out.url_cutout).toBeNull();
    expect(out.url_raw).toContain(RAW_KEY);
    expect(out.thumbnail_url).toContain(THUMB_KEY);
    expect(out.label).toBe('Closet take 1');
    expect(out.key_status).toBe('done');
  });

  test('no bucket configured at all: every field null with BUCKET_NOT_CONFIGURED, the row still answers', async () => {
    const { clips } = load({});
    const out = await clips.playable(row({ url_raw: null, url_cutout: null, thumbnail_url: null }));
    expect(out.raw_unavailable).toBe('BUCKET_NOT_CONFIGURED');
    expect(out.cutout_unavailable).toBe('BUCKET_NOT_CONFIGURED');
    expect(out.thumbnail_unavailable).toBe('BUCKET_NOT_CONFIGURED');
    expect(out.label).toBe('Closet take 1');
    expect(calls).toEqual([]);
  });

  // This replaces an assertion that said the opposite -- that an unrecognised
  // signer failure is rethrown. It was wrong: the row is the result of a write
  // that has already committed, so rethrowing turned a successful PATCH into a
  // 500 whenever the signer faulted, which is exactly what the integration
  // suite caught (a stubbed S3 client, no presigner). Approved scope item 5
  // says the clip's metadata stays available when a link cannot be made.
  test('a signer that throws for any other reason refuses THAT field and still answers', async () => {
    const { clips, media } = load();
    const boom = new Error('credentials are not available');
    const out = await clips.playable(row(), { media: { ...media, signedUrl: () => { throw boom; } } });
    expect(out.url_raw).toBeNull();
    expect(out.url_cutout).toBeNull();
    expect(out.thumbnail_url).toBeNull();
    expect(out.raw_unavailable).toBe('LINK_NOT_SIGNED');
    expect(out.cutout_unavailable).toBe('LINK_NOT_SIGNED');
    expect(out.thumbnail_unavailable).toBe('LINK_NOT_SIGNED');
    // The metadata the read exists to serve is untouched.
    expect(out.label).toBe('Closet take 1');
    expect(out.key_status).toBe('done');
    expect(out.cutout_stored).toBe(true);
  });

  test('the CI fault exactly: a stubbed S3 client, so the presigner throws a TypeError', async () => {
    const { clips, media } = load();
    const out = await clips.playable(row(), {
      media: { ...media, signedUrl: () => { throw new TypeError("Cannot read properties of undefined (reading 'endpointProvider')"); } },
    });
    expect(out.raw_unavailable).toBe('LINK_NOT_SIGNED');
    expect(out.label).toBe('Closet take 1');
  });

  test('a resolver that throws is a refusal too, not a thrown answer', async () => {
    const { clips, media } = load();
    for (const broken of ['bucketFromStoredUrl', 'bucketForStoredUrl', 'keyFromStoredUrl', 'videoUrlSeconds']) {
      const out = await clips.playable(row(), {
        media: { ...media, [broken]: () => { throw new Error('resolver fault'); } },
      });
      expect(out.raw_unavailable).toBe('LINK_NOT_SIGNED');
      expect(out.label).toBe('Closet take 1');
    }
  });

  test('one field failing to sign leaves the others signed', async () => {
    const { clips, media } = load();
    let n = 0;
    const out = await clips.playable(row(), {
      media: { ...media, signedUrl: (...args) => { n += 1; if (n === 1) throw new Error('just this one'); return media.signedUrl(...args); } },
    });
    expect(out.url_raw).toBeNull();
    expect(out.raw_unavailable).toBe('LINK_NOT_SIGNED');
    expect(out.url_cutout).toContain(CUT_KEY);
    expect(out.thumbnail_url).toContain(THUMB_KEY);
    expect(out.cutout_unavailable).toBeUndefined();
  });

  test('the log for a signer fault names the error kind and nothing else', async () => {
    const { clips, media } = load();
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await clips.playable(row(), { media: { ...media, signedUrl: () => { throw new TypeError('secret-bucket/secret/key.mp4 is unreachable'); } } });
      const printed = spy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(printed).toContain('TypeError');
      // Not the message: an SDK error can carry the bucket, key or URL.
      expect(printed).not.toContain('secret-bucket');
      expect(printed).not.toContain('secret/key.mp4');
      expect(printed).not.toContain(RAW_KEY);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('#4034 PR 2a: the fallback for a row that names no URL', () => {
  test('key present, URL absent: the configured bucket, which is the documented contract', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ url_raw: null, url_cutout: '', thumbnail_url: null }));
    expect(calls).toEqual([
      { bucket: CURRENT, key: RAW_KEY, expiresIn: FIFTEEN },
      { bucket: CURRENT, key: CUT_KEY, expiresIn: FIFTEEN },
      { bucket: CURRENT, key: THUMB_KEY, expiresIn: FIFTEEN },
    ]);
    expect(out.url_raw).toContain(RAW_KEY);
  });

  test('neither key nor URL: null, with no refusal (nothing is stored, nothing failed)', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ url_cutout: null, s3_key_cutout: null, thumbnail_url: null, thumbnail_key: null }));
    expect(out.url_cutout).toBeNull();
    expect(out.thumbnail_url).toBeNull();
    expect(out.cutout_unavailable).toBeUndefined();
    expect(out.thumbnail_unavailable).toBeUndefined();
    expect(calls.map((c) => c.key)).toEqual([RAW_KEY]);
  });
});

describe('#4034 PR 2a: cutout_stored is about the file, not the link', () => {
  test('a cut-out that exists but could not be signed is still stored', async () => {
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    const out = await clips.playable(row({ url_cutout: publicUrl(UNAPPROVED, CUT_KEY) }));
    expect(out.url_cutout).toBeNull();
    expect(out.cutout_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(out.cutout_stored).toBe(true);
  });

  test('a cut-out that does not exist is not stored', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ s3_key_cutout: null, url_cutout: null }));
    expect(out.cutout_stored).toBe(false);
  });

  test('a cut-out that signed normally is stored', async () => {
    const { clips } = load();
    expect((await clips.playable(row())).cutout_stored).toBe(true);
  });

  test('the flag comes from the key, so it survives every kind of refusal', async () => {
    const { clips } = load();
    for (const stored of ['not a url', publicUrl(CURRENT, 'episodes/x/other.webm')]) {
      const out = await clips.playable(row({ url_cutout: stored }));
      expect(out.url_cutout).toBeNull();
      expect(out.cutout_stored).toBe(true);
    }
  });
});

describe('#4034 PR 2a: how long a link lives', () => {
  test('a video link is the clip\'s own length plus a margin', async () => {
    const { clips } = load();
    await clips.playable(row({ duration_seconds: 1320 }));
    expect(calls[0].expiresIn).toBe(1320 + 5 * 60);
    expect(calls[1].expiresIn).toBe(1320 + 5 * 60);
  });

  test('a short clip is floored at the shared fifteen minutes', async () => {
    const { clips } = load();
    await clips.playable(row({ duration_seconds: 8 }));
    expect(calls[0].expiresIn).toBe(FIFTEEN);
  });

  test('a long take is capped at an hour, not signed for longer', async () => {
    const { clips } = load();
    await clips.playable(row({ duration_seconds: 4 * 60 * 60 }));
    expect(calls[0].expiresIn).toBe(HOUR);
  });

  test.each([null, undefined, 0, -5, 'nonsense', NaN])('an unmeasured length (%p) falls back to the default, never to the cap', async (duration) => {
    const { clips } = load();
    await clips.playable(row({ duration_seconds: duration }));
    expect(calls[0].expiresIn).toBe(FIFTEEN);
  });

  test('a thumbnail is a still, so it keeps the shared default whatever the clip\'s length', async () => {
    const { clips } = load();
    await clips.playable(row({ duration_seconds: 1320 }));
    expect(calls[2]).toEqual({ bucket: CURRENT, key: THUMB_KEY, expiresIn: FIFTEEN });
  });

  test('the audio and multipart lives are untouched', async () => {
    const { media } = load();
    expect(media.SIGNED_URL_SECONDS).toBe(FIFTEEN);
    await media.signedUrl('voice/sources/take.wav');
    expect(calls.at(-1).expiresIn).toBe(FIFTEEN);
    calls.length = 0;
    await load().multipart.readLink('episodes/ep-1/raw-clips/clip-1/original.mp4');
    expect(calls.at(-1).expiresIn).toBe(10 * 60);
  });
});

describe('#4034 PR 2a: nothing leaks and nothing is mutated', () => {
  test('the three S3 keys are never in the answer, however the signing went', async () => {
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    for (const over of [{}, { url_raw: publicUrl(UNAPPROVED, RAW_KEY) }, { url_raw: 'not a url' }, { url_raw: null }]) {
      const out = await clips.playable(row(over));
      expect(out).not.toHaveProperty('s3_key_raw');
      expect(out).not.toHaveProperty('s3_key_cutout');
      expect(out).not.toHaveProperty('thumbnail_key');
      expect(Object.keys(out).filter((k) => /s3_key|_key$/.test(k))).toEqual([]);
    }
  });

  test('the input row is not touched: its keys and stored URLs are still there', async () => {
    const { clips } = load();
    const input = row();
    const before = JSON.stringify(input);
    await clips.playable(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(input.s3_key_raw).toBe(RAW_KEY);
    expect(input.url_raw).toBe(publicUrl(CURRENT, RAW_KEY));
  });

  test('one log line per call, not per row, and it carries no key, URL, host or signature', async () => {
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    const bad = () => row({
      url_raw: publicUrl(UNAPPROVED, RAW_KEY),
      url_cutout: publicUrl(UNAPPROVED, CUT_KEY),
      thumbnail_url: publicUrl(UNAPPROVED, THUMB_KEY),
    });
    await clips.playable([bad(), bad(), bad()]);
    expect(errors).toHaveBeenCalledTimes(1);
    const line = errors.mock.calls.flat().join(' ');
    expect(line).toContain('BUCKET_NOT_APPROVED');
    for (const secret of [RAW_KEY, CUT_KEY, THUMB_KEY, UNAPPROVED, CURRENT, 'amazonaws', 'http', 'Signature']) {
      expect(line).not.toContain(secret);
    }
  });

  // Evoni, 2026-12-11: a genuine signing failure has to be diagnosable from
  // the log alone, and still carry none of the four things that may not leave.
  test('a real signer failure is diagnosable: the kind, the status, the field and the clip', async () => {
    const { clips, media } = load({ AWS_S3_BUCKET: CURRENT });
    const denied = Object.assign(new Error(`access denied for ${CURRENT}/${RAW_KEY}`), {
      name: 'AccessDenied', $metadata: { httpStatusCode: 403 },
    });
    await clips.playable(row({ url_cutout: null, thumbnail_url: null }), {
      media: { ...media, signedUrl: () => { throw denied; } },
    });
    expect(errors).toHaveBeenCalledTimes(1);
    const line = errors.mock.calls.flat().join(' ');
    // Diagnosable: what failed, on which field of which row, and how.
    expect(line).toContain('LINK_NOT_SIGNED');
    expect(line).toContain('AccessDenied');
    expect(line).toContain('403');
    expect(line).toContain('url_raw');
    expect(line).toContain('clip-1');
    // And none of the four that may not leave, though the error held them all.
    for (const secret of [RAW_KEY, CUT_KEY, THUMB_KEY, CURRENT, UNAPPROVED, 'amazonaws', 'http', 'Signature', 'access denied for']) {
      expect(line).not.toContain(secret);
    }
  });

  test('expired credentials read as such, not as a missing file', async () => {
    const { clips, media } = load({ AWS_S3_BUCKET: CURRENT });
    const expired = Object.assign(new Error('token has expired'), { name: 'CredentialsProviderError' });
    const out = await clips.playable(row(), {
      media: { ...media, signedUrl: () => { throw expired; } },
    });
    const line = errors.mock.calls.flat().join(' ');
    expect(line).toContain('CredentialsProviderError');
    expect(line).not.toContain('token has expired');
    // The row never claims the media is gone: the keys were there, so the
    // stored-file answer stays true (Evoni, 2026-12-11).
    expect(out.cutout_stored).toBe(true);
    expect(out.raw_unavailable).toBe('LINK_NOT_SIGNED');
  });

  test('LINK_NOT_SIGNED is never one of the codes that mean the reference is wrong', async () => {
    // The four reference/bucket codes say something about the STORED row. This
    // fifth one says only that a link could not be made now, so it must stay
    // distinct from them and must never be emitted for a reference problem.
    const { clips } = load({ AWS_S3_BUCKET: CURRENT });
    const wrongBucket = await clips.playable(row({ url_raw: publicUrl(UNAPPROVED, RAW_KEY) }));
    expect(wrongBucket.raw_unavailable).toBe('BUCKET_NOT_APPROVED');
    const notAUrl = await clips.playable(row({ url_raw: 'not a url at all' }));
    expect(notAUrl.raw_unavailable).toBe('REFERENCE_NOT_RECOGNISED');
    expect(Object.values(clips.MEDIA_REFUSALS)).toContain('LINK_NOT_SIGNED');
    expect(new Set(Object.values(clips.MEDIA_REFUSALS)).size).toBe(5);
  });

  test('a successful call says nothing at all', async () => {
    const { clips } = load();
    await clips.playable([row(), row({ id: 'clip-2' })]);
    expect(errors).not.toHaveBeenCalled();
  });
});

// ── D7-2: per-field refusal behaviour survives the parser extraction ────────
describe('the clip path still decides per field, through the moved parsers', () => {
  test('each field is judged on its own, and nothing is substituted', async () => {
    const { clips } = load();
    const out = await clips.playable(row({
      url_raw: publicUrl(CURRENT, RAW_KEY),                 // agrees
      url_cutout: publicUrl(UNAPPROVED, CUT_KEY),           // bucket not approved
      thumbnail_url: 'https://cdn.example.com/t.jpg',       // not recognised
    }));
    expect(out.url_raw).toContain('signed');
    expect(out.url_cutout).toBeNull();
    expect(out.thumbnail_url).toBeNull();
    expect(out.cutout_unavailable).toBe('BUCKET_NOT_APPROVED');
    expect(out.thumbnail_unavailable).toBe('REFERENCE_NOT_RECOGNISED');
    // The raw link was not reused for either failed field.
    expect(out.url_cutout).not.toBe(out.url_raw);
    expect(out.thumbnail_url).not.toBe(out.url_raw);
  });

  test('a key/URL disagreement is still a mismatch on that field alone', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ url_cutout: publicUrl(CURRENT, THUMB_KEY) }));
    expect(out.cutout_unavailable).toBe('REFERENCE_MISMATCH');
    expect(out.url_cutout).toBeNull();
    expect(out.url_raw).toContain('signed');
  });

  test('legacy buckets are still found where they are', async () => {
    const { clips } = load();
    calls.length = 0;
    const out = await clips.playable(row({ url_raw: publicUrl(HISTORICAL, RAW_KEY) }));
    expect(out.url_raw).toContain('signed');
    expect(calls.map((c) => c.bucket)).toContain(HISTORICAL);
  });

  test('a key with no URL still takes the configured-bucket fallback', async () => {
    const { clips } = load();
    calls.length = 0;
    const out = await clips.playable(row({ url_raw: null }));
    expect(out.url_raw).toContain('signed');
    expect(calls[0].bucket).toBe(CURRENT);
  });

  test('no stored key leaves the row\u2019s own null, not a refusal', async () => {
    const { clips } = load();
    const out = await clips.playable(row({ s3_key_cutout: null, url_cutout: null }));
    expect(out.url_cutout).toBeNull();
    expect(out.cutout_unavailable).toBeUndefined();
  });

  test('stored keys are still stripped from everything returned', async () => {
    const { clips } = load();
    const out = await clips.playable(row());
    for (const col of ['s3_key_raw', 's3_key_cutout', 'thumbnail_key']) {
      expect(out).not.toHaveProperty(col);
    }
    expect(out.cutout_stored).toBe(true);
  });
});
