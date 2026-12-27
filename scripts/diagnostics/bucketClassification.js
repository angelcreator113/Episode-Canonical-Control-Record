// scripts/diagnostics/bucketClassification.js — classifies which storage bucket
// a process selected, as a CATEGORY, and which variable decided it, as a NAME.
//
// Why this exists: the diagnostics must be able to say whether a running
// process points at the dedicated raw footage bucket without ever printing a
// bucket name, a variable value or anything else from a process's environment
// (F-Deploy-1_Incident_pm2jlist_SecretExposure_2026-06-30.md, and the same
// never-print rule readiness.js STORAGE_POLICY states for its own names).
//
// This module is pure. It requires nothing, opens no socket, reads no file and
// contacts no service. It is given a plain object and returns a plain object.

'use strict';

// The shared asset-bucket precedence, exactly as src/services/assetBucket.js
// resolves it (ASSET_BUCKET_CANDIDATES) and as readiness.js already models it.
const ASSET_BUCKET_ORDER = Object.freeze(['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']);

// The dedicated footage selection is NOT a fourth fallback in that chain: no
// asset-bucket code path reads it, and s3AIService is its only consumer.
//
// It also has NO FALLBACK OF ITS OWN. s3AIService reads the variable raw --
//   this.buckets = { rawFootage: process.env.S3_RAW_FOOTAGE_BUCKET, ... }
// -- with no truthiness test and nothing to fall back to, so an absent or empty
// value does not mean "some other bucket": it means there is no usable storage
// configuration for footage at all, and an upload would be attempted with an
// empty bucket name. `unset` on the footage side therefore reports a BROKEN
// configuration, not a benign default.
const FOOTAGE_VARIABLE = 'S3_RAW_FOOTAGE_BUCKET';
const FOOTAGE_ORDER = Object.freeze([FOOTAGE_VARIABLE]);

const ALL_VARIABLES = Object.freeze([...ASSET_BUCKET_ORDER, FOOTAGE_VARIABLE]);

// Held ONLY so a selection can be compared inside this process. Never printed,
// never hashed into output, never returned in any fact. Same rule as
// readiness.js's STORAGE_POLICY names.
const DEDICATED_FOOTAGE_BUCKET = 'episode-metadata-raw-footage-dev';
const APPROVED_ASSET_BUCKETS = Object.freeze([
  'episode-metadata-storage-dev',
  'episode-metadata-assets-dev',
]);

// An arbitrary non-empty name is NOT an approved asset bucket. Anything that is
// neither the dedicated footage bucket nor a known approved asset bucket is
// reported as unapproved-or-unknown, which is a finding, not a pass.
const SELECTION = /^(raw-footage-bucket|other-approved-asset-bucket|unapproved-or-unknown-bucket|unset|indeterminate)$/;
const DETERMINATE = Object.freeze(['raw-footage-bucket', 'other-approved-asset-bucket', 'unapproved-or-unknown-bucket']);
const PRESENCE = /^(absent|empty|set|unknown)$/;

const FACT_KEYS = Object.freeze(['asset', 'footage', 'presence']);
const SELECTION_KEYS = Object.freeze(['selection', 'winning_variable']);

function isEnvObject(source) {
  return Boolean(source) && typeof source === 'object' && !Array.isArray(source);
}

/**
 * absent / empty / set / unknown.
 *
 * Deliberately aligned with the selector below: a present value this module
 * cannot classify as a bucket name reports `unknown` here AND makes the
 * selection `indeterminate` there, so the two never disagree about certainty.
 */
function classifyPresence(source, name) {
  if (!isEnvObject(source)) return 'unknown';
  if (!Object.prototype.hasOwnProperty.call(source, name)) return 'absent';
  const raw = source[name];
  if (raw === undefined || raw === null) return 'absent';
  if (typeof raw !== 'string') return 'unknown';
  return raw === '' ? 'empty' : 'set';
}

/**
 * The category a concrete name falls into.
 *
 * Lower-cased but NOT trimmed, because assetBucket.isApprovedBucket compares
 * `name.toLowerCase()` and nothing else: a padded name is a different name to
 * the application and is refused by it, so it must be unapproved here too.
 * The name itself never leaves this function.
 */
