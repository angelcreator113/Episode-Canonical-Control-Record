/**
 * S2-1A — ExportPage attempt and identity isolation (D8-3J).
 *
 * The component under test is the real ExportPage. The export service and the
 * API client are doubles, so these establish the page's OWNERSHIP decisions —
 * which callbacks may write state and which are discarded — and not that any
 * network, socket or render actually happens. Discarding a response does not
 * cancel the underlying request, and none of these cases asserts that it does.
 */
import React from 'react';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// vi.mock is hoisted above every import, so a factory that closes over a plain
// top-level const runs while that binding is still uninitialized - which is the
// module-mocking error that collected ZERO of this file's cases while Vitest
// still reported the suite as passed. vi.hoisted lifts the declaration itself
// alongside the mock, in source order, and the installed Vitest 0.34.6 supports
// it in both its runtime and its transform.
const exportApi = vi.hoisted(() => ({
  startExport: vi.fn(),
  getExportStatus: vi.fn(),
  getExportDownload: vi.fn(),
  cancelExport: vi.fn(),
  subscribeToExportProgress: vi.fn(() => () => {}),
  disconnectSocket: vi.fn(),
}));

vi.mock('../services/exportService', () => exportApi);

// ExportPage loads the episode and its scenes through TWO separate requests and
// reads them differently: the episode from `data.episode`, the scenes from
// `data.data` then `data.scenes` then a bare array. A single shared response
// with an empty scene list leaves `scenes.length === 0`, which keeps the idle
// Export button DISABLED and makes every "export" in this file a no-op, so the
// fixture is endpoint-specific and supplies one real scene.
// Hoisted for the same reason: the api factory below closes over both.
const { EPISODE, SCENES } = vi.hoisted(() => ({
  EPISODE: { id: 'ep-1', title: 'Pilot', episode_number: 1, platform: 'youtube' },
  SCENES: [{ id: 'sc-1', title: 'Opening', duration_seconds: 5 }],
}));

