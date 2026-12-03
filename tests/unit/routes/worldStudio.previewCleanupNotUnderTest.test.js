// PR #4006's Tests run (2026-12-03): worldStudio.js started its orphaned-preview
// cleanup 10 seconds after the file loaded, under test too. Every test that
// builds the app loads the file, so the DELETE landed in the middle of whichever
// test was running; eventEditAdminFields (a 13-second file with a "no writes"
// assertion) caught it. The timers now start only outside tests.
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'routes', 'worldStudio.js'), 'utf8');

describe('worldStudio.js: the orphaned-preview cleanup does not run under test', () => {
  const timers = [...SRC.matchAll(/^(.*)set(?:Timeout|Interval)\(cleanupOrphanedPreviews\b.*$/gm)];

  test('both timers are still there (startup and hourly)', () => {
    expect(timers.map((m) => m[0].trim().split('(')[0]).sort()).toEqual(['setInterval', 'setTimeout']);
  });

  test('each starts inside the NODE_ENV !== test block, never at the top level', () => {
    const open = SRC.indexOf("if (process.env.NODE_ENV !== 'test') {\n  setTimeout(cleanupOrphanedPreviews");
    expect(open).toBeGreaterThan(-1);
    const close = SRC.indexOf('\n}\n', open);
    for (const m of timers) {
      expect(m[1]).toMatch(/^\s+$/); // indented: inside a block
      expect(m.index).toBeGreaterThan(open);
      expect(m.index).toBeLessThan(close);
    }
  });
});
