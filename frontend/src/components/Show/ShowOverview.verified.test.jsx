/**
 * Producer Mode → Overview, the "Now producing" card: a production check
 * that could not be READ is not work LEFT (Evoni, 2026-12-20).
 *
 * The card used to take only `checks` from loadProductionChecks and throw the
 * loader's `read` record away, so for a signed-in non-admin — whose catalog
 * read is refused, which makes the Social & Content check unreadable — it
 * said "1 production check left." and offered "Continue: Social & Content",
 * a section that account cannot verify. The count and the percentage said
 * nothing about verification at all.
 *
 * Nothing here recounts anything: the three-way split is lib/episodeShell's
 * checklistReadability over the loader's own `read`, and the wording is
 * lib/episodeOverview's nextStep, both already used by the episode's own
 * Production tab. No read is added.
 *
 * The real ShowOverview. Only the HTTP client, the anchor-event read and
 * loadProductionChecks are replaced; the identity is the real one from
 * utils/authSession, driven by writing localStorage the way signing in does.
 */
import React from 'react';
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../../services/episodeEventsApi', () => ({ getEpisodeAnchorEvent: vi.fn() }));
vi.mock('../Episodes/EpisodeProductionChecklist', async (orig) => ({ ...(await orig()), loadProductionChecks: vi.fn() }));

import api from '../../services/api';
import ShowOverview from './ShowOverview';
import { CHECKLIST_SECTIONS, loadProductionChecks } from '../Episodes/EpisodeProductionChecklist';
import { CHECK_READS } from '../../lib/episodeShell';
import { syncIdentity } from '../../utils/authSession';

const LIVE = CHECKLIST_SECTIONS.filter((sec) => !sec.unavailableReason);
const ITEMS = LIVE.flatMap((sec) => sec.items);
const TOTAL = ITEMS.length;
/** Every loader read key any check is worked out from. */
const ALL_READS = [...new Set(Object.values(CHECK_READS).flat())];

/** Checks with everything ticked except the named ids. */
const doneExcept = (...ids) => Object.fromEntries(ITEMS.map((i) => [i.id, !ids.includes(i.id)]));
/** A loader `read` record holding every key except the named ones. */
const readWithout = (...missing) => {
  const read = { supplied: [] };
  for (const k of ALL_READS) if (!missing.includes(k)) read[k] = null;
  return read;
};

const EP1 = { id: 'ep-1', episode_number: 1, season_number: 1, status: 'in_build', title: 'Wearable Experiments', script_content: 'INT. STUDIO', season_context: { label: 'S1 · E1', slot_number: 1 } };
const EP2 = { id: 'ep-2', episode_number: 2, season_number: 1, status: 'in_build', title: 'Second Look', script_content: 'INT. LOFT' };

const ADMIN = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: ['ADMIN'] };
const HELPER = { sub: 'sub-helper-2', email: 'helper@example.invalid', groups: ['EDITOR'] };

const signIn = (account) => {
  localStorage.setItem('authToken', 'header.payload.signature');
  localStorage.setItem('user', JSON.stringify(account));
};
const switchAccount = async (account) => {
  await act(async () => { signIn(account); syncIdentity(); });
};

const renderIt = (props = {}) => render(
  <MemoryRouter>
    <ShowOverview showId="show-1" episodes={[EP1, EP2]} events={[]} goTo={vi.fn()} {...props} />
  </MemoryRouter>,
);

const card = () => screen.getByTestId('sov-producing');
/**
 * The card's checklist count. Read by its test id where the card offers one,
 * and otherwise by the class the card has always used — so these tests fail
 * on the WORDING, which is the defect, rather than on a missing hook.
 */
const count = () => {
  const el = within(card()).queryByTestId('sov-checklist-count') || card().querySelector('.pov-count');
  if (!el) throw new Error('the card shows no checklist count at all');
  return el.textContent.replace(/\s+/g, ' ').trim();
};
const why = () => within(card()).queryByTestId('sov-primary-why')?.textContent.replace(/\s+/g, ' ').trim() ?? null;
const primary = () => within(card()).getByTestId('sov-primary');
const bar = () => within(card()).getByRole('progressbar');

