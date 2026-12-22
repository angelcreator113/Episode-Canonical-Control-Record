/**
 * referenceClassification — Diagnostic B, offline catalog classification.
 *
 * Answers one question about one stored catalog reference: under an explicitly
 * supplied storage-policy context, would the application's existing validation
 * contract accept this reference, or refuse it, and with which refusal?
 *
 * It answers that question by ASKING the contract, never by restating it.
 * src/services/assetReference.js is the authoritative implementation; this
 * module parses no URL, compares no bucket, establishes no original, applies
 * no raw/processed separation rule and orders no refusal. Every one of those
 * decisions arrives here as the validator's own return or the validator's own
 * thrown refusal. There is no second parser, no second validator, no second
 * policy resolver and no second identity registry anywhere below.
 *
 * Scope: the asset catalog's four reference columns (s3_key_raw, s3_url_raw,
 * s3_key_processed, s3_url_processed), both variants. Episode footage is NOT
 * classified here: its contract differs materially (per-field refusal rather
 * than a refused download, an approved-bucket list rather than one bucket, and
 * a URL with no key beside it is refused there where the catalog reconstructs
 * the key), and its resolution is not available as a pure exported contract.
 * Applying these rules to a footage row would misreport it.
 *
 * What this module never does: select a bucket, read process.env, import a
 * runtime service, open a socket, sign anything, touch the filesystem, reach a
 * database or a queue, or run a provider. Its only dependency is the pure
 * validator, which itself requires nothing at all.
 *
 * What an `accepted` outcome means, exactly: the supplied reference satisfied
 * the existing validator under the policy context the caller supplied. It does
 * NOT establish that an object exists, that it can be read, that it belongs to
 * this record, that it holds valid media, that signing would succeed, that a
 * download would succeed, or that production is compatible.
 */

const {
  DOWNLOAD_REFUSALS,
  resolveVariantReference,
} = require('../../src/services/assetReference');

/**
 * The variants this diagnostic may ask about, as a frozen LIST.
 *
 * Membership is tested against this list, never with `in` and never by
 * indexing an object: `'constructor' in VARIANT_COLUMNS` is true, because
 * Object.prototype supplies it, and indexing by a name like `valueOf` or
 * `__proto__` reaches an inherited member rather than a column pair. A list
 * holds only what was put in it, so an inherited property name can never be
 * mistaken for a supported variant.
 */
const VARIANTS = Object.freeze(['raw', 'processed']);

/** The diagnostic outcome vocabulary. These are DIAGNOSTIC distinctions, not
 *  production refusal codes, and nothing here is reachable from the API. */
const OUTCOMES = Object.freeze({
  ACCEPTED: 'accepted',
  REFUSED: 'refused',
  POLICY_UNKNOWN: 'policy-unknown',
  POLICY_UNSUPPORTED: 'policy-unsupported',
  INPUT_UNUSABLE: 'input-unusable',
  CLASSIFIER_ERROR: 'classifier-error',
});

const OUTCOME_LIST = Object.freeze(Object.values(OUTCOMES));

/**
 * How the caller says what it knows about the policy identity. A recognition
 * result is an INPUT to classification: it is something the caller was told,
 * not something this module verified. Diagnostic A owns recognition; this
 * module holds no copy of its source identities and computes no digest.
 */
const POLICY_RECOGNITION = Object.freeze({
  SUPPORTED: 'supported',
  UNKNOWN: 'unknown',
  UNSUPPORTED: 'unsupported',
});

/**
 * The ONLY refusal codes this diagnostic may put in its output.
 *
 * These are the three reference-specific refusals reachable through
 * resolveVariantReference, taken from the validator's own exported constants
 * rather than written out again here, so a rename there cannot leave a stale
 * literal behind. The three authorization-and-lookup refusals that live in
 * AssetService (NOT_AUTHORIZED, UNKNOWN_VARIANT, ASSET_NOT_FOUND) are raised
 * before the validator is reached and are not reference verdicts, so they are
 * deliberately absent: a diagnostic that emitted one would be reporting a
 * decision it never observed.
 *
 * `downloadRefusal === true` is necessary but NOT sufficient to emit a code. A
 * tagged error whose code is not on this list, and an untagged error whose
 * code happens to look like one, are both classifier-error.
 */
const EMITTABLE_CODES = Object.freeze([
  DOWNLOAD_REFUSALS.REFERENCE_MISSING,
  DOWNLOAD_REFUSALS.NOT_RECOGNISED,
  DOWNLOAD_REFUSALS.MISMATCH,
]);

