/**
 * The shared export storage authorization decision (D8-7F).
 *
 * This suite covers the PURE module only: no route, no HTTP, no client, no
 * configuration read from the real environment. Every case passes an injected
 * `env`, so nothing here depends on how this machine happens to be configured.
 *
 * What the module decides, and what it deliberately does NOT decide, is stated
 * in src/services/exportStorageAuthorization.js. In particular it establishes
 * an approved bucket and an episode-specific namespace.
 *
 * D8-9A adds the version 1 export-instance binding. For a record whose CREATION
 * carried the requirement, the decision also binds the object to one export
 * instance and one upload. For a record that carried no requirement, the
 * episode-only rule is kept unchanged as transitional compatibility -- which is
 * compatibility, not proof that such a record is historical. Even under version
 * 1 the retained key and the stored URL are two fields written by the same
 * producer: they are a consistency check, never independent provenance.
 */
const {
  REFUSALS,
  EPISODE_UUID,
  BINDING_UUID_V4,
  BINDING_VERSION_1,
  BINDING_OBJECT_SUFFIX,
  selectExportBucket,
  selectStoredReference,
  classifyBindingRequirement,
  authorizeExportObject,
} = require('../../../src/services/exportStorageAuthorization');

const EP = '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f';
const BUCKET = 'prime-exports-fixture';
const url = (key, bucket = BUCKET, host = 's3') =>
  `https://${bucket}.${host}.amazonaws.com/${key}`;
const OK_KEY = `exports/${EP}/1766620800000.mp4`;
const OK_URL = url(OK_KEY);
const env = (over = {}) => ({ S3_PROCESSED_VIDEOS_BUCKET: BUCKET, ...over });
const job = (over = {}) => ({ data: { episodeId: EP }, returnvalue: { videoUrl: OK_URL, episodeId: EP }, ...over });

// ============================================================================
// 1 — configuration selection
// ============================================================================
describe('1 — the export bucket is selected from the existing variables only', () => {
  test('the processed-videos bucket is selected first', () => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: 'a-processed-bucket', S3_PRIMARY_BUCKET: 'a-primary-bucket' }))
      .toEqual({ ok: true, bucket: 'a-processed-bucket' });
  });

  test('the primary bucket is the fallback', () => {
    expect(selectExportBucket({ S3_PRIMARY_BUCKET: 'a-primary-bucket' }))
      .toEqual({ ok: true, bucket: 'a-primary-bucket' });
  });

  test('identical values in both variables select that value', () => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: 'same-bucket', S3_PRIMARY_BUCKET: 'same-bucket' }))
      .toEqual({ ok: true, bucket: 'same-bucket' });
  });

  test.each([
    ['both absent', {}],
    ['both empty', { S3_PROCESSED_VIDEOS_BUCKET: '', S3_PRIMARY_BUCKET: '' }],
    ['a non-object env', null],
  ])('%s is MISSING configuration, not invalid', (_label, e) => {
    expect(selectExportBucket(e)).toEqual({ ok: false, code: REFUSALS.CONFIG_MISSING });
  });

  test('an absent higher-precedence value falls through', () => {
    expect(selectExportBucket({ S3_PRIMARY_BUCKET: 'a-primary-bucket' }).bucket).toBe('a-primary-bucket');
  });

  test('an empty higher-precedence value falls through', () => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: '', S3_PRIMARY_BUCKET: 'a-primary-bucket' }).bucket)
      .toBe('a-primary-bucket');
  });

  // The deliberate divergence from the worker's raw `||`: a value that WAS
  // selected but cannot be an authorized bucket refuses. Falling through would
  // authorize a bucket nobody configured for exports.
  test.each([
    ['whitespace only', '   '],
    ['a tab', '\t'],
    ['upper case', 'Prime-Exports'],
    ['a leading dot', '.prime-exports'],
    ['a trailing dot', 'prime-exports.'],
    ['a slash', 'prime/exports'],
    ['a space inside', 'prime exports'],
    ['too short', 'ab'],
    ['an underscore', 'prime_exports'],
    ['a full URL', 'https://prime-exports.s3.amazonaws.com'],
  ])('a selected value that is %s refuses as INVALID and never falls through', (_label, value) => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: value, S3_PRIMARY_BUCKET: 'a-primary-bucket' }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  // GATE B (D8-7G §5). D8-7F's round-trip check establishes PARSER COMPATIBILITY
  // and nothing more; it accepted these four shapes, which AWS itself refuses
  // for virtual-host addressing. The rule applied is AWS's own
  // isDnsCompatibleBucketName (@aws-sdk/middleware-bucket-endpoint 3.972.7,
  // dist-es/bucketHostnameUtils.js:1-9) plus its documented reserved affixes.
  // This is NOT comprehensive AWS bucket-name validation and is not claimed to
  // be; it is a narrow restriction on the EXPORT configuration value only.
  test.each([
    ['an IPv4-shaped name', '192.168.0.1'],
    ['an IPv4-shaped name with more labels', '10.0.0.1.2'],
    ['consecutive dots', 'prime..exports'],
    ['three consecutive dots', 'prime...exports'],
    ['the xn-- reserved prefix', 'xn--prime-exports'],
    ['the sthree- reserved prefix', 'sthree-prime-exports'],
    ['the amzn-s3-demo- reserved prefix', 'amzn-s3-demo-exports'],
    ['the -s3alias reserved suffix', 'prime-exports-s3alias'],
    ['the --ol-s3 reserved suffix', 'prime-exports--ol-s3'],
    // D8-9C moved these two rows up from the accepted table below. AWS permits a
    // dot; the installed SDK cannot address such a bucket over virtual-host
    // HTTPS, so it would upload successfully and every retrieval would refuse.
    ['a single dot', 'prime.exports'],
    ['digits and dots', 'prime.1.exports'],
  ])('a configured bucket with %s refuses as INVALID', (_label, value) => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: value }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  test.each([
    ['a plain name', 'prime-exports'],
    ['digits', 'prime-exports-2026'],
    ['the minimum length', 'abc'],
  ])('an ordinary configured bucket with %s is still selected', (_label, value) => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: value })).toEqual({ ok: true, bucket: value });
  });

  // An IP-shaped or reserved value must REFUSE, never hand over to the fallback.
  test('an invalid selected value never falls through to the primary bucket', () => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: '192.168.0.1', S3_PRIMARY_BUCKET: 'prime-exports' }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  test('an invalid value in the FALLBACK position also refuses', () => {
    expect(selectExportBucket({ S3_PRIMARY_BUCKET: 'prime..exports' }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  test('a selected value is never trimmed into an authorized bucket', () => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: ' prime-exports ' }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  test('the development fallback is never implicitly authorized', () => {
    expect(selectExportBucket({}).bucket).toBeUndefined();
    expect(selectExportBucket({}).code).toBe(REFUSALS.CONFIG_MISSING);
  });

  test.each([['a number', 42], ['an object', { bucket: 'x' }], ['an array', ['x']], ['true', true]])(
    'a non-string selected value (%s) refuses as INVALID',
    (_label, value) => {
      expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: value })).toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
    },
  );
});

