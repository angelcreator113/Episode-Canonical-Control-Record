/**
 * The Cast tile asks the registry endpoint that exists (PR-B, post-deploy
 * audit of 2026-12-03).
 *
 * ShowOverview asked `GET /api/v1/registries?show_id=…`. That path is not
 * mounted and never was: src/app.js mounts the character registry at
 * /api/v1/character-registry (routes/characterRegistry.js), whose
 * GET /registries takes ?show_id= with a UUID check. So the request answered
 * 404 from #3310 (2026-10-17) onwards, quietGet swallowed it, and Main
 * Characters was permanently empty — in production before the 2026-12-03
 * release as well as after it.
 *
 * No test caught it because ShowOverview.redesign.test.jsx mocked the wrong
 * path too, so the suite certified the 404 instead of failing on it. These
 * tests read the source, which is the only way to catch a URL that no mock
 * disagrees with.
 *
 * They read nothing but frontend/src, and depend on no other file being in
 * any particular state.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { resolve, join, relative, sep } from 'path';

const SRC = resolve(__dirname, '..', '..');
const COMPONENT = resolve(__dirname, 'ShowOverview.jsx');

/** The path the server actually serves. */
const MOUNTED = '/api/v1/character-registry/registries';
/**
 * The path that is not mounted: `/api/v1/registries` NOT preceded by
 * `character-registry/`. Written as a negative lookbehind so the correct
 * path is never mistaken for the wrong one.
 */
const UNMOUNTED = /(?<!character-registry)\/api\/v1\/registries/;

describe('ShowOverview asks the mounted registry endpoint', () => {
  const text = () => readFileSync(COMPONENT, 'utf8');

  test('it requests /api/v1/character-registry/registries with the show', () => {
    expect(text()).toContain(`${MOUNTED}?show_id=`);
  });

  test('it does not request the unmounted /api/v1/registries', () => {
    const live = text()
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .filter((l) => UNMOUNTED.test(l));
    expect(live).toEqual([]);
  });

  test('the show id is encoded, as WhosNewStep does', () => {
    expect(text()).toMatch(/character-registry\/registries\?show_id=\$\{encodeURIComponent\(showId\)\}/);
  });

  // Controls: the predicate must reject the path that was there and accept
  // the one that replaces it, or the tests above would pass on anything.
  test('the guard rejects the URL as it was before this fix', () => {
    expect(UNMOUNTED.test('/api/v1/registries?show_id=${showId}')).toBe(true);
  });

  test('the guard accepts the URL as it is now', () => {
    expect(UNMOUNTED.test('/api/v1/character-registry/registries?show_id=x')).toBe(false);
  });
});

describe('the endpoint it now asks keeps its authorization', () => {
  // PR-B review, point 4. This PR changes no backend file; the assertion is
  // here so that losing the requirement shows up as a failure rather than as
  // nobody noticing. Read-only: it asserts preservation, never a change.
  const ROUTE = resolve(SRC, '..', '..', 'src', 'routes', 'characterRegistry.js');

  test("GET /registries is still requireAuth + authorize(['ADMIN'])", () => {
    const text = readFileSync(ROUTE, 'utf8');
    expect(text).toContain("router.get('/registries', requireAuth, authorize(['ADMIN'])");
  });
});

describe('no frontend source asks the unmounted path', () => {
  const walk = (dir) => {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        out.push(...walk(full));
      } else if (/\.(jsx?|tsx?)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  };

  test('nothing under frontend/src references /api/v1/registries', () => {
    const offenders = [];
    for (const file of walk(SRC)) {
      // This file is the one exception, and only itself: its controls above
      // and its own test names necessarily spell the wrong path out. Test
      // files in general ARE scanned, deliberately — a mock naming the
      // unmounted path is exactly what let this bug live, so a mock
      // regressing has to fail here too.
      if (file === COMPONENT.replace('ShowOverview.jsx', 'ShowOverview.registryUrl.test.jsx')) continue;
      const live = readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .filter((l) => UNMOUNTED.test(l));
      if (live.length) offenders.push(relative(SRC, file).split(sep).join('/'));
    }
    // Empty, not a pinned list: nothing here may depend on another file
    // keeping a wrong URL. A new one fails this test on its own merits.
    expect(offenders).toEqual([]);
  });
});
