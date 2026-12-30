/**
 * ONE export storage authorization decision, shared by the two retrieval
 * routes (D8-7F, Evoni). Before this module they disagreed: the download route
 * read a stored reference with the repository's strict parser and required an
 * `exports/` prefix, while the file route carried its own inline URL parse with
 * NO bucket check and NO namespace check at all, and then called headObject and
 * getObject on whatever it extracted. Two policies written twice is how that
 * divergence happened, so the decision lives here once and both routes consume
 * the same answer.
 *
 * WHAT THIS ESTABLISHES
 *  - the stored reference is unambiguous (one reference, or byte-identical ones)
 *  - it is a supported https virtual-host S3 reference, per the existing parser
 *  - its bucket is the EXPLICITLY CONFIGURED export bucket
 *  - the job carries a valid episode identifier
 *  - the object sits in that episode's own namespace
 *  - the decoded object key is unambiguous
 *
 * WHAT THIS DOES NOT ESTABLISH
 *  - independently verifiable provenance, under EITHER rule. Under version 1
 *    (D8-9A) the object is bound to one export instance and one upload, and the
 *    producer's retained key is compared against the authorized one -- but both
 *    the key and the URL are written by the SAME producer (the processor in
 *    src/workers/videoRenderer.js, which builds the key and returns it through
 *    `objectKey`), so their agreement is a consistency check and nothing more.
 *  - exact job-to-object binding for a requirement-free record. Its key is
 *    still `exports/${episodeId}/${timestamp}.mp4`, carrying no job identifier,
 *    so within ONE episode any such object remains reachable by any other
 *    requirement-free job of that episode. Episode-level binding is an approved
 *    INTERIM protection for those records, not object ownership.
 *  - anything about historical queue records. No queue record was inspected and
 *    no historical compatibility is claimed.
 *  - that the deployed API and worker resolve the same bucket. That needs
 *    maintainer confirmation; source declarations are not deployed values.
 *
 * PURITY. No configuration is read at import time: `env` is injected on every
 * call. No storage client is constructed, nothing is signed, nothing is
 * fetched, and no I/O of any kind happens here. The only dependency is the
 * repository's existing strict reference reader, which is itself pure.
 */

// The existing strict reader, reused rather than reimplemented. It refuses a
// non-https URL, embedded credentials, a port, a query, a fragment and an
// unsupported host, validates the bucket-name syntax, supports regional and
// non-regional virtual-host forms, and returns the object key after exactly
// ONE decode. This module performs no second decode.
const { bucketFromStoredUrl, keyFromStoredUrl } = require('./assetReference');

/**
 * Fixed tokens, never messages and never values. A refusal result carries one
 * of these and nothing else, so a stored reference, an object key or a
 * configured bucket cannot leave this module inside a refusal.
 */
const REFUSALS = Object.freeze({
  REFERENCE_MISSING: 'REFERENCE_MISSING',
  REFERENCE_INVALID: 'REFERENCE_INVALID',
  REFERENCE_CONFLICT: 'REFERENCE_CONFLICT',
  REFERENCE_UNSUPPORTED: 'REFERENCE_UNSUPPORTED',
  REFERENCE_AMBIGUOUS: 'REFERENCE_AMBIGUOUS',
  CONFIG_MISSING: 'CONFIG_MISSING',
  CONFIG_INVALID: 'CONFIG_INVALID',
  BUCKET_UNAPPROVED: 'BUCKET_UNAPPROVED',
  EPISODE_UNESTABLISHED: 'EPISODE_UNESTABLISHED',
  EPISODE_DISAGREEMENT: 'EPISODE_DISAGREEMENT',
  NAMESPACE_MISMATCH: 'NAMESPACE_MISMATCH',
  KEY_AMBIGUOUS: 'KEY_AMBIGUOUS',

  // D8-9A -- the version 1 export-instance binding. Each refusal names one
  // distinct failure so a caller never has to infer which rule declined.
  BINDING_VERSION_INVALID: 'BINDING_VERSION_INVALID',
  BINDING_VERSION_UNSUPPORTED: 'BINDING_VERSION_UNSUPPORTED',
  BINDING_INCOMPLETE: 'BINDING_INCOMPLETE',
  INSTANCE_INVALID: 'INSTANCE_INVALID',
  UPLOAD_INVALID: 'UPLOAD_INVALID',
  OBJECT_SHAPE_INVALID: 'OBJECT_SHAPE_INVALID',
  COMPLETION_KEY_MISSING: 'COMPLETION_KEY_MISSING',
  COMPLETION_KEY_MISMATCH: 'COMPLETION_KEY_MISMATCH',
  COMPLETION_URL_MISSING: 'COMPLETION_URL_MISSING',
});

