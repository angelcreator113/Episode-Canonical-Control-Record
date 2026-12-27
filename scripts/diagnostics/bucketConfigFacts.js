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

const { parseEnviron, readProcEnviron } = require('./readiness');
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
  // A parse that yielded NO entries is not a successfully collected environment
  // (Evoni, 2026-12-27, section D). parseEnviron returns {} for an empty block,
  // an all-NUL block, and a block whose entries all lack a usable `NAME=`, and
  // no real process environment is empty -- so {} is evidence of a failed or
  // partial read, not of a server that configured nothing. Classifying it would
  // turn missing evidence into a definitive `not-approved-for-signing`, which is
  // exactly what an unobserved configuration must never become. A process whose
  // environment WAS read and simply holds no bucket variables still classifies
  // normally: that is a real observation, and it has entries.
  if (Object.keys(env).length === 0) return indeterminate();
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


// ---------------------------------------------------------------------------
// Collection, as pure logic. Nothing here reads a real process: the reader and
// the observation are injected, and production would supply them.
// ---------------------------------------------------------------------------

// The only process identities this path recognizes. They come from the
// repository's own declarations -- ecosystem.config.js names the API and worker
// apps, and readiness.js already looks up these three by name -- not from
// anything discovered at run time. The value is the FIXED output label; a
// discovered name is never emitted and never becomes a key.
const PROCESS_IDENTITIES = Object.freeze({
  'episode-api-prod-hotfix': 'api',
  'episode-worker': 'worker',
  'episode-voice-worker': 'voice',
});
const OUTPUT_LABELS = Object.freeze(['api', 'worker', 'voice']);

// How many processes each label is declared to run. ecosystem.config.js declares
// instances: 1 for the API and fork mode for the worker, so a second process
// under one label is unexpected ambiguity rather than an expected instance. A
// label declared with more instances would raise its own count here, which is
// why expectation is a table and not the constant 1.
const EXPECTED_INSTANCES = Object.freeze({ api: 1, worker: 1, voice: 1 });

const IDENTITY_STATES = Object.freeze(['established', 'ambiguous', 'not-established']);

/**
 * Passive identification, from metadata a caller has already gathered: no
 * process is started, no process manager is invoked, and nothing here can bring
 * a daemon into existence.
 *
 * `observation` is { daemon, processes }. `daemon` is { pid, owner } or null;
 * each process is { name, pid, owner }. Every one of these must reconcile:
 * a daemon with an owner, a process whose owner is that same owner, a declared
 * name, and no more processes under a label than it is declared to run. Where
 * any of that fails the label is not established or ambiguous -- never quietly
 * accepted.
 */
function reconcileProcesses(observation) {
  const identity = {};
  for (const label of OUTPUT_LABELS) identity[label] = 'not-established';
  const out = {
    identity,
    daemon_owner_established: false,
    unexpected_process_identity: false,
    unassociated_process: false,
  };

  if (!observation || typeof observation !== 'object') return deepFreeze(out);
  const daemon = observation.daemon;
  const daemonOk = !!daemon && typeof daemon === 'object'
    && Number.isInteger(daemon.pid) && daemon.pid > 0
    && typeof daemon.owner === 'string' && daemon.owner !== '';
  out.daemon_owner_established = daemonOk;
  // Without a daemon whose owner is established, no process can be associated
  // with it, so no label is established however convincing the names look.
  if (!daemonOk) return deepFreeze(out);

  const processes = Array.isArray(observation.processes) ? observation.processes : [];
  const counts = {};
  for (const label of OUTPUT_LABELS) counts[label] = 0;

  for (const proc of processes) {
    if (!proc || typeof proc !== 'object') { out.unexpected_process_identity = true; continue; }
    const label = Object.prototype.hasOwnProperty.call(PROCESS_IDENTITIES, proc.name)
      ? PROCESS_IDENTITIES[proc.name] : null;
    if (label === null) { out.unexpected_process_identity = true; continue; }
    if (!Number.isInteger(proc.pid) || proc.pid <= 0) { out.unexpected_process_identity = true; continue; }
    if (proc.owner !== daemon.owner) { out.unassociated_process = true; continue; }
    counts[label] += 1;
  }

  for (const label of OUTPUT_LABELS) {
    const expected = EXPECTED_INSTANCES[label];
    if (counts[label] === 0) identity[label] = 'not-established';
    else if (counts[label] === expected) identity[label] = 'established';
    else identity[label] = 'ambiguous';
  }
  return deepFreeze(out);
}

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') Object.freeze(v);
  return Object.freeze(o);
}

/**
 * One pid -> the contract, through the existing reader.
 *
 * The reader keeps its own pid validation, start-time comparison, cmdline
 * identity check and disappearance detection; this passes it the duplicate
 * probe so one read answers both questions, and converts its own report of a
 * failure into indeterminate. `reader` is injected for tests; production passes
 * the readiness reader, which is the default.
 */
function bucketFactsFromProcess(pid, io, reader = readProcEnviron) {
  if (typeof reader !== 'function') return indeterminate();
  let read;
  try { read = reader(pid, io, 'node', hasAmbiguousDuplicate); } catch { return indeterminate(); }
  if (!read || typeof read !== 'object') return indeterminate();
  if (read.why !== null && read.why !== undefined) return indeterminate();
  if (read.probe === true) return indeterminate();
  if (!read.env || typeof read.env !== 'object') return indeterminate();
  const facts = classifyBucketConfiguration(read.env);
  return validateFacts(facts) ? facts : indeterminate();
}

/**
 * Identity and facts together, under fixed labels only. A label that is not
 * established, or ambiguous, reports indeterminate facts whatever its pid would
 * have said -- unreconciled identity is not a configuration finding.
 */
function bucketFactsByLabel(observation, pidsByLabel, io, reader = readProcEnviron) {
  const reconciled = reconcileProcesses(observation);
  const facts = {};
  for (const label of OUTPUT_LABELS) {
    const pid = pidsByLabel && typeof pidsByLabel === 'object' ? pidsByLabel[label] : undefined;
    facts[label] = reconciled.identity[label] === 'established'
      ? bucketFactsFromProcess(pid, io, reader)
      : indeterminate();
  }
  return Object.freeze({ reconciled, facts: Object.freeze(facts) });
}

module.exports = {
  READ_OK, READ_STATUSES, PROCESS_IDENTITIES, OUTPUT_LABELS, EXPECTED_INSTANCES, IDENTITY_STATES,
  indeterminate, hasAmbiguousDuplicate, bucketFactsFromRead, bucketFactsForProcesses,
  reconcileProcesses, bucketFactsFromProcess, bucketFactsByLabel,
};
