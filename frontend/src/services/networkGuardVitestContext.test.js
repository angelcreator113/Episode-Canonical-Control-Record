/**
 * Targeted validation of the network guard's Vitest attribution adapter and of
 * the restored endpoint registry, under the real runner.
 *
 * This file opens no listener, makes no connection, issues no HTTP request,
 * generates no token, imports no production service and boots nothing. It
 * exercises the existing guard (tests/networkGuard/) through its own exported
 * functions only; it creates no second interception layer, registry, ownership
 * framework or evidence collector.
 *
 * It is NOT listed in the test-server entry of endpoints.json, deliberately:
 * positive Vitest listener registration is deferred to the authorized
 * production-client suite. What is validated here is that an unlisted file is
 * REFUSED, through the real callerFile() check, before any port or listener is
 * considered.
 *
 * The guard has no uninstall and patches process-wide, so this file must be
 * run as a dedicated exact-file Vitest invocation.
 */

import { describe, test, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Guard instrumentation first: setup.js installs the hooks and activates the
// endpoint registry. Required at module scope, before anything that depends on
// it. It also sanitizes proxy settings out of this process's environment, which
// is irreversible here and is why the dedicated invocation is mandatory.
require('../../../tests/networkGuard/setup.js');

const core = require('../../../tests/networkGuard/core.js');
const registry = require('../../../tests/networkGuard/registry.js');
const guard = require('../../../tests/networkGuard/vitestContext.js');

// Canonical event semantics, taken from the existing reporting implementation
// rather than reinvented: report.js:119 classifies reportable attempts as
// `!e.canary && e.type === 'attempt'`, :120 classifies finding EVENTS as
// `!e.canary && e.type === 'finding'`, and :118 collects canary events apart.
// AGGREGATED findings (:184-197) are a different measurement — grouped by kind,
// with noncanonical-IP attempts folded in — so finding events are counted here,
// and the aggregate is not claimed. FINDING_KINDS is imported, not restated, so
// the kind vocabulary cannot drift from the guard's own.
const { FINDING_KINDS } = require('../../../tests/networkGuard/report.js');
const reportableAttempts = (events) => events.filter((e) => !e.canary && e.type === 'attempt');
const findingEvents = (events) => events.filter((e) => !e.canary && e.type === 'finding');
const canaryEvents = (events) => events.filter((e) => e.canary);
const otherCategories = (events) => events.filter((e) => e.type !== 'attempt' && e.type !== 'finding');

const SELF = 'frontend/src/services/networkGuardVitestContext.test.js';
const FUTURE_CLIENT = 'frontend/src/services/exportService.transport.test.js';

// Ownership is released deterministically in afterEach, on every path.
let held = null;
const take = () => { held = guard.enter(); return held; };

// Observations recorded across cases, asserted where they belong.
const seenHandles = [];
const retryAttempts = [];
const releaseLog = [];
let retryReleaseBaseline = -1;
let teardownRefusal = null;

afterEach(() => {
  const handle = held;
  held = null;
  if (handle) {
    const released = guard.release(handle);
    if (released) releaseLog.push(released);
  }
});

describe('network guard — Vitest attribution adapter', () => {
  test('enter() is refused before ready(), then the runner module loads', async () => {
    expect(() => guard.enter()).toThrow(/await ready\(\) before enter\(\)/);
    expect((core.getState().context || {}).testPath).toBeFalsy();
    await guard.ready();
  });

  test('the loaded runner reports this very file as the running test', () => {
    // The positive identity assertion: if the dynamically imported
    // @vitest/runner were a different instance from the one driving this run,
    // getCurrentTest() would be undefined and this would throw.
    expect(guard.currentTestPath()).toBe(SELF);
    expect(guard.currentTestName()).toEqual(expect.any(String));
  });

  test('enter() writes the repository-relative identity into the guard context', () => {
    const handle = take();
    expect(handle.testPath).toBe(SELF);
    const context = core.getState().context;
    expect(context.testPath).toBe(SELF);
    expect(context.testName).toEqual(expect.any(String));
    seenHandles.push(handle);
  });

  test('re-entry inside one ownership period returns the same handle', () => {
    const first = take();
    const second = guard.enter();
    expect(second).toBe(first);
    expect(core.getState().context.testPath).toBe(SELF);
  });

  test('a later case acquires a fresh handle, not the earlier one', () => {
    const handle = take();
    expect(handle.testPath).toBe(SELF);
    expect(seenHandles.length).toBeGreaterThan(0);
    for (const earlier of seenHandles) expect(handle).not.toBe(earlier);
    seenHandles.push(handle);
  });

  test('assertLive() confirms the running owner and rejects a foreign handle', () => {
    const handle = take();
    expect(guard.assertLive(handle)).toBe(SELF);
    expect(guard.assertLive()).toBe(SELF);
    expect(() => guard.assertLive({ testPath: SELF })).toThrow(/no longer the current owner/);
  });

  test('a stale or foreign release cannot clear the current owner', () => {
    const handle = take();
    expect(guard.release({ testPath: SELF })).toBeNull();
    expect(core.getState().context.testPath).toBe(SELF);
    expect(guard.assertLive(handle)).toBe(SELF);
  });

  test('release() clears its own attribution and repeating it is a no-op', () => {
    const handle = guard.enter();
    expect(guard.release(handle)).toBe(SELF);
    expect((core.getState().context || {}).testPath).toBeNull();
    expect(guard.release(handle)).toBeNull();
    expect(() => guard.assertLive(handle)).toThrow(/that attribution handle is no longer the current owner/);
    held = null;
  });

  test('a retry attempt does not inherit the previous attempt\'s ownership', () => {
    const handle = take();
    retryAttempts.push(handle);
    // The runner keeps one task across attempts, so a fresh handle here proves
    // the afterEach release ended the previous attempt's ownership period.
    const attempt = retryAttempts.length;
    // Baseline taken inside this case, before its own release, so the evidence
    // is retry-local: every earlier case releases the same path, so a path match
    // alone proves nothing about when the release happened.
    if (attempt === 1) retryReleaseBaseline = releaseLog.length;
    // eslint-disable-next-line no-console
    console.log(`[guard-retry] attempt=${attempt} ownedPath=${handle.testPath} releasesBefore=${releaseLog.length} baseline=${retryReleaseBaseline}`);
    if (attempt === 1) {
      throw new Error('deliberate first-attempt failure, to exercise the real retry path');
    }
    expect(attempt).toBe(2);
    expect(retryAttempts[1]).not.toBe(retryAttempts[0]);
    expect(retryAttempts[1].testPath).toBe(SELF);
    // Exactly one release occurred between attempt one and attempt two, and it
    // is attempt one's own: the count grew by exactly one above the baseline
    // this case recorded, and the entry at the baseline index is this file.
    expect(retryReleaseBaseline).toBeGreaterThanOrEqual(0);
    expect(releaseLog.length).toBe(retryReleaseBaseline + 1);
    expect(releaseLog[retryReleaseBaseline]).toBe(SELF);
    // eslint-disable-next-line no-console
    console.log(`[guard-retry] attempts=${attempt} distinctHandles=${retryAttempts[1] !== retryAttempts[0]} releasesBetweenAttempts=${releaseLog.length - retryReleaseBaseline} baselineIndexPath=${releaseLog[retryReleaseBaseline]} secondCompleted=true`);
  }, { retry: 1 });
});

describe('network guard — restored endpoint registry', () => {
  test('the real endpoints.json loads through the existing validator', () => {
    const entries = registry.loadEndpoints();
    expect(entries).toHaveLength(5);
    expect(entries.map((e) => e.id)).toEqual(['postgres-test', 'redis-test', 'supertest', 'test-server', 'test-socket']);
    for (const entry of entries) {
      expect(typeof entry.reason).toBe('string');
      expect(entry.reason.trim().length).toBeGreaterThan(0);
    }
  });

  test('existing authorized paths and destination restrictions are preserved', () => {
    const entries = registry.loadEndpoints();
    const byId = Object.fromEntries(entries.map((e) => [e.id, e]));
    expect(byId['test-server'].files).toEqual([
      'tests/unit/services/rawClipSource.test.js',
      'tests/unit/guards/networkGuard.test.js',
      'tests/networkGuard/fixtures/stage3a.fixture.test.js',
      'tests/integration/socketRealTransport.integration.test.js',
      'frontend/src/services/exportService.transport.test.js',
      'tests/unit/routes/exportLogSanitization.test.js',
    ]);
    expect(byId['test-socket'].files).toEqual([
      'tests/unit/guards/networkGuard.test.js',
      'tests/networkGuard/fixtures/stage3a.fixture.test.js',
    ]);
    expect(byId['postgres-test'].env).toBe('TEST_DATABASE_URL');
    expect(byId['postgres-test'].defaultPort).toBe(5432);
    expect(byId['redis-test'].defaultHost).toBe('127.0.0.1');
    expect(byId['redis-test'].defaultPort).toBe(6379);
    expect(byId['supertest'].version).toBe('6.3.4');
  });

  test('only the authorized transport path is listed, this adapter test is not, and no permission was broadened', () => {
    const entries = registry.loadEndpoints();
    const listed = entries.flatMap((e) => e.files || []);
    expect(listed).not.toContain(SELF);           // this adapter test is NOT a test-server caller
    expect(listed).toContain(FUTURE_CLIENT);      // added in Step 2, only after the file was created and verified
    expect(listed.filter((f) => f.startsWith('frontend/'))).toEqual([FUTURE_CLIENT]);
    for (const file of listed) {
      expect(file.startsWith('tests/') || file === FUTURE_CLIENT).toBe(true);
      expect(file).not.toContain('*');
      expect(file.endsWith('.js')).toBe(true);
    }
    expect(entries.map((e) => e.kind).sort()).toEqual(
      ['supertest', 'tcp-env-hostport', 'tcp-env-url', 'test-server', 'test-socket'],
    );
  });

  test('trustTestServer() refuses this unlisted file before any port or listener check', () => {
    const handle = take();
    expect(guard.assertLive(handle)).toBe(SELF);
    // Port 0 has no listener in this process. The refusal must still name the
    // registry, which places callerFile() ahead of port and listener handling.
    expect(() => registry.trustTestServer(0)).toThrow(new RegExp(`${SELF.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is not listed for test-server`));
    expect(core.getState().registry.servers.size).toBe(0);
  });
});

describe('network guard — evidence', () => {
  test('evidence() reports installed hooks, mode and registry diagnostics', () => {
    const handle = take();
    const snapshot = guard.evidence();
    // The expected inventory comes from core's own declared HOOK_KEYS, not from
    // whichever keys happen to be present, so a missing hook fails the key-set
    // comparison instead of silently shrinking the expectation. core.js:513 adds
    // the `fetch` key only when a fetch global exists, so API absence and hook
    // absence are distinguishable: a missing key with fetch present fails the
    // comparison, and a present key that is false fails the value check.
    const expectedHooks = core.HOOK_KEYS.slice();
    if (typeof globalThis.fetch === 'function') expectedHooks.push('fetch');
    expect(Object.keys(snapshot.hooks).sort()).toEqual(expectedHooks.sort());
    for (const name of core.HOOK_KEYS) expect(snapshot.hooks[name]).toBe(true);
    if (typeof globalThis.fetch === 'function') expect(snapshot.hooks.fetch).toBe(true);
    expect(snapshot.mode).toBe('report');
    expect(snapshot.attributed).toBe(SELF);
    expect(snapshot.owner).toBe(SELF);
    expect(snapshot.runnerLoaded).toBe(true);
    expect(snapshot.liveTask).toBe(true);
    expect(snapshot.registeredServers).toEqual([]);
    // A caught activation failure also stores a non-null object, { error: … }
    // (setup.js:51-52), so non-nullness proves nothing. Require no error and a
    // genuinely active test-server entry carrying the restored registry's four
    // authorized files (registry.js:137-139).
    expect(snapshot.registry.error).toBeUndefined();
    expect(snapshot.registry['test-server']).toEqual({ active: true, files: 6 });
    expect(snapshot.sinkErrors).toBe(0);
    // Availability is asserted BEFORE any zero count, so unavailable evidence
    // cannot be read as an empty stream. The adapter reports eventsAvailable
    // from Array.isArray(state.events), with no `|| []` fallback.
    expect(snapshot.eventsAvailable).toBe(true);
    expect(Array.isArray(snapshot.events)).toBe(true);
    expect(reportableAttempts(snapshot.events)).toHaveLength(0);
    expect(findingEvents(snapshot.events)).toHaveLength(0);
    expect(canaryEvents(snapshot.events)).toHaveLength(0);
    expect(otherCategories(snapshot.events)).toHaveLength(0);
    expect(snapshot.events).toHaveLength(0);
    expect(snapshot.fileCounts).not.toBeNull();
    // eslint-disable-next-line no-console
    console.log(`[guard-evidence] ${JSON.stringify({
      mode: snapshot.mode, requestedMode: snapshot.requestedMode, attributed: snapshot.attributed,
      hooks: snapshot.hooks, registry: snapshot.registry,
      eventsAvailable: snapshot.eventsAvailable, events: snapshot.events.length,
      reportableAttempts: reportableAttempts(snapshot.events).length,
      findingEvents: findingEvents(snapshot.events).length,
      canaryEvents: canaryEvents(snapshot.events).length,
      otherCategories: otherCategories(snapshot.events).length,
      fileCounts: snapshot.fileCounts, sinkErrors: snapshot.sinkErrors, runDir: snapshot.runDir,
    })}`);
  });

  test('SYNTHETIC: canonical classification over non-empty synthetic input', () => {
    // core.decide(state, transport, target) is exported and takes its state as
    // a parameter, so a synthetic state yields genuine classifications with no
    // network call, no listener, no sink call, no canary execution and no
    // contact with the real guard state. These are SYNTHETIC contract inputs,
    // not observed network activity.
    const syntheticState = {
      mode: 'report',
      allowHosts: new Set(),
      registry: { tcpPorts: new Map(), servers: new Map(), paths: new Map() },
    };
    const permitted = core.decide(syntheticState, 'socket', { local: true });
    const attempt = core.decide(syntheticState, 'socket', { host: 'example.invalid', port: 443 });
    const finding = core.decide(syntheticState, 'socket', { host: '127.0.0.1', port: 45999 });
    expect(permitted).toBeNull();
    expect(attempt).toMatchObject({ type: 'attempt', host: 'example.invalid' });
    expect(finding).toMatchObject({ type: 'finding', kind: 'loopback-unregistered' });
    expect(FINDING_KINDS).toContain(finding.kind);
    const synthetic = [
      { ...attempt, canary: null },
      { ...finding, canary: null },
      { ...attempt, canary: 'synthetic-canary' },
    ];
    expect(reportableAttempts(synthetic)).toHaveLength(1);
    expect(findingEvents(synthetic)).toHaveLength(1);
    expect(canaryEvents(synthetic)).toHaveLength(1);
    expect(otherCategories(synthetic)).toHaveLength(0);
    // eslint-disable-next-line no-console
    console.log(`[guard-synthetic] ${JSON.stringify({
      permitted, attemptType: attempt.type, findingKind: finding.kind,
      reportableAttempts: reportableAttempts(synthetic).length,
      findingEvents: findingEvents(synthetic).length,
      canaryEvents: canaryEvents(synthetic).length,
      otherCategories: otherCategories(synthetic).length,
    })}`);
    // The real stream is still empty: nothing synthetic reached guard state.
    expect(guard.evidence().events).toHaveLength(0);
  });

  test('evidence() is read-only across an ownership cycle', () => {
    const before = guard.evidence();
    const handle = guard.enter();
    guard.release(handle);
    const after = guard.evidence();
    expect(before.eventsAvailable).toBe(true);
    expect(after.eventsAvailable).toBe(true);
    expect(after.events).toEqual(before.events);
    expect(after.fileCounts).toEqual(before.fileCounts);
    // The snapshot is detached: a different array each time, and mutating a
    // returned copy (SYNTHETIC, never injected into state.events) leaves the
    // underlying stream untouched.
    expect(after.events).not.toBe(before.events);
    const probe = guard.evidence();
    probe.events.push({ type: 'attempt', host: 'synthetic.invalid', port: 443 });
    expect(guard.evidence().events).toHaveLength(0);
    expect(after.hooks).toEqual(before.hooks);
    expect(after.attributed).toBeNull();
    held = null;
  });
});

afterAll(() => {
  // Outside runTest the runner has cleared its current task, so authority
  // cannot be taken here even though the expect state still carries this
  // file's path. Recorded, then asserted, because a silent pass would prove
  // nothing.
  try {
    guard.enter();
    teardownRefusal = 'ACCEPTED — DEFECT';
  } catch (err) {
    teardownRefusal = err.message;
  }
  expect(teardownRefusal).toMatch(/outside a running Vitest test/);
  // Fail closed: the terminal acceptance assertions cannot pass if the event
  // evidence is unavailable, because availability is required first.
  const terminal = guard.evidence();
  expect(terminal.eventsAvailable).toBe(true);
  expect(reportableAttempts(terminal.events)).toHaveLength(0);
  expect(findingEvents(terminal.events)).toHaveLength(0);
  expect(otherCategories(terminal.events)).toHaveLength(0);
  expect((core.getState().context || {}).testPath).toBeFalsy();
  // One terminal snapshot, taken after the last case's ownership cleanup. It
  // describes this instant only: it is not continuous monitoring, and it covers
  // nothing that happens after it, process exit included.
  const final = guard.evidence();
  // eslint-disable-next-line no-console
  console.log(`[guard-teardown] ${JSON.stringify({
    refusal: teardownRefusal,
    requestedMode: final.requestedMode,
    mode: final.mode,
    hooks: final.hooks,
    registry: final.registry,
    eventsAvailable: final.eventsAvailable,
    events: final.eventsAvailable ? final.events.length : null,
    reportableAttempts: final.eventsAvailable ? reportableAttempts(final.events).length : null,
    findingEvents: final.eventsAvailable ? findingEvents(final.events).length : null,
    canaryEvents: final.eventsAvailable ? canaryEvents(final.events).length : null,
    otherCategories: final.eventsAvailable ? otherCategories(final.events).length : null,
    fileCounts: final.fileCounts,
    sinkErrors: final.sinkErrors,
    registeredServers: final.registeredServers,
    finalContext: core.getState().context,
    finalOwner: final.owner,
    finalRunnerLiveness: final.liveTask,
    releases: releaseLog.length,
  })}`);
});
