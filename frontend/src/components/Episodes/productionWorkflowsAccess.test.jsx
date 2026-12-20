/**
 * Phase 2 — consumers 8, 9, 10 and 11: the production workflows
 * (Evoni, 2026-12-19).
 *
 * These are the ones that were telling Evoni about her own work. A refused
 * catalog read used to read as "this step is not done", "no episode videos
 * uploaded", "nothing to add" and "no images for this episode yet". What must
 * hold now:
 *   - a refused or failed read is never counted as work not done, and never as
 *     missing files;
 *   - independently verified completion stands: a check the to-do list proved
 *     done stays done even when the file read is refused;
 *   - when completion cannot be determined the person is told "Could not
 *     verify.";
 *   - progress totals are not made to look worse by a closed file list;
 *   - saved work is never overwritten: the manual video URL, the placements
 *     already made and the other asset tabs keep working.
 *
 * The real components and the real helpers; only the HTTP client and the
 * anchor-event read are replaced. No network.
 */
import { vi, describe, test, expect, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../../services/episodeEventsApi', () => ({ getEpisodeAnchorEvent: vi.fn(async () => null) }));

import api from '../../services/api';
import { loadProductionChecks, assetReadNote } from './EpisodeProductionChecklist';
import { checklistReadability, CHECK_READS } from '../../lib/episodeShell';
import { COULD_NOT_VERIFY, CATALOG_FAILURE_SENTENCES } from '../../utils/authGroups';
import ProductionCoveragePanel from './ProductionCoveragePanel';
import TimelinePlacementsSection from '../episode/TimelinePlacementsSection';
import ShowOverview from '../Show/ShowOverview';

const httpError = (status, data = {}) => ({ message: `Request failed with status code ${status}`, response: { status, data } });
const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });

const CASES = [
  ['access restricted (403)', () => httpError(403, { error: 'Admin access required', code: 'AUTH_GROUP_REQUIRED' }), 'restricted'],
  ['session expired (401)', () => httpError(401, { error: 'Unauthorized', code: 'AUTH_REQUIRED' }), 'session'],
  ['server failure (500)', () => httpError(500, { error: 'Failed to get assets' }), 'server'],
  ['network failure', () => networkError(), 'network'],
];

beforeEach(() => { api.get.mockReset(); });

/* ──────────────────────────────────────────────────────────────────────────
 * Consumer 8 — the production checklist
 * ────────────────────────────────────────────────────────────────────────── */
