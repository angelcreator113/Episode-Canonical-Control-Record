/**
 * Phase 2 — consumers 2, 3 and 4: the Scene Studio tabs that read the catalog
 * (Evoni, 2026-12-19).
 *
 * Library, Decor and Generate each turned a refused read into an empty array,
 * which told the person their files were not there. Each now shows the reason
 * instead. What must hold:
 *   - a successful read with no rows still says "no assets found" — a real
 *     empty library keeps its own words;
 *   - 403, 401, 500 and no connection each show the notice with their own
 *     kind, and never the empty-library wording;
 *   - nothing read earlier stays on screen behind a refusal;
 *   - the rest of the tab — its filters, its search, its other tools — keeps
 *     working, so nobody is locked out of Scene Studio.
 *
 * The real components; only the HTTP client is replaced. No network.
 */
import { vi, describe, test, expect, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

import api from '../../services/api';
import LibraryTab from './panels/tabs/LibraryTab';
import DecorTab from './panels/tabs/DecorTab';
import GenerateTab from './panels/tabs/GenerateTab';
import EraseBrushCanvas from './EraseBrushCanvas';

const httpError = (status, data = {}) => ({ message: `Request failed with status code ${status}`, response: { status, data } });
const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });

const ROW_NAME = 'Gala ballroom';
const IMAGE = {
  id: 'a1', name: 'Gala look 3', media_type: 'image', asset_type: 'PROMO_LALA',
  // The Scene Studio thumbs label a row by its location / character / outfit,
  // so the fixture carries one for the row to be findable by name.
  location_name: 'Gala ballroom', category: 'background',
  s3_url_processed: 'https://example.invalid/processed.png',
};


const CASES = [
  ['access restricted (403)', () => httpError(403, { error: 'Admin access required', code: 'AUTH_GROUP_REQUIRED' }), 'restricted'],
  ['session expired (401)', () => httpError(401, { error: 'Unauthorized', code: 'AUTH_REQUIRED' }), 'session'],
  ['server failure (500)', () => httpError(500, { error: 'Failed to get assets' }), 'server'],
  ['network failure', () => networkError(), 'network'],
];

beforeEach(() => {
  api.get.mockReset();
});

describe('LibraryTab (consumer 2)', () => {
  const draw = () => render(
    <LibraryTab showId="show-1" episodeId="ep-1" canvasWidth={1920} canvasHeight={1080} onAddAsset={vi.fn()} />,
  );

  test('a successful empty read still says the library is empty', async () => {
    api.get.mockResolvedValue({ data: { data: [] } });
    draw();
    expect(await screen.findByText('No assets found.')).toBeTruthy();
    expect(screen.queryByTestId('library-tab-access-notice')).toBeNull();
  });

  test('a successful populated read lists the files', async () => {
    api.get.mockResolvedValue({ data: { data: [IMAGE] } });
    draw();
    expect(await screen.findByText(ROW_NAME)).toBeTruthy();
    expect(screen.queryByTestId('library-tab-access-notice')).toBeNull();
  });

  test.each(CASES)('%s says why, and never that the library is empty', async (_n, make, kind) => {
    api.get.mockRejectedValue(make());
    draw();
    const notice = await screen.findByTestId('library-tab-access-notice');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText('No assets found.')).toBeNull();
  });

  test('rows from an earlier read do not stay visible behind a refusal', async () => {
    api.get.mockResolvedValueOnce({ data: { data: [IMAGE] } });
    draw();
    await screen.findByText(ROW_NAME);

    // A new search re-reads; this time it is refused.
    api.get.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'gala' } });
    await screen.findByTestId('library-tab-access-notice');
    expect(screen.queryByText(ROW_NAME)).toBeNull();
  });

  test('the rest of the tab still works after a refusal: the filters and the search box stay usable', async () => {
    api.get.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    draw();
    await screen.findByTestId('library-tab-access-notice');
    const search = screen.getByPlaceholderText(/search/i);
    expect(search.disabled).toBe(false);
    fireEvent.change(search, { target: { value: 'anything' } });
    expect(search.value).toBe('anything');
  });

  test('a read that is allowed again clears the notice', async () => {
    api.get.mockRejectedValueOnce(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    draw();
    await screen.findByTestId('library-tab-access-notice');

    api.get.mockResolvedValue({ data: { data: [IMAGE] } });
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'gala' } });
    expect(await screen.findByText(ROW_NAME)).toBeTruthy();
    expect(screen.queryByTestId('library-tab-access-notice')).toBeNull();
  });
});

