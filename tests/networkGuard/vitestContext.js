'use strict';

/**
 * Vitest attribution adapter for the existing network guard (Stage 3a).
 *
 * The guard's endpoint registry identifies the caller of trustTestServer()
 * from `state.context.testPath` alone (registry.js callerFile): it never reads
 * a stack frame and never accepts a path from its caller. Under Jest that
 * context is set by afterEnv.js from `expect.getState().testPath`. Vitest does
 * not load afterEnv.js, so without this adapter `testPath` stays null and
 * every registration is refused.
 *
 * This file is a runner-compatibility shim and nothing else. It owns no
 * interception, no endpoint authorization, no listener registration, no
 * socket, no credential and no production state; it reads the executing
 * Vitest task's own identity and writes it into the guard's existing context,
 * in the guard's existing repository-relative form. Authorization stays with
 * endpoints.json and callerFile().
 *
 * AUTHORITY: @vitest/runner getCurrentTest(), not the expect state.
 *
 * An earlier revision of this file derived authority from
 * globalThis[Symbol.for('expect-global')].getState().testPath. That is unsafe:
 * vitest/dist/runners.js onBeforeTryTest() sets testPath and currentTestName,
 * and onAfterTryTest() never clears them — no reset site exists anywhere in
 * the installed runner or @vitest/expect — so the value is sticky and survives
 * its test. Matching it against a caller-supplied context does not fix that:
 * a retained context and retained expect state agree after the test has ended.
 *
 * The installed @vitest/runner tracks the running task in a module-level
 * binding that IS cleared (dist/index.js, 0.34.6):
 *   544  let _test;
 *   647  setCurrentTest(test)        in runTest, before the repeat/retry loop
 *   716  setCurrentTest(void 0)      after that loop, before onAfterRunTest
 * The loop contains onBeforeTryTest (654), the beforeEach hooks (656), the
 * body (658), the afterEach hooks (688) and hook cleanups (689), so
 * getCurrentTest() is the task throughout a test and undefined outside it —
 * including during beforeAll and afterAll, which run outside runTest (765,
 * 791). It is set once per test, so retries and repeats keep it stable, and it
 * is the same object createTestContext() exposes as `ctx.task` (68-74).
 *
 * MODULE-INSTANCE IDENTITY: there is exactly one @vitest/runner in the tree
 * (frontend/node_modules, 0.34.6, type: module). vite-node externalizes
 * node_modules library modules that are valid node imports
 * (vite-node/dist/server.mjs:78) and loads them with a native dynamic import
 * (client.mjs:243 -> interopedImport, 362), so vitest's own runtime and this
 * adapter resolve to the same file URL and share Node's ESM cache entry, hence
 * the same `_test` binding. Because the runner is ESM-only and lives in the
 * frontend tree, it cannot be require()d from here: ready() imports it once,
 * and enter() refuses until that has resolved.
 *
 * LIMITATION, stated plainly: liveness is checked when authority is taken and
 * whenever assertLive() is called, NOT continuously. callerFile() only reads
 * state.context; it does not consult the runner. A fixture that omits
 * release() leaves attribution in place until the next enter() clears it, so
 * the fixture contract is: ready() once, enter() in beforeEach, assertLive()
 * immediately before trustTestServer(), release(handle) in afterEach. The
 * guard has no uninstall, so a dedicated exact-file Vitest invocation remains
 * mandatory. Overlapping or concurrent tests are not supported and fail
 * closed: the runner keeps a single current task.
 *
 * Root resolution deliberately differs from afterEnv.js in its fallback only.
 * afterEnv.js uses `process.env.NETWORK_GUARD_ROOT || process.cwd()` because
 * Jest runs from the repository root. Vitest runs from frontend/, where cwd
 * would yield a path escaping the repository, so the fallback here is this
 * file's own repository root. The env override and the resulting
 * repository-relative form are identical.
 */

const path = require('path');
const { pathToFileURL } = require('url');
const core = require('./core');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend');

let runner = null;          // the shared @vitest/runner namespace, once loaded
let ownerTask = null;       // the task object that currently holds attribution
let ownerHandle = null;     // the handle returned to that owner

