/**
 * Producer Mode → Overview, an episode in production (Evoni's mock,
 * 2026-10-17): its card (title, thumbnail, the switcher), the checklist as
 * section cards with their fix links, the actions, Episode Assets with
 * counts, Main Characters, Needs your attention, and the episode's money.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../../services/episodeEventsApi', () => ({ getEpisodeAnchorEvent: vi.fn() }));

import api from '../../services/api';
import { getEpisodeAnchorEvent } from '../../services/episodeEventsApi';
import ShowOverview, { checklistSummary } from './ShowOverview';
import { CHECKLIST_SECTIONS } from '../Episodes/EpisodeProductionChecklist';

const EP = { id: 'ep-1', episode_number: 1, season_number: 1, status: 'draft', title: 'I Designed My Outfit', description: 'Lala steps into Studio by Sable.' };
const EP2 = { id: 'ep-2', episode_number: 2, season_number: 1, status: 'published', title: 'Second Look' };
const EP3 = { id: 'ep-3', episode_number: 1, season_number: 2, status: 'draft', title: 'New Season' };

const routes = (url) => {
  if (url.endsWith('/season/roadmap')) return { data: { roadmap: null } };
  if (url === '/api/v1/world/show-1/events/ev-9/financial-forecast') {
    return { data: { success: true, income: { total: 600 }, expenses: { total: 450, outfit_retail: 300, outfit_rentals: 50 }, projected_balance: { baseline: 2050 } } };
  }
  // The thumbnail editor's saved list; the old /api/v1/thumbnails reads are not called.
  if (url === '/api/v1/youtube-thumbnails/episodes/ep-1/saved') return { data: { success: true, data: [{ id: 7, url: 'https://b.s3.amazonaws.com/thumb.png', isPrimary: true }] } };
  if (url.startsWith('/api/v1/thumbnails/')) throw new Error(`old thumbnail read: ${url}`);
  if (url === '/api/v1/episode-clips/ep-1') return { data: { success: true, data: [{ id: 'c1', label: 'Lala_CamA.mp4', performer: 'lala', thumbnail_url: 'c.jpg', duration_seconds: 45 }, { id: 'c2', label: 'Guest.mov', performer: 'guest', guest_name: 'Tasha' }] } };
  if (url === '/api/v1/episodes/ep-1/scene-sets') return { data: { success: true, data: [{ id: 's1', name: 'Studio Interior' }] } };
  // The real path (routes/characterRegistry.js). This mock named
  // /api/v1/registries, which is not mounted, so it certified the 404 the
  // component actually got instead of catching it.
  //
  // The fields are the ones that endpoint really returns: its include lists
  // id, character_key, status, role_type, display_name, icon, sort_order,
  // portrait_url and cover_url. role_label is NOT among them, so this
  // fixture no longer invents it, and the Cast row falls back to the
  // capitalised role_type, which is what a producer sees.
  if (url.startsWith('/api/v1/character-registry/registries')) return { data: { registries: [{ characters: [{ id: 'r1', character_key: 'lala', display_name: 'Lala' }, { id: 'r3', character_key: 'sable', display_name: 'Sable', role_type: 'support', sort_order: 1 }] }] } };
  return { data: {} };
};

const renderIt = (props = {}) => render(
  <MemoryRouter><ShowOverview showId="show-1" episodes={[EP, EP2, EP3]} events={[]} goTo={() => {}} {...props} /></MemoryRouter>,
);

describe('checklistSummary', () => {
  test('counts the live sections\' items, labels each section, and names its first open required item', () => {
    const live = CHECKLIST_SECTIONS.filter((s) => !s.unavailableReason);
    const total = live.flatMap((s) => s.items).length;
    const brief = live.find((s) => s.id === 'brief');
    const checks = Object.fromEntries(brief.items.map((i) => [i.id, true]));
    checks.event_linked = true;
    const sum = checklistSummary(checks);
    expect(sum.total).toBe(total);
    expect(sum.done).toBe(brief.items.length + 1);
    expect(sum.sections.map((s) => s.id)).toEqual(live.map((s) => s.id));
    expect(sum.sections.find((s) => s.id === 'brief')).toMatchObject({ label: 'Complete', first_missing: null });
    expect(sum.sections.find((s) => s.id === 'scene').label).toBe('Not started');
    expect(checklistSummary({ wardrobe_inventory: true }).sections.find((s) => s.id === 'wardrobe')).toMatchObject({ state: 'in_progress', label: '0 of 1', first_missing: 'wardrobe_ready' });
  });
});

describe('ShowOverview, an episode in production', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset().mockImplementation(async (url) => routes(url));
    vi.mocked(getEpisodeAnchorEvent).mockResolvedValue({ id: 'ev-9', name: 'Studio Session' });
  });

  test('the card: title, description, thumbnail to the YouTube builder, the actions', async () => {
    renderIt();
    const card = screen.getByTestId('sov-producing');
    expect(card.textContent).toContain('I Designed My Outfit');
    expect(card.textContent).toContain('Lala steps into Studio by Sable.');
    expect(card.textContent).toContain('Now producing');
    expect(card.textContent).toContain('Draft');
    const thumb = within(card).getByTestId('sov-thumbnail');
    expect(thumb.getAttribute('href')).toBe('/template-studio/youtube?show=show-1&episode=ep-1');
    await waitFor(() => expect(thumb.querySelector('img').getAttribute('src')).toBe('https://b.s3.amazonaws.com/thumb.png'));
    expect(thumb.textContent).toContain('Edit Thumbnail');
    const href = (name) => within(card).getByRole('link', { name }).getAttribute('href');
    // The episode has no script, so the primary action is the script (the same next step its Overview names).
    expect(href('Generate Script')).toBe('/episodes/ep-1?tab=scripts');
    expect(within(card).queryByRole('link', { name: 'Continue Episode' })).toBeNull();
    expect(href('Open Script')).toBe('/episodes/ep-1?tab=scripts');
    expect(href("Lala's Phone")).toBe('/episodes/ep-1?tab=phone');
    expect(href('Open Files')).toBe('/episodes/ep-1?tab=files');
  });

  test('the checklist: nine section cards with their states and fix links, and the count', async () => {
    renderIt();
    const list = screen.getByTestId('sov-checklist');
    await waitFor(() => expect(list.querySelectorAll('.pov-section')).toHaveLength(9));
    const brief = within(list).getByTestId('sov-section-brief');
    expect(brief.textContent).toContain('Episode Brief');
    expect(brief.textContent).toContain('Not started');
    expect(brief.getAttribute('href')).toMatch(/^\/episodes\/ep-1/);
    expect(list.textContent).toMatch(/\d+ of \d+ complete/);
    expect(within(list).getByRole('link', { name: 'View All' }).getAttribute('href')).toBe('/episodes/ep-1?tab=checklist');
  });

  test('the switcher picks another episode, and another season', async () => {
    renderIt();
    const card = screen.getByTestId('sov-producing');
    fireEvent.change(within(card).getByLabelText('Episode'), { target: { value: 'ep-2' } });
    await waitFor(() => expect(card.textContent).toContain('Second Look'));
    expect(card.textContent).toContain('Published');
    // A picked episode that is not the one in production is only being viewed.
    expect(within(card).getByTestId('sov-producing-chip').textContent).toBe('Viewing');
    expect(within(card).getByTestId('sov-primary').getAttribute('href')).toBe('/episodes/ep-2?tab=overview');
    expect(within(card).getByTestId('sov-primary').textContent).toContain('Open Episode');
    fireEvent.change(within(card).getByLabelText('Season'), { target: { value: '2' } });
    await waitFor(() => expect(card.textContent).toContain('New Season'));
  });

  test('Episode Assets: counts per tab, the clips first, a tab switch', async () => {
    renderIt();
    const assets = await screen.findByTestId('sov-assets');
    await waitFor(() => expect(within(assets).getByRole('tab', { name: 'Raw Clips (2)' })).toBeTruthy());
    expect(within(assets).getByRole('tab', { name: 'Scene Sets (1)' })).toBeTruthy();
    expect(within(assets).getByRole('tab', { name: 'Audio (0)' })).toBeTruthy();
    expect(assets.textContent).toContain('Lala_CamA.mp4');
    expect(assets.textContent).toContain('0:45');
    fireEvent.click(within(assets).getByRole('tab', { name: 'Scene Sets (1)' }));
    expect(assets.textContent).toContain('Studio Interior');
    expect(within(assets).getByRole('link', { name: 'View All Files' }).getAttribute('href')).toBe('/episodes/ep-1?tab=files');
  });

  test('Main Characters from the registry and the episode\'s guests', async () => {
    renderIt();
    const cast = screen.getByTestId('sov-cast');
    await waitFor(() => expect(cast.textContent).toContain('Sable'));
    // The endpoint returns no role_label, so the Cast row shows the existing
    // fallback: role_type with its first letter capitalised. No new
    // formatter, and the API is unchanged.
    expect(cast.textContent).toContain('Support');
    expect(cast.textContent).not.toContain('Creative Partner');
    await waitFor(() => expect(cast.textContent).toContain('Tasha'));
    expect(within(cast).getByRole('link', { name: 'Manage Cast' }).getAttribute('href')).toBe('/character-registry');
  });

  // The three ways the registry read can land (PR-B review, point 5). Each
  // asks the mounted path through the file's own `routes` fixture, so every
  // other request still gets its ordinary answer; only the registry's reply
  // differs. Each test records what was asked, because "the Cast section
  // looks right" can also be true when a DIFFERENT request failed — the two
  // earlier versions of these tests called an undefined helper and passed
  // for exactly that reason.
  //
  // 'Tasha' is the proof that the ordinary fixtures are live: the Guests row
  // comes from /api/v1/episode-clips/ep-1, read by the same component as the
  // cast, so it can only appear when a non-registry request succeeded.
  const REG = '/api/v1/character-registry/registries';

  test('an empty registry: the mounted endpoint answered, and no registry character is listed', async () => {
    const asked = [];
    vi.mocked(api.get).mockImplementation(async (url) => {
      asked.push(url);
      if (url.startsWith(REG)) return { data: { registries: [] } };
      return routes(url);
    });
    renderIt();
    const cast = screen.getByTestId('sov-cast');
    // The ordinary fixtures arrived, so nothing else quietly failed.
    await waitFor(() => expect(cast.textContent).toContain('Tasha'));
    // The mounted endpoint is what was asked, with this show.
    expect(asked.filter((u) => u.startsWith(REG))).toEqual([`${REG}?show_id=show-1`]);
    expect(asked.some((u) => u === '/api/v1/episode-clips/ep-1')).toBe(true);
    // The section is unchanged: its heading, its link, and mainCharacters'
    // floor of three rows — Lala, JustAWoman, Guests. A registry character
    // would make a fourth. Counted, not substring-matched: the JustAWoman
    // row's own tag is "Supporting", so looking for "Support" always hits.
    expect(within(cast).getByRole('link', { name: 'Manage Cast' }).getAttribute('href')).toBe('/character-registry');
    expect(cast.textContent).toContain('Lala');
    expect(cast.textContent).toContain('JustAWoman');
    expect(cast.textContent).not.toContain('Sable');
    expect(within(cast).getAllByRole('listitem')).toHaveLength(3);
  });

  // A real show id (PR-B review). The rest of this file renders with
  // showId="show-1", which the server would reject outright: GET /registries
  // answers 400 "show_id must be a show id (UUID)" for anything that is not
  // a UUID (characterRegistry.js's SHOW_ID_RE). So the tests above prove the
  // path and the plumbing, and this one proves the request a producer's
  // browser actually sends. It overrides only showId; every other fixture in
  // the file is untouched.
  test('a real show UUID: the exact request goes out, and its supporting character is listed', async () => {
    const SHOW_UUID = '3f2a9c14-8b7e-4d61-9a05-6c1e2f7b4d83';
    const asked = [];
    vi.mocked(api.get).mockImplementation(async (url) => {
      asked.push(url);
      if (url.startsWith(REG)) {
        return { data: { registries: [{ characters: [{ id: 'r9', character_key: 'nova', display_name: 'Nova Reyes', role_type: 'mirror', sort_order: 1 }] }] } };
      }
      return routes(url);
    });
    renderIt({ showId: SHOW_UUID });
    const cast = screen.getByTestId('sov-cast');
    await waitFor(() => expect(cast.textContent).toContain('Nova Reyes'));
    // The exact request, with the show id encoded as the component sends it.
    expect(asked.filter((u) => u.startsWith(REG)))
      .toEqual([`${REG}?show_id=${encodeURIComponent(SHOW_UUID)}`]);
    // Spelled out as well, so a change to either side is visible here.
    expect(asked).toContain(`/api/v1/character-registry/registries?show_id=${SHOW_UUID}`);
    // The character is listed, with the role_type fallback the endpoint's
    // fields leave it (no role_label), and it is a fourth row beside the
    // three mainCharacters always returns.
    expect(cast.textContent).toContain('Mirror');
    expect(within(cast).getAllByRole('listitem')).toHaveLength(4);
  });

  test('a failed registry read: the request was made and rejected, and the rest of the Overview still works', async () => {
    const asked = [];
    let rejected = 0;
    vi.mocked(api.get).mockImplementation(async (url) => {
      asked.push(url);
      if (url.startsWith(REG)) { rejected += 1; throw new Error('500 from the registry'); }
      return routes(url);
    });
    renderIt();
    const cast = screen.getByTestId('sov-cast');
    // The rest of the page keeps working, which is what quietGet is for:
    // the Guests row and the assets card both come from other requests.
    await waitFor(() => expect(cast.textContent).toContain('Tasha'));
    const assets = await screen.findByTestId('sov-assets');
    // The Scene Sets tab's count comes from /api/v1/episodes/ep-1/scene-sets,
    // so the label proves that request answered. The set's name itself only
    // renders once that tab is clicked, which this test has no need to do.
    await waitFor(() => expect(within(assets).getByRole('tab', { name: 'Scene Sets (1)' })).toBeTruthy());
    expect(within(assets).getByRole('tab', { name: 'Raw Clips (2)' })).toBeTruthy();

    // The registry request really happened, and really rejected.
    expect(asked.filter((u) => u.startsWith(REG))).toEqual([`${REG}?show_id=show-1`]);
    expect(rejected).toBe(1);
    // And no registry character is listed.
    expect(within(cast).getByRole('link', { name: 'Manage Cast' }).getAttribute('href')).toBe('/character-registry');
    expect(cast.textContent).toContain('Main Characters');
    expect(cast.textContent).not.toContain('Sable');
    expect(within(cast).getAllByRole('listitem')).toHaveLength(3);
  });

  test('the money from the linked event\'s forecast', async () => {
    renderIt();
    const money = screen.getByTestId('sov-money');
    await waitFor(() => expect(money.textContent).toContain('+600'));
    expect(money.textContent).toContain('−350');
    expect(money.textContent).toContain('−100');
    expect(money.textContent).toContain('2,050');
  });

  test('no linked event: the money card says so', async () => {
    vi.mocked(getEpisodeAnchorEvent).mockResolvedValue(null);
    renderIt();
    await waitFor(() => expect(screen.getByTestId('sov-money').textContent).toContain('No event is linked to this episode yet'));
  });
});