/**
 * One classification result: fixed fields and fixed values only.
 *
 * `variant` is one of VARIANTS or null — never a string the caller supplied,
 * because echoing an unsupported variant would put caller-controlled text in
 * the output. `code` appears only on a refusal, and only from EMITTABLE_CODES.
 * Nothing is spread in from a record, a policy context or a thrown error.
 */
function result(variant, outcome, code) {
  const out = {
    variant: VARIANTS.includes(variant) ? variant : null,
    outcome,
  };
  if (outcome === OUTCOMES.REFUSED && EMITTABLE_CODES.includes(code)) out.code = code;
  return out;
}

/** A usable record container: a plain object carrying columns. An array is an
 *  object but holds no columns, so it would read as REFERENCE_MISSING and
 *  report a malformed call as a reference fault; it is refused here instead. */
function isUsableRecord(record) {
  return typeof record === 'object' && record !== null && !Array.isArray(record);
}

/**
 * ABSENT marks a property that this module will not read a value from: one the
 * object does not own, one that is only inherited, or one whose own-property
 * inspection or getter threw. A unique symbol is used so that it can never be
 * confused with a value a caller legitimately supplied — `undefined`, `null`
 * and every string are all distinguishable from it.
 */
const ABSENT = Symbol('absent');

/**
 * Read ONE own property, ONCE, with the read itself inside the boundary.
 *
 * Three hazards are handled together, and all three are the caller's object
 * misbehaving rather than a reference fault:
 *
 *  - an INHERITED property. A prototype-supplied `recognition` or `bucket`
 *    must not establish a supported policy, and a prototype-supplied `raw`,
 *    `processed`, `variant` or `outcome` must not establish a countable
 *    result, so presence is tested with hasOwnProperty rather than by reading.
 *  - a THROWING getter. A getter runs arbitrary code, and its exception must
 *    not escape a diagnostic carrying a message, a stack or an input value.
 *  - a THROWING own-property inspection. hasOwnProperty itself runs a proxy
 *    trap, so the inspection is inside the try as well, not around it.
 *
 * The value is read exactly once and returned to the caller to hold. Nothing
 * above re-reads the property after inspecting it: a getter or proxy is free to
 * return a different value on a second read, so a validated value and a
 * counted value must be the same value, not the same property name read twice.
 */
function ownValue(source, name) {
  try {
    if (!Object.prototype.hasOwnProperty.call(source, name)) return ABSENT;
    return source[name];
  } catch {
    return ABSENT;
  }
}

/**
 * Whether a bucket snapshot is one this diagnostic can pass on.
 *
 * A non-empty string, and nothing further. The bucket's SYNTAX is deliberately
 * not checked: the application's own selection applies JavaScript truthiness
 * and nothing else — no trim, no lowercase, no name validation — so validating
 * here would make the diagnostic describe a bucket the application would not
 * have chosen. A whitespace-only name therefore passes, exactly as it would in
 * the application. This is the same separation Diagnostic A states for its own
 * policy data.
 */
function usableBucket(bucket) {
  return typeof bucket === 'string' && bucket !== '';
}

/**
 * Read the policy context once into a snapshot, or say why there is no verdict.
 *
 * Returns { bucket } when classification can proceed, or { outcome } when it
 * cannot. The two are kept in separate fields deliberately: returning either a
 * bucket string or an outcome string from one slot would collide the moment a
 * caller supplied a bucket literally named `policy-unknown`.
 *
 * Recognition is read before the bucket, so an explicitly unsupported identity
 * is reported as such WITHOUT requiring a bucket: refusing to report
 * unsupported merely because no bucket came with it would collapse a specific
 * answer into `policy-unknown`.
 */
function policyBucket(policy) {
  if (!isUsableRecord(policy)) return { outcome: OUTCOMES.POLICY_UNKNOWN };

  const recognition = ownValue(policy, 'recognition');
  if (recognition === POLICY_RECOGNITION.UNSUPPORTED) {
    return { outcome: OUTCOMES.POLICY_UNSUPPORTED };
  }
  if (recognition !== POLICY_RECOGNITION.SUPPORTED) {
    return { outcome: OUTCOMES.POLICY_UNKNOWN };
  }

  const bucket = ownValue(policy, 'bucket');
  if (!usableBucket(bucket)) return { outcome: OUTCOMES.POLICY_UNKNOWN };
  return { bucket };
}