function categoryOf(value) {
  const name = String(value).toLowerCase();
  if (name === DEDICATED_FOOTAGE_BUCKET) return 'raw-footage-bucket';
  if (APPROVED_ASSET_BUCKETS.includes(name)) return 'other-approved-asset-bucket';
  return 'unapproved-or-unknown-bucket';
}

/**
 * Mirrors assetBucket.selectAssetBucket exactly:
 *
 *   for (const variable of ORDER) { const value = env[variable]; if (value) return value; }
 *
 * so selection turns on plain truthiness. A whitespace-only string is truthy
 * and IS selected by the application, so it is selected here too (and lands in
 * unapproved-or-unknown). A falsy value of any type is skipped, as `if (value)`
 * skips it. A truthy non-string would be selected by the application but is not
 * a name this module can classify, so it fails closed as `indeterminate` while
 * still naming the variable that won.
 */
function selectFrom(source, order) {
  if (!isEnvObject(source)) return Object.freeze({ selection: 'indeterminate', winning_variable: null });
  for (const variable of order) {
    const raw = source[variable];
    if (!raw) continue;
    if (typeof raw !== 'string') return Object.freeze({ selection: 'indeterminate', winning_variable: variable });
    return Object.freeze({ selection: categoryOf(raw), winning_variable: variable });
  }
  return Object.freeze({ selection: 'unset', winning_variable: null });
}

/**
 * The whole contract: two selections as categories, one winning variable name
 * each, and presence for all four variables. No value, ever.
 */
function classifyBucketConfiguration(source) {
  const presence = {};
  for (const variable of ALL_VARIABLES) presence[variable] = classifyPresence(source, variable);
  return Object.freeze({
    asset: selectFrom(source, ASSET_BUCKET_ORDER),
    footage: selectFrom(source, FOOTAGE_ORDER),
    presence: Object.freeze(presence),
  });
}

/**
 * Fails closed. True only when the shape is exactly the contract, every value
 * is in its allowlist, AND the fields agree with each other:
 *
 *   - unset carries no winning variable;
 *   - a determinate selection names a variable whose presence is `set`;
 *   - indeterminate either names no variable (no usable process data, every
 *     presence unknown) or names one whose presence is `unknown` -- it never
 *     claims a classified bucket;
 *   - each side may name only its own variables, so an asset selection can
 *     never report S3_RAW_FOOTAGE_BUCKET and the footage selection can never
 *     report an asset variable;
 *   - a winning asset variable respects precedence: no higher-priority asset
 *     variable may be `set`, because the application would have chosen it.
 *     `unknown` is allowed above the winner, since a truthy non-string stops
 *     the selector and a falsy one is skipped by it.
 */
function validateFacts(facts) {
  if (!isEnvObject(facts)) return false;
  if (Object.keys(facts).sort().join(',') !== [...FACT_KEYS].sort().join(',')) return false;

  const p = facts.presence;
  if (!isEnvObject(p)) return false;
  if (Object.keys(p).sort().join(',') !== [...ALL_VARIABLES].sort().join(',')) return false;
  for (const variable of ALL_VARIABLES) if (!PRESENCE.test(p[variable])) return false;

  const sides = [['asset', ASSET_BUCKET_ORDER], ['footage', FOOTAGE_ORDER]];
  for (const [side, order] of sides) {
    const part = facts[side];
    if (!isEnvObject(part)) return false;
    if (Object.keys(part).sort().join(',') !== [...SELECTION_KEYS].sort().join(',')) return false;
    const { selection, winning_variable: winner } = part;
    if (!SELECTION.test(selection)) return false;
    if (winner !== null && !order.includes(winner)) return false;
    if (selection === 'unset' && winner !== null) return false;
    if (DETERMINATE.includes(selection)) {
      if (winner === null || p[winner] !== 'set') return false;
      for (const above of order.slice(0, order.indexOf(winner))) {
        if (p[above] === 'set') return false;
      }
    }
    if (selection === 'indeterminate') {
      if (winner === null) {
        if (!ALL_VARIABLES.every((v) => p[v] === 'unknown')) return false;
      } else if (p[winner] !== 'unknown') {
        return false;
      }
    }
  }
  return true;
}

module.exports = {
  ASSET_BUCKET_ORDER, FOOTAGE_VARIABLE, FOOTAGE_ORDER, ALL_VARIABLES,
  SELECTION, DETERMINATE, PRESENCE, FACT_KEYS, SELECTION_KEYS,
  classifyPresence, classifyBucketConfiguration, validateFacts,
};