/**
 * The application's established UUID representation, the single copy. The
 * episodes.id column is a PostgreSQL `uuid` (src/models/Episode.js:17-22,
 * src/migrations/20240101000001-create-episodes.js:6-11), which accepts any
 * version and any variant, so this pattern constrains neither -- the `uuid`
 * package's validate() does constrain both and is deliberately not used. The
 * form is the one already used verbatim across the repository's controllers
 * and services, so this adds no second identifier contract; the export
 * router's response projection consumes THIS constant rather than keeping a
 * copy. No `g` flag, so `test` is not stateful.
 */
const EPISODE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// D8-9A -- the binding identifiers are generated by this system, so they are
// held to canonical UUID v4 exactly: lowercase, version nibble 4, variant
// nibble 8/9/a/b. This is deliberately NARROWER than EPISODE_UUID above, which
// stays broad and case-insensitive because episode identifiers predate this
// contract and are not ours to re-specify.
const BINDING_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BINDING_VERSION_1 = 1;
const BINDING_OBJECT_SUFFIX = '.mp4';

const refuse = (code) => ({ ok: false, code });

const isNonEmptyString = (v) => typeof v === 'string' && v !== '';

/**
 * Can the existing parser produce this exact bucket name?
 *
 * The configured value is run back through the SAME reader a stored reference
 * goes through, rather than through a second bucket-name regex: a value the
 * reader could never extract can never equal a parsed bucket, so without this
 * check an invalid configuration would silently refuse every download instead
 * of saying the configuration is wrong.
 *
 * This establishes PARSER COMPATIBILITY and nothing more.
 */
const parserAcceptsBucketName = (value) =>
  typeof value === 'string' && bucketFromStoredUrl(`https://${value}.s3.amazonaws.com/k`) === value;

/**
 * AWS's own virtual-host compatibility rule, applied to the configured EXPORT
 * value only. Parser compatibility alone accepted four shapes AWS refuses for
 * virtual-host addressing, so an invalid explicitly selected configuration
 * could have become an authorized bucket.
 *
 * The rule is AWS's, not invented here: isDnsCompatibleBucketName in
 * @aws-sdk/middleware-bucket-endpoint 3.972.7
 * (dist-es/bucketHostnameUtils.js:1-9) is DOMAIN_PATTERN && !IP_ADDRESS_PATTERN
 * && !DOTS_PATTERN. That package is a TRANSITIVE install, not a declared
 * dependency of this repository, and its dist- paths are build artifacts, so
 * the rule is applied here rather than imported -- importing it would make this
 * decision depend on an undeclared SDK internal that a dependency bump can
 * move. DOMAIN_PATTERN itself is already satisfied by parserAcceptsBucketName
 * above, whose bucket group is the same character class and the same length
 * bound, so only the two negative rules and the reserved affixes are added.
 *
 * This is NOT comprehensive AWS bucket-name validation and must not be
 * described as such. The reserved-affix list below is the documented set as
 * known here and is not claimed to be complete; AWS can add to it. What this
 * DOES establish is the narrow property the decision needs: a configured value
 * that could not address an export object over virtual-host S3 is refused as a
 * configuration fault rather than silently authorized.
 */