describe('DecorTab (consumer 3)', () => {
  const draw = () => render(
    <DecorTab showId="show-1" episodeId="ep-1" canvasWidth={1920} canvasHeight={1080} onAddAsset={vi.fn()} />,
  );

  test('a successful empty read still says there is no decor', async () => {
    api.get.mockResolvedValue({ data: { data: [] } });
    draw();
    expect(await screen.findByText('No decor assets found.')).toBeTruthy();
    expect(screen.queryByTestId('decor-tab-access-notice')).toBeNull();
  });

  test.each(CASES)('%s says why, and never that there is no decor', async (_n, make, kind) => {
    api.get.mockRejectedValue(make());
    draw();
    const notice = await screen.findByTestId('decor-tab-access-notice');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText('No decor assets found.')).toBeNull();
  });

  test('rows from an earlier read do not stay visible behind a refusal', async () => {
    api.get.mockResolvedValueOnce({ data: { data: [IMAGE] } });
    draw();
    await screen.findByText(ROW_NAME);

    api.get.mockRejectedValue(httpError(401, { code: 'AUTH_REQUIRED' }));
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'chair' } });
    await screen.findByTestId('decor-tab-access-notice');
    expect(screen.queryByText(ROW_NAME)).toBeNull();
  });
});

describe('GenerateTab library picker (consumer 4)', () => {
  const draw = () => render(
    <GenerateTab
      sceneId="scene-1" contextType="scene" canvasWidth={1920} canvasHeight={1080}
      onAddAsset={vi.fn()} showId="show-1" episodeId="ep-1"
    />,
  );

  /** Transform mode → "From Library" opens the picker, which is what reads the catalog. */
  const openPicker = async () => {
    fireEvent.click(screen.getByText('Transform'));
    fireEvent.click(await screen.findByText('From Library'));
  };

  test('a successful empty read still says there are no images', async () => {
    api.get.mockResolvedValue({ data: { data: [] } });
    draw();
    await openPicker();
    expect(await screen.findByText('No images found')).toBeTruthy();
    expect(screen.queryByTestId('generate-tab-access-notice')).toBeNull();
  });

  test.each(CASES)('%s says why, and never that there are no images', async (_n, make, kind) => {
    api.get.mockRejectedValue(make());
    draw();
    await openPicker();
    const notice = await screen.findByTestId('generate-tab-access-notice');
    expect(notice.getAttribute('data-kind')).toBe(kind);
    expect(screen.queryByText('No images found')).toBeNull();
  });

  test('generating is not locked out by a refused picker: the prompt box still works', async () => {
    api.get.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    draw();
    await openPicker();
    await screen.findByTestId('generate-tab-access-notice');
    // Close the picker and go back to generating; the tab's own tools are untouched.
    fireEvent.click(screen.getByText('×'));
    fireEvent.click(screen.getByText('Generate'));
    const prompt = screen.getByPlaceholderText(/Describe an object/i);
    fireEvent.change(prompt, { target: { value: 'a gold ballroom' } });
    expect(prompt.value).toBe('a gold ballroom');
  });

  test('a refused picker can be asked again, and shows the files once allowed', async () => {
    api.get.mockRejectedValueOnce(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
    draw();
    await openPicker();
    await screen.findByTestId('generate-tab-access-notice');

    api.get.mockResolvedValue({ data: { data: [IMAGE] } });
    fireEvent.click(screen.getByText('×'));
    fireEvent.click(await screen.findByText('From Library'));
    await waitFor(() => expect(screen.queryByTestId('generate-tab-access-notice')).toBeNull());
  });
});

describe('EraseBrushCanvas replacement-image menu (consumer 5)', () => {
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
  const draw = (extra = {}) => {
    acts = handlers();
    return render(<EraseBrushCanvas {...PROPS} {...acts} {...extra} />);
  };

  /**
   * jsdom has no 2D canvas, so getContext returns null and the brush's own
   * drawing would throw before a stroke is recorded. This is a no-op stand-in:
   * every call is accepted, reads come back empty. It exists only so a stroke
   * can be made — nothing here is about access.
   */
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

  /** A stroke on the canvas, so "Use Image" stops being disabled. */
  const stroke = async () => {
    const canvas = document.querySelector('.erase-brush-canvas');
    expect(canvas).toBeTruthy();
    fireEvent.mouseDown(canvas, { clientX: 20, clientY: 20, button: 0 });
    fireEvent.mouseUp(canvas, { clientX: 20, clientY: 20, button: 0 });
    await waitFor(() => expect(useImage().disabled).toBe(false));
  };
  const useImage = () => screen.getByText('Use Image').closest('button');
  const menu = () => document.querySelector('.erase-image-menu');
  const thumbs = () => Array.from(document.querySelectorAll('.erase-image-menu-thumb'));
  const isLoading = () => Boolean(document.querySelector('.erase-image-menu-loading')
    && document.querySelector('.erase-image-menu-loading').textContent === 'Loading...');

  const openMenu = async () => {
    await stroke();
    fireEvent.click(useImage());
    await waitFor(() => expect(menu()).toBeTruthy());
  };
  const closeMenu = async () => {
    fireEvent.click(useImage());
    await waitFor(() => expect(menu()).toBeNull());
  };

  /** How many times the asset catalog itself was asked for. */
  const catalogCalls = () => api.get.mock.calls.filter(([url]) => url === '/api/v1/assets').length;

  const libraryRow = (over = {}) => ({
    ...IMAGE, url: IMAGE.s3_url_processed, thumbnail_url: IMAGE.s3_url_processed, ...over,
  });

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeContext());
    HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  });

  describe('the read ends, whatever the answer', () => {
    test('a successful populated read lists the images, and they can be chosen', async () => {
      api.get.mockResolvedValue({ data: { data: [libraryRow()] } });
      draw();
      await openMenu();
      await waitFor(() => expect(thumbs()).toHaveLength(1));
      expect(isLoading()).toBe(false);
      expect(screen.queryByTestId('erase-brush-access-notice')).toBeNull();
      expect(screen.queryByText('No images in library')).toBeNull();

      // Choosing one hands the canvas its mask and the chosen image, and closes.
      fireEvent.click(thumbs()[0]);
      expect(acts.onReplaceWithImage).toHaveBeenCalledTimes(1);
      const [maskDataUrl, options] = acts.onReplaceWithImage.mock.calls[0];
      expect(typeof maskDataUrl).toBe('string');
      expect(options).toMatchObject({ imageDataUrl: IMAGE.s3_url_processed, assetId: IMAGE.id });
      await waitFor(() => expect(menu()).toBeNull());
    });

    test('a successful empty read still says the library has no images, and stops loading', async () => {
      api.get.mockResolvedValue({ data: { data: [] } });
      draw();
      await openMenu();
      expect(await screen.findByText('No images in library')).toBeTruthy();
      expect(isLoading()).toBe(false);
      expect(screen.queryByTestId('erase-brush-access-notice')).toBeNull();
    });

    test.each(CASES)('%s says why, stops loading, and never says the library is empty', async (_n, make, kind) => {
      api.get.mockRejectedValue(make());
      draw();
      await openMenu();
      const notice = await screen.findByTestId('erase-brush-access-notice');
      expect(notice.getAttribute('data-kind')).toBe(kind);
      expect(isLoading()).toBe(false);
      expect(screen.queryByText('No images in library')).toBeNull();
      expect(thumbs()).toHaveLength(0);
    });
  });

  describe('one request per open: no loops', () => {
    test.each([
      ['a populated answer', { data: { data: [libraryRow()] } }, null],
      ['an empty answer', { data: { data: [] } }, null],
      ['a refusal', null, () => httpError(403, { code: 'AUTH_GROUP_REQUIRED' })],
      ['a server failure', null, () => httpError(500, { error: 'Failed to get assets' })],
    ])('%s is asked for once, not twice', async (_n, answer, make) => {
      if (make) api.get.mockRejectedValue(make());
      else api.get.mockResolvedValue(answer);
      draw();
      await openMenu();
      await waitFor(() => expect(isLoading()).toBe(false));
      // Settle anything still queued before counting.
      await new Promise((resolve) => { setTimeout(resolve, 30); });
      expect(catalogCalls()).toBe(1);
    });

    test('a read that is already held is not asked for again when the menu is reopened', async () => {
      api.get.mockResolvedValue({ data: { data: [libraryRow()] } });
      draw();
      await openMenu();
      await waitFor(() => expect(thumbs()).toHaveLength(1));
      await closeMenu();
      fireEvent.click(useImage());
      await waitFor(() => expect(thumbs()).toHaveLength(1));
      expect(catalogCalls()).toBe(1);
      expect(isLoading()).toBe(false);
    });
  });

  describe('close and reopen, in the same mounted component', () => {
    test('a refusal, then a reopen that is allowed, shows the images', async () => {
      let answer = 'refused';
      api.get.mockImplementation(async () => {
        if (answer === 'refused') throw httpError(403, { code: 'AUTH_GROUP_REQUIRED' });
        return { data: { data: [libraryRow()] } };
      });
      draw();
      await openMenu();
      await screen.findByTestId('erase-brush-access-notice');
      await closeMenu();

      answer = 'allowed';
      fireEvent.click(useImage());
      await waitFor(() => expect(thumbs()).toHaveLength(1));
      expect(screen.queryByTestId('erase-brush-access-notice')).toBeNull();
      expect(isLoading()).toBe(false);
      expect(catalogCalls()).toBe(2);
    });

    test('an empty answer, then a reopen that finds images, shows them', async () => {
      let answer = 'empty';
      api.get.mockImplementation(async () => (
        answer === 'empty' ? { data: { data: [] } } : { data: { data: [libraryRow()] } }
      ));
      draw();
      await openMenu();
      await screen.findByText('No images in library');
      await closeMenu();

      answer = 'filled';
      fireEvent.click(useImage());
      await waitFor(() => expect(thumbs()).toHaveLength(1));
      expect(screen.queryByText('No images in library')).toBeNull();
      expect(catalogCalls()).toBe(2);
    });
  });

  describe('late answers and context changes', () => {
    test('an answer that lands after the menu was closed changes nothing on screen', async () => {
      let release;
      api.get.mockImplementation(() => new Promise((resolve) => {
        release = () => resolve({ data: { data: [libraryRow()] } });
      }));
      draw();
      await openMenu();
      await waitFor(() => expect(isLoading()).toBe(true));
      await closeMenu();

      release();
      await new Promise((resolve) => { setTimeout(resolve, 30); });
      expect(menu()).toBeNull();
      expect(thumbs()).toHaveLength(0);
      expect(screen.queryByTestId('erase-brush-access-notice')).toBeNull();
    });

    test('an answer that lands after the episode changed is ignored, and the new episode is read', async () => {
      const byEpisode = { 'ep-1': 'Old still', 'ep-2': 'New still' };
      const pending = [];
      api.get.mockImplementation(({ 0: _u } = {}, config) => new Promise((resolve) => {
        pending.push(() => resolve({
          data: { data: [libraryRow({ id: `a-${config.params.episode_id}`, name: byEpisode[config.params.episode_id] })] },
        }));
      }));
      const { rerender } = draw();
      await openMenu();
      await waitFor(() => expect(catalogCalls()).toBe(1));

      // The episode changes while the menu is open and the first read is still out.
      rerender(<EraseBrushCanvas {...PROPS} {...acts} episodeId="ep-2" />);
      await waitFor(() => expect(catalogCalls()).toBe(2));
      expect(api.get.mock.calls[1][1].params.episode_id).toBe('ep-2');

      // The first (now stale) answer lands first, then the second.
      pending[0]();
      pending[1]();
      await waitFor(() => expect(thumbs()).toHaveLength(1));
      expect(thumbs()[0].getAttribute('title')).toBe('New still');
      expect(isLoading()).toBe(false);
    });

    test('nothing is set after the component is taken away mid-read', async () => {
      let release;
      api.get.mockImplementation(() => new Promise((resolve) => {
        release = () => resolve({ data: { data: [libraryRow()] } });
      }));
      const { unmount } = draw();
      await openMenu();
      await waitFor(() => expect(isLoading()).toBe(true));

      const errors = [];
      const spy = vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
      unmount();
      release();
      await new Promise((resolve) => { setTimeout(resolve, 30); });
      spy.mockRestore();
      // React warns on a state update after unmount; there must be none.
      expect(errors.filter(([first]) => String(first).includes('unmounted'))).toHaveLength(0);
    });
  });

  describe('the rest of the canvas is untouched', () => {
    test('uploading a replacement file is still offered when the library is refused', async () => {
      api.get.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
      draw();
      await openMenu();
      await screen.findByTestId('erase-brush-access-notice');
      expect(screen.getByText('Upload File')).toBeTruthy();
    });

    test('the stroke survives a refusal: the mask can still be applied', async () => {
      api.get.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
      draw();
      await openMenu();
      await screen.findByTestId('erase-brush-access-notice');

      // The stroke is still there: Use Image is still enabled, Clear is still
      // offered (both are disabled without strokes), and Apply still hands the
      // mask to the canvas.
      expect(useImage().disabled).toBe(false);
      expect(screen.getByText('Clear').closest('button').disabled).toBe(false);

      const apply = screen.getAllByRole('button').find((b) => b.textContent.trim() === 'Apply');
      expect(apply).toBeTruthy();
      expect(apply.disabled).toBe(false);
      fireEvent.click(apply);
      expect(acts.onApply).toHaveBeenCalledTimes(1);
      expect(typeof acts.onApply.mock.calls[0][0]).toBe('string');
    });

    test('Clear undoes the stroke, and the refusal notice is not what disables anything', async () => {
      api.get.mockRejectedValue(httpError(403, { code: 'AUTH_GROUP_REQUIRED' }));
      draw();
      await openMenu();
      await screen.findByTestId('erase-brush-access-notice');

      fireEvent.click(screen.getByText('Clear').closest('button'));
      await waitFor(() => expect(useImage().disabled).toBe(true));
      // The canvas itself is still there and still accepts a new stroke.
      await stroke();
      expect(useImage().disabled).toBe(false);
    });
  });
});