function guardRoot() {
  return process.env.NETWORK_GUARD_ROOT || REPO_ROOT;
}

/**
 * Load the one @vitest/runner instance the running Vitest worker uses. Await
 * it once (beforeAll is fine: it takes no authority) before any enter().
 * Completion contract: resolves with no value once getCurrentTest is
 * available; rejects with the resolution or import error otherwise, and leaves
 * the adapter refusing every entry. It never swallows a failure and starts
 * nothing in the background.
 */
async function ready() {
  if (runner) return;
  // '@vitest/runner' exports only an "import" condition, so resolve the exact
  // file through the package's "./*" subpath and import that URL: resolution
  // here never loads the module as CommonJS.
  const resolved = require.resolve('@vitest/runner/dist/index.js', { paths: [FRONTEND_ROOT] });
  const loaded = await import(pathToFileURL(resolved).href);
  if (!loaded || typeof loaded.getCurrentTest !== 'function') {
    throw new Error('networkGuard: @vitest/runner did not expose getCurrentTest()');
  }
  runner = loaded;
}

/** The task Vitest reports as running right now, or null. */
function activeTask() {
  if (!runner) return null;
  const task = runner.getCurrentTest();
  return task || null;
}

/**
 * The running task's own file, in the guard's repository-relative form.
 * Throws for any context that cannot be established: no loaded runner, no
 * running test, a task reporting no file, a non-absolute file, or a file
 * outside the repository. A throw refuses the registration that depends on
 * it; there is no default path and no fallback.
 */
function testPathOf(task) {
  const reported = task && task.file && task.file.filepath;
  if (typeof reported !== 'string' || reported.length === 0) {
    throw new Error('networkGuard: the running Vitest task reports no file');
  }
  if (!path.isAbsolute(reported)) {
    throw new Error(`networkGuard: the running Vitest task reports a non-absolute file "${reported}"`);
  }
  const relative = path.relative(guardRoot(), reported).split(path.sep).join('/');
  if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) {
    throw new Error(`networkGuard: the running test file is outside the repository root (${relative || 'empty'})`);
  }
  return relative;
}

/** The identity of the file the runner says is running, without taking authority. */
function currentTestPath() {
  if (!runner) throw new Error('networkGuard: await ready() before asking for the running test');
  const task = activeTask();
  if (!task) throw new Error('networkGuard: no Vitest test is running — attribution refused');
  return testPathOf(task);
}

function currentTestName() {
  const task = activeTask();
  const name = task && task.name;
  return typeof name === 'string' && name.length > 0 ? name : null;
}

/** Drop attribution that no live owner holds. Never touches the live owner's. */
function dropStale() {
  const live = activeTask();
  if (ownerTask && live && ownerTask === live) return false;   // the live owner keeps it
  if (!ownerTask && !(core.getState().context || {}).testPath) return false;
  const state = core.getState();
  state.context = { testPath: null, testName: '(vitest: stale attribution dropped)' };
  ownerTask = null;
  ownerHandle = null;
  return true;
}

/**
 * Take attribution for the test the runner says is running, and return an
 * opaque handle for release(). Call from beforeEach, before any listener.
 *
 * Failure semantics: any failure first drops attribution that no live owner
 * holds, then throws — so a failed entry never leaves stale authority active
 * and never destroys the live owner's. Overlap fails closed: if a different
 * task still holds attribution while another is running, this throws rather
 * than taking it. Re-entry by the live owner is idempotent and returns the
 * same handle.
 */
function enter() {
  if (!runner) {
    dropStale();
    throw new Error('networkGuard: await ready() before enter()');
  }
  const task = activeTask();
  if (!task) {
    dropStale();
    throw new Error('networkGuard: enter() outside a running Vitest test — attribution refused');
  }
  if (ownerTask && ownerTask !== task) {
    throw new Error('networkGuard: attribution is held by another task — overlapping tests are not supported');
  }
  if (ownerTask === task && ownerHandle) return ownerHandle;
  let testPath;
  try {
    testPath = testPathOf(task);
  } catch (err) {
    dropStale();
    throw err;
  }
  const state = core.getState();
  state.context = { testPath, testName: currentTestName() };
  if (state.fileCounts && state.fileCounts[testPath] === undefined) state.fileCounts[testPath] = 0;
  ownerTask = task;
  ownerHandle = Object.freeze({ testPath });
  return ownerHandle;
}