// D8-9C -- a dotted bucket name is refused as an INTENTIONAL COMPATIBILITY
// RESTRICTION, not because AWS forbids it. AWS permits dots; the installed SDK
// cannot address such a bucket over virtual-host HTTPS. Measured in
// node_modules/aws-sdk/lib/services/s3.js, pathStyleBucketName():
//
//   if (s3util.dnsCompatibleBucketName(bucketName)) {
//     return (this.config.sslEnabled && bucketName.match(/\./)) ? true : false;
//   } else {
//     return true; // not dns compatible names must always use path style
//   }
//
// So with TLS on -- the default, and src/config/aws.js sets no override -- ANY
// dot forces path style, and a non-DNS-compatible name always does. The upload
// then returns a path-style Location, which this module's strict reference
// parser refuses by design. Such a configuration would let a job upload
// successfully and every retrieval refuse the result. Refusing it at selection
// keeps producer and retrieval on one rule, instead of broadening the parser or
// admitting path-style URLs.
//
// This supersedes the narrower dot rules below, which are kept for their
// documented AWS lineage; the IP shape, consecutive dots and the `.mrap` suffix
// all contain dots and so are now also caught here.
const BUCKET_DOTTED = /\./;
const BUCKET_IP_SHAPED = /(\d+\.){3}\d+/;
const BUCKET_CONSECUTIVE_DOTS = /\.\./;
const BUCKET_RESERVED_PREFIXES = Object.freeze(['xn--', 'sthree-', 'sthree-configurator', 'amzn-s3-demo-']);
const BUCKET_RESERVED_SUFFIXES = Object.freeze(['-s3alias', '--ol-s3', '--x-s3', '--table-s3', '.mrap']);

const isSupportedExportBucketName = (value) =>
  parserAcceptsBucketName(value)
  && !BUCKET_DOTTED.test(value)
  && !BUCKET_IP_SHAPED.test(value)
  && !BUCKET_CONSECUTIVE_DOTS.test(value)
  && !BUCKET_RESERVED_PREFIXES.some((prefix) => value.startsWith(prefix))
  && !BUCKET_RESERVED_SUFFIXES.some((suffix) => value.endsWith(suffix));

/**
 * The export bucket, from the two variables the export worker reads, in that
 * same precedence. Since D8-9A the worker resolves it through THIS selector
 * (see its Step 0 storage preconditions), so the producer and the authorizer
 * cannot disagree, and the worker's former implicit development-bucket fallback
 * is gone from the export path.
 *
 * The asset catalog's approved-bucket list is deliberately NOT imported: that
 * is asset policy, including its legacy allowlist and its case-folding
 * comparison, and the approved ASSET bucket is not established to be the
 * approved EXPORT bucket. The worker's hardcoded development fallback is not
 * authorized here either, so a box with neither variable set refuses.
 *
 * Absent and empty fall through, as the worker's own `||` does. A value that
 * was SELECTED but is not a name the reader accepts refuses instead of falling
 * through -- falling through would authorize a bucket nobody configured for
 * exports -- and is never trimmed or re-cased into an authorized one.
 */
function selectExportBucket(env) {
  const source = env && typeof env === 'object' ? env : {};
  for (const variable of ['S3_PROCESSED_VIDEOS_BUCKET', 'S3_PRIMARY_BUCKET']) {
    const value = source[variable];
    if (value === undefined || value === null || value === '') continue;  // not selected
    if (!isSupportedExportBucketName(value)) return refuse(REFUSALS.CONFIG_INVALID);
    return { ok: true, bucket: value };
  }
  return refuse(REFUSALS.CONFIG_MISSING);
}