vi.mock('../services/api', () => ({
  default: {
    get: vi.fn((url) => (String(url).endsWith('/scenes')
      ? Promise.resolve({ data: { scenes: SCENES } })
      : Promise.resolve({ data: { episode: EPISODE } }))),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useParams: () => ({ episodeId: 'ep-1' }), useNavigate: () => vi.fn() };
});

import ExportPage from './ExportPage';
import { syncIdentity } from '../utils/authSession';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const renderPage = async () => {
  let utils;
  await act(async () => {
    utils = render(<MemoryRouter><ExportPage /></MemoryRouter>);
  });
  return utils;
};

/**
 * Click the idle Export button and hand back the subscription callbacks the
 * page registered.
 *
 * Every step the production path depends on is asserted here, so a case cannot
 * pass while silently exporting nothing: the episode and its scene have loaded,
 * the idle button exists under its own accessible name, it is enabled, the
 * render service is invoked with the expected arguments, and the page has
 * reached the exporting state before any race is introduced. The selector is
 * deliberately specific: a broad /export/i also matches "Cancel Export",
 * "Retry Export" and "Export Another".
 */
const startExport = async (jobId = '4242') => {
  expect(screen.getByText('Opening')).toBeTruthy();            // scene loaded
  const before = exportApi.startExport.mock.calls.length;
  exportApi.startExport.mockResolvedValue({ jobId });
  const button = screen.getByRole('button', { name: /export video/i });
  expect(button.disabled).toBe(false);                          // enabled
  await act(async () => { button.click(); });
  expect(exportApi.startExport.mock.calls.length).toBe(before + 1);
  expect(exportApi.startExport.mock.calls.at(-1)[0]).toBe('ep-1');
  expect(screen.getByRole('button', { name: /cancel export/i })).toBeTruthy();
  const call = exportApi.subscribeToExportProgress.mock.calls.at(-1);
  expect(call).toBeTruthy();                                    // subscribed
  expect(String(call[0])).toBe(String(jobId));
  return { jobId, callbacks: call[1] };
};


describe('ExportPage attempt ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    exportApi.subscribeToExportProgress.mockImplementation(() => () => {});
    exportApi.getExportStatus.mockResolvedValue({ state: 'active', progress: 0 });
    localStorage.clear();
    localStorage.setItem('authToken', 'token-1');
    localStorage.setItem('user', JSON.stringify({ sub: 'user-1', groups: ['ADMIN'] }));
    // Establish the test-local identity through the existing authority, so the
    // module's epoch matches storage instead of whatever a previous case left.
    syncIdentity();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    syncIdentity();                 // return the shared epoch to anonymous
  });

  test('a render response that resolves after unmount does not subscribe', async () => {
    const pending = deferred();
    exportApi.startExport.mockReturnValue(pending.promise);
    const { unmount } = await renderPage();

    expect(screen.getByText('Opening')).toBeTruthy();            // scene loaded
    const button = screen.getByRole('button', { name: /export video/i });
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(exportApi.startExport).toHaveBeenCalledWith('ep-1', expect.anything());
    unmount();
    await act(async () => { pending.resolve({ jobId: '4242' }); await pending.promise; });

    expect(exportApi.subscribeToExportProgress).not.toHaveBeenCalled();
  });

  test('a render response that resolves after an identity change does not subscribe', async () => {
    const pending = deferred();
    exportApi.startExport.mockReturnValue(pending.promise);
    await renderPage();

    expect(screen.getByText('Opening')).toBeTruthy();            // scene loaded
    const button = screen.getByRole('button', { name: /export video/i });
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(exportApi.startExport).toHaveBeenCalledWith('ep-1', expect.anything());

    localStorage.setItem('user', JSON.stringify({ sub: 'user-2', groups: ['ADMIN'] }));
    await act(async () => { syncIdentity(); });
    await act(async () => { pending.resolve({ jobId: '4242' }); await pending.promise; });

    expect(exportApi.subscribeToExportProgress).not.toHaveBeenCalled();
  });

  test('unmount stops the polling chain', async () => {
    const { unmount } = await renderPage();
    await startExport();

    const before = exportApi.getExportStatus.mock.calls.length;
    unmount();
    await act(async () => { vi.advanceTimersByTime(30000); });

    expect(exportApi.getExportStatus.mock.calls.length).toBe(before);
  });

  test('unmount issues no server-side cancellation', async () => {
    const { unmount } = await renderPage();
    await startExport();
    unmount();
    expect(exportApi.cancelExport).not.toHaveBeenCalled();
  });

  test('an identity change stops the polling chain', async () => {
    await renderPage();
    await startExport();

    const before = exportApi.getExportStatus.mock.calls.length;
    localStorage.setItem('user', JSON.stringify({ sub: 'user-2', groups: ['ADMIN'] }));
    await act(async () => { syncIdentity(); });
    await act(async () => { vi.advanceTimersByTime(30000); });

    expect(exportApi.getExportStatus.mock.calls.length).toBe(before);
  });

  test('polling completes the export when the socket never delivers', async () => {
    exportApi.subscribeToExportProgress.mockImplementation(() => () => {});
    await renderPage();
    await startExport();

    exportApi.getExportStatus.mockResolvedValue({ state: 'completed', result: { fileName: 'a.mp4' } });
    await act(async () => { vi.advanceTimersByTime(2500); });

    // /complete/i matched three nodes at once: the stepper's
    // <span class="step-label">Complete</span>, the in-progress
    // <p class="progress-text">Export complete!</p>, and the completed panel's
    // <h3>Export Complete!</h3>. Only the last belongs exclusively to the
    // completed state - ExportPage renders that whole panel under
    // `exportState === 'completed'` - so the assertion names it by role and
    // exact accessible name, which matches it and nothing else.
    expect(await screen.findByRole('heading', { name: 'Export Complete!' })).toBeTruthy();

    // Its completion-only controls, from the same gated panel: the idle state
    // offers "Export Video" and the failed state "Retry Export", so neither of
    // these can be rendered by any other state, and the in-flight Cancel control
    // is gone.
    expect(screen.getByRole('button', { name: '📥 Download Video' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '🔄 Export Another' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '✖ Cancel Export' })).toBeNull();

    expect(exportApi.startExport).toHaveBeenCalledTimes(1);   // no second render job
  });

  // ── A processing-attempt failure is not terminal ────────────────────────

  test('an attempt failure shows a transient notice and does not settle the export', async () => {
    await renderPage();
    const { callbacks } = await startExport();
    const before = exportApi.getExportStatus.mock.calls.length;

    await act(async () => { callbacks.onFailed({ jobId: '4242', error: 'attempt failed' }); });

    // Not the failed interface, and the raw attempt error is nowhere.
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(screen.queryByText(/attempt failed/i)).toBeNull();
    expect(screen.queryByRole('button', { name: '🔄 Retry Export' })).toBeNull();
    // The sanitized notice is shown instead.
    expect(screen.getByText(/checking whether your export can continue/i)).toBeTruthy();
    // And the notification issued NO status request of its own.
    expect(exportApi.getExportStatus.mock.calls.length).toBe(before);
  });

  test('duplicate attempt failures do not multiply status requests', async () => {
    await renderPage();
    const { callbacks } = await startExport();
    const before = exportApi.getExportStatus.mock.calls.length;

    await act(async () => { callbacks.onFailed({ jobId: '4242' }); });
    await act(async () => { callbacks.onFailed({ jobId: '4242' }); });
    await act(async () => { callbacks.onFailed({ jobId: '4242' }); });

    expect(exportApi.getExportStatus.mock.calls.length).toBe(before);
  });

  // One continuous lifecycle: attempt failure -> automatic retry -> success.
  // Every step is the same attempt and the same job; nothing is re-initialized.
  test('an attempt failure is followed by the retry completing, on the same attempt', async () => {
    const unsub = vi.fn();
    exportApi.subscribeToExportProgress.mockImplementation(() => unsub);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    await renderPage();
    const { jobId, callbacks } = await startExport();
    expect(jobId).toBe('4242');

    // (1) The processing attempt fails. The queue will retry; the page must not
    // treat this as the end of the job.
    const afterStart = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { callbacks.onFailed({ jobId, error: 'attempt 1 failed' }); });

    expect(screen.getByText(/checking whether your export can continue/i)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(screen.queryByRole('button', { name: '🔄 Retry Export' })).toBeNull();
    expect(screen.getByRole('button', { name: /cancel export/i })).toBeTruthy();  // still in flight
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);                        // no second render
    expect(exportApi.getExportStatus.mock.calls.length).toBe(afterStart);          // and no request

    // (2) Repeated notifications change none of that.
    await act(async () => { callbacks.onFailed({ jobId }); });
    await act(async () => { callbacks.onFailed({ jobId }); });
    expect(exportApi.subscribeToExportProgress).toHaveBeenCalledTimes(1);
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
    expect(exportApi.getExportStatus.mock.calls.length).toBe(afterStart);

    // (3) The authoritative state is DELAYED: Bull has scheduled the retry.
    // Monitoring continues and the job is still not terminal.
    exportApi.getExportStatus.mockResolvedValue({ state: 'delayed', progress: 0 });
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(exportApi.getExportStatus.mock.calls.length).toBeGreaterThan(afterStart);
    expect(screen.queryByRole('button', { name: '🔄 Retry Export' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(unsub).not.toHaveBeenCalled();                     // still subscribed

    // (4) The retry is running.
    exportApi.getExportStatus.mockResolvedValue({ state: 'active', progress: 40 });
    await act(async () => { vi.advanceTimersByTime(3200); });
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(unsub).not.toHaveBeenCalled();

    // (5) The retry completes, authoritatively.
    exportApi.getExportStatus.mockResolvedValue({ state: 'completed', result: { fileName: 'a.mp4' } });
    await act(async () => { vi.advanceTimersByTime(3200); });

    expect(await screen.findByRole('heading', { name: 'Export Complete!' })).toBeTruthy();
    expect(screen.queryByText(/checking whether your export can continue/i)).toBeNull();
    expect(unsub).toHaveBeenCalledTimes(1);                   // retired exactly once

    // (6) Monitoring has stopped.
    const settled = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(12000); });
    expect(exportApi.getExportStatus.mock.calls.length).toBe(settled);
    expect(unsub).toHaveBeenCalledTimes(1);

    // (7) The completed export is downloadable, through the existing double.
    exportApi.getExportDownload.mockResolvedValue({ downloadUrl: 'https://example.invalid/a.mp4' });
    const download = screen.getByRole('button', { name: /download video/i });
    await act(async () => { download.click(); });
    expect(exportApi.getExportDownload).toHaveBeenCalledWith('4242');
    expect(openSpy).toHaveBeenCalledWith('https://example.invalid/a.mp4', '_blank');
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
  });

  // The other end of the same lifecycle: the queue exhausts its attempts.
  test('exhausted automatic attempts settle as failed exactly once', async () => {
    const unsub = vi.fn();
    exportApi.subscribeToExportProgress.mockImplementation(() => unsub);
    await renderPage();
    const { jobId, callbacks } = await startExport();

    await act(async () => { callbacks.onFailed({ jobId, error: 'attempt failed' }); });
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(screen.queryByRole('button', { name: '🔄 Retry Export' })).toBeNull();

    // Still non-terminal while the queue retries.
    exportApi.getExportStatus.mockResolvedValue({ state: 'delayed', progress: 0 });
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(unsub).not.toHaveBeenCalled();

    // Attempts are exhausted: Bull's own state is now authoritative.
    exportApi.getExportStatus.mockResolvedValue({ state: 'failed', error: 'The export encountered a processing error.' });
    await act(async () => { vi.advanceTimersByTime(3200); });

    expect(await screen.findByRole('heading', { name: 'Export Failed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '🔄 Retry Export' })).toBeTruthy();
    expect(screen.queryByText(/checking whether your export can continue/i)).toBeNull();
    expect(unsub).toHaveBeenCalledTimes(1);

    // A retained obsolete callback cannot overwrite the accepted outcome.
    await act(async () => { callbacks.onComplete({ jobId }); });
    await act(async () => { callbacks.onFailed({ jobId, error: 'later still' }); });
    expect(screen.getByRole('heading', { name: 'Export Failed' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Export Complete!' })).toBeNull();
    expect(screen.queryByText(/later still/i)).toBeNull();
    expect(unsub).toHaveBeenCalledTimes(1);

    // Monitoring stopped, and the page started nothing on its own.
    const settled = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(12000); });
    expect(exportApi.getExportStatus.mock.calls.length).toBe(settled);
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
  });

  // The verification presentation itself: set, cleared by resumed rendering,
  // set again, and never settling anything.
  test('the verification notice tracks rendering and status availability', async () => {
    exportApi.subscribeToExportProgress.mockImplementation(() => () => {});
    await renderPage();
    const { jobId, callbacks } = await startExport();
    const VERIFYING = /checking whether your export can continue/i;
    const UNAVAILABLE = /status is temporarily unavailable/i;

    // (1) An attempt failure shows the approved verification message.
    await act(async () => { callbacks.onFailed({ jobId }); });
    expect(screen.getByText("A processing issue occurred. We're checking whether your export can continue.")).toBeTruthy();

    // (2) Resumed rendering clears it WITHOUT waiting for the next poll, and
    // issues no request of its own.
    const beforeProgress = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { callbacks.onProgress({ jobId, percent: 55, stage: 'rendering' }); });
    expect(screen.queryByText(VERIFYING)).toBeNull();
    expect(exportApi.getExportStatus.mock.calls.length).toBe(beforeProgress);
    // (3) and it settles nothing.
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(screen.queryByRole('button', { name: '🔄 Retry Export' })).toBeNull();
    expect(screen.getByRole('button', { name: /cancel export/i })).toBeTruthy();

    // (4) A later attempt failure can show it again.
    await act(async () => { callbacks.onFailed({ jobId }); });
    expect(screen.getByText(VERIFYING)).toBeTruthy();

    // (5) A successful non-terminal status also clears it.
    exportApi.getExportStatus.mockResolvedValue({ state: 'active', progress: 60 });
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(screen.queryByText(VERIFYING)).toBeNull();

    // (6) A status read that fails is not an export failure.
    exportApi.getExportStatus.mockRejectedValue(new Error('network down'));
    await act(async () => { vi.advanceTimersByTime(3200); });
    expect(screen.getByText("Export status is temporarily unavailable. We'll keep checking.")).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(screen.queryByText(/network down/i)).toBeNull();

    // (7) Recovery clears the unavailability message.
    exportApi.getExportStatus.mockResolvedValue({ state: 'active', progress: 70 });
    await act(async () => { vi.advanceTimersByTime(5200); });
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();

    // (8) An obsolete callback cannot write the notice of a superseding
    // attempt. Cancel is the existing supersession path: it advances the
    // attempt id, so the retained callbacks are obsolete from then on.
    await act(async () => { callbacks.onFailed({ jobId }); });
    expect(screen.getByText(VERIFYING)).toBeTruthy();
    const stale = callbacks;
    exportApi.cancelExport.mockResolvedValue({ ok: true });
    await act(async () => { screen.getByRole('button', { name: /cancel export/i }).click(); });
    expect(screen.queryByText(VERIFYING)).toBeNull();          // cleared by supersession

    // (9) A NEWER ACTIVE attempt, not merely an idle page: Export B is started
    // deliberately through the existing interaction. Export A's retained
    // callbacks are obsolete from the cancellation onward and must not touch
    // B's notice in either direction.
    exportApi.getExportStatus.mockResolvedValue({ state: 'active', progress: 10 });
    const second = await startExport('5555');
    expect(String(second.jobId)).toBe('5555');
    expect(exportApi.startExport).toHaveBeenCalledTimes(2);        // both were intended
    expect(exportApi.subscribeToExportProgress).toHaveBeenCalledTimes(2);

    await act(async () => { second.callbacks.onFailed({ jobId: '5555' }); });
    expect(screen.getByText(VERIFYING)).toBeTruthy();              // B's own notice

    // A's obsolete positive progress must NOT clear B's notice.
    const beforeStale = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { stale.onProgress({ jobId: '4242', percent: 80, stage: 'rendering' }); });
    expect(screen.getByText(VERIFYING)).toBeTruthy();
    expect(exportApi.getExportStatus.mock.calls.length).toBe(beforeStale);

    // B clears its own notice through an owned event.
    await act(async () => { second.callbacks.onProgress({ jobId: '5555', percent: 45, stage: 'rendering' }); });
    expect(screen.queryByText(VERIFYING)).toBeNull();

    // A's obsolete failure must NOT restore or replace it.
    await act(async () => { stale.onFailed({ jobId: '4242' }); });
    expect(screen.queryByText(VERIFYING)).toBeNull();
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();

    // B is still live and nonterminal, and nothing extra was created.
    expect(screen.getByRole('button', { name: /cancel export/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Export Failed' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Export Complete!' })).toBeNull();
    expect(exportApi.startExport).toHaveBeenCalledTimes(2);
    expect(exportApi.subscribeToExportProgress).toHaveBeenCalledTimes(2);
  });

  test('a socket failure does not start another render', async () => {
    await renderPage();
    const { callbacks } = await startExport();

    await act(async () => { callbacks.onFailed({ jobId: '4242', error: 'Export failed' }); });

    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
  });

  test('a delayed failure cannot overwrite an accepted completion', async () => {
    await renderPage();
    const { callbacks } = await startExport();

    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });
    await act(async () => { callbacks.onFailed({ jobId: '4242', error: 'too late' }); });

    expect(screen.queryByText(/too late/i)).toBeNull();
  });

  test('late progress cannot regress a completed attempt', async () => {
    await renderPage();
    const { callbacks } = await startExport();

    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });
    await act(async () => { callbacks.onProgress({ jobId: '4242', percent: 12, stage: 'rendering' }); });

    expect(screen.queryByText(/12%/)).toBeNull();
  });

  test('a duplicate completion does not restart polling', async () => {
    await renderPage();
    const { callbacks } = await startExport();

    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });
    const after = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });
    await act(async () => { vi.advanceTimersByTime(30000); });

    expect(exportApi.getExportStatus.mock.calls.length).toBe(after);
  });

  test('a stale completion cannot revive a cancelled attempt', async () => {
    exportApi.cancelExport.mockResolvedValue({ success: true });
    await renderPage();
    const { callbacks } = await startExport();

    const cancel = screen.getByRole('button', { name: /cancel/i });
    await act(async () => { cancel.click(); });
    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });

    expect(screen.queryByText(/download/i)).toBeNull();
  });

  test('an older attempt cannot update a newer one', async () => {
    await renderPage();
    const first = await startExport('4242');

    await act(async () => { first.callbacks.onComplete({ jobId: '4242' }); });
    const another = screen.getByRole('button', { name: /export another/i });
    await act(async () => { another.click(); });
    const second = await startExport('5555');

    await act(async () => { first.callbacks.onFailed({ jobId: '4242', error: 'stale failure' }); });

    expect(screen.queryByText(/stale failure/i)).toBeNull();
    expect(second.callbacks).not.toBe(first.callbacks);
  });

  test('a poll response for a superseded attempt cannot update the page', async () => {
    const pending = deferred();
    await renderPage();
    const { callbacks } = await startExport();

    exportApi.getExportStatus.mockReturnValue(pending.promise);
    await act(async () => { vi.advanceTimersByTime(2500); });
    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });
    await act(async () => { pending.resolve({ state: 'failed', error: 'stale poll failure' }); await pending.promise; });

    expect(screen.queryByText(/stale poll failure/i)).toBeNull();
  });

  test('a poll error cannot reschedule polling after the attempt is terminal', async () => {
    await renderPage();
    const { callbacks } = await startExport();

    exportApi.getExportStatus.mockRejectedValue(new Error('network down'));
    await act(async () => { vi.advanceTimersByTime(2500); });
    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });

    const after = exportApi.getExportStatus.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(60000); });

    expect(exportApi.getExportStatus.mock.calls.length).toBe(after);
  });
});