/**
 * Re-check, at the moment it matters, that the holder of attribution is still
 * the running test. Call immediately before trustTestServer(). Throws if the
 * runner has moved on or the owner changed; returns the attributed path.
 */
function assertLive(handle) {
  if (handle && handle !== ownerHandle) {
    throw new Error('networkGuard: that attribution handle is no longer the current owner');
  }
  const task = activeTask();
  if (!task || !ownerTask || ownerTask !== task) {
    throw new Error('networkGuard: attribution is not held by the running Vitest test');
  }
  return (core.getState().context || {}).testPath || null;
}

/**
 * Give attribution back, from afterEach. Clears only what this handle owns:
 * a repeated release is a harmless no-op, and a stale handle from a finished
 * test cannot clear a newer owner's attribution. Findings are never touched.
 */
function release(handle) {
  if (handle && handle !== ownerHandle) return null;
  if (!handle && !ownerHandle) return null;
  const released = (core.getState().context || {}).testPath || null;
  const state = core.getState();
  state.context = { testPath: null, testName: '(vitest: released)' };
  ownerTask = null;
  ownerHandle = null;
  return released;
}

/**
 * A read-only snapshot of the guard's own state, for evidence capture. Zero
 * findings means nothing unless the hooks were installed and the attribution
 * was present, so both are reported alongside. Nothing here clears, resets or
 * rewrites any guard state, and it stays readable after teardown.
 *
 * Event evidence. The guard keeps NO `attempts` or `findings` state fields:
 * `emit()` pushes to `state.events` (initialized to [] at core.js:273) and the
 * counts are derived from that stream by report.js — reportable attempts are
 * `!e.canary && e.type === 'attempt'` (report.js:119), finding events are
 * `!e.canary && e.type === 'finding'` (:120), and AGGREGATED findings are a
 * different measurement again: grouped by kind, with noncanonical-IP attempts
 * folded in (:184-197). Earlier revisions of this function read `state.findings`
 * and `state.attempts`, which do not exist, so both always reported null; that
 * null meant "field absent", never "zero". This function therefore exposes a
 * detached copy of the stream and leaves classification to the consumer, which
 * must use those same filters.
 *
 * `eventsAvailable` is deliberate: `Array.isArray` separates a valid, possibly
 * empty stream from missing or malformed state. A `state.events || []` fallback
 * is not used, because it would report unavailable evidence as zero. A zero
 * reportable-attempt count is NOT a claim that no network call occurred:
 * decide() returns null — recording nothing — for `target.local`, allowlisted
 * hosts and registered loopback ports (core.js decide()).
 */
function evidence() {
  const state = core.getState();
  return {
    hooks: core.hookStatus(),
    mode: state.mode || null,
    requestedMode: state.requestedMode || null,
    attributed: (state.context && state.context.testPath) || null,
    testName: (state.context && state.context.testName) || null,
    owner: ownerHandle ? ownerHandle.testPath : null,
    runnerLoaded: Boolean(runner),
    liveTask: Boolean(activeTask()),
    registry: state.registryDiagnostics || null,
    registeredServers: Array.from(((state.registry && state.registry.servers) || new Map()).entries())
      .map(([port, reg]) => ({ port, id: reg.id, file: reg.file })),
    eventsAvailable: Array.isArray(state.events),
    events: Array.isArray(state.events) ? JSON.parse(JSON.stringify(state.events)) : null,
    fileCounts: state.fileCounts && typeof state.fileCounts === 'object' ? { ...state.fileCounts } : null,
    sinkErrors: state.sinkErrors || 0,
    runDir: state.runDir || null,
  };
}

module.exports = { ready, currentTestPath, currentTestName, enter, assertLive, release, evidence };