/**
 * The stored reference, from the three fields the completed job may carry.
 * The current producer writes `videoUrl` alone; `downloadUrl` and `s3Url` are
 * historical compatibility inputs whose production use is UNVERIFIED.
 *
 * Every field is read -- the old `||` chain short-circuited, so a historical
 * field outranked the producer's own and a disagreement went unnoticed. Absent,
 * null and empty are simply not candidates. A supplied value that is a
 * non-string or is blank is an explicit refusal, NOT a silent skip, so a
 * malformed higher-precedence field never hands over to a valid lower one.
 * Candidates are compared byte for byte: nothing is trimmed, re-cased or
 * re-serialized, because normalizing is exactly how two different references
 * would be mistaken for one.
 */
function selectStoredReference(returnvalue) {
  const source = returnvalue && typeof returnvalue === 'object' ? returnvalue : {};
  const candidates = [];
  for (const field of ['downloadUrl', 's3Url', 'videoUrl']) {
    if (!(field in source)) continue;
    const value = source[field];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || value.trim() === '') return refuse(REFUSALS.REFERENCE_INVALID);
    candidates.push(value);
  }
  if (candidates.length === 0) return refuse(REFUSALS.REFERENCE_MISSING);
  if (candidates.some((c) => c !== candidates[0])) return refuse(REFUSALS.REFERENCE_CONFLICT);
  return { ok: true, reference: candidates[0] };
}

/**
 * Is the RAW stored reference free of forms that parsing would conceal?
 *
 * This runs BEFORE `new URL`, and it has to. WHATWG URL parsing of a special
 * scheme such as https does three things to the input first: it strips leading
 * and trailing C0 control characters and spaces from the whole string, it folds
 * literal backslashes into '/', and it resolves literal '.' and '..' segments.
 * A check placed after parsing cannot see any of that, so D8-7F's decoded-key
 * restrictions never ran against those forms -- a literal backslash was
 * authorized as a separator, which is precisely an ambiguous supplied reference
 * being silently normalized into a different one.
 *
 * Encoded separators are refused for a related but distinct reason: AMBIGUITY,
 * not a difference that can be asserted. An encoded slash may legitimately
 * represent a slash in the decoded key, and a double-encoded one may represent
 * literal percent-encoded characters in the decoded key. From the stored
 * reference alone, which of those the producer meant cannot be established, so
 * the object the decision would authorize cannot be shown to be the object the
 * reference names. The refusal rests on that, NOT on a claim that such a form
 * necessarily identifies a different object. None of this is filesystem
 * traversal: S3 keys are literal and S3 resolves nothing.
 *
 * An explicitly supplied authority port is refused here for the same reason:
 * normalization drops the scheme's default port, so a supplied ':443' would
 * otherwise reach the parser as no port at all.
 *
 * Nothing here normalizes, trims or decodes: a reference either passes this
 * screen unaltered or is refused. The existing parser is untouched and no
 * second parser is introduced -- the authority is located by a literal prefix
 * match purely so the path portion can be examined as the caller supplied it.
 */
const RAW_REFERENCE_AMBIGUOUS = [
  /\\/,            // a literal backslash: parsing would fold it to '/'
  /%5c/i,          // an encoded backslash
  /%2f/i,          // an encoded separator: decodes into a DIFFERENT literal key
  /%2e/i,          // an encoded dot segment, whether or not parsing resolves it
  /%25/i,          // an encoded percent: a double-encoded form of any of these
  // eslint-disable-next-line no-control-regex -- matching control characters is the point: they are rejected, never emitted.
  /[\u0000-\u001F\u007F]/,   // raw control characters, which parsing may strip
];

const RAW_PATH_AMBIGUOUS = [
  /(^|\/)\.\.?(\/|$)/,   // a literal '.' or '..' segment: parsing would resolve it
  /\/\//,               // an empty inner segment
];

