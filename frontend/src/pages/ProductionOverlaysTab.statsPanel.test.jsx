/**
 * Assets → Overlays and the stats panel (Task 3164, and Plan B2: Evoni,
 * 2026-12-01).
 *
 * The designation used to be a card action. It appeared on every overlay
 * with a picture, so the show's panel was something a producer took by
 * mis-click and discovered by clicking around; the 2026-11-30 narrowing cut
 * it to one card, and Plan B2 removes it entirely. Choosing the artwork,
 * placing the numbers and clearing the mark now happen in one Stats panel
 * setup section, driven by the authoritative `stats_panel_designations`
 * inventory the list endpoint reports.
 *
 * These are the same guarantees the card-action tests held -- the panel can
 * be configured, an unrelated overlay cannot take the designation, and a
 * configured master stays editable -- restated against the section, plus
 * what the section adds: the picker, the empty library, the confirmation
 * before clearing, and the legacy conflict.
 */
import { vi, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

import { readFileSync } from 'fs';
import { resolve } from 'path';
import api from '../services/api';
import ProductionOverlaysTab from './ProductionOverlaysTab';

const art = (id, name, over = {}) => ({
  id, name, category: 'production', generated: true,
  url: `https://x/${id}.png`, asset_id: `a-${id}`, stats_panel: null, ...over,
});
const SPOTS = [{ id: 's1', stat: 'coins', x: 10, y: 20, w: 20, h: 50 }];
const designation = (assetId, over = {}) => ({
  asset_id: assetId, overlay_type: 'stats_art', name: 'UI Overlay: Stats Art',
  url: 'https://x/stats_art.png', spots: 1, needs_position_review: false,
  updated_at: '2026-12-01T10:00:00.000Z', ...over,
});

/**
 * The library, the inventory, and the per-asset read the setup section uses
 * for a designation that is not one of the cards (#3993).
 *
 * `assets` maps an asset id to what GET /stats-panel/:assetId answers, so a
 * test can serve the authoritative row, an unusable one, or an error.
 */
const serve = ({ overlays = [], designations = [], assets = {} } = {}) => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/api/v1/ui-overlays/show-1') {
      return { data: { success: true, data: overlays, stats_panel_designations: designations } };
    }
    const m = url.match(/^\/api\/v1\/ui-overlays\/show-1\/stats-panel\/([^/?]+)$/);
    if (m) {
      const answer = assets[m[1]];
      if (!answer) {
        const err = new Error('not found');
        err.response = { status: 404, data: { success: false, error: 'That picture is not the stats panel.' } };
        throw err;
      }
      if (answer instanceof Error) throw answer;
      return { data: { success: true, data: answer } };
    }
    return { data: { success: true, data: {} } };
  });
};

/** What the new endpoint returns for one designated master. */
const panelRow = (assetId, over = {}) => ({
  id: assetId, asset_id: assetId, name: 'UI Overlay: Legacy panel art',
  url: 'https://x/legacy.png', overlay_type: 'legacy_panel_art', variant_label: null,
  stats_panel: { spots: SPOTS }, needs_position_review: false, ...over,
});

const LIBRARY = [
  art('stats_art', 'Stats Art'),
  art('coin_icon', 'Coin icon'),
  art('lower_third', 'Lower Third', { generated: false, url: null, asset_id: null }),
];

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  serve({ overlays: LIBRARY });
  vi.mocked(api.put).mockImplementation(async (url, body) => ({ data: { success: true, data: { asset_id: 'a-stats_art', spots: body.spots } } }));
});

// ── the designation is no longer a card action ──────────────────────────
test('no overlay card offers the designation any more, on any card', async () => {
  serve({ overlays: LIBRARY });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  for (const key of ['stats_art', 'coin_icon', 'lower_third']) {
    expect(screen.queryByTestId(`sol-panel-${key}`)).toBeNull();
  }
  expect(screen.queryByText(/Use as stats panel/i)).toBeNull();
  // The cards keep everything else.
  expect(screen.getByTestId('sol-upload-stats_art')).toBeTruthy();
});

test('and it is absent from a card even when that card holds the designation', async () => {
  serve({ overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } }), art('start_button', 'Start button')],
    designations: [designation('a-stats_art')] });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  expect(screen.queryByTestId('sol-panel-stats_art')).toBeNull();
  expect(screen.queryByTestId('sol-panel-start_button')).toBeNull();
});

