/**
 * The Production tab badge and what it counts (V-1 badge, Evoni 2026-12-19).
 *
 * Found beside the next-step correction: with a signed-in non-admin's catalog
 * read refused, the Overview said "21 incomplete · 1 couldn't be checked" and
 * the next step said "21 production checks left.", while the tab badge said
 * "22 left" -- it added the check it could not read to the work. Only its
 * hover and its spoken label mentioned the difference, so nobody on a touch
 * screen ever saw it.
 *
 * The badge now shows the same two numbers the rest of the page shows, in
 * words, without a hover. The page, its Overview, the next-step card and the
 * Checklist tab are the real ones; only the HTTP client, the auth context and
 * the toast hook are replaced, as in EpisodeDetail.checksState.test.jsx.
 */
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), request: vi.fn(), defaults: {} },
}));
const { auth, mockToast } = vi.hoisted(() => ({
  auth: { user: null },
  mockToast: { showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() },
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: auth.user, isAuthenticated: true, loading: false }) }));
vi.mock('../components/ToastContainer', () => ({ useToast: () => mockToast }));
vi.mock('../components/Episodes/EpisodeProductionChecklist', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, loadProductionChecks: vi.fn((...args) => real.loadProductionChecks(...args)) };
});

import apiClient from '../services/api';
import EpisodeDetail from './EpisodeDetail';
import { loadProductionChecks, CHECKLIST_SECTIONS } from '../components/Episodes/EpisodeProductionChecklist';
import { CHECK_READS, checklistReadability, checklistProgress } from '../lib/episodeShell';
import { resetVoiceStudioStatus } from '../lib/voiceStudioApi';
import { createRequestLedger, normalizeUrl } from '../test/requestLedger';
import { ADMIN, EP_FULL, episodeAnswers } from './EpisodeDetail.requests.fixtures';

const ALL_ITEMS = CHECKLIST_SECTIONS.flatMap((s) => s.items || []);
// Every read key the checklist can work from, each having answered.
const FULL_READ = Object.fromEntries(
  [...new Set(Object.values(CHECK_READS).flat())].map((k) => [k, {}]),
);

/**
 * A loader answer in a chosen state, built from the real sections and the
 * real CHECK_READS map. `unreadable` are unticked checks whose read is
 * missing (refused); `incomplete` are unticked checks whose reads all
 * answered. Everything else is ticked.
 */
const craft = ({ unreadable = [], incomplete = [] } = {}) => {
  const checks = Object.fromEntries(ALL_ITEMS.map((i) => [i.id, true]));
  for (const id of [...unreadable, ...incomplete]) checks[id] = false;
  const dropped = new Set(unreadable.flatMap((id) => CHECK_READS[id] || []));
  const read = Object.fromEntries(Object.entries(FULL_READ).filter(([k]) => !dropped.has(k)));
  return { checks, notes: {}, coverage: null, sceneStep: null, linkedEvent: null, read };
};
// The split the page itself will work out from that answer, so the
// expectations below are not a second opinion about the numbers.
const splitOf = (answer) => ({
  ...checklistReadability(answer.checks, CHECKLIST_SECTIONS, answer.read, { hasShow: true }),
  ...checklistProgress(answer.checks, CHECKLIST_SECTIONS),
});