// The scheme and authority, matched literally so the path can be read as
// supplied. A reference that does not match is left to the existing parser,
// which refuses it as unsupported.
const RAW_AUTHORITY = /^https:\/\/[^/?#]*/i;

function rawReferenceIsUnambiguous(stored) {
  if (stored !== stored.trim()) return false;         // padding parsing would strip
  if (RAW_REFERENCE_AMBIGUOUS.some((p) => p.test(stored))) return false;
  const authority = RAW_AUTHORITY.exec(stored);
  if (!authority) return true;                        // not ours to judge; the parser refuses it

  // An explicitly supplied authority port is refused HERE, not by the parser.
  // assetReference checks `parsed.port`, but WHATWG URL normalization drops the
  // DEFAULT port for the scheme, so `...amazonaws.com:443` parses with
  // parsed.port === '' and that check never fires. The supplied port is then
  // invisible to everything downstream. The approved contract refuses a
  // supplied port, so the raw authority is examined before normalization.
  //
  // The host is taken after the last '@' so that credentials -- themselves
  // refused by the parser -- are not mistaken for a port. A colon in the
  // OBJECT KEY is not in the authority and is unaffected.
  const hostPart = authority[0].slice('https://'.length);
  const host = hostPart.slice(hostPart.lastIndexOf('@') + 1);
  if (host.includes(':')) return false;

  const rawPath = stored.slice(authority[0].length);
  return !RAW_PATH_AMBIGUOUS.some((p) => p.test(rawPath));
}

/**
 * Is the DECODED literal object key one whose eventual retrieval this contract
 * can establish?
 *
 * Four boundaries stay distinct: the raw stored reference, WHATWG URL
 * normalization (which resolves literal dot segments and folds a literal
 * backslash to '/' BEFORE the key is read), the decoded literal key, and the
 * SDK's own transport encoding downstream. A literal S3 key is not a filesystem
 * path -- S3 resolves nothing -- so none of this is traversal. The problem is
 * narrower and real: for these forms the key authorized here and the key
 * eventually retrieved cannot be shown to agree from source alone, because
 * exactly one decode happened here while the signer, the browser and the
 * streaming transport each encode on their own terms.
 *
 * So they are refused PROVISIONALLY, pending runtime verification that is not
 * authorized in this round. The current producer emits none of them, so this
 * costs nothing today. No second decode and no silent normalization is
 * performed: a key is either unambiguous or refused.
 */
const KEY_AMBIGUOUS_PATTERNS = [
  /(^|\/)\.\.?(\/|$)/,   // a '.' or '..' segment surviving as literal text (arrived encoded)
  /\\/,                  // a backslash surviving as literal text (arrived as %5C)
  /%/,                   // a literal '%': indistinguishable from a double-encoded original
  /\/\//,                // an empty inner segment
  // eslint-disable-next-line no-control-regex -- matching control characters is the point: they are rejected, never emitted.
  /[\u0000-\u001F\u007F]/, // control characters
];

const keyIsUnambiguous = (key) => !KEY_AMBIGUOUS_PATTERNS.some((p) => p.test(key));

/**
 * The whole decision, in the one order both routes follow. Each step refuses
 * with its own code, so the caller can map a configuration fault to a different
 * HTTP answer than an unusable reference, without ever learning the reference.
 *
 * @param {Object} job  the existing Bull job: `data.episodeId` and `returnvalue`
 * @param {Object} env  injected configuration, normally process.env
 * @returns {{ok: true, bucket: string, key: string}|{ok: false, code: string}}
 */
/**
 * D8-9A -- classify the creation-time binding requirement carried by a job.
 *
 * Presence is tested with `in`, never by truthiness: a binding version of 0, an
 * empty-string instance or a `false` would all be falsy, and treating those as
 * "no requirement" is exactly the silent downgrade the contract forbids. A
 * requirement is recognized from JOB DATA, written at creation, because a
 * completion record can be withheld and an omission must not be a way to reach
 * the weaker path.
 *
 * Returns { ok: true, requirement: 'absent' } or
 *         { ok: true, requirement: 'v1', instanceId } or
 *         { ok: false, code }.
 */
function classifyBindingRequirement(job) {
  const data = (job && job.data) || {};
  const returned = (job && job.returnvalue) || {};
  const has = (source, field) => field in source && source[field] !== undefined;

  const hasVersion = has(data, 'bindingVersion');
  const hasInstance = has(data, 'exportInstanceId');

  if (!hasVersion && !hasInstance) {
    // Completion-only evidence is NOT an upgrade. A record whose creation never
    // carried a requirement cannot acquire one from its own return value.
    if (has(returned, 'objectKey')) return refuse(REFUSALS.BINDING_INCOMPLETE);
    return { ok: true, requirement: 'absent' };
  }

  // An instance identifier without the version that gives it meaning is a
  // partially upgraded record. It refuses rather than falling back.
  if (!hasVersion) return refuse(REFUSALS.BINDING_INCOMPLETE);

  const version = data.bindingVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return refuse(REFUSALS.BINDING_VERSION_INVALID);
  }
  if (version !== BINDING_VERSION_1) return refuse(REFUSALS.BINDING_VERSION_UNSUPPORTED);

  if (!hasInstance) return refuse(REFUSALS.BINDING_INCOMPLETE);
  const instanceId = data.exportInstanceId;
  if (typeof instanceId !== 'string' || !BINDING_UUID_V4.test(instanceId)) {
    return refuse(REFUSALS.INSTANCE_INVALID);
  }

  // Where the completion record also names an instance, it must agree exactly.
  if (has(returned, 'exportInstanceId') && returned.exportInstanceId !== instanceId) {
    return refuse(REFUSALS.REFERENCE_CONFLICT);
  }

  return { ok: true, requirement: 'v1', instanceId };
}