/** Wait until the card has a checklist count (the read has landed). */
const settled = async (expected) => waitFor(() => expect(count()).toMatch(expected), { timeout: 4000 });

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.get).mockReset().mockImplementation(async (url) => (url.endsWith('/season/roadmap') ? { data: { roadmap: null } } : { data: {} }));
  vi.mocked(loadProductionChecks).mockReset();
  signIn(ADMIN);
  syncIdentity();
});
afterEach(() => { localStorage.clear(); });

/* ------------------------------------------------------------------ *
 * 1. ADMIN: everything read, one genuinely incomplete check
 * ------------------------------------------------------------------ */
describe('an ADMIN whose reads all answered', () => {
  test('keeps the existing count, the existing action and "1 production check left."', async () => {
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('social_checklist'), read: readWithout(), linkedEvent: { id: 'ev-9', name: 'Studio Session' },
    });
    renderIt();
    await settled(/complete/);
    expect(count()).toBe(`${TOTAL - 1} of ${TOTAL} complete`);
    expect(why()).toBe('Next: 1 production check left.');
    expect(primary().textContent).toContain('Continue: Social & Content');
    expect(primary().getAttribute('data-step')).toBe('production');
  });

  test('every check verified complete: Open Results, and the plain count', async () => {
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept(), read: readWithout(), linkedEvent: null,
    });
    renderIt();
    await settled(/complete/);
    expect(count()).toBe(`${TOTAL} of ${TOTAL} complete`);
    expect(why()).toBe('Next: Every production check is done.');
    expect(primary().textContent).toContain('Open Results');
    expect(primary().getAttribute('data-step')).toBe('results');
  });
});

/* ------------------------------------------------------------------ *
 * 2. A signed-in non-admin: the catalog read is refused
 * ------------------------------------------------------------------ */
describe('a signed-in non-admin whose catalog read was refused', () => {
  const refusedCatalog = () => ({
    checks: doneExcept('social_checklist'),
    read: readWithout('socialAssets'),
    linkedEvent: { id: 'ev-9', name: 'Studio Session' },
  });

  test('the count names verified progress and the unverified check', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue(refusedCatalog());
    renderIt();
    await settled(/verified complete/);
    expect(count()).toContain(`${TOTAL - 1} of ${TOTAL} verified complete`);
    expect(count()).toContain('1 unverified');
  });

  test('the denominator is unchanged', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue(refusedCatalog());
    renderIt();
    await settled(/verified complete/);
    expect(count()).toContain(` of ${TOTAL} `);
  });

  test('nothing claims unfinished work: verification is named, not a check left', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue(refusedCatalog());
    renderIt();
    await settled(/verified complete/);
    expect(why()).toBe('Next: Every production check that could be read is done. 1 check could not be verified. Open the Checklist tab to check again.');
    expect(why()).not.toMatch(/production check(s)? left/);
  });

  test('the action is Open Checklist, never Continue into the section it cannot verify', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue(refusedCatalog());
    renderIt();
    await settled(/verified complete/);
    expect(primary().textContent).toContain('Open Checklist');
    expect(primary().textContent).not.toContain('Social & Content');
    expect(primary().getAttribute('href')).toBe('/episodes/ep-1?tab=checklist');
  });

  test('Results is never offered while verification is outstanding', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue(refusedCatalog());
    renderIt();
    await settled(/verified complete/);
    expect(primary().getAttribute('data-step')).not.toBe('results');
    expect(primary().textContent).not.toContain('Open Results');
    expect(primary().getAttribute('href')).not.toContain('tab=results');
  });

  test('the percentage is labelled as verified progress', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue(refusedCatalog());
    renderIt();
    await settled(/verified complete/);
    expect(bar().getAttribute('aria-label')).toMatch(/verified/i);
    // The number itself is unchanged: it is done over the same denominator.
    expect(bar().getAttribute('aria-valuenow')).toBe(String(Math.round(((TOTAL - 1) / TOTAL) * 100)));
  });
});

