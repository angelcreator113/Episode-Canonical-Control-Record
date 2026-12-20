/**
 * Phase 3 — what a screen is holding when the account changes
 * (Evoni, 2026-12-19).
 *
 * ADMIN reads the private catalog, the pictures are on screen and selectable,
 * and then someone else signs in — in this tab or another — on the same show
 * and the same episode. What was read belongs to the previous account:
 *   - the thumbnails go, so nothing private is still there to choose;
 *   - the read runs again as whoever is signed in now, and a refusal says so
 *     in the screen's own words (Phase 2's notice, unchanged);
 *   - the user's own work stays: the canvas and its strokes, the season's
 *     saved picture, the Remove button.
 *
 * The real components. Only the HTTP client and the asset service are
 * replaced; the identity itself is the real one from utils/authSession,
 * driven by writing localStorage the way signing in does.
 */
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../services/assetService', () => ({ assetService: { getAssets: vi.fn() } }));

import api from '../../services/api';
import { assetService } from '../../services/assetService';
import { syncIdentity, identityEpoch } from '../../utils/authSession';
import EraseBrushCanvas from '../SceneStudio/EraseBrushCanvas';
import SeasonPicturePicker from '../Show/SeasonPicturePicker';
import LibraryTab from '../SceneStudio/panels/tabs/LibraryTab';

const ADMIN = { sub: 'sub-admin-1', email: 'owner@example.invalid', groups: ['ADMIN'] };
const HELPER = { sub: 'sub-helper-2', email: 'helper@example.invalid', groups: ['EDITOR'] };

const signIn = (account) => {
  localStorage.setItem('authToken', 'header.payload.signature');
  localStorage.setItem('user', JSON.stringify(account));
};

/** Someone signs in as another account, in this tab or in another one. */
const switchAccount = async (account) => {
  await act(async () => {
    signIn(account);
    syncIdentity();
  });
};

const refused = () => ({ message: 'Request failed with status code 403', response: { status: 403, data: { error: 'Admin access required', code: 'AUTH_GROUP_REQUIRED' } } });

const PICTURE = {
  id: 'a1', name: 'Gala look 3', media_type: 'image', location_name: 'Gala ballroom',
  s3_url_processed: 'https://example.invalid/processed.png',
};

beforeEach(() => {
  localStorage.clear();
  api.get.mockReset();
  assetService.getAssets.mockReset();
  signIn(ADMIN);
  syncIdentity();                 // start from a known account
});
afterEach(() => { localStorage.clear(); });

/* ------------------------------------------------------------------ *
 * Erase Brush — the replacement-image menu
 * ------------------------------------------------------------------ */