// ── first-time setup, as a local draft ─────────────────────────────────
test('with nothing designated: the picker offers the show artwork, and nothing is saved until Save', async () => {
  serve({ overlays: LIBRARY });
  render(<ProductionOverlaysTab showId="show-1" />);
  expect((await screen.findByTestId('sps')).getAttribute('data-state')).toBe('none');
  expect(screen.getByTestId('sps-none')).toBeTruthy();

  fireEvent.click(screen.getByTestId('sps-choose'));
  const picker = screen.getByTestId('sps-picker');
  // Artwork with a picture, and never the one without.
  expect(within(picker).getByTestId('sps-pick-stats_art')).toBeTruthy();
  expect(within(picker).getByTestId('sps-pick-coin_icon')).toBeTruthy();
  expect(within(picker).queryByTestId('sps-pick-lower_third')).toBeNull();

  // Picking opens the editor and writes NOTHING yet.
  fireEvent.click(within(picker).getByTestId('sps-pick-stats_art'));
  expect(screen.getByTestId('stats-panel-editor')).toBeTruthy();
  expect(api.put).not.toHaveBeenCalled();

  // Only Save designates, and it carries the boxes in the same call.
  fireEvent.click(screen.getByTestId('stats-panel-add'));
  fireEvent.click(screen.getByTestId('stats-panel-save'));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith(
    '/api/v1/ui-overlays/show-1/stats-panel/a-stats_art',
    { spots: [expect.objectContaining({ stat: 'coins' })] },
  ));
});

test('cancelling the picker, and closing the editor, leave the show untouched', async () => {
  serve({ overlays: LIBRARY });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-choose'));
  fireEvent.click(screen.getByTestId('sps-pick-cancel'));
  expect(screen.queryByTestId('sps-picker')).toBeNull();
  expect(api.put).not.toHaveBeenCalled();

  // And opening the editor then closing it writes nothing either.
  fireEvent.click(screen.getByTestId('sps-choose'));
  fireEvent.click(screen.getByTestId('sps-pick-stats_art'));
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByTestId('stats-panel-editor')).toBeNull());
  expect(api.put).not.toHaveBeenCalled();
});

test('an empty library says so and points at New overlay instead of a picker', async () => {
  serve({ overlays: [art('lower_third', 'Lower Third', { generated: false, url: null, asset_id: null })] });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  expect(screen.getByTestId('sps-empty-library').textContent).toMatch(/New overlay/);
  expect(screen.queryByTestId('sps-choose')).toBeNull();
});

// ── one configured master ──────────────────────────────────────────────
test('a configured master shows its preview, its box count and its editor', async () => {
  serve({ overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } })],
    designations: [designation('a-stats_art', { spots: 1 })] });
  render(<ProductionOverlaysTab showId="show-1" />);
  expect((await screen.findByTestId('sps')).getAttribute('data-state')).toBe('configured');
  const row = screen.getByTestId('sps-master-a-stats_art');
  expect(within(row).getByTestId('sps-spots-a-stats_art').textContent).toBe('1 number box');
  expect(within(row).getByRole('img').getAttribute('src')).toBe('https://x/stats_art.png');
  expect(screen.queryByTestId('sps-conflict')).toBeNull();

  fireEvent.click(screen.getByTestId('sps-edit-a-stats_art'));
  expect(screen.getByTestId('stats-panel-editor')).toBeTruthy();
});

test('a master needing position review says so on its row', async () => {
  serve({ overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS, needs_position_review: true } })],
    designations: [designation('a-stats_art', { needs_position_review: true })] });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  expect(screen.getByTestId('sps-review-a-stats_art').textContent).toMatch(/art was replaced after these boxes/);
});