function authorizeExportObject(job, env) {
  // 1 -- the approved export bucket, before anything is read off the job.
  const configured = selectExportBucket(env);
  if (!configured.ok) return configured;

  // 2 -- one unambiguous stored reference.
  const selected = selectStoredReference(job && job.returnvalue);
  if (!selected.ok) return selected;

  // 3 -- the raw reference is screened BEFORE parsing, which would otherwise
  // conceal the ambiguous forms by normalizing them away.
  if (!rawReferenceIsUnambiguous(selected.reference)) return refuse(REFUSALS.REFERENCE_AMBIGUOUS);

  // 4 -- a supported reference, read by the existing strict parser. A
  // malformed encoding makes keyFromStoredUrl return null, which lands here.
  const parsedBucket = bucketFromStoredUrl(selected.reference);
  const key = parsedBucket === null ? null : keyFromStoredUrl(selected.reference);
  if (parsedBucket === null || !isNonEmptyString(key)) return refuse(REFUSALS.REFERENCE_UNSUPPORTED);

  // 5 -- the parsed bucket is the configured one. Bucket-name syntax
  // recognition in step 3 was NOT authorization; this is. Exact comparison, no
  // case folding: S3 bucket names are lowercase by rule, and folding here would
  // accept a reference the configuration does not name.
  if (parsedBucket !== configured.bucket) return refuse(REFUSALS.BUCKET_UNAPPROVED);

  // 6 -- a valid episode identifier on the job. This is an authorization
  // decision, so it refuses explicitly; it does not read a presentation-safe
  // null as permission.
  const data = (job && job.data) || {};
  const episodeId = data.episodeId;
  if (typeof episodeId !== 'string' || !EPISODE_UUID.test(episodeId)) {
    return refuse(REFUSALS.EPISODE_UNESTABLISHED);
  }

  // 7 -- agreement with the return value where it is present. Absent is the
  // historical-record case and proceeds on the job data alone. A supplied value
  // must be byte-identical: a CASE-ONLY difference refuses, because PostgreSQL
  // would call the two spellings one identifier while S3 keys are byte-exact,
  // so the two name DIFFERENT namespaces and nothing says which the producer
  // wrote.
  const returned = (job && job.returnvalue) || {};
  if ('episodeId' in returned && returned.episodeId !== undefined) {
    if (returned.episodeId !== episodeId) return refuse(REFUSALS.EPISODE_DISAGREEMENT);
  }

  // 8 -- the creation-time binding requirement decides which namespace rule
  // applies. A recognized requirement that then fails NEVER falls through to the
  // episode-only rule below: the classifier and this branch both return.
  const binding = classifyBindingRequirement(job);
  if (!binding.ok) return binding;

  if (binding.requirement === 'v1') {
    // 8a -- the export instance's own namespace, as exact segment boundaries. A
    // misleading prefix (`<instance>-old/`) cannot satisfy it, because the
    // trailing slash is part of the comparison.
    const instancePrefix = `exports/${episodeId}/${binding.instanceId}/`;
    if (!key.startsWith(instancePrefix)) return refuse(REFUSALS.NAMESPACE_MISMATCH);

    // 8b -- exactly one object directly inside it, no further nesting.
    const object = key.slice(instancePrefix.length);
    if (object === '' || object.includes('/')) return refuse(REFUSALS.OBJECT_SHAPE_INVALID);
    if (!object.endsWith(BINDING_OBJECT_SUFFIX)) return refuse(REFUSALS.OBJECT_SHAPE_INVALID);

    // 8c -- the upload identifier, held to the same canonical contract. An
    // invalid identifier is refused, never normalized into an accepted one.
    const uploadId = object.slice(0, object.length - BINDING_OBJECT_SUFFIX.length);
    if (!BINDING_UUID_V4.test(uploadId)) return refuse(REFUSALS.UPLOAD_INVALID);

    // 8d -- the producer's own record of the key it actually wrote. Compared
    // against the key already decoded in step 4; it is NOT decoded a second
    // time, which would accept a doubly encoded spelling. Agreement is a
    // consistency check between two fields written by the SAME producer, so it
    // is not independent provenance and is not claimed as any.
    if (!('objectKey' in returned) || returned.objectKey === undefined) {
      return refuse(REFUSALS.COMPLETION_KEY_MISSING);
    }
    if (returned.objectKey !== key) return refuse(REFUSALS.COMPLETION_KEY_MISMATCH);

    // 8e -- the stored reference the worker returns for a version 1 object is
    // `videoUrl`. Step 2 already required every supplied reference to agree;
    // this requires that this one is among them.
    if (!('videoUrl' in returned) || returned.videoUrl === undefined || returned.videoUrl === '') {
      return refuse(REFUSALS.COMPLETION_URL_MISSING);
    }
  } else {
    // 8f -- transitional compatibility. A record that carried no requirement at
    // creation stays on the previously accepted episode-only rule: an exact
    // segment boundary with a non-empty object after it. The general `exports/`
    // prefix is never the fallback, and the identifier is used exactly as
    // stored. This is COMPATIBILITY, not proof that the record is historical:
    // it assumes the integrity of the stored Bull job data.
    const prefix = `exports/${episodeId}/`;
    if (!key.startsWith(prefix) || key.length === prefix.length) return refuse(REFUSALS.NAMESPACE_MISMATCH);
  }

  // 9 -- the object key is unambiguous. No extension and no timestamp format
  // is required: that would be a producer-format restriction, not an
  // authorization boundary, and would refuse historical objects of other
  // shapes. Ordinary nested segments stay supported.
  if (!keyIsUnambiguous(key)) return refuse(REFUSALS.KEY_AMBIGUOUS);

  return { ok: true, bucket: configured.bucket, key };
}

module.exports = {
  REFUSALS,
  EPISODE_UUID,
  BINDING_UUID_V4,
  BINDING_VERSION_1,
  BINDING_OBJECT_SUFFIX,
  selectExportBucket,
  selectStoredReference,
  classifyBindingRequirement,
  authorizeExportObject,
};
