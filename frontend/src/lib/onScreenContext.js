/**
 * What an episode can put on screen, as resolveMoment reads it (E3, Evoni,
 * 2026-11-29).
 *
 * This is the Script tab's own loader, moved here so the Episode Overlays
 * readiness board resolves a cue to exactly the same thing the Script tab
 * does. Two surfaces building this list separately would disagree about what
 * a cue names, which is a correctness bug, not a tidiness one.
 *
 * A move, not a copy: EpisodeScriptTab calls this.
 *
 *   screens     the show's phone screens, with this episode's overrides
 *               merged in (GET /ui-overlays/:showId?episode_id=)
 *   icons       the icons on those screens, and the taps that reach each
 *               (scriptMoments.phoneIcons)
 *   overlays    this episode's own pieces and its look's approved wardrobe
 *               (GET /episodes/:id/overlays), plus the show's production
 *               overlays — each one something a script can show
 *   look        the wardrobe half of `overlays`, on its own
 *   production  the show's production overlays, on their own
 *   phoneFrame  the custom phone frame, if the show has one
 *
 * A failed read is logged and answered with an empty list for that part, as
 * it was on the Script tab: a page that cannot read the screens still shows
 * the script. But an empty list and a failed read are NOT the same fact
 * (Evoni, 2026-11-29), so `failed` says which parts did not answer:
 *
 *   failed  { screens, overlays, frame } -- true for each part whose request
 *           failed. A surface that would otherwise call a cue "Missing"
 *           because nothing matched must say "Unable to verify" instead when
 *           the part that would have matched it never answered. Parts that
 *           did answer keep their own, verified result.
 */

import { isScreen, isIcon, isProduction } from './overlayUtils';
import { phoneIcons } from './scriptMoments';

export const NO_FAILURES = Object.freeze({ screens: false, overlays: false, frame: false });

export const EMPTY_ON_SCREEN = Object.freeze({
  screens: [], icons: [], overlays: [], look: [], production: [], phoneFrame: null,
  failed: NO_FAILURES,
});

/** True when any part of the context failed to load. */
export const anyFailed = (on) => Boolean(on?.failed && Object.values(on.failed).some(Boolean));

/**
 * @param {object} api             services/api (injected, so this stays testable and pure of imports)
 * @param {object} opts
 * @param {string} opts.showId
 * @param {string} opts.episodeId
 * @param {string} [opts.logTag]   which page is asking, for the console
 */
export async function loadOnScreen(api, { showId, episodeId, logTag = 'onScreen' }) {
  if (!episodeId) return { ...EMPTY_ON_SCREEN };
  const failed = { screens: false, overlays: false, frame: false };

  // The show's overlays: its phone screens, and its production overlays
  // (Show Title, Lower Third…), each an overlay the script can show (Task #2793).
  const screens = showId
    ? api.get(`/api/v1/ui-overlays/${showId}?episode_id=${encodeURIComponent(episodeId)}`)
      .then((res) => {
        const all = (Array.isArray(res.data?.data) ? res.data.data : []).filter((o) => o && o.id);
        const phone = all.filter(isScreen);
        return {
          phone,
          // The icons on the phone, and the taps that reach each one (Task #2801).
          icons: phoneIcons(phone, all.filter(isIcon)),
          // The show's production overlays, keeping the identity the
          // readiness and usage calculations need (Evoni, 2026-11-30).
          //
          // This used to map to { key, label, image_url } only. Two things
          // were dropped and both mattered:
          //
          //   asset_id  resolveMoment passes it through as the cue's
          //             `asset_id`, and overlayReadiness compares THAT
          //             against /edit/sources' placed and unresolved ids.
          //             Without it a show overlay could never read as placed,
          //             only ever NOT_PLACED -- the very "not placed means
          //             missing" conflation we are removing elsewhere.
          //   available whether the show actually has the picture. The
          //             readiness branch looked for an episode-piece `status`
          //             ('approved' / 'outdated' / 'not_made'), which a show
          //             overlay has never had, and the lookup's `|| MISSING`
          //             default turned that absent FIELD into a missing
          //             ASSET. That is the reported defect.
          //
          // `scope` says where the asset lives, so readiness can score it by
          // the right rule instead of the episode's. `is_panel_master` marks
          // the stats panel's ART: it is an ordinary production overlay, so a
          // cue can resolve to it, but the blank master is not the episode's
          // finished panel (statsPanelService generates that per episode).
          production: all.filter(isProduction).map((o) => ({
            key: o.id,
            label: o.name || o.id,
            image_url: o.url || null,
            asset_id: o.asset_id || null,
            // No fallback: an entry is in this list only because isProduction
            // matched `category === 'production'`, so a default here would be
            // unreachable, and a mutation of it untestable.
            category: o.category,
            scope: 'show',
            available: Boolean(o.generated && o.url),
            is_panel_master: Boolean(o.stats_panel),
            is_episode_override: Boolean(o.is_episode_override),
          })),
        };
      })
      .catch((err) => {
        console.error(`[${logTag}] show overlays load failed:`, err);
        failed.screens = true;
        return { phone: [], icons: [], production: [] };
      })
    : Promise.resolve({ phone: [], icons: [], production: [] });

  // The episode's overlays, and its look's approved wardrobe pieces, each an overlay too (Task #2791).
  const overlays = api.get(`/api/v1/episodes/${episodeId}/overlays`)
    .then((res) => {
      const list = (v) => (Array.isArray(v) ? v : []).filter((o) => o && o.key);
      return { pieces: list(res.data?.data?.pieces), look: list(res.data?.data?.wardrobe) };
    })
    .catch((err) => {
      console.error(`[${logTag}] overlays load failed:`, err);
      failed.overlays = true;
      return { pieces: [], look: [] };
    });

  // The phone itself: its frame from the Phone Hub (Task #2797).
  const frame = showId
    ? api.get(`/api/v1/ui-overlays/${showId}/frame`)
      .then((res) => (typeof res.data?.frame_url === 'string' ? res.data.frame_url : null))
      .catch((err) => {
        console.error(`[${logTag}] phone frame load failed:`, err);
        failed.frame = true;
        return null;
      })
    : Promise.resolve(null);

  const [s, o, f] = await Promise.all([screens, overlays, frame]);
  return {
    screens: s.phone,
    icons: s.icons,
    overlays: [...o.pieces, ...o.look, ...s.production],
    look: o.look,
    production: s.production,
    phoneFrame: f,
    failed: { ...failed },
  };
}
