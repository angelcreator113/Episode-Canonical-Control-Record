/**
 * Phase 2 — consumer 1: the Asset Library page (Evoni, 2026-12-19).
 *
 * The eight catalog reads are ADMIN-only now, so this page's own read can be
 * refused. What must hold:
 *   - a real empty library still says "No Assets Yet";
 *   - a refusal, an ended sign-in, a server failure and no connection each say
 *     their own thing and are never reported as an empty library;
 *   - rows from an earlier successful read do not stay on screen behind a
 *     refusal, and the count is not reported as a number;
 *   - a failure of the shows read is not reported as a files failure;
 *   - a late answer that arrives after a refusal does not repaint the rows.
 *
 * The real page and the real shared layer; only the two services, the uploader
 * and the router are replaced. No network.
 */
import { vi, describe, test, expect, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/assetService', () => ({ assetService: { getAssets: vi.fn(), uploadAsset: vi.fn(), deleteAsset: vi.fn() } }));
vi.mock('../services/showService', () => ({ default: { getAllShows: vi.fn() } }));
// A stand-in uploader whose button runs the page's own onUpload, which
// re-reads the catalog — the one way a success state asks for a second read.
vi.mock('../components/Assets/AssetUploader', () => ({
  default: ({ onUpload }) => (
    <button type="button" data-testid="fake-upload" onClick={() => onUpload([{ name: 'x.png' }], {})}>send</button>
  ),
}));

import { assetService } from '../services/assetService';
import showService from '../services/showService';
import AssetLibrary from './AssetLibrary';

const httpError = (status, data = {}) => ({ message: `Request failed with status code ${status}`, response: { status, data } });
const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });

const ASSET = {
  id: 'a1', name: 'Gala look 3', media_type: 'image', category: 'wardrobe_outfit',
  s3_url_processed: 'https://example.invalid/processed.png', width: 1920, height: 1080,
  created_at: '2026-12-01T00:00:00.000Z',
};

const draw = () => render(<MemoryRouter><AssetLibrary /></MemoryRouter>);

/** The asset's own rows on screen — the grid and the recent strip both carry its name as a title. */
const rows = () => screen.queryAllByTitle('Gala look 3');
const findRows = async () => { await waitFor(() => expect(rows().length).toBeGreaterThan(0)); return rows(); };

beforeEach(() => {
  // mockReset, not mockClear: a queued ...Once left over by an earlier test
  // would otherwise be consumed by the next test's first read.
  assetService.getAssets.mockReset();
  assetService.uploadAsset.mockReset();
  showService.getAllShows.mockReset();
  showService.getAllShows.mockResolvedValue({ data: [] });
  assetService.uploadAsset.mockResolvedValue({});
  window.alert = vi.fn();
  window.confirm = vi.fn(() => true);
});

/** Ask the page for a fresh read from a successful state, the way an upload does. */
const reRead = async () => {
  fireEvent.click(screen.getAllByText('Upload')[0]);
  fireEvent.click(await screen.findByTestId('fake-upload'));
};

describe('the four failure states, told apart', () => {
  test.each([
    ['access restricted (403)', httpError(403, { error: 'Admin access required', code: 'AUTH_GROUP_REQUIRED' }), 'restricted', 'Your files are not open to this account'],
    ['session expired (401)', httpError(401, { error: 'Unauthorized', code: 'AUTH_REQUIRED' }), 'session', 'Your files could not be read'],
    ['server failure (500)', httpError(500, { error: 'Failed to get assets' }), 'server', 'Your files could not be read'],
    ['network failure', networkError(), 'network', 'Your files could not be read'],
  ])('%s', async (_name, err, kind, heading) => {
    assetService.getAssets.mockRejectedValue(err);
    draw();
    const panel = await screen.findByTestId('al-failure');
    expect(screen.getByTestId('al-access-notice').getAttribute('data-kind')).toBe(kind);
    expect(panel.textContent).toContain(heading);
    // Never the empty-library wording.
    expect(screen.queryByText('No Assets Yet')).toBeNull();
  });
});

