/**
 * The episode page at phone width (Evoni, 2026-10-05: "alignment is off"):
 * the sticky episode header sits under the app's sticky top bar, not behind
 * it; the Production sub-tabs keep each label on one line and scroll
 * sideways; the wardrobe's slots column takes the full width once it wraps.
 * Checked in a browser at 375 and 1440px; these pin the rules.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const read = (p) => readFileSync(resolve(__dirname, p), 'utf8');
const css = read('EpisodeDetail.css');
const page = read('EpisodeDetail.jsx');
const header = read('../components/Header.jsx');
const game = read('../components/EpisodeWardrobeGameplay.jsx');

describe('episode page layout at phone width', () => {
  test('the episode header sticks under the app top bar, whose height Header publishes', () => {
    expect(css).toMatch(/@media \(max-width: 1279px\) \{\s*\.ed-header-new \{ top: var\(--app-header-h, 0px\); \}/);
    expect(header).toMatch(/setProperty\('--app-header-h'/);
    expect(header).toMatch(/<header className="header" ref=\{headerRef\}>/);
  });

  test('the Production sub-tabs keep one line each and scroll sideways (in their groups, on a phone)', () => {
    // One sliding line (Evoni, 2026-11-03): dragged, swiped or wheeled (useSideScroll).
    expect(page).toMatch(/data-testid="ed-subtabs" ref=\{pillsRef\} className=\{`ed-subpills\$\{groups\.some\(\(g\) => g\.group\) \? ' is-grouped' : ''\} \$\{pillsScroll\}`\}/);
    expect(css).toMatch(/\.ed-subpills\.is-grouped \{ gap: 6px 18px; flex-wrap: nowrap; overflow-x: auto; \}/);
    expect(css).toMatch(/\.ed-subpills \{[^}]*overflow-x: auto;/);
    expect(css).toMatch(/\.ed-page\.ed-studio \.ed-subpills\.is-grouped \{ flex-wrap: nowrap; overflow-x: auto; \}/);
    expect(css).toMatch(/\.ed-subpill \{[^}]*flex-shrink: 0;\s*white-space: nowrap;/);
  });

  test('the slots column grows to the full width once it wraps', () => {
    expect(game).toMatch(/slotsPanel: \{ flex: '1 1 250px'/);
    expect(game).toMatch(/browsePanel: \{ flex: '999 1 280px'/);
  });

  // Scroll audit, 2026-12-03, measured in a browser at 375 to 1440px: the
  // header flipped between full and compact every frame while scrolling.
  test('the header does not chase the scroll: no anchoring on the page scroller, the full height read at once, the spacer set with the switch', () => {
    expect(css).toMatch(/html:has\(\.ed-page\), body:has\(\.ed-page\) \{ overflow-anchor: none; \}/);
    expect(page).toMatch(/let switchedAt = -Infinity;/);
    expect(page).toMatch(/useLayoutEffect\(\(\) => \{[\s\S]*?spacer\.style\.height = headerCompact \? `\$\{Math\.max\(0, full - headerCompactHRef\.current\)\}px` : '0px';\s*\}, \[headerCompact\]\);/);
  });
});
