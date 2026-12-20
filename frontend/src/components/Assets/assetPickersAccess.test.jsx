/**
 * Phase 2 — consumers 6 and 7: the pickers that browse the catalog
 * (Evoni, 2026-12-19).
 *
 * Both used to show an empty list when the read was refused, and the season
 * picker also printed the server's own words. What must hold:
 *   - the saved selection is never touched by a failed read: the chosen
 *     picture keeps showing and Remove keeps working;
 *   - a successful empty read still says there is nothing in Files;
 *   - 403, 401, 500 and no connection each say their own thing;
 *   - no raw server or database text ever reaches the screen;
 *   - nothing read earlier is left visible behind a refusal.
 *
 * The real components; only the asset service is replaced. No network.
 */
import { vi, describe, test, expect, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/assetService', () => ({ assetService: { getAssets: vi.fn() } }));

import { assetService } from '../../services/assetService';
import SeasonPicturePicker from '../Show/SeasonPicturePicker';
import AssetLinkModal from './AssetLinkModal';

const httpError = (status, data = {}) => ({ message: `Request failed with status code ${status}`, response: { status, data } });
const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });

const PICTURE = {
  id: 'a1', name: 'Gala look 3', media_type: 'image', asset_type: 'PROMO_LALA',
  s3_url_processed: 'https://example.invalid/processed.png',
};

const CASES = [
  ['access restricted (403)', () => httpError(403, { error: 'Admin access required', code: 'AUTH_GROUP_REQUIRED' }), 'restricted'],
  ['session expired (401)', () => httpError(401, { error: 'Unauthorized', code: 'AUTH_REQUIRED' }), 'session'],
  ['server failure (500)', () => httpError(500, { error: 'Failed to get assets' }), 'server'],
  ['network failure', () => networkError(), 'network'],
];

/** A body that leaks the sort of thing the server says to itself. */
const LEAKY = httpError(500, {
  error: 'Failed to get assets',
  message: 'relation "asset_labels" does not exist',
  sql: 'SELECT "Asset"."s3_key_raw" FROM "assets" AS "Asset"',
});

beforeEach(() => { assetService.getAssets.mockReset(); });

describe('SeasonPicturePicker (consumer 6)', () => {
  const SAVED = 'https://example.invalid/saved-cover.png';
  const draw = (props = {}) => {
    const onChange = vi.fn();
    const utils = render(
      <MemoryRouter>
        <SeasonPicturePicker showId="show-1" label="Cover" value={null} onChange={onChange} {...props} />
      </MemoryRouter>,
    );
    return { ...utils, onChange };
  };
  const openPicker = () => fireEvent.click(screen.getByTestId('sst-picture-open-Cover'));

  test('a successful empty read still says there are no pictures in Files', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [] } });
    draw();
    openPicker();
    expect(await screen.findByText(/No pictures in Files yet/)).toBeTruthy();
    expect(screen.queryByTestId('sst-picture-access-Cover')).toBeNull();
  });

  test('a successful populated read offers the pictures', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [PICTURE] } });
    draw();
    openPicker();
    expect(await screen.findByLabelText('Use Gala look 3 for the cover')).toBeTruthy();
    expect(screen.queryByTestId('sst-picture-access-Cover')).toBeNull();
  });

  test.each(CASES)('%s says why, and never that Files is empty', async (_n, make, kind) => {
    assetService.getAssets.mockRejectedValue(make());
    draw();
    openPicker();
    const notice = await screen.findByTestId('sst-picture-access-Cover');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText(/No pictures in Files yet/)).toBeNull();
    // And no endless "Loading your files…" behind the notice.
    expect(screen.queryByText(/Loading your files/)).toBeNull();
  });

  test('the saved picture and Remove are untouched by a refused read', async () => {
    assetService.getAssets.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    const { onChange } = draw({ value: SAVED });
    openPicker();
    await screen.findByTestId('sst-picture-access-Cover');

    const saved = screen.getByAltText('Cover: chosen');
    expect(saved.getAttribute('src')).toBe(SAVED);
    fireEvent.click(screen.getByLabelText('Remove the cover'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test('no raw server or database text reaches the screen', async () => {
    assetService.getAssets.mockRejectedValue(LEAKY);
    draw({ value: SAVED });
    openPicker();
    const body = await screen.findByTestId('sst-picture-list-Cover');
    for (const leak of ['asset_labels', 'relation', 'SELECT', 's3_key_raw', 'Failed to get assets']) {
      expect(body.textContent).not.toContain(leak);
    }
  });

  test('a refused read is tried again the next time the picker is opened', async () => {
    assetService.getAssets.mockRejectedValueOnce(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    draw();
    openPicker();
    await screen.findByTestId('sst-picture-access-Cover');

    assetService.getAssets.mockResolvedValue({ data: { data: [PICTURE] } });
    openPicker();                       // closes
    await waitFor(() => expect(screen.queryByTestId('sst-picture-list-Cover')).toBeNull());
    openPicker();                       // opens again, and reads again
    expect(await screen.findByLabelText('Use Gala look 3 for the cover')).toBeTruthy();
    expect(screen.queryByTestId('sst-picture-access-Cover')).toBeNull();
    expect(assetService.getAssets).toHaveBeenCalledTimes(2);
  });
});

describe('AssetLinkModal (consumer 7)', () => {
  const draw = () => {
    const onLink = vi.fn();
    const utils = render(
      <AssetLinkModal show={{ id: 'show-1', name: 'Styling Adventures' }} episode={{ id: 'ep-1' }} onLink={onLink} onClose={vi.fn()} />,
    );
    return { ...utils, onLink };
  };

  test('a successful empty read still says no assets were found', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [] } });
    draw();
    expect(await screen.findByText('No assets found')).toBeTruthy();
    expect(screen.queryByTestId('asset-link-access-notice')).toBeNull();
  });

  test('a successful populated read offers the files to link', async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [PICTURE] } });
    draw();
    expect(await screen.findByText('Gala look 3')).toBeTruthy();
    expect(screen.queryByTestId('asset-link-access-notice')).toBeNull();
  });

  test.each(CASES)('%s says why, and never that no assets were found', async (_n, make, kind) => {
    assetService.getAssets.mockRejectedValue(make());
    draw();
    const notice = await screen.findByTestId('asset-link-access-notice');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText('No assets found')).toBeNull();
  });

  test('nothing is offered to link behind a refusal, and the modal still closes', async () => {
    assetService.getAssets.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    const { container } = draw();
    await screen.findByTestId('asset-link-access-notice');
    expect(container.querySelectorAll('.asset-card')).toHaveLength(0);
    expect(screen.getByText(/Cancel|Close/i)).toBeTruthy();
  });

  test('no raw server or database text reaches the screen', async () => {
    assetService.getAssets.mockRejectedValue(LEAKY);
    const { container } = draw();
    await screen.findByTestId('asset-link-access-notice');
    for (const leak of ['asset_labels', 'relation', 'SELECT', 's3_key_raw', 'Failed to get assets']) {
      expect(container.textContent).not.toContain(leak);
    }
  });
});
