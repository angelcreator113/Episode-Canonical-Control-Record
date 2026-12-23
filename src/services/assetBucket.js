/**
 * The S3 bucket the episode uploads use: character poses, raw clips, the
 * YouTube Thumbnail Studio's saved thumbnails and the scene library.
 *
 * AWS_S3_BUCKET first, so a server that sets it keeps writing where it did;
 * then S3_PRIMARY_BUCKET, the one .env.example and docs/ENV_VARIABLES.md name
 * and the rest of the app reads; then S3_ASSET_BUCKET. There is no made-up
 * default: these used to fall back to 'primepisodes-assets', a bucket that
 * does not exist, so on a server that sets only S3_PRIMARY_BUCKET every
 * upload failed with "The specified bucket does not exist" (Evoni,
 * 2026-10-20).
 */

/**
 * The one place this policy's precedence is written (Evoni, 2026-12-23).
 *
 * selectAssetBucket is the single authoritative selection operation: it both
 * chooses the bucket and records WHERE the choice came from, in one pass, so
 * the two can never disagree. Provenance is captured here, at initialization,
 * because it cannot be recovered afterwards: an explicitly configured value may
 * be identical to any default, so comparing the result with a string proves
 * nothing about where it came from.
 *
 * The precedence and its semantics are unchanged. `if (value)` is the same
 * truthiness test `||` applied, so an empty string, and any other falsy value,
 * is skipped exactly as before, and a whitespace-only value is truthy and is
 * selected exactly as before. There is still no made-up default: this policy
 * ends in null.
 */
const ASSET_BUCKET_CANDIDATES = Object.freeze(['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']);

function selectAssetBucket(env) {
  for (const variable of ASSET_BUCKET_CANDIDATES) {
    const value = env[variable];
    if (value) return Object.freeze({ value, provenance: 'a configured value' });
  }
  return Object.freeze({ value: null, provenance: 'no selection' });
}

/** Captured once, at module initialization, from the environment as it was then. */
const ASSET_BUCKET_SELECTION = selectAssetBucket(process.env);
const ASSET_BUCKET = ASSET_BUCKET_SELECTION.value;

const NO_BUCKET_MESSAGE = 'No S3 bucket is set on the server (S3_PRIMARY_BUCKET)';

/**
 * Buckets this server used for assets before the current one, comma
 * separated, e.g. "older-bucket,older-still". Empty by default, so a server
 * that sets nothing approves only its configured bucket.
 */
const LEGACY_ASSET_BUCKETS = Object.freeze(
  String(process.env.S3_LEGACY_ASSET_BUCKETS || '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean),
);

/** Every bucket this server may sign for: the configured one, then the older ones. */
const APPROVED_BUCKETS = Object.freeze([
  ...new Set([ASSET_BUCKET, ...LEGACY_ASSET_BUCKETS].filter(Boolean).map((name) => String(name).toLowerCase())),
]);

/**
 * Whether this server may sign for `name`. Bucket names are lower case, so
 * the comparison is too; anything that is not a non-empty string is not a
 * bucket and is refused.
 */
function isApprovedBucket(name) {
  if (typeof name !== 'string' || name === '') return false;
  return APPROVED_BUCKETS.includes(name.toLowerCase());
}

const UNAPPROVED_BUCKET_MESSAGE = 'That bucket is not one this server may sign for';

/** The bucket, or a 503 error that says which setting is missing. */
function requireAssetBucket() {
  if (ASSET_BUCKET) return ASSET_BUCKET;
  const err = new Error(NO_BUCKET_MESSAGE);
  err.status = 503;
  throw err;
}

/**
 * What this server's shared resolver selected, as a CATEGORY and nothing else.
 *
 * One of 'a configured value' or 'no selection'. This policy ends in null, so
 * 'its built-in default' is not reachable here and is never returned. The value
 * itself is deliberately not returned and no accessor returns it: a bucket name
 * is a protected operational value.
 */
function assetBucketSelectionProvenance() {
  return ASSET_BUCKET_SELECTION.provenance;
}

/**
 * Whether legacy bucket support was configured at initialization, as a category.
 * Never the names, and never how many: a count is information about the
 * configuration too.
 */
function legacyBucketSupportCategory() {
  return LEGACY_ASSET_BUCKETS.length > 0 ? 'configured' : 'none configured';
}

module.exports = {
  ASSET_BUCKET, NO_BUCKET_MESSAGE, requireAssetBucket,
  LEGACY_ASSET_BUCKETS, APPROVED_BUCKETS, isApprovedBucket, UNAPPROVED_BUCKET_MESSAGE,
  assetBucketSelectionProvenance, legacyBucketSupportCategory,
};