// ── clearing, with a confirmation ──────────────────────────────────────
test('clearing asks first, says what goes, and only then writes', async () => {
  serve({ overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } })],
    designations: [designation('a-stats_art', { spots: 1 })] });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');

  fireEvent.click(screen.getByTestId('sps-clear-a-stats_art'));
  const confirm = screen.getByTestId('sps-confirm');
  expect(confirm.getAttribute('role')).toBe('alertdialog');
  expect(screen.getByTestId('sps-confirm-what').textContent).toMatch(/1 number box will be removed/);
  expect(screen.getByTestId('sps-confirm-what').textContent).toMatch(/picture itself stays in the library/);
  expect(api.put).not.toHaveBeenCalled();

  // Declining writes nothing.
  fireEvent.click(screen.getByTestId('sps-confirm-no'));
  expect(screen.queryByTestId('sps-confirm')).toBeNull();
  expect(api.put).not.toHaveBeenCalled();

  // Confirming clears through the existing API, with spots null.
  fireEvent.click(screen.getByTestId('sps-clear-a-stats_art'));
  fireEvent.click(screen.getByTestId('sps-confirm-yes'));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/a-stats_art', { spots: null }));
});

test('after clearing, the inventory is re-read rather than patched locally', async () => {
  serve({ overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } })],
    designations: [designation('a-stats_art')] });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  const before = vi.mocked(api.get).mock.calls.filter((c) => c[0] === '/api/v1/ui-overlays/show-1').length;

  // The server now reports no designation.
  vi.mocked(api.put).mockResolvedValue({ data: { success: true, data: { asset_id: 'a-stats_art', spots: null } } });
  fireEvent.click(screen.getByTestId('sps-clear-a-stats_art'));
  fireEvent.click(screen.getByTestId('sps-confirm-yes'));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  serve({ overlays: [art('stats_art', 'Stats Art')] });

  await waitFor(() => {
    const after = vi.mocked(api.get).mock.calls.filter((c) => c[0] === '/api/v1/ui-overlays/show-1').length;
    expect(after).toBeGreaterThan(before);
  });
});

// ── the legacy conflict ────────────────────────────────────────────────
test('two live designations: both shown, the effective one named, nothing chosen', async () => {
  serve({
    overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } })],
    designations: [
      designation('a-new', { name: 'UI Overlay: Newer art', updated_at: '2026-12-01T12:00:00.000Z', spots: 2 }),
      designation('a-old', { name: 'UI Overlay: Older art', updated_at: '2026-11-01T09:00:00.000Z', spots: 3 }),
    ],
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  expect((await screen.findByTestId('sps')).getAttribute('data-state')).toBe('conflict');
  expect(screen.getByTestId('sps-conflict').textContent).toMatch(/2 pictures marked as the\s+stats panel/);
  // Both rows, with their own box counts preserved.
  expect(screen.getByTestId('sps-spots-a-new').textContent).toBe('2 number boxes');
  expect(screen.getByTestId('sps-spots-a-old').textContent).toBe('3 number boxes');
  // The one the backend would resolve to is named -- and only that one.
  expect(screen.getByTestId('sps-conflict-note').textContent).toMatch(/Newer art/);
  expect(screen.getByTestId('sps-effective-a-new')).toBeTruthy();
  expect(screen.queryByTestId('sps-effective-a-old')).toBeNull();
  // Nothing was chosen, cleared or replaced on its own.
  expect(api.put).not.toHaveBeenCalled();
  // And no new setup action is offered that would add a third.
  expect(screen.queryByTestId('sps-choose')).toBeNull();
  expect(screen.queryByTestId('sps-picker')).toBeNull();
});