describe('EpisodeProductionChecklist (consumer 8)', () => {
  const EPISODE = { id: 'ep-1', episode_number: 7, title: 'The Gala' };

  /**
   * Every read the checklist makes answers with something harmless; the
   * catalog read (SOCIAL_CHECKLIST assets) answers as the test asks, and the
   * social to-do read answers with `tasks`.
   */
  const answers = ({ assets, tasks = [] }) => async (url) => {
    if (url.startsWith('/api/v1/assets')) {
      if (assets instanceof Error || assets?.response || assets?.message) throw assets;
      return { data: { data: assets || [] } };
    }
    if (url.includes('/todo/social')) return { data: { social_tasks: tasks } };
    if (url.includes('/plan')) return { data: { data: { beats: [] } } };
    if (url.includes('/scene-sets')) return { data: { data: [] } };
    if (url.includes('/slot-coverage')) return { data: { data: {} } };
    return { data: { data: [] } };
  };

  test('assetReadNote says "Could not verify." and then why', () => {
    expect(assetReadNote(httpError(403, { code: 'AUTH_GROUP_REQUIRED' })))
      .toMatch(new RegExp(`^${COULD_NOT_VERIFY} `));
    expect(assetReadNote(httpError(500, { error: 'Failed to get assets' })))
      .toBe(`${COULD_NOT_VERIFY} ${CATALOG_FAILURE_SENTENCES.server}`);
    // Nothing at all to go on still says the same first thing.
    expect(assetReadNote(null)).toBe(COULD_NOT_VERIFY);
  });

  test.each(CASES)('%s: the check is unreadable, not incomplete, and says Could not verify.', async (_n, make) => {
    api.get.mockImplementation(await answers({ assets: make() }));
    const { checks, notes, read } = await loadProductionChecks(EPISODE, null, {});

    expect(checks.social_checklist).toBe(false);
    expect(notes.social_checklist.startsWith(COULD_NOT_VERIFY)).toBe(true);
    // The read key is deliberately absent, which is what makes the check
    // "couldn't be checked" rather than "not done".
    expect(Object.prototype.hasOwnProperty.call(read, 'socialAssets')).toBe(false);
    expect(CHECK_READS.social_checklist).toContain('socialAssets');

    const sections = [{ id: 's', items: [{ id: 'social_checklist', required: true }] }];
    const readability = checklistReadability(checks, sections, read, { hasShow: false });
    expect(readability.unreadableIds).toContain('social_checklist');
    expect(readability.incomplete).toBe(0);
  });

  test('a closed file list does not make the progress totals look worse', async () => {
    const sections = [{ id: 's', items: [{ id: 'social_checklist', required: true }] }];

    api.get.mockImplementation(await answers({ assets: [] }));
    const answered = await loadProductionChecks(EPISODE, null, {});
    const answeredReadability = checklistReadability(answered.checks, sections, answered.read, { hasShow: false });

    api.get.mockImplementation(await answers({ assets: httpError(403, { code: 'AUTH_GROUP_REQUIRED' }) }));
    const refused = await loadProductionChecks(EPISODE, null, {});
    const refusedReadability = checklistReadability(refused.checks, sections, refused.read, { hasShow: false });

    // A real empty answer is work not done; a refusal is not counted that way.
    expect([answeredReadability.incomplete, answeredReadability.unreadable]).toEqual([1, 0]);
    expect([refusedReadability.incomplete, refusedReadability.unreadable]).toEqual([0, 1]);
    expect(refusedReadability.done).toBe(answeredReadability.done);
  });

  test('independently verified completion stands: a proven to-do keeps the check done and drops the note', async () => {
    api.get.mockImplementation(await answers({
      assets: httpError(403, { code: 'AUTH_GROUP_REQUIRED' }),
      tasks: [{ id: 't1', title: 'Post the gala carousel' }],
    }));
    const { checks, notes, read } = await loadProductionChecks(EPISODE, null, {});
    expect(checks.social_checklist).toBe(true);
    expect(notes.social_checklist).toBeUndefined();
    expect(read.socialTasks).toHaveLength(1);
  });

  test('a successful read is still reported as a plain answer, with no note', async () => {
    api.get.mockImplementation(await answers({ assets: [{ id: 'a1', asset_type: 'SOCIAL_CHECKLIST' }] }));
    const { checks, notes, read } = await loadProductionChecks(EPISODE, null, {});
    expect(checks.social_checklist).toBe(true);
    expect(notes.social_checklist).toBeUndefined();
    expect(read.socialAssets).toHaveLength(1);
  });

  test('the note never carries raw server or database text', async () => {
    api.get.mockImplementation(await answers({
      assets: httpError(500, { error: 'Failed to get assets', message: 'relation "asset_labels" does not exist' }),
    }));
    const { notes } = await loadProductionChecks(EPISODE, null, {});
    for (const leak of ['asset_labels', 'relation', 'Failed to get assets']) {
      expect(notes.social_checklist).not.toContain(leak);
    }
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * Consumer 9 — the production coverage panel's clip form
 * ────────────────────────────────────────────────────────────────────────── */
describe('ProductionCoveragePanel clip form (consumer 9)', () => {
  const COVERAGE = {
    required: 2, met: 1, untracked: 0, covered: 1, total: 2,
    // `indicator` must be one of the panel's own performer keys for the
    // "Attach clip" button to be offered.
    next: { beat_number: 4, beat_name: 'The Arrival', label: 'Lala clip', indicator: 'character' },
    beats: [{ beat_number: 4, beat_name: 'The Arrival' }],
  };
  const VIDEO = { id: 'v1', name: 'Arrival take 2', media_type: 'video' };

  const answers = (assets) => async (url) => {
    if (url.includes('production-coverage')) return { data: { data: COVERAGE } };
    if (url.includes('performance-clips')) return { data: { data: [] } };
    if (url.startsWith('/api/v1/assets')) {
      if (assets?.response || assets?.message) throw assets;
      return { data: { data: assets || [] } };
    }
    return { data: { data: [] } };
  };

  const openClipForm = async () => {
    fireEvent.click(await screen.findByTestId('coverage-attach-next'));
    return screen.findByTestId('clip-asset');
  };

  test('a successful empty read still says no episode videos were uploaded', async () => {
    api.get.mockImplementation(answers([]));
    render(<ProductionCoveragePanel episodeId="ep-1" />);
    const select = await openClipForm();
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.querySelector('option').textContent).toBe('No episode videos uploaded');
    expect(screen.queryByTestId('clip-asset-access-notice')).toBeNull();
  });

  test('a successful populated read offers the videos', async () => {
    api.get.mockImplementation(answers([VIDEO]));
    render(<ProductionCoveragePanel episodeId="ep-1" />);
    const select = await openClipForm();
    await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(2));
    expect(select.textContent).toContain('Arrival take 2');
    expect(screen.queryByTestId('clip-asset-access-notice')).toBeNull();
  });

  test.each(CASES)('%s says why, and never that no videos were uploaded', async (_n, make, kind) => {
    api.get.mockImplementation(answers(make()));
    render(<ProductionCoveragePanel episodeId="ep-1" />);
    await openClipForm();
    const notice = await screen.findByTestId('clip-asset-access-notice');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText('No episode videos uploaded')).toBeNull();
    expect(screen.getByTestId('clip-asset').querySelector('option').textContent)
      .toBe('Videos could not be read — use a URL');
  });

  test('the manual video URL still works when the catalog is refused, so the clip can still be attached', async () => {
    api.get.mockImplementation(answers(httpError(403, { code: 'AUTH_GROUP_REQUIRED' })));
    render(<ProductionCoveragePanel episodeId="ep-1" />);
    await openClipForm();
    await screen.findByTestId('clip-asset-access-notice');

    const url = screen.getByTestId('clip-url');
    expect(url.disabled).toBe(false);
    fireEvent.change(url, { target: { value: 'https://example.invalid/take-2.mp4' } });
    expect(url.value).toBe('https://example.invalid/take-2.mp4');
  });

  test('the coverage summary itself is untouched by a refused catalog read', async () => {
    api.get.mockImplementation(answers(httpError(403, { code: 'AUTH_GROUP_REQUIRED' })));
    render(<ProductionCoveragePanel episodeId="ep-1" />);
    expect((await screen.findByTestId('coverage-summary')).textContent)
      .toContain('1 of 2 required ready');
    expect(screen.queryByTestId('coverage-failed')).toBeNull();
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * Consumer 10 — the timeline placements section
 * ────────────────────────────────────────────────────────────────────────── */
describe('TimelinePlacementsSection (consumer 10)', () => {
  const PLACEMENT = {
    id: 'p1', asset_id: 'a9', duration: 3, placement_type: 'overlay',
    asset: { id: 'a9', name: 'Invite card', asset_role: 'UI.OVERLAY.INVITE' },
    properties: { kind: 'invite' },
  };
  const OVERLAY = { id: 'a10', name: 'Checklist card', asset_role: 'UI.OVERLAY.CHECKLIST' };

  const answers = ({ placements = [], overlays }) => async (url) => {
    if (url.includes('/timeline/placements')) return { data: { data: placements } };
    if (url.startsWith('/api/v1/assets')) {
      if (overlays?.response || overlays?.message) throw overlays;
      return { data: { data: overlays || [] } };
    }
    return { data: { data: [] } };
  };

  test('a successful empty overlay read leaves the section as it was, with no notice', async () => {
    api.get.mockImplementation(answers({ placements: [PLACEMENT], overlays: [] }));
    render(<TimelinePlacementsSection episodeId="ep-1" />);
    expect(await screen.findByText('Invite')).toBeTruthy();
    expect(screen.queryByTestId('timeline-overlay-access-notice')).toBeNull();
  });

  test('a successful populated read offers the overlays to add', async () => {
    api.get.mockImplementation(answers({ placements: [], overlays: [OVERLAY] }));
    render(<TimelinePlacementsSection episodeId="ep-1" />);
    expect(await screen.findByLabelText('Add overlay')).toBeTruthy();
    expect(screen.queryByTestId('timeline-overlay-access-notice')).toBeNull();
  });

  test.each(CASES)('%s says why instead of silently offering nothing to add', async (_n, make, kind) => {
    api.get.mockImplementation(answers({ placements: [PLACEMENT], overlays: make() }));
    render(<TimelinePlacementsSection episodeId="ep-1" />);
    const notice = await screen.findByTestId('timeline-overlay-access-notice');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByLabelText('Add overlay')).toBeNull();
  });

  test('the placements already made keep showing behind the notice: saved work is not lost', async () => {
    api.get.mockImplementation(answers({ placements: [PLACEMENT], overlays: httpError(403, { code: 'AUTH_GROUP_REQUIRED' }) }));
    render(<TimelinePlacementsSection episodeId="ep-1" />);
    await screen.findByTestId('timeline-overlay-access-notice');
    expect(screen.getByText('Invite')).toBeTruthy();
    // And the section is not reported as broken.
    expect(screen.queryByText(/Failed to load placements/)).toBeNull();
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * Consumer 11 — the show overview's Episode Assets tabs
 * ────────────────────────────────────────────────────────────────────────── */
describe('ShowOverview Episode Assets (consumer 11)', () => {
  const EPISODE = { id: 'ep-1', episode_number: 7, title: 'The Gala', show_id: 'show-1' };
  const IMAGE = { id: 'a1', name: 'Gala still', media_type: 'image', s3_url_processed: 'https://example.invalid/p.png' };

  const answers = (images) => async (url) => {
    if (url.startsWith('/api/v1/assets')) {
      if (images?.response || images?.message) throw images;
      return { data: { data: images || [] } };
    }
    return { data: { data: [] } };
  };

  const openImagesTab = async () => {
    const assets = await screen.findByTestId('sov-assets');
    const tab = Array.from(assets.querySelectorAll('[role="tab"]')).find((t) => t.textContent.startsWith('Images'));
    expect(tab).toBeTruthy();
    fireEvent.click(tab);
    return tab;
  };

  const draw = () => render(
    <MemoryRouter><ShowOverview showId="show-1" episodes={[EPISODE]} /></MemoryRouter>,
  );

  test('a successful empty read still says there are no images for the episode yet', async () => {
    api.get.mockImplementation(answers([]));
    draw();
    const tab = await openImagesTab();
    await waitFor(() => expect(tab.textContent).toBe('Images (0)'));
    expect(screen.getByText('No images for this episode yet.')).toBeTruthy();
    expect(screen.queryByTestId('sov-images-failure')).toBeNull();
  });

  test('a successful populated read lists the images', async () => {
    api.get.mockImplementation(answers([IMAGE]));
    draw();
    const tab = await openImagesTab();
    await waitFor(() => expect(tab.textContent).toBe('Images (1)'));
    expect(screen.queryByTestId('sov-images-failure')).toBeNull();
  });

  test.each(CASES)('%s says Could not verify. and never that there are no images', async (_n, make, kind) => {
    api.get.mockImplementation(answers(make()));
    draw();
    const tab = await openImagesTab();
    const panel = await screen.findByTestId('sov-images-failure');
    expect(panel.textContent).toContain(COULD_NOT_VERIFY);
    expect(screen.getByTestId('sov-images-access-notice').getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText('No images for this episode yet.')).toBeNull();
    // The count is not reported as a number nobody can stand behind.
    expect(tab.textContent).toBe('Images (?)');
  });

  test('the other asset tabs are untouched by a refused image read', async () => {
    api.get.mockImplementation(answers(httpError(403, { code: 'AUTH_GROUP_REQUIRED' })));
    draw();
    await openImagesTab();
    await screen.findByTestId('sov-images-failure');
    const assets = screen.getByTestId('sov-assets');
    const clips = Array.from(assets.querySelectorAll('[role="tab"]')).find((t) => t.textContent.startsWith('Raw Clips'));
    expect(clips.textContent).toBe('Raw Clips (0)');
    fireEvent.click(clips);
    expect(screen.getByText('No raw clips for this episode yet.')).toBeTruthy();
    expect(screen.queryByTestId('sov-images-failure')).toBeNull();
  });
});
