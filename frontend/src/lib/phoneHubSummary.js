/**
 * The Phone Hub's header and phone caption (Evoni's mock, 2026-10-07): the
 * three tiles (screens ready, screens, icons) and the line under the phone
 * (its tap zones and icons). Pure: UIOverlaysTab renders.
 *
 * "Ready" is the screen cards' own rule (`screenCardStatus`, below): an
 * image, every zone with a destination, and something linking to it unless
 * it is the home screen. The old header line counted every row with an
 * image, icons included ("10/11 screens ready" with 6 screens).
 */
import { isScreen, isIcon, getScreenLinks, isDisplayable } from './overlayUtils';
import { isBackZone } from './phoneBack';

// A screen's state in plain words and its one next action (doctrine rule 18,
// Task #2042), from what the page already computes: whether the screen has an
// image, the page's screenDiagnostics for it (zone counts and zones with no
// destination) and how many zones on other screens lead here. Up to three
// lines, in the order the next action is chosen: image, links, incoming.
// `next` is 'image', 'links', 'incoming' or null (Ready).
export function screenCardStatus({ hasImage, displayable = hasImage, diagnostics, isHome = false, incoming = 0 }) {
  const lines = [];
  let next = null;
  const need = (step) => { if (!next) next = step; };

  // A picture and a screen the phone can draw are two different facts (A1).
  // The Map draws itself, so it needs no picture and asks for nothing.
  if (hasImage) lines.push({ key: 'image', text: '✓ Image', warn: false });
  else if (displayable) lines.push({ key: 'image', text: '✓ Draws the map', warn: false });
  else { lines.push({ key: 'image', text: '⚠ No image', warn: true }); need('image'); }

  if (displayable && diagnostics?.counts) {
    const { tap = 0, icon = 0 } = diagnostics.counts;
    const total = tap + icon;
    const noDestination = (diagnostics.missingTarget || 0) + (diagnostics.brokenTarget || 0);
    if (noDestination > 0) {
      lines.push({ key: 'links', text: `⚠ ${noDestination} zone${noDestination === 1 ? ' has' : 's have'} no destination`, warn: true });
      need('links');
    } else if (total > 0) {
      lines.push({ key: 'links', text: `${icon} icon${icon === 1 ? '' : 's'} · ${total}/${total} linked`, warn: false });
    } else {
      lines.push({ key: 'links', text: 'No zones yet', warn: false });
    }
  }

  if (!isHome && incoming === 0) {
    lines.push({ key: 'incoming', text: '⚠ Nothing links here', warn: true });
    need('incoming');
  }

  return { ready: next === null, next, lines };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The home screen: the one marked home, else the first the phone can draw.
 * Displayability rather than "has a picture" (A1), so a show whose home is
 * the Map still has a home.
 */
export function homeScreenOf(overlays) {
  const drawable = (overlays || []).filter(isDisplayable);
  return drawable.find((s) => s.is_home) || drawable[0] || null;
}

/** How many zones on any screen lead to each screen, by id. */
export function incomingById(screens) {
  const reach = new Map();
  (screens || []).forEach((src) => {
    getScreenLinks(src).forEach((link) => {
      // A screen's link to itself doesn't reach it (phone audit, 2026-10-15).
      if (link?.target && link.target !== src.id) reach.set(link.target, (reach.get(link.target) || 0) + 1);
    });
  });
  return reach;
}

/** The header's tiles: screens ready of all screens, screens, icons. */
export function phoneHubTiles(overlays, diagnostics) {
  const list = overlays || [];
  const screens = list.filter((o) => isScreen(o));
  const icons = list.filter(isIcon);
  const home = homeScreenOf(list);
  const reach = incomingById(screens);
  const ready = screens.filter((s) => screenCardStatus({
    hasImage: !!(s.generated && s.url),
    displayable: isDisplayable(s),
    diagnostics: diagnostics?.get?.(s.id),
    isHome: s.id === home?.id,
    incoming: reach.get(s.id) || 0,
  }).ready).length;
  return [
    { key: 'ready', value: `${ready}/${screens.length}`, label: 'screens ready' },
    { key: 'screens', value: String(screens.length), label: screens.length === 1 ? 'screen' : 'screens' },
    { key: 'icons', value: String(icons.length), label: icons.length === 1 ? 'icon' : 'icons' },
  ];
}

/** The line under the phone: what the shown screen holds. */
export function screenCaption(screen, diagnostics) {
  if (!screen) return null;
  if (!(screen.generated && screen.url)) return 'No image yet';
  const counts = diagnostics?.get?.(screen.id)?.counts;
  const tap = counts?.tap || 0;
  const icon = counts?.icon || 0;
  if (!tap && !icon) return 'No tap zones yet';
  return [tap ? plural(tap, 'tap zone') : null, icon ? plural(icon, 'icon') : null].filter(Boolean).join(' · ');
}

/**
 * CONFIGURED reachability (A1): the ids a walk from `startId` can wire its
 * way to, crossing every screen that EXISTS. A screen with no picture is a
 * step on the path, not a wall — so a screen behind one is never called an
 * orphan. Says nothing about whether Lala can actually get there.
 *
 * `byId` maps id -> screen; `targetsOf(screen)` gives the ids its zones open.
 */
export function configuredReach(byId, targetsOf, startId) {
  const reached = new Set([startId]);
  const queue = [startId];
  while (queue.length) {
    const id = queue.shift();
    targetsOf(byId.get(id)).forEach((t) => { if (!reached.has(t)) { reached.add(t); queue.push(t); } });
  }
  return reached;
}

/**
 * WALKABLE reachability (A1), and where it stops. The same walk, except it
 * may only step THROUGH a screen the runtime can draw. A screen it reaches
 * but cannot draw ends that branch: that screen is reported, with whatever
 * nothing else's destination leads to. Nothing here changes the runtime.
 *
 * The start is not assumed drawable (Evoni's review of #3957): a Home that
 * exists without a picture is itself a stop, and nothing is walkable from
 * it. Its configured connections are untouched — see configuredReach.
 *
 * WHAT THIS CANNOT ESTABLISH. It reads `targetsOf`, which is a zone's
 * `target`. It is therefore a NECESSARY condition for traversal, never a
 * sufficient one, and must not be presented as guaranteed:
 *   - a zone's `conditions` gate it at runtime (phoneRuntime
 *     evaluatePhoneConditions), so an edge here may not exist in a given
 *     playthrough;
 *   - a zone's own "Go to" action WINS over its target on the phone
 *     (phoneRuntime actionsForZone), so an edge here can be overridden, and
 *     a zone that navigates only by action contributes no edge at all;
 *   - a Back zone counts as an ordinary edge, though it leads back rather
 *     than onward (only phoneFlowMap's `onward` excludes it).
 * So `blocked` says "this is in the way of the links we can see", not "Lala
 * can otherwise certainly get there".
 *
 * Returns { walkable, blocked } where blocked is
 * [{ screen, behind, needs }] — `needs` is 'image', the one thing that
 * would let the walk continue.
 */
export function walkableReach(byId, targetsOf, startId) {
  const walkable = new Set();
  const stops = new Set();
  const queue = [];
  if (isDisplayable(byId.get(startId))) { walkable.add(startId); queue.push(startId); }
  else stops.add(startId);
  while (queue.length) {
    const id = queue.shift();
    targetsOf(byId.get(id)).forEach((t) => {
      if (walkable.has(t) || stops.has(t)) return;
      if (isDisplayable(byId.get(t))) { walkable.add(t); queue.push(t); }
      else stops.add(t);
    });
  }
  // Each stop with the screens stranded behind it. A screen the walk reaches
  // some other way is not stranded, so this asks `walkable`, not the graph.
  const blocked = [...stops].map((id) => {
    const screen = byId.get(id);
    const behind = [];
    const seen = new Set([id]);
    const onward = [...targetsOf(screen)];
    while (onward.length) {
      const t = onward.shift();
      if (seen.has(t) || walkable.has(t)) continue;
      seen.add(t);
      behind.push(byId.get(t));
      onward.push(...targetsOf(byId.get(t)));
    }
    return { screen, behind, needs: 'image' };
  });
  return { walkable, blocked };
}

/**
 * The Map stage (Evoni's mockup, 2026-10-08: "How Lala moves through her
 * phone"): every tap out of the home screen, and what the phone can't do.
 * Pure; works on the screens with an image.
 *
 *   home        the home screen, or null
 *   taps        one per home zone with a destination, in zone order:
 *               { zoneId, label, targetKey, target (screen or null),
 *                 onward (how many screens it leads on to),
 *                 state: 'onward' | 'end' | 'missing' }
 *               'end' opens a screen with no taps onward. That is not a
 *               dead end: every screen but the home has the phone's own
 *               Back (Task #3162), so nothing reports dead ends any more.
 *   unreachable screens nothing leads to from home (home itself aside).
 *               This is CONFIGURED reachability: the walk crosses every
 *               screen that EXISTS, with or without a picture, so a screen
 *               behind a pictureless one is not called an orphan (A1).
 *   blocked     where the walk is wired but the runtime cannot follow it:
 *               { screen, behind, needs } — `screen` is the screen the phone
 *               cannot draw, `behind` the screens only reachable through it,
 *               `needs` what would unblock it ('image'). Configured and
 *               walkable are kept apart on purpose: `unreachable` says
 *               nothing is wired, `blocked` says it is wired but Lala
 *               cannot get there yet. Nothing here changes the runtime.
 *   openedTwice on one screen, two or more zones open the same screen:
 *               { screen, target, labels, zoneIds }
 *
 * `icons` names a zone placed from an icon ("Camera") when it has no label.
 */
export function phoneFlowMap(overlays, icons = []) {
  const list = overlays || [];
  // EXISTS, not "has a picture": the graph is built from every screen row,
  // so a pictureless screen keeps the connections its zones configure.
  const screens = list.filter((o) => isScreen(o));
  const byId = new Map(screens.map((s) => [s.id, s]));
  const home = homeScreenOf(list);
  const empty = { home: null, taps: [], unreachable: [], blocked: [], openedTwice: [] };
  if (!home) return empty;

  const iconName = (z) => {
    const ico = z?.icon_overlay_id && (icons || []).find((i) => i.id === z.icon_overlay_id);
    return ico ? String(ico.name || '').replace(/\s*icon$/i, '') : '';
  };
  const labelOf = (z, i) => (z?.label || '').trim() || iconName(z) || `Zone ${i + 1}`;
  const targetsOf = (s) => getScreenLinks(s).map((z) => z?.target).filter((t) => t && byId.has(t) && t !== s.id);

  const taps = getScreenLinks(home)
    .map((z, i) => ({ z, i }))
    .filter(({ z }) => z?.target)
    .map(({ z, i }) => {
      const target = byId.get(z.target) || null;
      // A Back zone leads back, not onward (lib/phoneBack isBackZone).
      const onward = target ? new Set(targetsOf({ ...target, screen_links: getScreenLinks(target).filter((l) => !isBackZone(l)) })).size : 0;
      const state = !target ? 'missing' : onward > 0 ? 'onward' : 'end';
      return { zoneId: z.id, label: labelOf(z, i), targetKey: z.target, target, onward, state };
    });

  const reached = configuredReach(byId, targetsOf, home.id);
  const unreachable = screens.filter((s) => !reached.has(s.id));
  const { blocked } = walkableReach(byId, targetsOf, home.id);

  const openedTwice = [];
  screens.forEach((s) => {
    const byTarget = new Map();
    getScreenLinks(s).forEach((z, i) => {
      if (!z?.target || !byId.has(z.target)) return;
      byTarget.set(z.target, [...(byTarget.get(z.target) || []), { label: labelOf(z, i), id: z.id }]);
    });
    byTarget.forEach((zs, t) => {
      if (zs.length > 1) openedTwice.push({ screen: s, target: byId.get(t), labels: zs.map(z => z.label), zoneIds: zs.map(z => z.id) });
    });
  });

  return { home, taps, unreachable, blocked, openedTwice };
}