describe('ExportPage identity and download isolation', () => {
  let openSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    exportApi.subscribeToExportProgress.mockImplementation(() => () => {});
    exportApi.getExportStatus.mockResolvedValue({ state: 'active', progress: 0 });
    exportApi.getExportDownload.mockResolvedValue({ downloadUrl: 'https://example.invalid/a.mp4' });
    localStorage.clear();
    localStorage.setItem('authToken', 'token-1');
    localStorage.setItem('user', JSON.stringify({ sub: 'user-1', groups: ['ADMIN'] }));
    syncIdentity();
    openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    syncIdentity();
  });

  const switchAccount = async (sub = 'user-2') => {
    localStorage.setItem('user', JSON.stringify({ sub, groups: ['ADMIN'] }));
    await act(async () => { syncIdentity(); });
  };

  const completeExport = async (jobId = '4242') => {
    const { callbacks } = await startExport(jobId);
    await act(async () => { callbacks.onComplete({ jobId }); });
    // Establish that the completed state was actually reached, so a case that
    // depends on a finished export cannot pass against a still-exporting page.
    expect(screen.getByRole('button', { name: /download video/i })).toBeTruthy();
    return callbacks;
  };

  test('a completed export remains downloadable for its own attempt', async () => {
    await renderPage();
    await completeExport();

    const button = screen.getByRole('button', { name: /download/i });
    await act(async () => { button.click(); });

    expect(openSpy).toHaveBeenCalledWith('https://example.invalid/a.mp4', '_blank');
  });

  test('an identity change clears previous-session export state', async () => {
    await renderPage();
    await completeExport();
    expect(screen.queryByRole('button', { name: /download/i })).toBeTruthy();

    await switchAccount();

    expect(screen.queryByRole('button', { name: /download/i })).toBeNull();
    expect(screen.queryByText(/4242/)).toBeNull();
    expect(screen.queryByText(/complete/i)).toBeNull();
  });

  test('a previous session\u2019s completed export is no longer actionable', async () => {
    await renderPage();
    await completeExport();
    await switchAccount();

    expect(exportApi.getExportDownload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /export video/i })).toBeTruthy();  // idle
  });

  test('a delayed download response after an identity change does not open a URL', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await switchAccount();
    await act(async () => {
      pending.resolve({ downloadUrl: 'https://example.invalid/a.mp4' });
      await pending.promise;
    });

    expect(openSpy).not.toHaveBeenCalled();
  });

  test('a delayed download error after an identity change sets no message', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await switchAccount();
    await act(async () => {
      pending.reject(Object.assign(new Error('gone'), { response: { status: 404 } }));
      await pending.promise.catch(() => {});
    });

    expect(screen.queryByText(/no longer available/i)).toBeNull();
  });

  test('a delayed download response after unmount does not open a URL', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    const { unmount } = await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    unmount();
    await act(async () => {
      pending.resolve({ downloadUrl: 'https://example.invalid/a.mp4' });
      await pending.promise;
    });

    expect(openSpy).not.toHaveBeenCalled();
  });

  test('a delayed download response after export-another does not open a URL', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await act(async () => { screen.getByRole('button', { name: /export another/i }).click(); });
    await act(async () => {
      pending.resolve({ downloadUrl: 'https://example.invalid/a.mp4' });
      await pending.promise;
    });

    expect(openSpy).not.toHaveBeenCalled();
  });

  test('a delayed download response after same-identity supersession does not open a URL', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    await renderPage();
    await completeExport('4242');

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await act(async () => { screen.getByRole('button', { name: /export another/i }).click(); });
    await startExport('5555');                       // a different job, same identity
    await act(async () => {
      pending.resolve({ downloadUrl: 'https://example.invalid/a.mp4' });
      await pending.promise;
    });

    expect(openSpy).not.toHaveBeenCalled();
  });

  // The backend's 404 now covers every unusable stored reference -- an
  // unapproved bucket, another episode's namespace, an ambiguous object name --
  // not only a missing or expired job, so the wording must not send anyone off
  // to render the episode again (D8-7F).
  test('an unavailable download is reported without instructing another render', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await act(async () => {
      pending.reject(Object.assign(new Error('gone'), { response: { status: 404 } }));
      await pending.promise.catch(() => {});
    });

    expect(screen.getByText('This export is not available to download.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Export the episode again/i);
    expect(document.body.textContent).not.toMatch(/get a new download/i);
    // The completed export is intact and the existing action is still there.
    expect(screen.getByRole('heading', { name: 'Export Complete!' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /download/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /export another/i })).toBeTruthy();
    // Nothing rendered again, and nothing of the backend's answer leaked.
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
    expect(openSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/gone/i);
  });

  // A 503 is the server's own export storage configuration. It is temporary from
  // the caller's side, and rendering repairs nothing, so it keeps the existing
  // temporary wording.
  test('a temporary storage failure keeps the existing retry wording', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await act(async () => {
      pending.reject(Object.assign(new Error('unavailable'), { response: { status: 503 } }));
      await pending.promise.catch(() => {});
    });

    expect(screen.getByText('Download temporarily unavailable. Try downloading again without rendering another video.'))
      .toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Export the episode again/i);
    expect(screen.getByRole('button', { name: /download/i })).toBeTruthy();
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toMatch(/503/);
  });

  test('an obsolete attempt cannot write the download message of a newer one', async () => {
    const first = deferred();
    exportApi.getExportDownload.mockReturnValue(first.promise);
    await renderPage();
    await completeExport('4242');

    await act(async () => { screen.getByRole('button', { name: /download/i }).click(); });
    await act(async () => { screen.getByRole('button', { name: /export another/i }).click(); });
    await startExport('5555');

    await act(async () => {
      first.reject(Object.assign(new Error('gone'), { response: { status: 404 } }));
      await first.promise.catch(() => {});
    });

    expect(screen.queryByText('This export is not available to download.')).toBeNull();
    expect(screen.queryByText(/temporarily unavailable/i)).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    expect(exportApi.startExport).toHaveBeenCalledTimes(2);   // both were intended
  });

  test('a stale cancellation response does not reset a newer export', async () => {
    // Reachable through the real UI only in this order: while a cancellation is
    // pending the page is still exporting, so no new export can be started from
    // that state. The original attempt is settled by a competing completion,
    // Export Another returns the page to idle, and only then can a newer export
    // begin and the older cancellation resolve against it.
    const pending = deferred();
    exportApi.cancelExport.mockReturnValue(pending.promise);
    await renderPage();
    const { callbacks } = await startExport('4242');

    await act(async () => { screen.getByRole('button', { name: /cancel export/i }).click(); });
    expect(exportApi.cancelExport).toHaveBeenCalledTimes(1);
    expect(exportApi.cancelExport).toHaveBeenCalledWith('4242');

    // A completion wins the race while the cancellation is still in flight.
    await act(async () => { callbacks.onComplete({ jobId: '4242' }); });
    expect(screen.getByRole('button', { name: /download video/i })).toBeTruthy();

    await act(async () => { screen.getByRole('button', { name: /export another/i }).click(); });
    const newer = await startExport('5555');
    expect(newer.jobId).toBe('5555');

    await act(async () => { pending.resolve({ success: true }); await pending.promise; });

    // The newer attempt is untouched: still exporting, still its own job, and
    // no further render was started. Suppressing the stale response is not a
    // cancellation and issues nothing to the server.
    expect(exportApi.startExport).toHaveBeenCalledTimes(2);
    expect(exportApi.cancelExport).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /cancel export/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /download video/i })).toBeNull();
  });

  test('a delayed download success after unmount does not open a URL', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    const { unmount } = await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download video/i }).click(); });
    expect(exportApi.getExportDownload).toHaveBeenCalledWith('4242');
    unmount();
    await act(async () => {
      pending.resolve({ downloadUrl: 'https://example.invalid/a.mp4' });
      await pending.promise;
    });

    // Unmount advances the attempt and drops its live job identifier, so the
    // response fails its ownership check. The request itself was not cancelled
    // and any URL already issued for it is not revoked.
    expect(openSpy).not.toHaveBeenCalled();
  });

  test('a delayed download failure after unmount has no current-page effect', async () => {
    const pending = deferred();
    exportApi.getExportDownload.mockReturnValue(pending.promise);
    const { unmount } = await renderPage();
    await completeExport();

    await act(async () => { screen.getByRole('button', { name: /download video/i }).click(); });
    unmount();
    await act(async () => {
      pending.reject(Object.assign(new Error('gone'), { response: { status: 404 } }));
      await pending.promise.catch(() => {});
    });

    expect(openSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/temporarily unavailable/i);
    expect(document.body.textContent).not.toMatch(/no longer available/i);
  });

  test('no server-side cancellation is issued on an identity change', async () => {
    await renderPage();
    await startExport();
    await switchAccount();
    expect(exportApi.cancelExport).not.toHaveBeenCalled();
  });

  test('a failed socket delivery never starts another render', async () => {
    await renderPage();
    const { callbacks } = await startExport();
    await act(async () => { callbacks.onFailed({ jobId: '4242', error: 'Export failed' }); });
    await act(async () => { vi.advanceTimersByTime(60000); });
    expect(exportApi.startExport).toHaveBeenCalledTimes(1);
  });
});