describe('Episode page: the Production tab badge counts work left and says what could not be verified', () => {
  let ledger;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.localStorage.clear();
    resetVoiceStudioStatus();
    ledger = createRequestLedger();
    ledger.watchFetch();
  });
  afterEach(() => { cleanup(); ledger.restore(); vi.restoreAllMocks(); });

  function open(id = EP_FULL, user = ADMIN) {
    auth.user = user;
    const samples = {};
    ledger.attach(apiClient, (url) => {
      const key = normalizeUrl(url);
      const of = /([0-9a-f]{8}-[0-9a-f-]{27})/.exec(key)?.[1] || id;
      samples[of] = samples[of] || episodeAnswers(of);
      return samples[of].answer(url);
    });
    return render(
      <MemoryRouter initialEntries={[`/episodes/${id}?tab=overview`]}>
        <Routes><Route path="/episodes/:episodeId" element={<EpisodeDetail />} /></Routes>
      </MemoryRouter>,
    );
  }

  const badge = () => screen.queryByTestId('ed-production-left');
  const meta = () => screen.queryByTestId('overview-next-step-meta')?.textContent ?? null;
  const stepText = () => screen.queryByTestId('overview-next-step')?.textContent ?? '';
  const settled = async () => { await waitFor(() => expect(meta()).toMatch(/^Production checklist: /)); };

  test('an ADMIN who can read everything: "21 left", no mention of verification', async () => {
    // Twenty-one unticked, every read answered: nothing is unverifiable.
    const answer = craft({ incomplete: ALL_ITEMS.slice(0, 21).map((i) => i.id) });
    vi.mocked(loadProductionChecks).mockImplementation(async () => answer);
    const split = splitOf(answer);
    expect(split).toMatchObject({ incomplete: 21, unreadable: 0 });

    open();
    await settled();
    await waitFor(() => expect(badge()).not.toBeNull());
    expect(badge().textContent).toBe('21 left');
    expect(badge().getAttribute('aria-label')).toBe('21 left');
    expect(badge().textContent).not.toMatch(/unverified/);
  });

  test('V-1: the episode from the browser run — a viewer sees "21 left · 1 unverified", never "22 left"', async () => {
    // Exactly the shape Evoni saw: the admin's twenty-one open checks are
    // still open, and the catalog-backed check the admin had ticked cannot be
    // read at all. Twenty-two boxes are unticked; twenty-one of them are work.
    const twentyOne = ALL_ITEMS.map((i) => i.id).filter((id) => id !== 'social_checklist').slice(0, 21);
    const answer = craft({ unreadable: ['social_checklist'], incomplete: twentyOne });
    vi.mocked(loadProductionChecks).mockImplementation(async () => answer);
    const split = splitOf(answer);
    expect(split).toMatchObject({ incomplete: 21, unreadable: 1 });
    expect(split.total - split.done).toBe(22);   // what the old badge counted

    open();
    await settled();
    await waitFor(() => expect(badge()).not.toBeNull());
    // The number is the work left; the unverifiable one is said beside it.
    expect(badge().textContent).toBe('21 left · 1 unverified');
    expect(badge().textContent).not.toBe('22 left');
    expect(badge().textContent).not.toContain('22');
    // No hover needed: the words are in the badge itself.
    expect(badge().getAttribute('aria-label')).toBe('21 left, 1 unverified');
    expect(badge().getAttribute('title')).toBe('1 check could not be verified');
  });

  test('the badge, the Overview line, the next-step card and the checklist all say the same thing', async () => {
    const answer = craft({ unreadable: ['social_checklist'], incomplete: ['title_generated'] });
    vi.mocked(loadProductionChecks).mockImplementation(async () => answer);
    const split = splitOf(answer);
    expect(split).toMatchObject({ incomplete: 1, unreadable: 1 });

    open();
    await settled();
    await waitFor(() => expect(badge()).not.toBeNull());
    // One number for the work, one for what could not be verified, everywhere.
    expect(badge().textContent).toBe('1 left · 1 unverified');
    expect(meta()).toBe(
      `Production checklist: ${split.done} of ${split.total} verified complete · 1 incomplete · 1 couldn't be checked. Open the Checklist tab to check again.`,
    );
    expect(stepText()).toContain('1 production check left. 1 check could not be verified.');
    expect(stepText()).not.toContain('2 production checks left.');
  });

  test('only unverifiable checks remain: "1 unverified", and never a hint of completion', async () => {
    const answer = craft({ unreadable: ['social_checklist'] });
    vi.mocked(loadProductionChecks).mockImplementation(async () => answer);
    expect(splitOf(answer)).toMatchObject({ incomplete: 0, unreadable: 1 });

    open();
    await settled();
    await waitFor(() => expect(badge()).not.toBeNull());
    expect(badge().textContent).toBe('1 unverified');
    expect(badge().textContent).not.toMatch(/left/);
    expect(badge().getAttribute('aria-label')).toBe('1 unverified');
    expect(badge().getAttribute('title')).toBe('1 check could not be verified');
    // The page must not read as finished while a check has not been verified.
    expect(stepText()).not.toContain('Complete the episode');
    expect(stepText()).not.toContain('Open Results');
    expect(stepText()).toContain('could not be verified');
  });

  test('more than one unverifiable check keeps the same shape', async () => {
    const answer = craft({ unreadable: ['social_checklist', 'character_state'], incomplete: ['title_generated'] });
    vi.mocked(loadProductionChecks).mockImplementation(async () => answer);
    expect(splitOf(answer)).toMatchObject({ incomplete: 1, unreadable: 2 });

    open();
    await settled();
    await waitFor(() => expect(badge()).not.toBeNull());
    expect(badge().textContent).toBe('1 left · 2 unverified');
    expect(badge().getAttribute('aria-label')).toBe('1 left, 2 unverified');
    expect(badge().getAttribute('title')).toBe('2 checks could not be verified');
  });

  test('fully verified completion: no badge at all, exactly as before', async () => {
    const answer = craft();
    vi.mocked(loadProductionChecks).mockImplementation(async () => answer);
    expect(splitOf(answer)).toMatchObject({ incomplete: 0, unreadable: 0, done: ALL_ITEMS.length });

    open();
    await settled();
    await waitFor(() => expect(meta()).toBe(`Production checklist: ${ALL_ITEMS.length} of ${ALL_ITEMS.length} done`));
    expect(badge()).toBeNull();
    expect(stepText()).toContain('Complete the episode');
  });

  test('recovery: once the refused read answers again, the badge goes back to the plain count', async () => {
    const refused = craft({ unreadable: ['social_checklist'], incomplete: ['title_generated'] });
    const restored = craft({ incomplete: ['title_generated', 'social_checklist'] });
    vi.mocked(loadProductionChecks).mockImplementation(async () => refused);

    const view = open();
    await settled();
    await waitFor(() => expect(badge().textContent).toBe('1 left · 1 unverified'));

    // Permissions return: the same page, read again, with everything answering.
    vi.mocked(loadProductionChecks).mockImplementation(async () => restored);
    await act(async () => { view.unmount(); });
    cleanup();
    open();
    await settled();
    await waitFor(() => expect(badge()).not.toBeNull());
    expect(badge().textContent).toBe('2 left');
    expect(badge().getAttribute('aria-label')).toBe('2 left');
    expect(badge().getAttribute('title')).toBeNull();
    expect(stepText()).not.toContain('could not be verified');
  });

  test('loading says nothing: no badge until the checklist has answered', async () => {
    const waiting = [];
    vi.mocked(loadProductionChecks).mockImplementation(() => new Promise((r) => { waiting.push(r); }));
    open();
    await screen.findByTestId('overview-next-step');
    await waitFor(() => expect(meta()).toBe('Production checklist: checking…'));
    expect(badge()).toBeNull();
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    await act(async () => { waiting.forEach((r) => r(craft({ unreadable: ['social_checklist'] }))); });
    await waitFor(() => expect(badge()?.textContent).toBe('1 unverified'));
  });
});