// ============================================================================
// 2 — stored reference selection
// ============================================================================
describe('2 — one unambiguous stored reference, whatever the field order', () => {
  const pick = (returnvalue) => selectStoredReference(returnvalue);

  test('the producer field alone proceeds', () => {
    expect(pick({ videoUrl: OK_URL })).toEqual({ ok: true, reference: OK_URL });
  });

  test.each([['downloadUrl'], ['s3Url'], ['videoUrl']])('the historical field %s alone proceeds', (field) => {
    expect(pick({ [field]: OK_URL })).toEqual({ ok: true, reference: OK_URL });
  });

  test('byte-identical values in every field proceed', () => {
    expect(pick({ downloadUrl: OK_URL, s3Url: OK_URL, videoUrl: OK_URL })).toEqual({ ok: true, reference: OK_URL });
  });

  test.each([
    ['an absent return value', undefined],
    ['a null return value', null],
    ['an empty object', {}],
    ['every field null', { downloadUrl: null, s3Url: null, videoUrl: null }],
    ['every field empty', { downloadUrl: '', s3Url: '', videoUrl: '' }],
    ['absent, null and empty mixed', { s3Url: null, videoUrl: '' }],
  ])('%s is a MISSING reference', (_label, rv) => {
    expect(pick(rv)).toEqual({ ok: false, code: REFUSALS.REFERENCE_MISSING });
  });

  test.each([
    ['whitespace only', '   '],
    ['a newline', '\n'],
  ])('a %s field refuses explicitly rather than counting as absent', (_label, value) => {
    expect(pick({ videoUrl: value })).toEqual({ ok: false, code: REFUSALS.REFERENCE_INVALID });
  });

  test.each([
    ['a number', 42],
    ['an object', { url: OK_URL }],
    ['an array', [OK_URL]],
    ['a boolean', true],
  ])('a supplied non-string value (%s) refuses and is never coerced', (_label, value) => {
    expect(pick({ videoUrl: value })).toEqual({ ok: false, code: REFUSALS.REFERENCE_INVALID });
  });

  test('two differing references conflict', () => {
    expect(pick({ downloadUrl: OK_URL, videoUrl: url(`exports/${EP}/2.mp4`) }))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_CONFLICT });
  });

  test('references differing only in case conflict -- they are not normalized to equality', () => {
    expect(pick({ downloadUrl: OK_URL, videoUrl: OK_URL.toUpperCase() }))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_CONFLICT });
  });

  test('a conflict is reported whichever field holds which value', () => {
    const a = pick({ downloadUrl: OK_URL, s3Url: url('exports/other/1.mp4') });
    const b = pick({ downloadUrl: url('exports/other/1.mp4'), s3Url: OK_URL });
    expect(a).toEqual(b);
    expect(a.code).toBe(REFUSALS.REFERENCE_CONFLICT);
  });

  // A malformed field must refuse from EITHER position: the rule is not about
  // precedence, so a valid field cannot conceal a malformed one in either
  // direction (D8-7G §6).
  test.each([
    ['a blank higher-precedence field', { downloadUrl: '   ', videoUrl: OK_URL }],
    ['a non-string higher-precedence field', { downloadUrl: 42, videoUrl: OK_URL }],
    ['a blank LOWER-precedence field', { downloadUrl: OK_URL, videoUrl: '   ' }],
    ['a non-string LOWER-precedence field', { downloadUrl: OK_URL, videoUrl: 42 }],
    ['a non-string middle field', { downloadUrl: OK_URL, s3Url: true, videoUrl: OK_URL }],
    ['a blank field between two valid ones', { downloadUrl: OK_URL, s3Url: '\n', videoUrl: OK_URL }],
  ])('%s refuses, whichever position it is in', (_label, rv) => {
    expect(pick(rv)).toEqual({ ok: false, code: REFUSALS.REFERENCE_INVALID });
  });

  test('a malformed field refuses before a conflict is considered', () => {
    // Both faults present: the malformed value is reported, not the conflict,
    // so the answer does not depend on which check happens to run first.
    expect(pick({ downloadUrl: 42, videoUrl: url(`exports/${EP}/other.mp4`) }))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_INVALID });
  });
});

