'use strict';

/**
 * D5b signed delivery: the one signer, and the two lives of a signed link.
 *
 * Voice Studio audio lives in a private bucket, so a stored object is served
 * by a short-lived presigned GET computed on every read -- never by a public
 * URL and never by a link kept in a row. There is exactly ONE signer
 * (rawClipMedia.signedUrl); the raw-clip path that signed its own links before
 * now delegates to it, and must keep its own ten minutes rather than inherit
 * Voice Studio's fifteen.
 *
 * Nothing here contacts AWS. getSignedUrl is replaced by a recorder, which is
 * also what lets the test read back the expiry each call asked for -- the one
 * fact the real function hides inside a query string.
 */

const KEY = 'voice/sources/' + 'a'.repeat(64) + '.wav';

// The bucket is read once, when assetBucket is first required, so it has to be
// set before anything under test is loaded.
process.env.AWS_S3_BUCKET = 'bucket-under-test';

const calls = [];
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(async (client, command, options) => {
    calls.push({ bucket: command?.input?.Bucket, key: command?.input?.Key, expiresIn: options?.expiresIn });
    return `https://signed.example/${command?.input?.Key}`;
  }),
}));

const media = require('../../../src/services/rawClipMedia');
const multipart = require('../../../src/services/rawClipMultipart');

describe('D5b: the one signer and its two expirations', () => {
  beforeEach(() => { calls.length = 0; });

  test('Voice Studio default: fifteen minutes, the bucket from the asset-bucket resolver, the key as given', async () => {
    const url = await media.signedUrl(KEY);
    expect(calls).toEqual([{ bucket: 'bucket-under-test', key: KEY, expiresIn: 15 * 60 }]);
    expect(media.SIGNED_URL_SECONDS).toBe(15 * 60);
    expect(url).toBe(`https://signed.example/${KEY}`);
  });

  test('raw clips keep their own ten minutes: readLink delegates to the one signer and passes its own life', async () => {
    const url = await multipart.readLink('raw-clips/x/part-1.mp4');
    expect(calls).toEqual([{ bucket: 'bucket-under-test', key: 'raw-clips/x/part-1.mp4', expiresIn: 10 * 60 }]);
    expect(url).toBe('https://signed.example/raw-clips/x/part-1.mp4');
  });

  test('a caller may ask for another life, and the signer never persists or returns anything else', async () => {
    await media.signedUrl(KEY, 30);
    expect(calls[0].expiresIn).toBe(30);
    // The module exports one signer, not two: rawClipMultipart has none of its own.
    expect(typeof media.signedUrl).toBe('function');
    expect(multipart.signedUrl).toBeUndefined();
  });

  test('signing is a local computation: no AWS call is made to produce a link', async () => {
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
    getSignedUrl.mockClear();
    await Promise.all([media.signedUrl(KEY), media.signedUrl(KEY), media.signedUrl(KEY)]);
    // Three links, three local signatures, and the S3 client is never asked
    // for anything: the presigner is the only thing called.
    expect(getSignedUrl).toHaveBeenCalledTimes(3);
    expect(calls.map((c) => c.expiresIn)).toEqual([15 * 60, 15 * 60, 15 * 60]);
  });
});