test('an exact timestamp tie is settled by asset id, the way the backend settles it', async () => {
  // #3992: findPanel is now ORDER BY updated_at DESC, id DESC, so a tie has a
  // determined winner. Before the tiebreaker this said the master could not
  // be told from here, which was true then and would be false now.
  const same = '2026-12-01T12:00:00.000Z';
  serve({
    overlays: [],
    designations: [
      // Served in the order the inventory produces: id descending on a tie.
      designation('a-two', { name: 'UI Overlay: Two', updated_at: same }),
      designation('a-one', { name: 'UI Overlay: One', updated_at: same }),
    ],
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  // Named, not hedged, and it is the higher asset id.
  expect(screen.getByTestId('sps-conflict-note').textContent).toMatch(/Two/);
  expect(screen.getByTestId('sps-effective-a-two')).toBeTruthy();
  expect(screen.queryByTestId('sps-effective-a-one')).toBeNull();
  // The old hedge is gone.
  expect(screen.queryByTestId('sps-ambiguous')).toBeNull();
  // Still a conflict, and still nothing cleared for the producer.
  expect(screen.getByTestId('sps').getAttribute('data-state')).toBe('conflict');
  expect(screen.getByTestId('sps-conflict').textContent).toMatch(/2 pictures marked as the\s+stats panel/);
  expect(api.put).not.toHaveBeenCalled();
});

test('Producer Mode names the master the backend resolves, for every ordering case', async () => {
  // The inventory arrives already sorted the way findPanel resolves
  // (updated_at DESC, id DESC). effectiveMaster takes the first entry, so
  // these cases pin the agreement rather than re-deriving the order here.
  const { effectiveMaster } = await import('../components/StatsPanel/StatsPanelSetup');
  const d = (asset_id, updated_at) => ({ asset_id, updated_at, name: asset_id, url: 'u', spots: 1 });

  // The Sunday/Monday counterexample that String(Date) sorting got wrong.
  expect(effectiveMaster([d('a-mon', '2026-12-07T10:00:00.000Z'), d('a-sun', '2026-12-06T10:00:00.000Z')]).master.asset_id)
    .toBe('a-mon');
  // 800 ms apart: the millisecond that String(Date) threw away.
  expect(effectiveMaster([d('a-late', '2026-12-01T10:00:00.900Z'), d('a-early', '2026-12-01T10:00:00.100Z')]).master.asset_id)
    .toBe('a-late');
  // An exact tie: settled, not hedged.
  const same = '2026-12-01T10:00:00.000Z';
  expect(effectiveMaster([d('a-zzz', same), d('a-aaa', same)]).master.asset_id).toBe('a-zzz');
  // One designation, and none.
  expect(effectiveMaster([d('a-only', same)]).master.asset_id).toBe('a-only');
  expect(effectiveMaster([]).master).toBeNull();
  expect(effectiveMaster().master).toBeNull();
});

test('a designation that is not a library card opens the SAME editor, with its saved boxes', async () => {
  // #3993. Before this, the row said its boxes could not be changed anywhere.
  serve({
    overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } })],
    designations: [
      designation('a-stats_art', { updated_at: '2026-12-01T12:00:00.000Z' }),
      designation('a-orphan', { name: 'UI Overlay: legacy_panel_art', updated_at: '2026-11-01T09:00:00.000Z', spots: 4 }),
    ],
    assets: { 'a-orphan': panelRow('a-orphan', { stats_panel: { spots: [...SPOTS, { id: 's2', stat: 'reputation', x: 40, y: 20, w: 20, h: 50 }] } }) },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');

  // The old dead end is gone, and nothing says the boxes cannot be changed.
  expect(screen.queryByTestId('sps-not-editable-a-orphan')).toBeNull();
  expect(screen.getByTestId('sps').textContent).not.toMatch(/cannot be changed on this screen/);

  fireEvent.click(screen.getByTestId('sps-edit-offlist-a-orphan'));

  // The one existing editor, with the real boxes -- not an empty list.
  await waitFor(() => expect(screen.getByTestId('stats-panel-editor')).toBeTruthy());
  expect(screen.getAllByTestId('stats-panel-row')).toHaveLength(2);
  expect(api.get).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/a-orphan');
  // Opening edits nothing.
  expect(api.put).not.toHaveBeenCalled();
});

