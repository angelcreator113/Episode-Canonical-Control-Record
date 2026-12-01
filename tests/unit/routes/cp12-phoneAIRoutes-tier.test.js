// CP12 — phoneAIRoutes.js — PE #7 §5.43 reference model gap closure (V3 param-in-mount sub-form)
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'routes', 'phoneAIRoutes.js'), 'utf8');

describe('CP12 — phoneAIRoutes.js PE #7 closure (§5.43 ref model)', () => {
  test('imports requireAuth and authorize', () => {
    expect(SRC).toMatch(/const \{ requireAuth, authorize \} = require\(['"]\.\.\/middleware\/auth['"]\)/);
  });
  test('imports aiRateLimiter (PE #7 closure)', () => {
    expect(SRC).toMatch(/const \{ aiRateLimiter \} = require\(['"]\.\.\/middleware\/aiRateLimiter['"]\)/);
  });
  // #3989 (Evoni, 2026-12-01): both are an ADMIN's, and ADMIN sits BETWEEN
  // requireAuth and aiRateLimiter. The order is the substance, not a style
  // choice: a refused caller must not reach the provider and must not spend
  // a rate-limit slot either, so this ratchet pins the sequence and not
  // merely the presence of each one.
  test('AI POST /add-zones carries requireAuth + authorize([ADMIN]) + aiRateLimiter, in that order', () => {
    expect(SRC).toMatch(/router\.post\('\/add-zones', requireAuth, authorize\(\['ADMIN'\]\), aiRateLimiter,/);
  });
  test('AI POST /fill-content-zone carries requireAuth + authorize([ADMIN]) + aiRateLimiter, in that order', () => {
    expect(SRC).toMatch(/router\.post\('\/fill-content-zone', requireAuth, authorize\(\['ADMIN'\]\), aiRateLimiter,/);
  });
  test('neither route is left with the old sign-in-only chain', () => {
    expect(SRC).not.toMatch(/router\.post\('\/(add-zones|fill-content-zone)', requireAuth, aiRateLimiter,/);
  });
});
