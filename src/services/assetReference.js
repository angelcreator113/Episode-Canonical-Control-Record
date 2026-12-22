/**
 * assetReference
 *
 * The one place that says what a stored asset reference NAMES. Nothing here
 * reads configuration, constructs a client, touches the filesystem, a database
 * or a queue, signs anything, or reaches the network: every input arrives as an
 * argument, so the same rules can be read by the service that signs and by a
 * diagnostic that only classifies, without either loading the other.
 *
 * Moved here unchanged from AssetService (the refusal taxonomy, the variant
 * columns, variantReference, originalReference, resolveVariantReference) and
 * from rawClipMedia (the host pattern and the two parsers). The one mechanical
 * change is that the bucket this service signs against, which was the captured
 * module constant BUCKET_NAME, is now an explicit argument. AssetService passes
 * its own BUCKET_NAME; nothing here selects a bucket, so this module adds no
 * resolver and consolidates no policy.
 *
 * rawClipMedia re-exports the two parsers under their existing names, so its
 * callers are unchanged, and it keeps bucketForStoredUrl -- which asks the
 * approved-bucket question -- because that one does read configuration.
 */

/**
 * The bucket named inside a stored asset URL, or null when the string is not
 * one this reader recognises.
 *
 * It recognises exactly what publicUrl writes, and nothing else: an https
 * URL whose host is `<bucket>.s3.amazonaws.com` or
 * `<bucket>.s3.<region>.amazonaws.com`, with no port, no userinfo, and no
 * query or fragment. Path-style URLs (`s3.<region>.amazonaws.com/<bucket>/`),
 * CloudFront hosts and anything else are not recognised -- not because they
 * could not be parsed, but because a stored value this reader does not
 * already write is a value nobody has checked.
 *
 * A stored URL carrying a query string is refused rather than read: the
 * footage contract stores unsigned URLs, so a signature in a row would mean
 * a credential had been persisted, and reading it as data would hide that.
 *
 * This answers what the host says. It does not say the bucket may be signed
 * for; bucketForStoredUrl does.
 */
