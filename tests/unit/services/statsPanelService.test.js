/**
 * The stats panel's pure parts (Task #3164): which number boxes are
 * accepted, and each number's "before → after" text.
 */
const { spotsProblem, valueText, spotTexts, trendOf, SIZES, TREND_COLORS } = require('../../../src/services/statsPanelService');

const spot = (extra = {}) => ({ id: 's1', stat: 'coins', x: 10, y: 20, w: 15, h: 60, icon: null, color: null, ...extra });

describe('stats panel spots', () => {
  test('a good box passes; an empty list passes', () => {
    expect(spotsProblem([spot(), spot({ id: 's2', stat: 'followers', icon: 'coin_icon', color: '#B8962E' })])).toBeNull();
    expect(spotsProblem([])).toBeNull();
  });

  test('each problem is named in plain words', () => {
    expect(spotsProblem('x')).toBe('spots must be a list.');
    expect(spotsProblem(Array.from({ length: 9 }, (_, i) => spot({ id: `s${i}` })))).toMatch(/at most 8/);
    expect(spotsProblem([spot({ stat: 'mood' })])).toMatch(/the stat must be one of coins, reputation, influence, followers, stress/);
    expect(spotsProblem([spot({ x: 101 })])).toBe('Number 1: x must be a number from 0 to 100.');
    expect(spotsProblem([spot({ w: 0.5 })])).toBe('Number 1 is too small.');
    expect(spotsProblem([spot({ icon: '../etc' })])).toMatch(/icon is not one of the show's overlays/);
    expect(spotsProblem([spot({ color: 'red' })])).toBe('Number 1: the colour must be like #FFFFFF.');
    expect(spotsProblem([spot({ id: '' })])).toBe('Number 1 has no id.');
  });

  test('the sizes: YouTube 1080p and 4K, the 1920 × 220 master doubled', () => {
    expect(SIZES).toEqual({ '1080p': { width: 1920, height: 220 }, '4k': { width: 3840, height: 440 } });
  });
});

describe('before → after', () => {
  const before = { coins: 450, reputation: 2, influence: 1, scale: 10, followers: null };
  const after = { coins: 650, reputation: 3, influence: 2, scale: 10, followers: { count: 62500 } };

  test('coins as a count, reputation and influence out of ten, followers as a count; a dash when unknown', () => {
    expect(valueText(after, 'coins')).toBe('650');
    expect(valueText({ coins: 12500 }, 'coins')).toBe('12,500');
    expect(valueText(after, 'reputation')).toBe('3/10');
    expect(valueText(after, 'followers')).toBe('62,500');
    expect(valueText(before, 'followers')).toBe('—');
    expect(valueText({ influence: null }, 'influence')).toBe('—');
    expect(valueText(null, 'coins')).toBe('—');
  });

  test('each box reads "before → after"; followers are left out until either side has her numbers', () => {
    const spots = [spot(), spot({ id: 'r', stat: 'reputation' }), spot({ id: 'f', stat: 'followers' })];
    expect(spotTexts(spots, before, after).map((s) => [s.id, s.text])).toEqual([
      ['s1', '450 → 650'], ['r', '2/10 → 3/10'], ['f', '— → 62,500'],
    ]);
    expect(spotTexts(spots, before, { ...after, followers: null }).map((s) => s.id)).toEqual(['s1', 'r']);
  });
});

// Stress on the stats card (Evoni, 2026-10-25): lower is better, so a fall
// is green and a rise rose-red when the box has no colour of its own.
describe('stress on the panel', () => {
  const before = { coins: 900, reputation: 4, influence: 3, stress: 6, scale: 10 };
  test('a stress box is accepted and reads before → after out of the scale', () => {
    expect(spotsProblem([spot({ stat: 'stress' })])).toBeNull();
    expect(valueText(before, 'stress')).toBe('6/10');
  });
  test('lower is better: its trend and its colour', () => {
    expect(trendOf('stress', before, { ...before, stress: 4 })).toBe('better');
    expect(trendOf('stress', before, { ...before, stress: 8 })).toBe('worse');
    expect(trendOf('stress', before, before)).toBe('same');
    expect(trendOf('reputation', before, { ...before, reputation: 6 })).toBe('better');
    expect(trendOf('stress', null, before)).toBeNull();
    const [fell] = spotTexts([spot({ stat: 'stress' })], before, { ...before, stress: 4 });
    expect(fell).toMatchObject({ text: '6/10 → 4/10', trend: 'better', color: TREND_COLORS.better });
    const [rose] = spotTexts([spot({ stat: 'stress' })], before, { ...before, stress: 8 });
    expect(rose).toMatchObject({ text: '6/10 → 8/10', trend: 'worse', color: TREND_COLORS.worse });
    // Her own colour wins; other stats keep theirs.
    expect(spotTexts([spot({ stat: 'stress', color: '#B8962E' })], before, { ...before, stress: 8 })[0].color).toBe('#B8962E');
    expect(spotTexts([spot({ stat: 'reputation' })], before, { ...before, reputation: 2 })[0].color).toBeNull();
  });
});

/**
 * Phase 1 (Evoni, 2026-11-30): the renderer is split so the pixels can only
 * come from inputs that were captured and measured together.
 *
 *   captureInputs  reads the database half (optionally in one transaction),
 *                  then fetches and hashes the image bytes. No query runs
 *                  after the first fetch.
 *   renderFrom     draws from those inputs alone: no query, no fetch.
 *   renderPng      capture then draw, which is what the download route has
 *                  always done.
 */
describe('Phase 1: capture and render are separate', () => {
  const svc = require('../../../src/services/statsPanelService');

  test('renderFrom touches neither the database nor the network', async () => {
    // A models object that throws if anything asks it for a query, and an
    // axios that throws if anything asks it for bytes.
    const axios = require('axios');
    const realGet = axios.get;
    axios.get = () => { throw new Error('renderFrom must not fetch'); };
    try {
      const inputs = {
        size: '1080p',
        dims: svc.SIZES['1080p'],
        episode: { id: 'ep-1', episode_number: 4 },
        spots: [{ id: 's1', stat: 'coins', x: 10, y: 20, w: 30, h: 50, icon: null, color: null, text: '100 → 120' }],
        before: {}, after: {}, panel: { url: null, spots: [] }, icons: {},
        master: null, iconBytes: {},
      };
      const out = await svc.renderFrom(inputs);
      expect(Buffer.isBuffer(out.buffer)).toBe(true);
      expect(out.filename).toBe('stats-panel-episode-04-1080p.png');
    } finally {
      axios.get = realGet;
    }
  });

  test('renderFrom draws the captured master bytes and never refetches them', async () => {
    // With a master present, the drawing path actually runs. If it reached
    // for the URL instead of the captured buffer, this fetch would fire.
    const { createCanvas } = require('canvas');
    const src = createCanvas(8, 8);
    const sctx = src.getContext('2d');
    sctx.fillStyle = '#B8962E';
    sctx.fillRect(0, 0, 8, 8);
    const masterBuffer = src.toBuffer('image/png');

    const axios = require('axios');
    const realGet = axios.get;
    let fetched = 0;
    axios.get = () => { fetched += 1; throw new Error('renderFrom must not fetch'); };
    try {
      const out = await svc.renderFrom({
        size: '1080p',
        dims: svc.SIZES['1080p'],
        episode: { id: 'ep-1', episode_number: 7 },
        spots: [],
        before: {}, after: {},
        panel: { url: 'https://example.invalid/master.png', spots: [] },
        icons: {},
        // The URL is present and wrong on purpose: only the buffer is valid.
        master: { url: 'https://example.invalid/master.png', buffer: masterBuffer, sha256: 'deadbeef' },
        iconBytes: {},
      });
      expect(Buffer.isBuffer(out.buffer)).toBe(true);
      expect(out.buffer.length).toBeGreaterThan(0);
      expect(fetched).toBe(0);
    } finally {
      axios.get = realGet;
    }
  });

  test('renderFrom draws a captured icon from its bytes without refetching', async () => {
    const { createCanvas } = require('canvas');
    const ic = createCanvas(4, 4);
    ic.getContext('2d').fillRect(0, 0, 4, 4);
    const iconBuffer = ic.toBuffer('image/png');
    const axios = require('axios');
    const realGet = axios.get;
    let fetched = 0;
    axios.get = () => { fetched += 1; throw new Error('must not fetch'); };
    try {
      await svc.renderFrom({
        size: '1080p', dims: svc.SIZES['1080p'], episode: { id: 'e', episode_number: 1 },
        spots: [{ id: 's1', stat: 'coins', x: 5, y: 5, w: 40, h: 40, icon: 'coin_icon', color: null, text: '10 → 12' }],
        before: {}, after: {}, panel: { url: null, spots: [] },
        icons: { coin_icon: { url: 'https://example.invalid/i.png' } },
        master: null,
        iconBytes: { coin_icon: { url: 'https://example.invalid/i.png', buffer: iconBuffer, sha256: 'x' } },
      });
      expect(fetched).toBe(0);
    } finally {
      axios.get = realGet;
    }
  });

  test('renderFrom names the file from the captured episode, not a fresh read', async () => {
    const base = {
      size: '1080p', dims: svc.SIZES['1080p'], spots: [], before: {}, after: {},
      panel: { url: null, spots: [] }, icons: {}, master: null, iconBytes: {},
    };
    expect((await svc.renderFrom({ ...base, episode: { id: 'e', episode_number: 12 } })).filename)
      .toBe('stats-panel-episode-12-1080p.png');
    expect((await svc.renderFrom({ ...base, episode: { id: 'e', episode_number: null } })).filename)
      .toBe('stats-panel-episode-episode-1080p.png');
  });

  test('an unknown size is refused before anything is read', async () => {
    const models = { sequelize: { query: () => { throw new Error('must not query'); } } };
    await expect(svc.captureInputs(models, 'sh-1', 'ep-1', '720p')).rejects.toMatchObject({ code: 'INVALID_SIZE' });
  });

  test('captureInputs and renderFrom are both exported, and renderPng still is', () => {
    expect(typeof svc.captureInputs).toBe('function');
    expect(typeof svc.renderFrom).toBe('function');
    expect(typeof svc.renderPng).toBe('function');
  });
});