test('a designation on a VARIANT opens the same way', async () => {
  serve({
    overlays: [art('stats_art', 'Stats Art')],          // the primary, undesignated
    designations: [designation('a-variant', { name: 'UI Overlay: Stats Art alt', spots: 1 })],
    assets: { 'a-variant': panelRow('a-variant', { variant_label: 'alt', overlay_type: 'stats_art' }) },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-edit-offlist-a-variant'));
  await waitFor(() => expect(screen.getByTestId('stats-panel-editor')).toBeTruthy());
  expect(screen.getAllByTestId('stats-panel-row')).toHaveLength(SPOTS.length);
  expect(api.put).not.toHaveBeenCalled();
});

test('a load failure says so and does NOT open an empty editor', async () => {
  const boom = new Error('nope');
  boom.response = { status: 500, data: { success: false, error: 'Could not read that picture' } };
  serve({
    overlays: [],
    designations: [designation('a-orphan', { name: 'UI Overlay: legacy', spots: 4 })],
    assets: { 'a-orphan': boom },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-edit-offlist-a-orphan'));
  // The producer is told, and the editor never mounts: an empty editor would
  // wipe the four boxes on its first save.
  // The flash is the page's toast (role=status), not a testid.
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Could not read that picture/));
  expect(screen.queryByTestId('stats-panel-editor')).toBeNull();
  expect(api.put).not.toHaveBeenCalled();
  // The designation is still there, untouched.
  expect(screen.getByTestId('sps-spots-a-orphan').textContent).toBe('4 number boxes');
});

test('regression: a reply carrying only a spot COUNT cannot initialise the editor', async () => {
  // The data-loss guard. An inventory entry has `spots` as a number and no
  // `stats_panel` at all; if that ever reached the editor it would start from
  // [] and the next save would erase the configuration.
  serve({
    overlays: [],
    designations: [designation('a-orphan', { name: 'UI Overlay: legacy', spots: 4 })],
    // Deliberately the inventory shape, as if the wrong thing were served.
    assets: { 'a-orphan': { asset_id: 'a-orphan', name: 'UI Overlay: legacy', url: 'https://x/l.png', spots: 4 } },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-edit-offlist-a-orphan'));
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/could not be read|Could not open/i));
  expect(screen.queryByTestId('stats-panel-editor')).toBeNull();
  expect(api.put).not.toHaveBeenCalled();
});

test('malformed saved boxes: the editor stays shut and nothing is written', async () => {
  // Evoni, 2026-12-02. The server now refuses a designated row whose saved
  // spots are not a list (422 PANEL_SPOTS_UNREADABLE) instead of handing back
  // []. Were it to hand back [], this editor would open on an empty
  // configuration it could not read and the first save would overwrite the
  // stored one.
  const unreadable = new Error('unreadable');
  unreadable.response = {
    status: 422,
    data: {
      success: false,
      code: 'PANEL_SPOTS_UNREADABLE',
      error: 'The saved number boxes on this picture could not be read, so it cannot be opened for editing. '
        + 'The stored configuration has been left exactly as it is.',
    },
  };
  serve({
    overlays: [],
    designations: [designation('a-orphan', { name: 'UI Overlay: legacy', spots: 4 })],
    assets: { 'a-orphan': unreadable },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-edit-offlist-a-orphan'));

  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/could not be read/));
  expect(screen.getByRole('status').textContent).toMatch(/left exactly as it is/);
  // The two things that matter: no editor, and no write.
  expect(screen.queryByTestId('stats-panel-editor')).toBeNull();
  expect(api.put).not.toHaveBeenCalled();
  // The designation and its reported box count are untouched.
  expect(screen.getByTestId('sps-spots-a-orphan').textContent).toBe('4 number boxes');
  expect(screen.getByTestId('sps-clear-a-orphan')).toBeTruthy();
});

test('a genuinely empty saved configuration DOES open, with no rows', async () => {
  // The other half of the same distinction: [] is a valid saved state, so it
  // must still open -- refusing it would make a legitimate master
  // uneditable.
  serve({
    overlays: [],
    designations: [designation('a-orphan', { name: 'UI Overlay: legacy', spots: 0 })],
    assets: { 'a-orphan': panelRow('a-orphan', { stats_panel: { spots: [] } }) },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-edit-offlist-a-orphan'));
  await waitFor(() => expect(screen.getByTestId('stats-panel-editor')).toBeTruthy());
  expect(screen.queryAllByTestId('stats-panel-row')).toHaveLength(0);
  // Opening it wrote nothing; a save is the producer's deliberate act.
  expect(api.put).not.toHaveBeenCalled();
});

test('the picker still opens undesignated artwork, which has no stats_panel at all', async () => {
  // Requirement 4. The picker is the card path and does not go through the
  // per-asset read; it must keep working for artwork that is not yet a
  // master, which is how the first configuration is ever placed.
  serve({ overlays: [art('stats_art', 'Stats Art'), art('coin_icon', 'Coin icon')], designations: [] });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  fireEvent.click(screen.getByTestId('sps-choose'));
  fireEvent.click(screen.getByTestId('sps-pick-stats_art'));
  await waitFor(() => expect(screen.getByTestId('stats-panel-editor')).toBeTruthy());
  expect(screen.queryAllByTestId('stats-panel-row')).toHaveLength(0);
  // No per-asset read was needed, and nothing was saved by opening.
  expect(api.get).not.toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/a-stats_art');
  expect(api.put).not.toHaveBeenCalled();
});

test('a designation with no usable picture still says so, and still opens', async () => {
  serve({
    overlays: [art('stats_art', 'Stats Art', { stats_panel: { spots: SPOTS } })],
    designations: [
      designation('a-stats_art', { updated_at: '2026-12-01T12:00:00.000Z' }),
      designation('a-broken', { name: 'UI Overlay: broken', url: null, updated_at: '2026-11-01T09:00:00.000Z' }),
    ],
    assets: { 'a-broken': panelRow('a-broken', { url: null }) },
  });
  render(<ProductionOverlaysTab showId="show-1" />);
  await screen.findByTestId('sps');
  // The picture note is unchanged, and does not tell the producer to clear.
  expect(screen.getByTestId('sps-no-image-a-broken').textContent).toMatch(/no usable picture/);
  expect(screen.getByTestId('sps-no-image-a-broken').textContent).toMatch(/number boxes are kept/);
  expect(screen.getByTestId('sps-no-image-a-broken').textContent).not.toMatch(/clear/i);
  // The healthy card one is still editable by the card path.
  expect(screen.getByTestId('sps-edit-a-stats_art')).toBeTruthy();
  // Nothing was cleared or replaced.
  expect(api.put).not.toHaveBeenCalled();
  for (const id of ['a-stats_art', 'a-broken']) {
    expect(screen.getByTestId(`sps-master-${id}`)).toBeTruthy();
    expect(screen.getByTestId(`sps-clear-${id}`)).toBeTruthy();
  }
});

test('the Sizes help still gives the stats panel master', async () => {
  render(<ProductionOverlaysTab showId="show-1" />);
  fireEvent.click(await screen.findByTestId('sol-sizes-toggle'));
  expect(screen.getByTestId('sol-sizes').textContent).toMatch(/Stats panel: 1920 × 220 px, transparent, the 1600 × 180 design centred/);
});

// ── requirement 8: the section on a phone (tested at 375px, the house width) ──
describe('the setup section at 375px', () => {
  const css = readFileSync(resolve(__dirname, 'ProductionOverlaysTab.css'), 'utf8');
  const sps = css.slice(css.indexOf('.sps {'));

  test('a designation row stacks, so a long name never pushes a button off the edge', () => {
    expect(sps).toMatch(/@media \(max-width: 560px\)[\s\S]*\.sps-row \{ flex-direction: column; \}/);
    expect(sps).toMatch(/\.sps-thumb \{ width: 100%;/);
  });

  test('the picker and the confirmation keep their controls reachable', () => {
    const phone = sps.slice(sps.indexOf('@media (max-width: 560px)'));
    expect(phone).toMatch(/\.sps-row-actions \{ flex-direction: row; flex-wrap: wrap; width: 100%; \}/);
    expect(phone).toMatch(/\.sps-pick \{ width: 100%; \}/);
    // The confirm buttons wrap at every width rather than only on a phone.
    expect(sps).toMatch(/\.sps-confirm-actions \{[^}]*flex-wrap: wrap/);
  });

  test('nothing in the section sets a fixed width that could overflow a 375px page', () => {
    const upToMedia = sps.slice(0, sps.indexOf('@media'));
    // The one fixed width is the preview tile, and the phone rule above
    // replaces it with 100%.
    const widths = [...upToMedia.matchAll(/(?:^|[^-\w])width: ([^;]+);/g)].map((m) => m[1].trim());
    expect(widths).toEqual(['92px']);
    // `min-width: 0` is the opposite of a risk -- it is what lets a flex
    // child shrink instead of forcing the row wider than the page. What
    // would overflow is a non-zero floor, so only that is forbidden.
    const floors = [...upToMedia.matchAll(/min-width: ([^;]+);/g)].map((m) => m[1].trim());
    expect(floors.filter((v) => v !== '0')).toEqual([]);
  });

  test('the warning text wraps rather than truncating', () => {
    expect(sps).toMatch(/\.sps-warn \{[\s\S]*?align-items: flex-start/);
    expect(sps).not.toMatch(/\.sps-warn \{[^}]*white-space: nowrap/);
  });
});
