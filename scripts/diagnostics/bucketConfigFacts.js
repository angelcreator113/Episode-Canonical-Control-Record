// scripts/diagnostics/bucketConfigFacts.js — turns a process's environ read
// into the bucket classification contract, and nothing else.
//
// It adds no parser and no report: it composes two things that already exist,
//   readiness.parseEnviron            NUL-separated KEY=VALUE -> plain object
//   bucketClassification.classify...  that object -> categories and names
// and refuses anything the pair cannot establish. Requiring readiness.js is
// side-effect free: its CLI is behind `if (require.main === module)`, so no
// stdin is read, no report is rendered and the health check's Redis probe --
// which lives in on-box.sh, not here -- is never reached.

'use strict';

const { parseEnviron } = require('./readiness');
const { classifyBucketConfiguration, validateFacts, ALL_VARIABLES } = require('./bucketClassification');

// What the CALLER says about its own read. Truncation cannot be established
// from the bytes alone -- an environ block whose last entry has no trailing NUL
// may be truncated or may simply be how it was written -- so the reader, which
// knows whether its read errored or came up short, must say. Anything that is
// not a confirmed complete read is indeterminate, never "unset".
const READ_OK = 'ok';
const READ_STATUSES = Object.freeze(['ok', 'unreadable', 'incomplete']);

/** Every field unknown: no usable evidence. Valid under validateFacts. */
function indeterminate() {
  return classifyBucketConfiguration(null);
}

/**
 * Relevant variables defined more than once in the block.
 *
 * This counts keys; it does not parse values and does not re-implement
 * parseEnviron. It exists because the duplicate itself is the finding: libc
 * getenv answers with the FIRST definition while parseEnviron keeps the LAST,
 * so where a relevant variable appears twice the evidence cannot establish
 * which value the process actually resolved, and the result fails closed.
 */
function hasAmbiguousDuplicate(buffer) {
  if (buffer === null || buffer === undefined) return false;
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
  const seen = new Map();
  for (const entry of text.split('\0')) {
    if (!entry) continue;
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const key = entry.slice(0, eq);
    if (!ALL_VARIABLES.includes(key)) continue;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  for (const count of seen.values()) if (count > 1) return true;
  return false;
}

/**
 * One process's read -> the contract.
 *
 * `read` is { status, buffer }. status must be exactly 'ok' for a buffer to be
 * trusted; 'unreadable' and 'incomplete' are honoured as the reader's own
 * report and yield indeterminate, as does any unknown status, a missing read,
 * a buffer parseEnviron rejects, a relevant duplicate definition, or facts that
 * fail the contract. A malformed or partial read is therefore never presented
 * as a configuration that is conclusively unset.
 */
function bucketFactsFromRead(read) {
  if (!read || typeof read !== 'object' || Array.isArray(read)) return indeterminate();
  if (read.status !== READ_OK) return indeterminate();
  const env = parseEnviron(read.buffer);
  if (env === null || typeof env !== 'object') return indeterminate();
  if (hasAmbiguousDuplicate(read.buffer)) return indeterminate();
  const facts = classifyBucketConfiguration(env);
  return validateFacts(facts) ? facts : indeterminate();
}

/**
 * Several synthetic process records -> one object keyed by process name. Each
 * record is { name, read }. A record without a usable name is skipped; a record
 * whose read cannot be trusted still appears, as indeterminate, because a
 * process we could not read is a different claim from a process that is absent.
 */
function bucketFactsForProcesses(records) {
  const out = {};
  if (!Array.isArray(records)) return Object.freeze(out);
  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    const name = typeof record.name === 'string' && record.name !== '' ? record.name : null;
    if (name === null) continue;
    out[name] = bucketFactsFromRead(record.read);
  }
  return Object.freeze(out);
}

module.exports = {
  READ_OK, READ_STATUSES,
  indeterminate, hasAmbiguousDuplicate, bucketFactsFromRead, bucketFactsForProcesses,
};