describe('a successful read is never dressed up as a failure', () => {
  test('a real empty library says so, and shows no notice', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [] } });
    draw();
    expect(await screen.findByText('No Assets Yet')).toBeTruthy();
    expect(screen.queryByTestId('al-failure')).toBeNull();
    expect(screen.queryByTestId('al-access-notice')).toBeNull();
  });

  test('a populated library lists its files and shows no notice', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [ASSET] } });
    draw();
    await findRows();
    expect(screen.queryByTestId('al-failure')).toBeNull();
  });

  test('a shows failure is not an asset-access failure', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [ASSET] } });
    showService.getAllShows.mockRejectedValue(httpError(500, { error: 'Failed to get shows' }));
    draw();
    await findRows();
    expect(screen.queryByTestId('al-failure')).toBeNull();
  });
});

describe('nothing from an earlier read is left visible behind a refusal', () => {
  test('a re-read that is refused clears the rows and stops counting them', async () => {
    assetService.getAssets.mockResolvedValueOnce({ data: { data: [ASSET] } });
    const { container } = render(<MemoryRouter><AssetLibrary embedded /></MemoryRouter>);
    await findRows();
    expect(container.querySelector('.al-embedded-count').textContent).toBe('1 asset');

    assetService.getAssets.mockRejectedValueOnce(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    await reRead();
    await screen.findByTestId('al-failure');
    expect(rows()).toHaveLength(0);
    expect(screen.getByTestId('al-count-unknown').textContent).toBe('files not read');
    expect(screen.getByTestId('al-access-notice').getAttribute('data-kind')).toBe('restricted');
  });

  test('Try again recovers when the read is allowed again', async () => {
    assetService.getAssets.mockRejectedValueOnce(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    draw();
    await screen.findByTestId('al-failure');

    assetService.getAssets.mockResolvedValueOnce({ data: { data: [ASSET] } });
    fireEvent.click(screen.getByText('Try again'));
    await findRows();
    expect(screen.queryByTestId('al-failure')).toBeNull();
  });
});

describe('a late answer', () => {
  // The page keeps exactly one read in flight: fetchData runs on mount, and the
  // only ways to ask again (Try again, an upload) are reachable only once the
  // previous read has finished and set `loading` false. So an older answer
  // cannot land on top of a newer one. What is reachable is a slow answer, and
  // it must not flash a false empty library on its way.
  test('a slow re-read never claims an empty library on its way to a refusal', async () => {
    assetService.getAssets.mockResolvedValueOnce({ data: { data: [ASSET] } });
    render(<MemoryRouter><AssetLibrary embedded /></MemoryRouter>);
    await findRows();

    let refuse;
    assetService.getAssets.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { refuse = () => reject(httpError(403, { code: 'AUTH_GROUP_REQUIRED' })); }),
    );
    await reRead();
    await waitFor(() => expect(assetService.getAssets).toHaveBeenCalledTimes(2));
    // In flight: no empty-library claim, and no notice yet either.
    expect(screen.queryByText('No Assets Yet')).toBeNull();
    expect(screen.queryByTestId('al-access-notice')).toBeNull();

    refuse();
    await screen.findByTestId('al-failure');
    expect(rows()).toHaveLength(0);
    expect(screen.queryByText('No Assets Yet')).toBeNull();
  });

  test('only one read is in flight at a time: a re-read is asked for only after the last one landed', async () => {
    assetService.getAssets.mockResolvedValueOnce({ data: { data: [ASSET] } });
    render(<MemoryRouter><AssetLibrary embedded /></MemoryRouter>);
    await findRows();
    expect(assetService.getAssets).toHaveBeenCalledTimes(1);

    assetService.getAssets.mockResolvedValueOnce({ data: { data: [] } });
    await reRead();
    await waitFor(() => expect(screen.queryByText('No Assets Yet')).toBeTruthy());
    expect(assetService.getAssets).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('al-failure')).toBeNull();
  });
});

describe('the page itself is closed to a non-admin', () => {
  test('App wraps /assets in AdminOnly, so the read is never even asked for', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/App.jsx', 'utf8'));
    expect(src).toMatch(/<Route\s+path="\/assets"\s+element=\{<AdminOnly><AssetLibrary\s*\/><\/AdminOnly>\}/);
  });
});