/* ------------------------------------------------------------------ *
 * 3. Mixed: some checks genuinely open, some unreadable
 * ------------------------------------------------------------------ */
describe('a mix of genuinely open checks and unreadable ones', () => {
  test('only the known incomplete checks are counted as work left', async () => {
    // arc_position and the rest of Episode Brief cannot be read; wardrobe_ready is open and readable.
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('arc_position', 'wardrobe_ready'),
      read: readWithout('brief'),
      linkedEvent: { id: 'ev-9', name: 'Studio Session' },
    });
    renderIt();
    await settled(/verified complete/);
    expect(why()).toBe('Next: 1 production check left. 1 check could not be verified.');
    expect(count()).toContain(`${TOTAL - 2} of ${TOTAL} verified complete`);
    expect(count()).toContain('1 unverified');
  });

  test('the recommended section is one it can actually verify', async () => {
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('arc_position', 'wardrobe_ready'),
      read: readWithout('brief'),
      linkedEvent: { id: 'ev-9', name: 'Studio Session' },
    });
    renderIt();
    await settled(/verified complete/);
    expect(primary().textContent).toContain('Continue: Wardrobe & Outfit');
    expect(primary().textContent).not.toContain('Episode Brief');
  });

  test('within one section, the step names an item that can be read', async () => {
    // scene_sets needs the sceneSets read (missing); scene_plan needs plan (present).
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('scene_sets', 'scene_plan'),
      read: readWithout('sceneSets'),
      linkedEvent: { id: 'ev-9', name: 'Studio Session' },
    });
    renderIt();
    await settled(/verified complete/);
    expect(primary().textContent).toContain('Continue: Scene Plan');
    // checklistFixTarget('scene_plan') leads to the planner, not the sets tab.
    expect(primary().getAttribute('href')).not.toContain('tab=scenes');
  });
});

/* ------------------------------------------------------------------ *
 * 4. Loading, failure, recovery
 * ------------------------------------------------------------------ */
describe('while the checklist is being read, when it fails, and when access returns', () => {
  test('loading claims no count, no percentage and no next step', async () => {
    let settle;
    vi.mocked(loadProductionChecks).mockImplementation(() => new Promise((res) => { settle = res; }));
    renderIt();
    await waitFor(() => expect(count()).toBe('Checking…'));
    expect(why()).toBeNull();
    expect(within(card()).queryByText(/%/)).toBeNull();
    await act(async () => { settle({ checks: doneExcept(), read: readWithout(), linkedEvent: null }); });
    await settled(/complete/);
  });

  test('a whole-checklist failure claims no count', async () => {
    vi.mocked(loadProductionChecks).mockRejectedValue(new Error('boom'));
    renderIt();
    await waitFor(() => expect(count()).toBe(''));
    expect(within(card()).queryByText(/of \d+ (verified )?complete/)).toBeNull();
  });

  test('access restored: the wording returns to the plain count', async () => {
    await switchAccount(HELPER);
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('social_checklist'), read: readWithout('socialAssets'), linkedEvent: null,
    });
    const { unmount } = renderIt();
    await settled(/verified complete/);
    unmount();
    // The same person is put back in the admin group and everything reads.
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept(), read: readWithout(), linkedEvent: null,
    });
    await switchAccount({ ...HELPER, groups: ['ADMIN'] });
    renderIt();
    await settled(/complete/);
    expect(count()).toBe(`${TOTAL} of ${TOTAL} complete`);
    expect(why()).toBe('Next: Every production check is done.');
    expect(primary().textContent).toContain('Open Results');
  });
});

/* ------------------------------------------------------------------ *
 * 5. Switching episodes, switching accounts, and a late answer
 * ------------------------------------------------------------------ */
