/**
 * Which browsers can composite VP9 alpha, and what a player says when one
 * cannot (Safari transparency, Phase 1).
 *
 * The point of these cases: every browser on iPhone and iPad is WebKit, so
 * Chrome (CriOS) and Firefox (FxiOS) there have the same missing VP9 alpha as
 * Safari. The earlier predicate excluded them by name, which handed them the
 * cut-out to render opaque with no note at all.
 */
import { noVp9Alpha, isSafari, isAppleMobile, noAlphaNote, savedButNotTransparent, primeVideo, performerVideo } from './previewPlan';

// Real user-agent strings, one per browser this has to get right.
const UA = {
  ipadSafari: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iosFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15',
  iosEdge: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 EdgiOS/126.0.2592.87 Mobile/15E148 Safari/605.1.15',
  // iPadOS Safari asking for desktop sites: it reports itself as a Macintosh.
  ipadDesktopMode: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0',
};

describe('which browsers cannot composite VP9 alpha', () => {
  test.each([
    ['iPadOS Safari', UA.ipadSafari, 0],
    ['iPhone Safari', UA.iphoneSafari, 0],
    ['iOS Chrome (CriOS) — WebKit, same defect', UA.iosChrome, 0],
    ['iOS Firefox (FxiOS) — WebKit, same defect', UA.iosFirefox, 0],
    ['iOS Edge (EdgiOS) — WebKit, same defect', UA.iosEdge, 0],
    ['iPadOS Safari in desktop mode (reports Macintosh, has touch)', UA.ipadDesktopMode, 5],
    ['macOS Safari', UA.macSafari, 0],
  ])('%s cannot', (_name, ua, touch) => {
    expect(noVp9Alpha(ua, touch)).toBe(true);
  });

  test.each([
    ['macOS Chrome', UA.macChrome, 0],
    ['Windows Chrome', UA.winChrome, 0],
    ['Windows Edge', UA.winEdge, 0],
    ['Android Chrome', UA.androidChrome, 0],
    ['Android Firefox', UA.androidFirefox, 0],
    ['Windows Firefox', UA.winFirefox, 0],
    ['Linux Firefox', UA.linuxFirefox, 0],
  ])('%s can, so its playback path is untouched', (_name, ua, touch) => {
    expect(noVp9Alpha(ua, touch)).toBe(false);
  });

  // iPadOS "Request Desktop Website" is the dangerous case in BOTH directions:
  // an iPad must not be read as a Mac, and a real touchscreen PC must not be
  // read as an iPad.
  test.each([
    ['iPadOS Chrome in desktop mode', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', 5, true],
    ['iPadOS Firefox in desktop mode', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 5, true],
    ['a Windows touchscreen laptop running Chrome CAN composite', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', 10, false],
    ['an Android tablet CAN composite', 'Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', 10, false],
    ['a Linux touchscreen running Firefox CAN composite', 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0', 10, false],
  ])('%s', (_name, ua, touch, expected) => {
    expect(noVp9Alpha(ua, touch)).toBe(expected);
  });

  test('every iPhone and iPad user agent reads as Apple mobile', () => {
    for (const ua of [UA.ipadSafari, UA.iphoneSafari, UA.iosChrome, UA.iosFirefox, UA.iosEdge]) {
      expect(isAppleMobile(ua, 0)).toBe(true);
    }
  });

  test('with no browser object at all the predicates do not throw and claim nothing', () => {
    expect(noVp9Alpha('', 0)).toBe(false);
    expect(isAppleMobile('', 0)).toBe(false);
  });

  test('a Mac with no touch screen is a Mac, not an iPad', () => {
    expect(isAppleMobile(UA.macSafari, 0)).toBe(false);
    expect(isAppleMobile(UA.macChrome, 0)).toBe(false);
    expect(isAppleMobile(UA.ipadDesktopMode, 5)).toBe(true);
  });

  test('isSafari is kept as the same predicate under its old name', () => {
    expect(isSafari).toBe(noVp9Alpha);
  });
});

describe('what the viewer is told', () => {
  test('an iPhone or iPad is never told to use Chrome, because its Chrome fails too', () => {
    const onApple = noAlphaNote('Lala', true);
    expect(onApple).toContain('No browser on iPhone or iPad');
    expect(onApple).not.toMatch(/use chrome|use edge/i);
    expect(savedButNotTransparent(true)).not.toMatch(/use chrome|use edge/i);
  });

  test('a Mac is told which browser on that same machine will work', () => {
    expect(noAlphaNote('Lala', false)).toContain('Use Chrome or Edge');
    expect(savedButNotTransparent(false)).toContain('Use Chrome or Edge');
  });

  test('the sentence never says the cut-out is missing or unfinished', () => {
    for (const note of [savedButNotTransparent(true), savedButNotTransparent(false)]) {
      expect(note).toMatch(/saved/);
      expect(note).not.toMatch(/missing|isn't ready|not ready|failed/i);
    }
  });
});

describe('the cutout flag never claims a transparency the viewer is not getting', () => {
  const clip = { url_cutout: 'https://cdn/c.webm', url_raw: 'https://cdn/r.mp4', key_status: 'done', performer: 'lala' };

  test('Prime: WebKit gets the original and is told why; the flag is false', () => {
    const onWebKit = primeVideo(clip, true, true, true);
    expect(onWebKit).toMatchObject({ url: 'https://cdn/r.mp4', cutout: false });
    expect(onWebKit.note).toContain('No browser on iPhone or iPad');
    expect(primeVideo(clip, true, true, false).note).toContain('Use Chrome or Edge');
  });

  test('Prime: a browser that can composite still gets the cut-out, unchanged', () => {
    expect(primeVideo(clip, true, false)).toEqual({ url: 'https://cdn/c.webm', cutout: true, note: null });
  });

  test('a performer: same rule, same flag', () => {
    expect(performerVideo(clip, true, true)).toMatchObject({ url: 'https://cdn/r.mp4', cutout: false });
    expect(performerVideo(clip, false)).toEqual({ url: 'https://cdn/c.webm', cutout: true, note: null });
  });
});