/**
 * Classify ONE variant of one record.
 *
 * Diagnostic input precedence, which is this module's own and is SEPARATE from
 * the production validator's refusal precedence (that one is the validator's
 * and is untouched: missing, then unrecognised URL, then bucket disagreement,
 * then key/URL disagreement, then processed separation):
 *
 *   1. input-unusable      the call itself cannot be made: the record is not a
 *                          usable container, or the variant is not exactly one
 *                          of VARIANTS. A malformed call is the caller's fault
 *                          whatever the policy says, and no policy reading can
 *                          make it answerable.
 *   2. policy-unsupported  the caller says the policy identity is unsupported.
 *                          More specific than unknown, so it is reported ahead
 *                          of it even when the bucket is also absent.
 *   3. policy-unknown      the caller says unknown, the policy context is not
 *                          readable, or it carries no usable bucket. The
 *                          required context is absent, so there is no verdict.
 *   4. the validator       accepted, refused, or classifier-error.
 *
 * Unknown is never converted to accepted or to refused, and unsupported stays
 * distinct from unknown at every step.
 */
function classifyReference(record, variant, policy) {
  if (!isUsableRecord(record) || !VARIANTS.includes(variant)) {
    return result(variant, OUTCOMES.INPUT_UNUSABLE);
  }

  // Read once. `context.bucket` below is this snapshot, never a re-read.
  const context = policyBucket(policy);
  if (context.outcome !== undefined) return result(variant, context.outcome);

  try {
    // The authoritative decision, for BOTH variants. resolveVariantReference is
    // used rather than variantReference because only it carries the processed
    // source-separation rule; asking the narrower function would accept a
    // processed reference the application itself refuses.
    //
    // It returns the resolved object key. That key is a reference value and is
    // dropped on this line: it is never bound to a name, never returned and
    // never printed.
    resolveVariantReference(record, variant, context.bucket);
    return result(variant, OUTCOMES.ACCEPTED);
  } catch (error) {
    return fromThrown(variant, error);
  }
}

/**
 * What a thrown value means, without ever letting it speak for itself.
 *
 * The inspection is itself guarded: reading a property can run a getter, and a
 * getter that throws must become classifier-error rather than escape from a
 * diagnostic. Only a value that both carries the validator's own tag and whose
 * code is on the allowlist becomes a refusal; everything else — a plain Error,
 * a TypeError, a tagged error with an unfamiliar code, an untagged error
 * wearing a familiar one, a thrown string, null — is classifier-error, with no
 * message, name, property, stack or input value carried out with it.
 */
function fromThrown(variant, error) {
  let tagged = false;
  let code = null;
  try {
    tagged = typeof error === 'object' && error !== null && error.downloadRefusal === true;
    if (tagged) code = error.code;
  } catch {
    return result(variant, OUTCOMES.CLASSIFIER_ERROR);
  }
  if (tagged && EMITTABLE_CODES.includes(code)) {
    return result(variant, OUTCOMES.REFUSED, code);
  }
  return result(variant, OUTCOMES.CLASSIFIER_ERROR);
}

/**
 * Classify both variants of one record: { raw, processed }.
 *
 * Both are always present, so a record contributes exactly one outcome to each
 * variant's denominator. One record can hold one acceptable and one refused
 * reference, and this keeps the two apart instead of reducing the record to a
 * single verdict it does not have.
 */
function classifyRecord(record, policy) {
  return {
    raw: classifyReference(record, 'raw', policy),
    processed: classifyReference(record, 'processed', policy),
  };
}

function emptyTally() {
  const tally = { total: 0 };
  for (const outcome of OUTCOME_LIST) tally[outcome] = 0;
  return tally;
}

function emptyCodes() {
  const codes = {};
  for (const code of EMITTABLE_CODES) codes[code] = 0;
  return codes;
}

/**
 * Validate ONE entry as a complete classification pair, reading every untrusted
 * property exactly once.
 *
 * Returns the two validated classifications, or null when the entry is not
 * countable. Returning the values — rather than a boolean — is what makes the
 * single-read rule enforceable: the caller counts these snapshots and never
 * goes back to the entry, so a getter or proxy that answers differently on a
 * second read cannot have one value validated and a different one counted.
 *
 * An entry is countable only when, for BOTH variants:
 *
 *  - the entry OWNS a property named for that variant, holding a usable object;
 *  - that object OWNS a `variant` whose value is exactly the position it sits
 *    at. A result filed under `raw` but labelled `processed` is not evidence
 *    about either variant: counting it by position would record a figure the
 *    classifier never produced, and trusting the label over the position would
 *    scramble the two denominators. Neither half is counted;
 *  - that object OWNS an `outcome` on the allowlist;
 *  - and its `code` reconciles with that outcome: a `refused` classification
 *    must own one of the three EMITTABLE_CODES, and any other outcome must
 *    carry no `code` at all. A refusal cannot be counted without the code that
 *    explains it, and an unexpected `code` is not quietly dropped while the
 *    pair is counted as sound.
 *
 * Every one of those reads goes through ownValue, so an inherited property, a
 * throwing getter and a throwing own-property inspection all make the entry
 * uncountable rather than escaping or being believed.
 */