describe('the record on screen belongs to this episode and this account', () => {
  test('one read per episode: nothing here adds a request', async () => {
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('social_checklist'), read: readWithout(), linkedEvent: null,
    });
    renderIt();
    await settled(/complete/);
    expect(vi.mocked(loadProductionChecks).mock.calls.length).toBe(1);
    const assetCalls = vi.mocked(api.get).mock.calls.filter(([u]) => /\/api\/v1\/assets/.test(u));
    // The card reads no catalog of its own; the Episode Assets strip below it does.
    expect(assetCalls.every(([u]) => /episode_id=/.test(u))).toBe(true);
  });

  test('switching episode shows that episode\'s record, not the previous one\'s', async () => {
    vi.mocked(loadProductionChecks).mockImplementation(async (ep) => (ep.id === 'ep-1'
      ? { checks: doneExcept('social_checklist'), read: readWithout('socialAssets'), linkedEvent: null }
      : { checks: doneExcept(), read: readWithout(), linkedEvent: null }));
    const { rerender } = renderIt({ episodes: [EP1] });
    await settled(/verified complete/);
    expect(count()).toContain('1 unverified');
    rerender(
      <MemoryRouter>
        <ShowOverview showId="show-1" episodes={[EP2]} events={[]} goTo={vi.fn()} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(count()).toBe(`${TOTAL} of ${TOTAL} complete`), { timeout: 4000 });
    expect(count()).not.toContain('unverified');
    expect(primary().textContent).toContain('Open Results');
  });

  test('a late answer for the previous episode does not overwrite the current one', async () => {
    const settles = {};
    vi.mocked(loadProductionChecks).mockImplementation((ep) => new Promise((res) => { settles[ep.id] = res; }));
    const { rerender } = renderIt({ episodes: [EP1] });
    await waitFor(() => expect(settles['ep-1']).toBeTypeOf('function'));
    rerender(
      <MemoryRouter>
        <ShowOverview showId="show-1" episodes={[EP2]} events={[]} goTo={vi.fn()} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(settles['ep-2']).toBeTypeOf('function'));
    await act(async () => { settles['ep-2']({ checks: doneExcept(), read: readWithout(), linkedEvent: null }); });
    await waitFor(() => expect(count()).toBe(`${TOTAL} of ${TOTAL} complete`), { timeout: 4000 });
    // The first episode's read lands afterwards: it must change nothing.
    await act(async () => { settles['ep-1']({ checks: doneExcept('social_checklist', 'wardrobe_ready'), read: readWithout('socialAssets'), linkedEvent: null }); });
    await new Promise((r) => setTimeout(r, 80));
    expect(count()).toBe(`${TOTAL} of ${TOTAL} complete`);
    expect(count()).not.toContain('unverified');
  });

  test('an ADMIN to non-admin switch on the same episode re-reads and never keeps the admin count', async () => {
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept(), read: readWithout(), linkedEvent: null,
    });
    renderIt();
    await settled(/complete/);
    expect(count()).toBe(`${TOTAL} of ${TOTAL} complete`);
    // Someone else signs in; their catalog read is refused.
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('social_checklist'), read: readWithout('socialAssets'), linkedEvent: null,
    });
    await switchAccount(HELPER);
    await waitFor(() => expect(count()).not.toBe(`${TOTAL} of ${TOTAL} complete`), { timeout: 4000 });
    expect(count()).toContain('verified complete');
    expect(count()).toContain('1 unverified');
    expect(primary().textContent).toContain('Open Checklist');
  });
});

/* ------------------------------------------------------------------ *
 * 6. Unrelated next-step priorities are untouched
 * ------------------------------------------------------------------ */
describe('the rest of the next step is unchanged', () => {
  test('an episode with no script still says Generate Script, whatever the read record says', async () => {
    vi.mocked(loadProductionChecks).mockResolvedValue({
      checks: doneExcept('social_checklist'), read: readWithout('socialAssets'), linkedEvent: null,
    });
    renderIt({ episodes: [{ ...EP1, script_content: '   ' }] });
    await waitFor(() => expect(primary().textContent).toContain('Generate Script'));
    expect(primary().getAttribute('href')).toBe('/episodes/ep-1?tab=scripts');
  });
});
