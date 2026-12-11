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

const ASSET_BUCKET = process.env.AWS_S3_BUCKET || process.env.S3_PRIMARY_BUCKET || process.env.S3_ASSET_BUCKET || null;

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

module.exports = {
  ASSET_BUCKET, NO_BUCKET_MESSAGE, requireAssetBucket,
  LEGACY_ASSET_BUCKETS, APPROVED_BUCKETS, isApprovedBucket, UNAPPROVED_BUCKET_MESSAGE,
};