// ============================================================================
// 3 — the whole decision
// ============================================================================
describe('3 — bucket, reference, episode and namespace together', () => {
  const run = (j = job(), e = env()) => authorizeExportObject(j, e);

  test('a conforming job authorizes its own object', () => {
    expect(run()).toEqual({ ok: true, bucket: BUCKET, key: OK_KEY });
  });

  test('the regional virtual-host form the SDK produces outside us-east-1 is supported', () => {
    const j = job({ returnvalue: { videoUrl: url(OK_KEY, BUCKET, 's3.us-west-2'), episodeId: EP } });
    expect(run(j)).toEqual({ ok: true, bucket: BUCKET, key: OK_KEY });
  });

  test('a path-style reference is refused consistently', () => {
    const j = job({ returnvalue: { videoUrl: `https://s3.us-west-2.amazonaws.com/${BUCKET}/${OK_KEY}`, episodeId: EP } });
    expect(run(j)).toEqual({ ok: false, code: REFUSALS.REFERENCE_UNSUPPORTED });
  });

  test.each([
    ['http', `http://${BUCKET}.s3.amazonaws.com/${OK_KEY}`],
    ['embedded credentials', `https://u:p@${BUCKET}.s3.amazonaws.com/${OK_KEY}`],
    ['a query string', `${OK_URL}?X-Amz-Signature=abc`],
    ['a fragment', `${OK_URL}#f`],
    ['a non-S3 host', `https://example.com/${OK_KEY}`],
    ['nonsense', 'not-a-url'],
  ])('%s is an unsupported reference', (_label, videoUrl) => {
    expect(run(job({ returnvalue: { videoUrl, episodeId: EP } }))).toEqual({ ok: false, code: REFUSALS.REFERENCE_UNSUPPORTED });
  });

  // GATE A (D8-7H §4). The approved contract refuses an explicitly supplied
  // authority port. The existing parser cannot enforce that for :443, because
  // WHATWG URL normalization DROPS the default https port -- parsed.port is ''
  // -- so the port check never fires and the reference parsed clean. D8-7G
  // reported that as a wrong test premise; that was the wrong conclusion. The
  // premise was right and the screen was incomplete, so the screen now refuses
  // a supplied port before normalization can conceal it. This is enforcement of
  // the conservative contract and is NOT a claim that accepting :443 was an
  // actual cross-bucket vulnerability -- the host, bucket and key were the same.
  test.each([
    ['the default https port', `https://${BUCKET}.s3.amazonaws.com:443/${OK_KEY}`],
    ['a non-default port', `https://${BUCKET}.s3.amazonaws.com:8443/${OK_KEY}`],
    ['port 80', `https://${BUCKET}.s3.amazonaws.com:80/${OK_KEY}`],
    ['a malformed port', `https://${BUCKET}.s3.amazonaws.com:abc/${OK_KEY}`],
    ['an empty port', `https://${BUCKET}.s3.amazonaws.com:/${OK_KEY}`],
    ['a port on a regional host', `https://${BUCKET}.s3.us-west-2.amazonaws.com:443/${OK_KEY}`],
  ])('an explicitly supplied %s is refused as AMBIGUOUS', (_label, videoUrl) => {
    expect(run(job({ returnvalue: { videoUrl, episodeId: EP } })))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  test('embedded credentials are still refused, and are not mistaken for a port', () => {
    const j = job({ returnvalue: { videoUrl: `https://u:p@${BUCKET}.s3.amazonaws.com/${OK_KEY}`, episodeId: EP } });
    const r = run(j);
    expect(r.ok).toBe(false);
    expect([REFUSALS.REFERENCE_AMBIGUOUS, REFUSALS.REFERENCE_UNSUPPORTED]).toContain(r.code);
  });

  // A colon in the OBJECT KEY is not an authority port and must survive.
  test.each([
    ['a colon in the object name', `exports/${EP}/1766620800000:final.mp4`],
    ['a colon in a nested segment', `exports/${EP}/renders:v2/1.mp4`],
  ])('%s is still authorized -- it is not an authority port', (_label, key) => {
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })))
      .toEqual({ ok: true, bucket: BUCKET, key });
  });

  test('a reference with no port at all is unaffected', () => {
    expect(run()).toEqual({ ok: true, bucket: BUCKET, key: OK_KEY });
  });

  test('a syntactically valid reference naming another bucket is UNAPPROVED, not unsupported', () => {
    const j = job({ returnvalue: { videoUrl: url(OK_KEY, 'someone-elses-bucket'), episodeId: EP } });
    expect(run(j)).toEqual({ ok: false, code: REFUSALS.BUCKET_UNAPPROVED });
  });

  test('the bucket comparison is exact, not case-folded', () => {
    const j = job({ returnvalue: { videoUrl: url(OK_KEY, BUCKET), episodeId: EP } });
    expect(run(j, env({ S3_PROCESSED_VIDEOS_BUCKET: BUCKET.toUpperCase() })))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  test('missing configuration refuses before any bucket comparison', () => {
    expect(run(job(), {})).toEqual({ ok: false, code: REFUSALS.CONFIG_MISSING });
  });

  // ---- episode identifier -------------------------------------------------
  test.each([
    ['absent', undefined],
    ['null', null],
    ['an empty string', ''],
    ['a decimal', '4242'],
    ['a number', 4242],
    ['a malformed UUID', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5'],
    ['a UUID without hyphens', EP.replace(/-/g, '')],
    ['a UUID with surrounding space', ` ${EP} `],
    ['an object', { id: EP }],
  ])('an episode identifier that is %s cannot be established', (_label, episodeId) => {
    expect(run(job({ data: { episodeId } }))).toEqual({ ok: false, code: REFUSALS.EPISODE_UNESTABLISHED });
  });

  test('an upper-case stored identifier authorizes its own upper-case namespace', () => {
    const up = EP.toUpperCase();
    const key = `exports/${up}/1766620800000.mp4`;
    expect(authorizeExportObject({ data: { episodeId: up }, returnvalue: { videoUrl: url(key), episodeId: up } }, env()))
      .toEqual({ ok: true, bucket: BUCKET, key });
  });

  test('a version 7 identifier and a non-RFC-4122 variant are accepted representations', () => {
    for (const id of ['018f1c2b-4e9d-7a15-8e6f-0a1b2c3d4e5f', '7f1c2b4e-9d3a-4c15-0e6f-0a1b2c3d4e5f']) {
      const key = `exports/${id}/1.mp4`;
      expect(authorizeExportObject({ data: { episodeId: id }, returnvalue: { videoUrl: url(key), episodeId: id } }, env()).ok)
        .toBe(true);
    }
  });

  // ---- job-data versus return-value agreement -----------------------------
  test('an absent return-value identifier proceeds on the job data alone', () => {
    expect(run(job({ returnvalue: { videoUrl: OK_URL } }))).toEqual({ ok: true, bucket: BUCKET, key: OK_KEY });
  });

  test.each([
    ['null', null],
    ['an empty string', ''],
    ['a malformed UUID', 'not-a-uuid'],
    ['a number', 4242],
    ['an object', { id: EP }],
  ])('a supplied return-value identifier that is %s refuses', (_label, episodeId) => {
    expect(run(job({ returnvalue: { videoUrl: OK_URL, episodeId } }))).toEqual({ ok: false, code: REFUSALS.EPISODE_DISAGREEMENT });
  });

  test('a CASE-ONLY disagreement refuses: the two spellings name different key namespaces', () => {
    expect(run(job({ returnvalue: { videoUrl: OK_URL, episodeId: EP.toUpperCase() } })))
      .toEqual({ ok: false, code: REFUSALS.EPISODE_DISAGREEMENT });
  });

  test('a different valid identifier refuses', () => {
    expect(run(job({ returnvalue: { videoUrl: OK_URL, episodeId: '00000000-0000-0000-0000-000000000000' } })))
      .toEqual({ ok: false, code: REFUSALS.EPISODE_DISAGREEMENT });
  });

  // ---- namespace ----------------------------------------------------------
  test.each([
    ['another episode', `exports/00000000-0000-0000-0000-000000000000/1.mp4`],
    ['a misleading suffix on the identifier', `exports/${EP}extra/1.mp4`],
    ['a misleading prefix on exports', `exports-private/${EP}/1.mp4`],
    ['no exports prefix at all', `${EP}/1.mp4`],
    ['a deeper exports prefix', `private/exports/${EP}/1.mp4`],
    ['the bare namespace with no object', `exports/${EP}/`],
    ['the identifier as the object itself', `exports/${EP}`],
  ])('a key naming %s is a namespace mismatch', (_label, key) => {
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } }))).toEqual({ ok: false, code: REFUSALS.NAMESPACE_MISMATCH });
  });

  test('the general exports/ namespace is never authorized when the identifier is absent', () => {
    const j = { data: {}, returnvalue: { videoUrl: url('exports/anything.mp4') } };
    expect(run(j)).toEqual({ ok: false, code: REFUSALS.EPISODE_UNESTABLISHED });
  });

  test('ordinary nested segments inside the episode namespace remain supported', () => {
    const key = `exports/${EP}/renders/final/1766620800000.mp4`;
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } }))).toEqual({ ok: true, bucket: BUCKET, key });
  });

  test.each([['mp4'], ['mov'], ['webm'], ['bin'], ['']])(
    'no file extension is required by authorization (%p)',
    (ext) => {
      const key = `exports/${EP}/1766620800000${ext ? `.${ext}` : ''}`;
      expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })).ok).toBe(true);
    },
  );

  test('no timestamp format is required by authorization', () => {
    const key = `exports/${EP}/whatever-the-producer-wrote.mp4`;
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })).ok).toBe(true);
  });

  // ---- object-key ambiguity ----------------------------------------------
  // INTENTIONAL POLICY CORRECTION 1 (D8-7G §4). D8-7F authorized an encoded
  // SEPARATOR, reasoning that it decodes into the namespace. That reasoning was
  // wrong about which object is reached: `exports%2F<ep>%2F1.mp4` is a DISTINCT
  // LITERAL S3 KEY from `exports/<ep>/1.mp4` -- S3 keys are literal and resolve
  // nothing -- so decoding it authorized, and would then sign, an object the
  // stored reference does not name. This is a deliberate tightening to a
  // refusal, not a weakened assertion.
  test.each([
    ['an encoded separator', `exports%2F${EP}%2F1.mp4`],
    ['one encoded separator', `exports/${EP}%2F1.mp4`],
  ])('%s in the raw reference is refused before parsing can decode it', (_label, key) => {
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  // INTENTIONAL POLICY CORRECTION 2 (D8-7G §4). D8-7F authorized a LITERAL
  // backslash because WHATWG parsing of an https URL folds it to '/' before the
  // key is read. That normalization is exactly the problem: it CONCEALS an
  // ambiguous supplied reference, so the decoded-key restrictions never see it
  // and the authorized key is not the one the reference wrote. Also a
  // deliberate tightening.
  test('a literal backslash is refused rather than silently normalized to a separator', () => {
    const j = job({ returnvalue: { videoUrl: `https://${BUCKET}.s3.amazonaws.com/exports/${EP}\\1.mp4`, episodeId: EP } });
    expect(run(j)).toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  // The raw reference is screened BEFORE WHATWG normalization, because parsing
  // resolves literal dot segments and folds literal backslashes, so a check
  // placed after it cannot see what it removed.
  test.each([
    ['a literal double-dot segment', `exports/${EP}/../secret.mp4`],
    ['a literal single-dot segment', `exports/${EP}/./1.mp4`],
    ['a trailing literal dot segment', `exports/${EP}/1.mp4/..`],
    ['an encoded double-dot segment', `exports/${EP}/%2E%2E%2Fsecret.mp4`],
    ['an encoded single dot segment', `exports/${EP}/%2E/1.mp4`],
    ['an upper-case encoded dot', `exports/${EP}/%2E%2E/1.mp4`],
    ['a lower-case encoded dot', `exports/${EP}/%2e%2e/1.mp4`],
    ['an encoded backslash', `exports/${EP}/a%5Cb.mp4`],
    ['a lower-case encoded backslash', `exports/${EP}/a%5cb.mp4`],
    ['a double-encoded separator', `exports/${EP}/a%252Fb.mp4`],
    ['a double-encoded anything', `exports/${EP}/100%25.mp4`],
    ['an empty inner segment', `exports/${EP}//1.mp4`],
    ['a trailing empty segment', `exports/${EP}/1.mp4//`],
  ])('%s in the raw reference is refused as AMBIGUOUS', (_label, key) => {
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  test.each([
    ['a raw NUL', `exports/${EP}/\u0000.mp4`],
    ['a raw newline', `exports/${EP}/a\nb.mp4`],
    ['a raw tab', `exports/${EP}/a\tb.mp4`],
    ['a raw DEL', `exports/${EP}/a\u007Fb.mp4`],
  ])('%s is refused as AMBIGUOUS, not stripped by the parser', (_label, key) => {
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  // WHATWG parsing strips leading and trailing C0 control characters and spaces
  // from the whole input, so a padded reference would otherwise parse clean.
  test.each([
    ['leading space', ` ${OK_URL}`],
    ['trailing space', `${OK_URL} `],
    ['a leading newline', `\n${OK_URL}`],
    ['a trailing tab', `${OK_URL}\t`],
  ])('a reference with %s is refused as AMBIGUOUS', (_label, videoUrl) => {
    expect(run(job({ returnvalue: { videoUrl, episodeId: EP } })))
      .toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  test('malformed percent encoding is refused', () => {
    const r = run(job({ returnvalue: { videoUrl: url(`exports/${EP}/%zz.mp4`), episodeId: EP } }));
    expect(r.ok).toBe(false);
    expect([REFUSALS.REFERENCE_AMBIGUOUS, REFUSALS.REFERENCE_UNSUPPORTED]).toContain(r.code);
  });

  // The screen must not cost ordinary references anything.
  test.each([
    ['a plain object', `exports/${EP}/1766620800000.mp4`],
    ['nested segments', `exports/${EP}/renders/final/1766620800000.mp4`],
    ['a dot inside a name', `exports/${EP}/final.cut.v2.mp4`],
    ['a hyphen and underscore', `exports/${EP}/lala-s01_e01.mp4`],
    ['encoded Unicode', `exports/${EP}/${encodeURIComponent('épisode')}.mp4`],
    ['an encoded space', `exports/${EP}/final%20cut.mp4`],
  ])('an ordinary key with %s is still authorized', (_label, key) => {
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })).ok).toBe(true);
  });

  test.each([
    ['the non-regional host', 's3'],
    ['a regional host', 's3.us-west-2'],
    ['another regional host', 's3.eu-central-1'],
  ])('%s is still supported after the raw screen', (_label, host) => {
    const j = job({ returnvalue: { videoUrl: url(OK_KEY, BUCKET, host), episodeId: EP } });
    expect(run(j)).toEqual({ ok: true, bucket: BUCKET, key: OK_KEY });
  });

  // GATE D (D8-7H §7). The parser decodes EXACTLY ONCE, and that behaviour must
  // stay demonstrated for a key the approved contract permits. An encoded space
  // carries no separator, dot segment, backslash or double encoding, so it is
  // unambiguous and is not refused merely for containing percent encoding.
  test.each([
    ['an encoded space', `exports/${EP}/1766620800000 final.mp4`, `exports/${EP}/1766620800000%20final.mp4`],
    ['two encoded spaces', `exports/${EP}/a b c.mp4`, `exports/${EP}/a%20b%20c.mp4`],
    ['an encoded plus', `exports/${EP}/a+b.mp4`, `exports/${EP}/a%2Bb.mp4`],
    ['an encoded colon', `exports/${EP}/a:b.mp4`, `exports/${EP}/a%3Ab.mp4`],
  ])('%s decodes once into its literal key', (_label, decoded, raw) => {
    expect(run(job({ returnvalue: { videoUrl: url(raw), episodeId: EP } })))
      .toEqual({ ok: true, bucket: BUCKET, key: decoded });
  });

  test('an encoded Unicode object name decodes to its literal key', () => {
    const key = `exports/${EP}/${encodeURIComponent('épisode')}.mp4`;
    expect(run(job({ returnvalue: { videoUrl: url(key), episodeId: EP } })))
      .toEqual({ ok: true, bucket: BUCKET, key: `exports/${EP}/épisode.mp4` });
  });

  // ---- ordering -----------------------------------------------------------
  test('configuration is decided before the reference, and the reference before the namespace', () => {
    const wrong = job({ data: { episodeId: EP }, returnvalue: { videoUrl: url('exports/other/1.mp4', 'another-bucket') } });
    expect(run(wrong, {}).code).toBe(REFUSALS.CONFIG_MISSING);
    expect(run(wrong, env()).code).toBe(REFUSALS.BUCKET_UNAPPROVED);
  });

  test('a refusal never carries the reference, the key or the bucket', () => {
    const r = run(job({ returnvalue: { videoUrl: url(OK_KEY, 'someone-elses-bucket'), episodeId: EP } }));
    expect(Object.keys(r).sort()).toEqual(['code', 'ok']);
    expect(JSON.stringify(r)).not.toContain('someone-elses-bucket');
    expect(JSON.stringify(r)).not.toContain(EP);
  });

  test('every refusal code is a fixed token, not a message', () => {
    for (const code of Object.values(REFUSALS)) expect(code).toMatch(/^[A-Z_]+$/);
  });
});

// ============================================================================
// 4 — the shared UUID representation
// ============================================================================
describe('4 — one UUID representation, shared with the response projection', () => {
  test('the exported pattern is the application representation', () => {
    expect(EPISODE_UUID.test(EP)).toBe(true);
    expect(EPISODE_UUID.test(EP.toUpperCase())).toBe(true);
    expect(EPISODE_UUID.test('4242')).toBe(false);
  });

  test.each([['a trailing newline', `${EP}\n`], ['a trailing carriage return', `${EP}\r`]])(
    'the pattern is anchored against %s',
    (_label, value) => {
      expect(EPISODE_UUID.test(value)).toBe(false);
    },
  );

  test('the pattern is not stateful across calls', () => {
    expect(EPISODE_UUID.test(EP)).toBe(true);
    expect(EPISODE_UUID.test(EP)).toBe(true);
  });
});

// ============================================================================
// 11 — D8-9A: the version 1 export-instance binding
// ============================================================================
describe('11 — the version 1 export-instance binding', () => {
  const INSTANCE = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  const OTHER_INSTANCE = '11112222-3333-4444-8555-666677778888';
  const UPLOAD = 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b';
  const V1_KEY = `exports/${EP}/${INSTANCE}/${UPLOAD}.mp4`;
  const V1_URL = url(V1_KEY);

  // A job whose CREATION carried the requirement, completed successfully.
  const v1 = (dataOver = {}, rvOver = {}) => ({
    data: { episodeId: EP, bindingVersion: BINDING_VERSION_1, exportInstanceId: INSTANCE, ...dataOver },
    returnvalue: { videoUrl: V1_URL, episodeId: EP, objectKey: V1_KEY, ...rvOver },
  });
  // A version 1 job pointing at some other key, with the completion record kept
  // self-consistent so the failure under test is the one named, not a mismatch.
  const v1At = (key, dataOver = {}) => v1(dataOver, { videoUrl: url(key), objectKey: key });

  const runV1 = (j = v1(), e = env()) => authorizeExportObject(j, e);

  test('the approved exact key is authorized', () => {
    expect(runV1()).toEqual({ ok: true, bucket: BUCKET, key: V1_KEY });
  });

  test('the authorized key is the one the producer retained', () => {
    expect(runV1().key).toBe(v1().returnvalue.objectKey);
  });

  // --- namespace -----------------------------------------------------------

  test('another instance inside the correct episode is refused', () => {
    const key = `exports/${EP}/${OTHER_INSTANCE}/${UPLOAD}.mp4`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.NAMESPACE_MISMATCH });
  });

  test('another episode is refused', () => {
    const key = `exports/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/${INSTANCE}/${UPLOAD}.mp4`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.NAMESPACE_MISMATCH });
  });

  test('a misleading instance prefix is refused', () => {
    // The trailing slash is part of the comparison, so `<instance>-old/` cannot
    // pass as `<instance>/`.
    const key = `exports/${EP}/${INSTANCE}-old/${UPLOAD}.mp4`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.NAMESPACE_MISMATCH });
  });

  test('the episode namespace alone is refused under a recognized requirement', () => {
    const key = `exports/${EP}/${UPLOAD}.mp4`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.NAMESPACE_MISMATCH });
  });

  test('a bucket other than the configured one is refused', () => {
    const j = v1({}, { videoUrl: url(V1_KEY, 'someone-elses-bucket'), objectKey: V1_KEY });
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.BUCKET_UNAPPROVED });
  });

  // --- object shape --------------------------------------------------------

  test('a further nested segment is refused', () => {
    const key = `exports/${EP}/${INSTANCE}/nested/${UPLOAD}.mp4`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.OBJECT_SHAPE_INVALID });
  });

  test('an empty object inside the instance namespace is refused', () => {
    const key = `exports/${EP}/${INSTANCE}/`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.OBJECT_SHAPE_INVALID });
  });

  test.each([
    ['no suffix', `${UPLOAD}`],
    ['the wrong suffix', `${UPLOAD}.mov`],
    ['a double suffix', `${UPLOAD}.mp4.mp4`],
    ['the suffix alone', '.mp4'],
  ])('%s in the object name is refused', (_label, object) => {
    const key = `exports/${EP}/${INSTANCE}/${object}`;
    const result = runV1(v1At(key));
    expect(result.ok).toBe(false);
    expect([REFUSALS.OBJECT_SHAPE_INVALID, REFUSALS.UPLOAD_INVALID]).toContain(result.code);
  });

  test.each([
    ['a timestamp', '1766620800000'],
    ['an uppercase UUID', 'F0E1D2C3-B4A5-4968-9A7B-6C5D4E3F2A1B'],
    ['a UUID v1', 'f0e1d2c3-b4a5-1968-9a7b-6c5d4e3f2a1b'],
    ['a UUID with an invalid variant', 'f0e1d2c3-b4a5-4968-7a7b-6c5d4e3f2a1b'],
    ['a truncated UUID', 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1'],
    ['a UUID without hyphens', 'f0e1d2c3b4a549689a7b6c5d4e3f2a1b'],
  ])('%s as the upload identifier is refused', (_label, uploadId) => {
    const key = `exports/${EP}/${INSTANCE}/${uploadId}.mp4`;
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.UPLOAD_INVALID });
  });

  // --- the binding requirement itself --------------------------------------

  test.each([
    ['an unsupported version', { bindingVersion: 2 }, 'BINDING_VERSION_UNSUPPORTED'],
    ['a far-future version', { bindingVersion: 99 }, 'BINDING_VERSION_UNSUPPORTED'],
    ['version zero', { bindingVersion: 0 }, 'BINDING_VERSION_UNSUPPORTED'],
    ['a string version', { bindingVersion: '1' }, 'BINDING_VERSION_INVALID'],
    ['a null version', { bindingVersion: null }, 'BINDING_VERSION_INVALID'],
    ['a boolean version', { bindingVersion: true }, 'BINDING_VERSION_INVALID'],
    ['a fractional version', { bindingVersion: 1.5 }, 'BINDING_VERSION_INVALID'],
    ['a NaN version', { bindingVersion: NaN }, 'BINDING_VERSION_INVALID'],
    ['an object version', { bindingVersion: { v: 1 } }, 'BINDING_VERSION_INVALID'],
  ])('%s is refused', (_label, over, code) => {
    expect(runV1(v1(over))).toEqual({ ok: false, code: REFUSALS[code] });
  });

  test('version zero is recognized as a version, not as an absent requirement', () => {
    // Truthiness would read 0 as "no requirement" and silently downgrade.
    const result = runV1(v1({ bindingVersion: 0 }));
    expect(result.code).toBe(REFUSALS.BINDING_VERSION_UNSUPPORTED);
    expect(result.code).not.toBe(REFUSALS.NAMESPACE_MISMATCH);
  });

  test.each([
    ['an empty-string instance', ''],
    ['an uppercase instance', 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D'],
    ['an instance of UUID version 1', 'a1b2c3d4-e5f6-1a7b-8c9d-0e1f2a3b4c5d'],
    ['an instance with an invalid variant', 'a1b2c3d4-e5f6-4a7b-2c9d-0e1f2a3b4c5d'],
    ['an instance with a trailing space', 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d '],
    ['an instance that is not a string', 12345],
  ])('%s is refused', (_label, instanceId) => {
    expect(runV1(v1({ exportInstanceId: instanceId }))).toEqual({ ok: false, code: REFUSALS.INSTANCE_INVALID });
  });

  test('an empty-string instance is recognized, not read as absent', () => {
    expect(runV1(v1({ exportInstanceId: '' })).code).toBe(REFUSALS.INSTANCE_INVALID);
  });

  // --- partial and completion-only evidence --------------------------------

  test('a version with no instance identifier is refused as incomplete', () => {
    expect(runV1(v1({ exportInstanceId: undefined }))).toEqual({ ok: false, code: REFUSALS.BINDING_INCOMPLETE });
  });

  test('an instance identifier with no version is refused as incomplete', () => {
    const j = { data: { episodeId: EP, exportInstanceId: INSTANCE }, returnvalue: { videoUrl: V1_URL, episodeId: EP, objectKey: V1_KEY } };
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.BINDING_INCOMPLETE });
  });

  test('completion-only binding evidence is refused, not treated as an upgrade', () => {
    // No requirement at creation, but a key in the completion record. Accepting
    // this would let a completion record confer its own authority.
    const j = { data: { episodeId: EP }, returnvalue: { videoUrl: OK_URL, episodeId: EP, objectKey: OK_KEY } };
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.BINDING_INCOMPLETE });
  });

  test('a completion instance that disagrees with the creation instance is refused', () => {
    expect(runV1(v1({}, { exportInstanceId: OTHER_INSTANCE }))).toEqual({ ok: false, code: REFUSALS.REFERENCE_CONFLICT });
  });

  // --- completion evidence --------------------------------------------------

  test('a missing retained key is refused', () => {
    expect(runV1(v1({}, { objectKey: undefined }))).toEqual({ ok: false, code: REFUSALS.COMPLETION_KEY_MISSING });
  });

  test('a retained key that disagrees with the reference is refused', () => {
    const j = v1({}, { objectKey: `exports/${EP}/${INSTANCE}/${UPLOAD}.mp4 ` });
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.COMPLETION_KEY_MISMATCH });
  });

  test('a retained key naming another instance is refused', () => {
    const j = v1({}, { objectKey: `exports/${EP}/${OTHER_INSTANCE}/${UPLOAD}.mp4` });
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.COMPLETION_KEY_MISMATCH });
  });

  test('a missing completion URL is refused', () => {
    const j = { data: v1().data, returnvalue: { episodeId: EP, objectKey: V1_KEY, s3Url: V1_URL } };
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.COMPLETION_URL_MISSING });
  });

  test('conflicting stored references are still refused first', () => {
    const j = v1({}, { s3Url: url(`exports/${EP}/${INSTANCE}/${UPLOAD}.mp4`, 'another-bucket') });
    expect(runV1(j)).toEqual({ ok: false, code: REFUSALS.REFERENCE_CONFLICT });
  });

  // --- the existing protections are unchanged under version 1 ---------------

  test.each([
    ['an encoded separator', `exports/${EP}/${INSTANCE}/${UPLOAD}%2Fx.mp4`],
    ['an encoded dot segment', `exports/${EP}/%2E%2E/${INSTANCE}/${UPLOAD}.mp4`],
    ['a literal dot segment', `exports/${EP}/../${INSTANCE}/${UPLOAD}.mp4`],
    ['a double-encoded separator', `exports/${EP}/${INSTANCE}/${UPLOAD}%252Fx.mp4`],
  ])('%s in a version 1 reference is still refused as ambiguous', (_label, key) => {
    expect(runV1(v1At(key))).toEqual({ ok: false, code: REFUSALS.REFERENCE_AMBIGUOUS });
  });

  test('a version 1 record with no configured bucket is refused on configuration', () => {
    expect(runV1(v1(), {})).toEqual({ ok: false, code: REFUSALS.CONFIG_MISSING });
  });

  test('a version 1 record with an invalid episode identifier is refused', () => {
    expect(runV1(v1({ episodeId: 'not-a-uuid' }))).toEqual({ ok: false, code: REFUSALS.EPISODE_UNESTABLISHED });
  });

  // --- no weaker path after a recognized requirement fails -------------------

  test('a failed version 1 record never falls back to the episode-only rule', () => {
    // The object sits in the episode namespace, which the legacy rule accepts.
    // Because the requirement was recognized, that rule must not be reached.
    const key = `exports/${EP}/1766620800000.mp4`;
    const result = runV1(v1At(key));
    expect(result.ok).toBe(false);
    expect(result.code).toBe(REFUSALS.NAMESPACE_MISMATCH);
  });

  test('an unsupported version never falls back, even for a legacy-shaped key', () => {
    const key = `exports/${EP}/1766620800000.mp4`;
    expect(runV1(v1At(key, { bindingVersion: 7 }))).toEqual({ ok: false, code: REFUSALS.BINDING_VERSION_UNSUPPORTED });
  });

  // --- transitional compatibility -------------------------------------------

  test('a requirement-free record still authorizes under the episode-only rule', () => {
    expect(authorizeExportObject(job(), env())).toEqual({ ok: true, bucket: BUCKET, key: OK_KEY });
  });

  test('a requirement-free record keeps its existing nested-key support', () => {
    const key = `exports/${EP}/renders/final/cut.mp4`;
    const j = { data: { episodeId: EP }, returnvalue: { videoUrl: url(key), episodeId: EP } };
    expect(authorizeExportObject(j, env())).toEqual({ ok: true, bucket: BUCKET, key });
  });

  // --- the classifier, directly ---------------------------------------------

  test('the classifier reports an absent requirement for a legacy job', () => {
    expect(classifyBindingRequirement(job())).toEqual({ ok: true, requirement: 'absent' });
  });

  test('the classifier reports a recognized version 1 requirement', () => {
    expect(classifyBindingRequirement(v1())).toEqual({ ok: true, requirement: 'v1', instanceId: INSTANCE });
  });

  test('the classifier reports an absent requirement for an empty job', () => {
    expect(classifyBindingRequirement({})).toEqual({ ok: true, requirement: 'absent' });
    expect(classifyBindingRequirement(undefined)).toEqual({ ok: true, requirement: 'absent' });
  });

  test('the classifier does not require a completion record to recognize a requirement', () => {
    // The worker classifies before it has produced anything.
    expect(classifyBindingRequirement({ data: v1().data })).toEqual({ ok: true, requirement: 'v1', instanceId: INSTANCE });
  });

  // --- the identifier contracts are separate ---------------------------------

  test('the binding contract is canonical UUID v4 and the episode contract is not narrowed', () => {
    expect(BINDING_UUID_V4.test(UPLOAD)).toBe(true);
    expect(BINDING_UUID_V4.test('F0E1D2C3-B4A5-4968-9A7B-6C5D4E3F2A1B')).toBe(false);
    expect(BINDING_UUID_V4.test('7f1c2b4e-9d3a-1c15-8e6f-0a1b2c3d4e5f')).toBe(false);
    // The episode contract stays broad: uppercase and any version still pass.
    expect(EPISODE_UUID.test('7F1C2B4E-9D3A-1C15-7E6F-0A1B2C3D4E5F')).toBe(true);
  });

  test('the approved suffix is the existing one', () => {
    expect(BINDING_OBJECT_SUFFIX).toBe('.mp4');
    expect(BINDING_VERSION_1).toBe(1);
  });
});

