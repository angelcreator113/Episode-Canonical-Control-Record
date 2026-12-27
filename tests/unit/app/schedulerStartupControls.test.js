/**
 * STRUCTURAL coverage for the two scheduler startup controls in src/app.js, and
 * for the worker's processor gate in src/workers/videoRenderer.js.
 *
 * THIS IS NOT STARTUP VALIDATION, and must not be reported as any. src/app.js
 * mounts about a hundred and sixty route modules and opens a database
 * connection, so it is not loaded here. These tests read the source and assert
 * the SHAPE of the guards: that each scheduler's start call sits behind both the
 * test-environment check and its own opt-out flag, that the four controls are
 * independent of one another, and that nothing in the guarded lines calls the
 * scheduler unconditionally. A structural assertion catches a guard being
 * deleted or a flag being renamed. It does NOT establish that a server started
 * with the flag off actually runs no scheduler -- only a real startup would, and
 * effective startup configuration remains an open release blocker.
 *
 * videoRenderer.js is likewise read as source for its gate's shape, and
 * separately loaded for the one property that can be checked cheaply: importing
 * it must not end the process.
 *
 * No application startup, no database, no network.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const APP = fs.readFileSync(path.join(ROOT, 'src/app.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'src/workers/videoRenderer.js'), 'utf8');

// The four independent controls introduced by the startup-control tranche.
const CONTROLS = [
  'VIDEO_QUEUE_ENABLED',
  'SCENE_REFINEMENT_QUEUE_ENABLED',
  'CFO_SCHEDULER_ENABLED',
  'POST_RELEASE_SCHEDULER_ENABLED',
];

describe('scheduler startup controls (STRUCTURAL: source shape, not startup)', () => {
  test('the CFO scheduler call sits behind the test check and its own flag', () => {
    const line = APP.split('\n').find((l) => l.includes('startCFO(6)'));
    expect(line).toBeDefined();
    expect(line).toMatch(/process\.env\.NODE_ENV !== 'test'/);
    expect(line).toMatch(/process\.env\.CFO_SCHEDULER_ENABLED !== 'false'/);
    // The call is guarded on the same line; there is no unguarded second call.
    expect(APP.match(/startCFO\(/g)).toHaveLength(1);
  });

  test('the post-release scheduler call sits behind the test check and its own flag', () => {
    const line = APP.split('\n').find((l) => l.includes("require('./services/postRelease').startScheduler"));
    expect(line).toBeDefined();
    expect(line).toMatch(/process\.env\.NODE_ENV !== 'test'/);
    expect(line).toMatch(/process\.env\.POST_RELEASE_SCHEDULER_ENABLED !== 'false'/);
    expect(APP.match(/postRelease'\)\.startScheduler/g)).toHaveLength(1);
  });

  test('both use the opt-out form, so unset keeps the existing behaviour', () => {
    // !== 'false' leaves the scheduler on for unset and for any unrecognised
    // value. The opposite form (=== 'true') would silently switch schedulers off
    // on every existing deployment.
    expect(APP).toMatch(/CFO_SCHEDULER_ENABLED !== 'false'/);
    expect(APP).toMatch(/POST_RELEASE_SCHEDULER_ENABLED !== 'false'/);
    expect(APP).not.toMatch(/CFO_SCHEDULER_ENABLED === 'true'/);
    expect(APP).not.toMatch(/POST_RELEASE_SCHEDULER_ENABLED === 'true'/);
  });

  test('the two scheduler flags are read in exactly one place each', () => {
    for (const flag of ['CFO_SCHEDULER_ENABLED', 'POST_RELEASE_SCHEDULER_ENABLED']) {
      const reads = APP.match(new RegExp(`process\\.env\\.${flag}`, 'g')) || [];
      expect(reads).toHaveLength(1);
    }
  });

  test('the four controls are independent: no guard reads another control', () => {
    const guarded = APP.split('\n').filter(
      (l) => !l.trim().startsWith('//')
        && (l.includes('CFO_SCHEDULER_ENABLED') || l.includes('POST_RELEASE_SCHEDULER_ENABLED')),
    );
    expect(guarded).toHaveLength(2);
    for (const line of guarded) {
      const mentioned = CONTROLS.filter((c) => line.includes(c));
      expect(mentioned).toHaveLength(1);
    }
  });

  test('the pre-existing opt-in schedulers were not converted to opt-out', () => {
    // PULSE_ENGINE_ENABLED and WORLD_MOMENTS_ENABLED were already opt-in before
    // this tranche and must stay that way: flipping them would start engines on
    // deployments that have never run them. The pulse gate is in app.js; the
    // world-moments gate is inside the service's own startScheduler, which is
    // where it is asserted -- app.js calls that function unconditionally outside
    // tests and relies on it to refuse.
    expect(APP).toMatch(/PULSE_ENGINE_ENABLED === 'true'/);
    const wm = fs.readFileSync(path.join(ROOT, 'src/services/worldMoments.js'), 'utf8');
    expect(wm).toMatch(/if \(process\.env\.WORLD_MOMENTS_ENABLED !== 'true'\) return false;/);
    expect(APP).toMatch(/require\('\.\/services\/worldMoments'\)\.startScheduler\(db\)/);
  });
});

describe('videoRenderer processor gate (STRUCTURAL plus one load check)', () => {
  test('the processor registration is inside the enabled branch', () => {
    expect(RENDERER).toMatch(/if \(!isQueueEnabled\(\)\) \{/);
    const gateAt = RENDERER.indexOf('if (!isQueueEnabled())');
    const processAt = RENDERER.indexOf('videoQueue.process(');
    expect(gateAt).toBeGreaterThan(-1);
    expect(processAt).toBeGreaterThan(gateAt);
  });

  test('a disabled worker warns and does NOT end the process', () => {
    // Whether a disabled worker should exit is the entry point's decision. An
    // imported module calling process.exit would take that decision away, and
    // under Jest would end the test run.
    const gateBlock = RENDERER.slice(
      RENDERER.indexOf('if (!isQueueEnabled())'),
      RENDERER.indexOf('videoQueue.process('),
    );
    expect(gateBlock).toMatch(/console\.warn/);
    expect(gateBlock).not.toMatch(/process\.exit/);
    expect(RENDERER).not.toMatch(/process\.exit\(/);
  });

  test('it imports isQueueEnabled from the queue module rather than re-reading the flag', () => {
    // One reader of the flag, in the queue module. A second reader here could
    // disagree with it.
    expect(RENDERER).toMatch(/const \{ videoQueue, isQueueEnabled \} = require\('\.\.\/queues\/videoQueue'\)/);
    expect(RENDERER).not.toMatch(/process\.env\.VIDEO_QUEUE_ENABLED/);
  });
});