function validPair(entry) {
  if (!isUsableRecord(entry)) return null;

  const pair = [];
  for (const variant of VARIANTS) {
    const classification = ownValue(entry, variant);
    if (!isUsableRecord(classification)) return null;

    if (ownValue(classification, 'variant') !== variant) return null;

    const outcome = ownValue(classification, 'outcome');
    if (!OUTCOME_LIST.includes(outcome)) return null;

    const code = ownValue(classification, 'code');
    if (outcome === OUTCOMES.REFUSED) {
      if (!EMITTABLE_CODES.includes(code)) return null;
    } else if (code !== ABSENT) {
      return null;
    }

    pair.push({ variant, outcome, code });
  }
  return pair;
}

/**
 * Counts, and nothing else.
 *
 * Denominators, stated so they cannot be read as each other:
 *
 *  - `records` is the RECORD-level denominator: entries actually counted.
 *  - `variants.raw.total` and `variants.processed.total` are VARIANT-level,
 *    and each equals `records`, because every counted record contributes one
 *    outcome to each. The two are never added together into one figure, which
 *    would double-count every record.
 *  - within a variant, the six outcome counts sum to that variant's total, so
 *    policy-unknown, policy-unsupported, input-unusable and classifier-error
 *    cannot quietly leave the denominator.
 *  - `refusalCodes` breaks each variant's `refused` count down by code, and
 *    sums to it.
 *  - `skipped` counts entries this summary could not read or could not trust:
 *    an unreadable container, a missing or hostile property, a mislabelled
 *    half, a refusal with no allowlisted code, an unexpected code on a
 *    non-refusal, or an array position that is simply absent. They are
 *    reported rather than dropped and are NOT given an invented outcome: a
 *    record that was not evaluated is not classified, and no half of a rejected
 *    pair is counted on its own.
 *
 * Note the distinction this preserves. An invalid SOURCE RECORD put through
 * classifyRecord yields two genuine `input-unusable` classifications and counts
 * as one evaluated record. A malformed CLASSIFICATION OBJECT handed straight to
 * this function was never evaluated at all, and counts only in `skipped`. The
 * two must never merge: one is a measurement, the other is the absence of one.
 *
 * The whole pair is validated BEFORE any counter moves, so a pair rejected on
 * its second variant leaves no partial increment from its first behind.
 *
 * This is an offline summary over whatever it was handed. It says nothing
 * about how many records exist, and it cannot establish that any production
 * assessment is complete: completeness belongs to a separately authorized
 * assessment layer, which this module deliberately does not implement.
 */
function summarize(results) {
  const summary = {
    records: 0,
    skipped: 0,
    variants: { raw: emptyTally(), processed: emptyTally() },
    refusalCodes: { raw: emptyCodes(), processed: emptyCodes() },
  };
  if (!Array.isArray(results)) return summary;

  // Indexed access, position by position, each read guarded on its own: a
  // sparse hole reads as undefined and is skipped, and an element accessor
  // that throws skips that position WITHOUT abandoning the positions after it.
  let length = 0;
  try {
    length = results.length;
  } catch {
    return summary;
  }

  for (let index = 0; index < length; index += 1) {
    let pair = null;
    try {
      pair = validPair(results[index]);
    } catch {
      pair = null;
    }
    if (pair === null) {
      summary.skipped += 1;
      continue;
    }
    summary.records += 1;
    for (const { variant, outcome, code } of pair) {
      summary.variants[variant].total += 1;
      summary.variants[variant][outcome] += 1;
      if (outcome === OUTCOMES.REFUSED) summary.refusalCodes[variant][code] += 1;
    }
  }
  return summary;
}

module.exports = {
  VARIANTS,
  OUTCOMES,
  POLICY_RECOGNITION,
  EMITTABLE_CODES,
  classifyReference,
  classifyRecord,
  summarize,
};