describe('12 — the dotted export bucket compatibility restriction (D8-9C)', () => {
  // An INTENTIONAL COMPATIBILITY RESTRICTION, not an AWS naming rule. Measured in
  // the installed aws-sdk 2.1693.0, lib/services/s3.js pathStyleBucketName(): with
  // TLS on — the default, and src/config/aws.js sets no override — any dot forces
  // PATH STYLE, and a non-DNS-compatible name always does. The upload then returns
  // a path-style Location, which this module's strict reference parser refuses by
  // design, so such a configuration would upload successfully and have every
  // retrieval refuse. It is refused at SELECTION, the one place the producer and
  // retrieval already share, rather than by broadening the parser or admitting
  // path-style URLs.
  test.each([
    ['a leading dot', '.prime-exports'],
    ['a trailing dot', 'prime-exports.'],
    ['one interior dot', 'prime.exports'],
    ['several interior dots', 'a.b.c.d'],
    ['a dotted regional-looking name', 'prime-exports.us-east-1'],
  ])('a configured bucket with %s refuses as INVALID', (_label, value) => {
    expect(selectExportBucket({ S3_PROCESSED_VIDEOS_BUCKET: value }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });

  test('the restriction applies in the FALLBACK position too, so the two cannot disagree', () => {
    expect(selectExportBucket({ S3_PRIMARY_BUCKET: 'prime.exports' }))
      .toEqual({ ok: false, code: REFUSALS.CONFIG_INVALID });
  });
});

describe('13 — canonical identifier boundaries (D8-9C)', () => {
  const INSTANCE = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  const UPLOAD = 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b';
  const v1At = (key) => ({
    data: { episodeId: EP, bindingVersion: BINDING_VERSION_1, exportInstanceId: INSTANCE },
    returnvalue: { videoUrl: url(key), episodeId: EP, objectKey: key },
  });

  // The instance identifier is screened as a PLAIN STRING by the classifier, with
  // no URL anywhere in the path, so these assert the exact refusal.
  //
  // JavaScript's `$` without the `m` flag asserts END OF INPUT and — unlike Perl —
  // does not match before a trailing newline. That behaviour is why a trailing line
  // terminator is refused. The validator is correct as written and was NOT changed
  // to accommodate the earlier review concern.
  test.each([
    ['a trailing LF', `${INSTANCE}\n`],
    ['a trailing CR', `${INSTANCE}\r`],
    ['a trailing CRLF', `${INSTANCE}\r\n`],
    ['a trailing Unicode line separator', `${INSTANCE}\u2028`],
    ['a trailing Unicode paragraph separator', `${INSTANCE}\u2029`],
    ['a trailing U+0085', `${INSTANCE}\u0085`],
    ['a leading LF', `\n${INSTANCE}`],
    ['leading whitespace', ` ${INSTANCE}`],
    ['trailing whitespace', `${INSTANCE} `],
    ['uppercase hex', INSTANCE.toUpperCase()],
    ['the wrong version nibble', INSTANCE.replace('-4', '-3')],
    ['the wrong variant nibble', '11112222-3333-4444-c555-666677778888'],
    ['no separators', INSTANCE.replace(/-/g, '')],
    ['an extra separator', `${INSTANCE}-`],
  ])('a version 1 instance identifier with %s refuses as INSTANCE_INVALID', (_label, value) => {
    expect(classifyBindingRequirement({
      data: { episodeId: EP, bindingVersion: BINDING_VERSION_1, exportInstanceId: value },
    })).toEqual({ ok: false, code: REFUSALS.INSTANCE_INVALID });
  });

  test.each([
    ['null', null],
    ['a number', 42],
    ['an object', { id: 'x' }],
    ['an array', ['x']],
    ['true', true],
    ['an empty string', ''],
  ])('a version 1 instance identifier that is %s refuses as INSTANCE_INVALID', (_label, value) => {
    expect(classifyBindingRequirement({
      data: { episodeId: EP, bindingVersion: BINDING_VERSION_1, exportInstanceId: value },
    })).toEqual({ ok: false, code: REFUSALS.INSTANCE_INVALID });
  });

  // The upload identifier is asserted against the exported validator itself.
  // Driving a raw line terminator through a URL would measure the WHATWG parser's
  // own input stripping instead of this boundary, so the two are kept apart
  // deliberately.
  test.each([
    ['a trailing LF', `${UPLOAD}\n`],
    ['a trailing CR', `${UPLOAD}\r`],
    ['a trailing CRLF', `${UPLOAD}\r\n`],
    ['a trailing Unicode line separator', `${UPLOAD}\u2028`],
    ['a trailing Unicode paragraph separator', `${UPLOAD}\u2029`],
    ['a trailing U+0085', `${UPLOAD}\u0085`],
    ['a leading LF', `\n${UPLOAD}`],
    ['leading whitespace', ` ${UPLOAD}`],
    ['trailing whitespace', `${UPLOAD} `],
    ['uppercase hex', UPLOAD.toUpperCase()],
    ['the wrong version nibble', UPLOAD.replace('-4', '-3')],
    ['the wrong variant nibble', 'f0e1d2c3-b4a5-4968-ca7b-6c5d4e3f2a1b'],
    ['no separators', UPLOAD.replace(/-/g, '')],
    ['an extra separator', `${UPLOAD}-`],
  ])('the canonical validator refuses an upload identifier with %s', (_label, value) => {
    expect(BINDING_UUID_V4.test(value)).toBe(false);
  });

  test('the canonical validator accepts the exact fixtures these keys are built from', () => {
    expect(BINDING_UUID_V4.test(INSTANCE)).toBe(true);
    expect(BINDING_UUID_V4.test(UPLOAD)).toBe(true);
  });

  test('an uppercase upload identifier refuses through the whole decision', () => {
    const key = `exports/${EP}/${INSTANCE}/${UPLOAD.toUpperCase()}.mp4`;
    expect(authorizeExportObject(v1At(key), env()))
      .toEqual({ ok: false, code: REFUSALS.UPLOAD_INVALID });
  });

  test('a recognized requirement never downgrades to episode-only authorization', () => {
    // This key is valid under the LEGACY episode rule and invalid under version 1.
    const key = `exports/${EP}/1764000000000.mp4`;
    const result = authorizeExportObject(v1At(key), env());
    expect(result.ok).toBe(false);
    expect(result.code).toBe(REFUSALS.NAMESPACE_MISMATCH);
  });
});