describe('Erase Brush, ADMIN to a non-admin on the same show and episode', () => {
  const PROPS = {
    canvasWidth: 1920, canvasHeight: 1080, zoom: 1, panX: 0, panY: 0,
    backgroundUrl: '', backgroundLayout: null,
    isProcessing: false, sceneId: 'scene-1', showId: 'show-1', episodeId: 'ep-1',
  };
  const handlers = () => ({
    onApply: vi.fn(), onReplaceWithImage: vi.fn(), onSegment: vi.fn(),
    onMultiPointSegment: vi.fn(), onTextSegment: vi.fn(), onCancel: vi.fn(),
    onExtractSelection: vi.fn(),
  });
  let acts;

  // jsdom has no 2D canvas; this stand-in accepts every call so a stroke can
  // be made. Nothing here is about the catalog.
  const fakeContext = () => new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'getImageData') return (_x, _y, w = 1, h = 1) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
      if (prop === 'measureText') return () => ({ width: 0 });
      if (prop === 'canvas') return document.createElement('canvas');
      return () => {};
    },
    set: () => true,
  });

  const useImage = () => screen.getByText('Use Image').closest('button');
  const menu = () => document.querySelector('.erase-image-menu');
  const thumbs = () => Array.from(document.querySelectorAll('.erase-image-menu-thumb'));
  const catalogCalls = () => api.get.mock.calls.filter(([url]) => url === '/api/v1/assets').length;
  const row = { ...PICTURE, url: PICTURE.s3_url_processed, thumbnail_url: PICTURE.s3_url_processed };

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeContext());
    HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  });

  const openWithOneImage = async () => {
    api.get.mockResolvedValue({ data: { data: [row] } });
    acts = handlers();
    render(<EraseBrushCanvas {...PROPS} {...acts} />);
    const canvas = document.querySelector('.erase-brush-canvas');
    fireEvent.mouseDown(canvas, { clientX: 20, clientY: 20, button: 0 });
    fireEvent.mouseUp(canvas, { clientX: 20, clientY: 20, button: 0 });
    await waitFor(() => expect(useImage().disabled).toBe(false));
    fireEvent.click(useImage());
    await waitFor(() => expect(menu()).toBeTruthy());
    await waitFor(() => expect(thumbs()).toHaveLength(1));
  };

  test('the previous account\'s pictures are gone and are no longer selectable', async () => {
    await openWithOneImage();
    api.get.mockRejectedValue(refused());

    await switchAccount(HELPER);

    await waitFor(() => expect(thumbs()).toHaveLength(0));
    expect(document.body.innerHTML).not.toContain('processed.png');
    expect(acts.onReplaceWithImage).not.toHaveBeenCalled();
  });

  test('the menu says why, in the words Phase 2 gave it', async () => {
    await openWithOneImage();
    api.get.mockRejectedValue(refused());
    await switchAccount(HELPER);

    const notice = await screen.findByTestId('erase-brush-access-notice');
    expect(notice.textContent).toMatch(/admin/i);
    expect(notice.textContent).not.toMatch(/Admin access required/);   // never the server's words
  });

  test('it reads again as the new account — the refusal is the new account\'s, not a cached one', async () => {
    await openWithOneImage();
    expect(catalogCalls()).toBe(1);
    api.get.mockRejectedValue(refused());

    await switchAccount(HELPER);

    await waitFor(() => expect(catalogCalls()).toBe(2));
  });

  test('the canvas and the stroke already painted are untouched', async () => {
    await openWithOneImage();
    api.get.mockRejectedValue(refused());
    await switchAccount(HELPER);
    await screen.findByTestId('erase-brush-access-notice');

    expect(document.querySelector('.erase-brush-canvas')).toBeTruthy();
    expect(useImage().disabled).toBe(false);      // the stroke is still there
    expect(screen.getByText('Use Image')).toBeTruthy();
  });

  test('back to an account that may read, the images come back', async () => {
    await openWithOneImage();
    api.get.mockRejectedValue(refused());
    await switchAccount(HELPER);
    await waitFor(() => expect(thumbs()).toHaveLength(0));

    api.get.mockResolvedValue({ data: { data: [row] } });
    await switchAccount(ADMIN);

    await waitFor(() => expect(thumbs()).toHaveLength(1));
    expect(screen.queryByTestId('erase-brush-access-notice')).toBeNull();
  });

  test('an ordinary token refresh changes nothing: no re-read, no flicker', async () => {
    await openWithOneImage();
    expect(catalogCalls()).toBe(1);

    const before = identityEpoch();
    await act(async () => {
      localStorage.setItem('authToken', 'a.brand.new-token');   // what the refresh does
      syncIdentity();
    });

    expect(identityEpoch()).toBe(before);     // not a transition
    expect(catalogCalls()).toBe(1);
    expect(thumbs()).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ *
 * Season Picture Picker
 * ------------------------------------------------------------------ */
describe('Season Picture Picker, ADMIN to a non-admin on the same show', () => {
  const SAVED = 'https://example.invalid/the-season-cover.png';
  const draw = (props = {}) => render(
    <MemoryRouter>
      <SeasonPicturePicker showId="show-1" label="Cover" value={SAVED} onChange={props.onChange || vi.fn()} />
    </MemoryRouter>,
  );
  const thumbs = () => Array.from(document.querySelectorAll('.sst-thumbs button'));
  const open = () => fireEvent.click(screen.getByTestId('sst-picture-open-Cover'));

  const openWithOnePicture = async () => {
    assetService.getAssets.mockResolvedValue({ data: { data: [PICTURE] } });
    const view = draw();
    open();
    await waitFor(() => expect(thumbs()).toHaveLength(1));
    return view;
  };

  test('the previous account\'s pictures are gone and are no longer selectable', async () => {
    const onChange = vi.fn();
    assetService.getAssets.mockResolvedValue({ data: { data: [PICTURE] } });
    draw({ onChange });
    open();
    await waitFor(() => expect(thumbs()).toHaveLength(1));

    assetService.getAssets.mockRejectedValue(refused());
    await switchAccount(HELPER);

    await waitFor(() => expect(thumbs()).toHaveLength(0));
    expect(document.body.innerHTML).not.toContain('processed.png');
    expect(onChange).not.toHaveBeenCalled();
  });

  test('the season\'s own saved picture stays, and Remove still works', async () => {
    const onChange = vi.fn();
    assetService.getAssets.mockResolvedValue({ data: { data: [PICTURE] } });
    draw({ onChange });
    open();
    await waitFor(() => expect(thumbs()).toHaveLength(1));

    assetService.getAssets.mockRejectedValue(refused());
    await switchAccount(HELPER);
    await screen.findByTestId('sst-picture-access-Cover');

    expect(screen.getByAltText('Cover: chosen').getAttribute('src')).toBe(SAVED);
    fireEvent.click(screen.getByLabelText('Remove the cover'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test('it says why, and never says "no pictures in Files yet"', async () => {
    await openWithOnePicture();
    assetService.getAssets.mockRejectedValue(refused());
    await switchAccount(HELPER);

    const notice = await screen.findByTestId('sst-picture-access-Cover');
    expect(notice.textContent).toMatch(/admin/i);
    expect(screen.queryByText(/No pictures in Files yet/)).toBeNull();
  });

  test('it reads again as the new account', async () => {
    await openWithOnePicture();
    expect(assetService.getAssets).toHaveBeenCalledTimes(1);
    assetService.getAssets.mockRejectedValue(refused());

    await switchAccount(HELPER);

    await waitFor(() => expect(assetService.getAssets).toHaveBeenCalledTimes(2));
  });

  test('an ordinary token refresh does not re-read or clear the grid', async () => {
    await openWithOnePicture();
    await act(async () => {
      localStorage.setItem('authToken', 'a.brand.new-token');
      syncIdentity();
    });
    expect(assetService.getAssets).toHaveBeenCalledTimes(1);
    expect(thumbs()).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ *
 * One more consumer, to show the same mechanism carries
 * ------------------------------------------------------------------ */
describe('Scene Studio Library tab', () => {
  test('rows read as ADMIN go when a non-admin signs in, and the reason is shown', async () => {
    api.get.mockResolvedValue({ data: { data: [PICTURE] } });
    render(<LibraryTab showId="show-1" episodeId="ep-1" canvasWidth={1920} canvasHeight={1080} onAddAsset={vi.fn()} />);
    await waitFor(() => expect(document.body.innerHTML).toContain('Gala ballroom'));

    api.get.mockRejectedValue(refused());
    await switchAccount(HELPER);

    await waitFor(() => expect(document.body.innerHTML).not.toContain('Gala ballroom'));
    const notice = await screen.findByTestId('library-tab-access-notice');
    expect(notice.textContent).toMatch(/admin/i);
  });
});
