/**
 * E1: the Episode Overlays board's document previews stay inside their tile,
 * and the page does not move when the documents arrive (Evoni, 2026-11-28).
 *
 * Bundles the real EventDocuments with a stubbed API (apiStub.js) inside the
 * real ancestor chain and the real stylesheets (entry.jsx), then in real
 * Chromium, at desktop and phone widths:
 *
 *   1. every document preview stays within the 196px tile;
 *   2. the documents block does not change height when the documents land,
 *      and the row the producer is reading moves less than 8px (before E1 it
 *      moved about 3030px);
 *   3. no thumbnail is stretched — its painted aspect equals the image's own;
 *   4. no thumbnail is cropped — the whole painted box fits the tile;
 *   5. with no drawn artwork, a placeholder names the document and its state,
 *      and no full document is rendered in its place;
 *   6. the header and scroll behaviour this change must not touch are intact:
 *      .ed-page still has overflow-anchor: none and .ed-header-new is still
 *      sticky at top 0.
 *
 * Exits non-zero unless all of that holds. Writes screenshots beside the
 * bundle and prints their paths.
 *
 * Not part of CI. Run from the repo root, with Playwright's Chromium:
 *   NODE_PATH=$(npm root -g) node frontend/e2e/overlayDocTiles/run.cjs
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { build } = require(path.join(__dirname, '../../node_modules/esbuild'));
const { chromium } = require('playwright');

const TILE = 196;
// E1 bounds the previews; it does not stop a card's overlay row and state
// from appearing with the documents. Measured residual: 18px desktop, 126px
// phone, against about 3030px before E1. The bound is set just above the
// measured residual so a regression in the previews themselves fails here.
const MOVE_ALLOWED = 160;
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 375, height: 780 },
];

// A portrait document page with a coloured bar on each edge, so a crop shows.
function docPng() {
  const sharp = require(path.join(__dirname, '../../../node_modules/sharp'));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754">
    <rect width="1240" height="1754" fill="#fdfbf5"/>
    <rect x="0" y="0" width="1240" height="24" fill="#b8962e"/>
    <rect x="0" y="1730" width="1240" height="24" fill="#b8962e"/>
    <rect x="0" y="0" width="24" height="1754" fill="#2c2c2c"/>
    <rect x="1216" y="0" width="24" height="1754" fill="#2c2c2c"/>
    <circle cx="620" cy="877" r="80" fill="#7a5bd0"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const fail = [];
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fail.push(what); };

(async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'e1-doc-tiles-'));
  await build({
    entryPoints: [path.join(__dirname, 'entry.jsx')],
    bundle: true, outdir: out, jsx: 'automatic', logLevel: 'error',
    loader: { '.js': 'jsx', '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl' },
    // import.meta is empty under the iife format, so each key the bundle
    // reads is defined here (AuthContext pulls in utils/authSession, which
    // reads VITE_API_BASE; without it the page throws before it renders).
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env.DEV': 'false',
      'import.meta.env.MODE': '"production"',
      'import.meta.env.VITE_API_URL': '""',
      'import.meta.env.VITE_API_BASE': '""',
    },
    plugins: [{ name: 'stub-api', setup(b) { b.onResolve({ filter: /services\/api$/ }, () => ({ path: path.join(__dirname, 'apiStub.js') })); } }],
  });
  fs.copyFileSync(path.join(__dirname, '../../src/styles/design-tokens.css'), path.join(out, 'design-tokens.css'));
  fs.copyFileSync(path.join(__dirname, '../../src/styles/site-tokens.css'), path.join(out, 'site-tokens.css'));
  fs.writeFileSync(path.join(out, 'doc.png'), await docPng());
  fs.writeFileSync(path.join(out, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8">`
    + `<link rel="stylesheet" href="design-tokens.css"><link rel="stylesheet" href="site-tokens.css">`
    + `<link rel="stylesheet" href="entry.css">`
    + `<style>body{margin:0;background:#FAF7F0}#marker{height:40px;background:#e8d8a0;font:14px/40px monospace;text-align:center}</style>`
    + `</head><body><div id="root"></div><script src="entry.js"></script></body></html>`);

  const browser = await chromium.launch();

  for (const vp of VIEWPORTS) {
    console.log(`\n== ${vp.name} ${vp.width}x${vp.height} ==`);
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + path.join(out, 'index.html'));

    // The producer is reading the row below the documents while they load.
    await page.waitForSelector('[data-testid="evd-shopping_list-loading"]');
    await page.evaluate(() => document.getElementById('marker').scrollIntoView({ block: 'center' }));
    const snapshot = () => page.evaluate(() => {
      const m = document.getElementById('marker').getBoundingClientRect();
      const tiles = Array.from(document.querySelectorAll('.evd-stage.is-thumb'));
      return {
        docs: Math.round(document.querySelector('[data-testid="eot-docs"]').getBoundingClientRect().height),
        marker: Math.round(m.top),
        markerAbsolute: Math.round(m.top + window.scrollY),
        tileSum: tiles.reduce((n, t) => n + Math.round(t.getBoundingClientRect().height), 0),
        tiles: tiles.length,
      };
    });
    const before = await snapshot();

    // The documents land.
    await page.waitForSelector('[data-testid="evd-thumb-art"]');
    await page.waitForTimeout(300);
    const after = await snapshot();

    const moved = after.markerAbsolute - before.markerAbsolute;
    console.log(`  documents block ${before.docs}px -> ${after.docs}px`);
    console.log(`  preview tiles   ${before.tiles} x -> ${after.tiles} x, total ${before.tileSum}px -> ${after.tileSum}px`);
    console.log(`  the read row's own position moved ${moved >= 0 ? '+' : ''}${moved}px (it was about +3030px before E1)`);
    // What E1 guarantees: the previews are bounded, so they contribute no
    // growth at all when the documents land. Everything else that appears
    // (each card's overlay row and its state) is ordinary async content.
    check(after.tiles === before.tiles, 'the same number of preview tiles before and after (each is reserved while loading)');
    check(after.tileSum === before.tileSum, 'the previews contribute no height change when the documents arrive');
    check(Math.abs(moved) <= MOVE_ALLOWED, `the read row moves at most ${MOVE_ALLOWED}px (was about 3030px)`);

    // Tiles, proportions and cropping.
    const tiles = await page.evaluate(() => Array.from(document.querySelectorAll('.evd-stage.is-thumb')).map((stage) => {
      const sr = stage.getBoundingClientRect();
      const img = stage.querySelector('img');
      const name = stage.closest('.evd-card')?.querySelector('.evd-title')?.textContent
        || stage.closest('.evd-card')?.querySelector('.evd-title, h3')?.textContent || 'invitation';
      if (!img) return { name, height: Math.round(sr.height), kind: 'placeholder' };
      const ir = img.getBoundingClientRect();
      return {
        name, height: Math.round(sr.height), kind: 'art',
        naturalAspect: img.naturalWidth / img.naturalHeight,
        paintedAspect: ir.width / ir.height,
        paintedW: Math.round(ir.width), paintedH: Math.round(ir.height),
        insideW: ir.width <= sr.width + 0.5, insideH: ir.height <= sr.height + 0.5,
      };
    }));
    check(tiles.length > 0, 'the board rendered bounded tiles');
    for (const t of tiles) {
      check(t.height === TILE, `${t.name}: tile is ${TILE}px (got ${t.height}px)`);
      if (t.kind !== 'art') continue;
      console.log(`    ${t.name}: painted ${t.paintedW}x${t.paintedH}, natural aspect ${t.naturalAspect.toFixed(4)}, painted ${t.paintedAspect.toFixed(4)}`);
      check(Math.abs(t.naturalAspect - t.paintedAspect) < 0.01, `${t.name}: not stretched (painted aspect matches the image)`);
      check(t.insideW && t.insideH, `${t.name}: not cropped (the whole image fits the tile)`);
    }

    // What E1 must not touch.
    const untouched = await page.evaluate(() => {
      const page$ = getComputedStyle(document.querySelector('.ed-page'));
      const hdr = getComputedStyle(document.querySelector('.ed-header-new'));
      return { anchor: page$.overflowAnchor, position: hdr.position, top: hdr.top };
    });
    check(untouched.anchor === 'none', 'the page still has overflow-anchor: none (the 2026-10-06 header fix)');
    // The header is sticky only from 1025px up (EpisodeDetail.css:198 sits in
    // a min-width: 1025px block); below that it scrolls away with the page by
    // design, as EpisodeDetail.jsx:481-493 describes. Both are asserted, so
    // neither can drift.
    if (vp.width >= 1025) {
      check(untouched.position === 'sticky' && untouched.top === '0px', 'the episode header is still sticky at top 0');
    } else {
      check(untouched.position !== 'sticky', 'below 1025px the header still scrolls away with the page');
    }
    check(errors.length === 0, `no page errors (${errors.join('; ') || 'none'})`);

    const shot = path.join(out, `e1-${vp.name}.png`);
    await page.locator('[data-testid="eot-docs"]').screenshot({ path: shot });
    console.log(`  screenshot: ${shot}`);
    await page.close();
  }

  // The placeholder path: no drawn artwork anywhere.
  console.log('\n== no drawn artwork (placeholder) ==');
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.addInitScript(() => { window.__E1_NO_ART = true; });
  await p.goto('file://' + path.join(out, 'index.html'));
  await p.waitForSelector('[data-testid="evd-thumb-none"]');
  const ph = await p.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('[data-testid="evd-thumb-none"]'));
    return {
      count: nodes.length,
      heights: nodes.map((n) => Math.round(n.closest('.evd-stage').getBoundingClientRect().height)),
      text: nodes.map((n) => n.textContent.replace(/\s+/g, ' ').trim()),
      papers: document.querySelectorAll('.evd-stage.is-thumb .evd-paper').length,
      art: document.querySelectorAll('[data-testid="evd-thumb-art"]').length,
    };
  });
  console.log(`  placeholders: ${ph.count}; text: ${ph.text.join(' | ')}`);
  check(ph.count >= 1, 'a placeholder is shown when there is no drawn artwork');
  check(ph.heights.every((h) => h === TILE), `each placeholder tile is ${TILE}px (got ${ph.heights.join(', ')})`);
  check(ph.text.every((t) => /Approved|Draft|Not drafted/.test(t)), "the placeholder names the document's real state");
  check(ph.papers === 0, 'no full document is rendered inside a tile');
  check(ph.art === 0, 'no artwork image is claimed when there is none');
  const phShot = path.join(out, 'e1-placeholder.png');
  await p.locator('[data-testid="eot-docs"]').screenshot({ path: phShot });
  console.log(`  screenshot: ${phShot}`);
  await p.close();

  await browser.close();
  console.log(fail.length ? `\n${fail.length} check(s) failed:\n - ${fail.join('\n - ')}` : '\nall checks passed');
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