const S3_VIRTUAL_HOST = /^([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\.s3(?:\.([a-z0-9-]{1,32}))?\.amazonaws\.com$/;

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

/**
 * The object key a stored asset URL names, or null when the string is not one
 * this reader recognises.
 *
 * publicUrl writes the key into the path verbatim, so the path IS the key. The
 * URL parser percent-encodes some characters as it parses, so the path is
 * decoded back before it is returned; a malformed escape is refused rather
 * than guessed at. Only a URL bucketFromStoredUrl already recognises is read,
 * so the host has been checked before the path is.
 *
 * This answers what the URL says. It does not say the key is the row's own:
 * the caller compares it with the key it holds (rawClipsService.playable).
 */
function keyFromStoredUrl(stored) {
  if (bucketFromStoredUrl(stored) === null) return null;
  let parsed;
  try { parsed = new URL(stored); } catch { return null; }
  try { return decodeURIComponent(parsed.pathname.replace(/^\//, '')); } catch { return null; }
}

/** Stable refusal codes. The names match rawClipsService's MEDIA_REFUSALS
 *  vocabulary where they mean the same thing, so one reference problem has
 *  one name across the app. */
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
  // The asset is there; this variant of it cannot be addressed. That is a
  // missing sub-resource, not a server fault, and answering 404 keeps the
  // response from saying which of the three reference faults it was. The code
  // says that, to an administrator, and the log says it to the box.
  [DOWNLOAD_REFUSALS.REFERENCE_MISSING]: 404,
  [DOWNLOAD_REFUSALS.NOT_RECOGNISED]: 404,
  [DOWNLOAD_REFUSALS.MISMATCH]: 404,
});

/**
 * A refusal the route can answer verbatim: a status, a stable code and a
 * sentence that holds nothing private. Tagged rather than classed, the way
 * rawClipMedia.unapprovedBucket already tags its own.
 */
function downloadRefusal(code) {
  const err = new Error(REFUSAL_MESSAGES[code]);
  err.downloadRefusal = true;
  err.code = code;
  err.status = REFUSAL_STATUS[code];
  err.publicMessage = REFUSAL_MESSAGES[code];
  return err;
}

/** Which columns hold one variant's stored key and stored URL. */
const VARIANT_COLUMNS = Object.freeze({
  raw: Object.freeze({ key: 's3_key_raw', url: 's3_url_raw' }),
  processed: Object.freeze({ key: 's3_key_processed', url: 's3_url_processed' }),
});

/**
 * What one variant's stored reference names: { bucket, key }, or a refusal.
 *
 * This is the ONE reference parser in this service. Both variants go through
 * it, and the original's identity below is established with it too, so there
 * is no second copy of these rules anywhere.
 *
 * The rules, in order:
 *
 *  1. With both a key and a URL, they must agree exactly: the URL must be one
 *     the app itself writes, its decoded key must equal the stored key, and
 *     its host must name the very bucket this service signs against. Any
 *     disagreement is a refusal, not a choice between them.
 *  2. With only a URL, the key is reconstructed only when that URL validates
 *     unambiguously by the same rules. The former `split('.com/')[1]` is gone:
 *     it read the segment between the first and second `.com/`, so a path
 *     containing `.com/` yielded a silently truncated key, and it never
 *     checked that the host named this bucket at all.
 *  3. With neither, there is nothing to name.
 *
 * The parsing is the two pure functions above, the same ones rawClipMedia
 * re-exports, so there is no second copy of them anywhere.
 *
 * The bucket answered is always the one the caller passed: a URL naming a
 * different bucket is refused, never followed, so this function selects no
 * bucket and consolidates no signer.
 */
function variantReference(asset, variant, bucket) {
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
    if (bucketFromStoredUrl(storedUrl) !== bucket) {
      throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
    }
  }

  // Rule 1.
  if (hasKey && hasUrl && fromUrl !== storedKey) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }

  return { bucket, key: hasKey ? storedKey : fromUrl };
}

/** No original is recorded at all, so no original identity exists to separate
 *  a derivative from. A processed download is refused. */
const NO_ORIGINAL = Symbol('no original');
/** An original IS recorded, but what it names cannot be established. */
const ORIGINAL_UNESTABLISHED = Symbol('original unestablished');

/**
 * What the ORIGINAL source names, for the sole purpose of telling a derivative
 * apart from it. Nothing here is signed, and nothing here is returned to a
 * caller: it is read so that a processed download can be refused when it would
 * deliver the original.
 *
 * Three answers:
 *
 *  - NO_ORIGINAL: neither s3_key_raw nor s3_url_raw holds anything, so the row
 *    records no original at all. Separation is not established by absence:
 *    there is no distinct original identity to tell the derivative apart from,
 *    so a processed download is refused (Evoni, 2026-12-18 — establishing
 *    distinct original and processed identities is mandatory).
 *  - ORIGINAL_UNESTABLISHED: an original IS recorded, but its key and URL
 *    disagree, its URL is not one this reader recognises, or its URL names
 *    another bucket. What the original is cannot be said, so whether the
 *    derivative is the same object cannot be said either, and the processed
 *    download is refused rather than guessed at.
 *  - { bucket, key }: the original, established through the same parser the
 *    requested variant went through.
 */
function originalReference(asset, bucket) {
  const hasKey = typeof asset.s3_key_raw === 'string' && asset.s3_key_raw !== '';
  const hasUrl = typeof asset.s3_url_raw === 'string' && asset.s3_url_raw !== '';
  if (!hasKey && !hasUrl) return NO_ORIGINAL;
  try {
    return variantReference(asset, 'raw', bucket);
  } catch (error) {
    if (error && error.downloadRefusal) return ORIGINAL_UNESTABLISHED;
    throw error;
  }
}

/**
 * The object key to sign for one variant, or a refusal.
 *
 * A processed request additionally has to clear the source-separation rule: a
 * reader of a published derivative must never be handed the original. The
 * requested reference and the original are each resolved through
 * variantReference, and the processed download is refused when
 *
 *  - they name the same bucket and the same key, however each was recorded —
 *    two keys, two URLs, or one of each, so a historical row that carries only
 *    a raw URL is compared on what that URL names and not skipped;
 *  - the original is recorded but cannot be established, so separation cannot
 *    be shown; or
 *  - no original is recorded at all, so there is no distinct original identity
 *    to separate the derivative from.
 *
 * In other words a processed download is served only when BOTH identities are
 * established and they differ. Absence, ambiguity and sameness are all
 * refusals, with the one code REFERENCE_MISMATCH.
 */
function resolveVariantReference(asset, variant, bucket) {
  const wanted = variantReference(asset, variant, bucket);
  if (variant !== 'processed') return wanted.key;

  const original = originalReference(asset, bucket);
  // No original identity at all, or one that cannot be established: either way
  // the derivative cannot be shown to be a distinct object, so it is refused.
  if (original === NO_ORIGINAL || original === ORIGINAL_UNESTABLISHED) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  // Both identities are established. They must differ.
  if (original.bucket === wanted.bucket && original.key === wanted.key) {
    throw downloadRefusal(DOWNLOAD_REFUSALS.MISMATCH);
  }
  return wanted.key;
}

module.exports = {
  S3_VIRTUAL_HOST,
  bucketFromStoredUrl,
  keyFromStoredUrl,
  DOWNLOAD_REFUSALS,
  REFUSAL_MESSAGES,
  REFUSAL_STATUS,
  downloadRefusal,
  VARIANT_COLUMNS,
  NO_ORIGINAL,
  ORIGINAL_UNESTABLISHED,
  variantReference,
  originalReference,
  resolveVariantReference,
};
