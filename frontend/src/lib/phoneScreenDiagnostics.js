/**
 * Each phone screen's zone diagnostics (E3, Evoni, 2026-11-29).
 *
 * This is the page's own implementation, moved here unchanged from
 * UIOverlaysTab (its `screenDiagnostics` useMemo, with `zonesOverlap` and
 * `findZoneOverlapPairs`), so a second surface can ask the same question and
 * get the same answer. It is a move, not a copy: the page now calls this.
 *
 * It is the single owner of the counts the screen cards read — `screenCardStatus`
 * in lib/phoneHubSummary takes `diagnostics.counts`, `missingTarget` and
 * `brokenTarget` from here — and of the issue list the setup guide and the
 * Connect list show. The Episode Overlays readiness board (E3) asks for the
 * same Map, so a screen with a picture but an unlinked zone is not reported
 * as ready there either.
 *
 * `draftScreenId` and `tapZonesDraft` are the page's unsaved Connect zones:
 * while Connect has unsaved work the screen being edited is checked as drawn,
 * not as last saved (phone audit, 2026-10-07). A caller with no editor — the
 * readiness board — passes neither, and every screen is read as saved.
 *
 * Pure: no I/O, no clock, no randomness.
 */

import { isScreen, isDisplayable, getScreenLinks, isZoneOutOfBounds } from './overlayUtils';
import { deadNavigateZones } from './phoneDeadLinks';

/** Whether two zone rectangles overlap at all. */
export function zonesOverlap(a, b) {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const top = Math.max(a.y, b.y);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return right > left && bottom > top;
}

/** Every overlapping pair, as [idA, idB]. */
export function findZoneOverlapPairs(zones = []) {
  const pairs = [];
  for (let i = 0; i < zones.length; i += 1) {
    for (let j = i + 1; j < zones.length; j += 1) {
      if (zonesOverlap(zones[i], zones[j])) {
        pairs.push([zones[i]?.id, zones[j]?.id]);
      }
    }
  }
  return pairs;
}

/**
 * The diagnostics for every screen the phone can draw, as a Map keyed by
 * screen id: { counts: { tap, icon, content }, issues, issueItems,
 * issueCount, severity, missingTarget, brokenTarget }.
 *
 * @param {object[]} overlays            every overlay row for the show (screens and icons)
 * @param {object}   [opts]
 * @param {string}   [opts.draftScreenId]  the screen whose unsaved zones to use
 * @param {object[]} [opts.tapZonesDraft]  those unsaved zones
 */
export function phoneScreenDiagnostics(overlays = [], { draftScreenId = null, tapZonesDraft = [] } = {}) {
  // EXISTS and CAN BE DRAWN are two different questions (A1). A zone may
  // point at a screen that is really there but has no picture yet: that is
  // not a missing screen, and it asks for a different thing.
  const allScreenRows = overlays.filter(isScreen);
  const existingKeys = new Set(allScreenRows.map(s => s.id));
  const generatedKeys = new Set(allScreenRows.filter(isDisplayable).map(s => s.id));
  const screens = allScreenRows.filter(isDisplayable);
  const diagnostics = new Map();

  screens.forEach((screen) => {
    const links = screen.id === draftScreenId ? tapZonesDraft : getScreenLinks(screen);
    const contentZones = screen.content_zones || screen.metadata?.content_zones || [];
    const iconCount = links.filter(link => (
      !!link?.icon_overlay_id
      || !!link?.icon_url
      || (Array.isArray(link?.icon_urls) && link.icon_urls.length > 0)
    )).length;
    const tapCount = Math.max(0, links.length - iconCount);

    const invalidBoundsZones = links.filter(isZoneOutOfBounds);

    const missingTargetZones = links.filter(link => !link?.target);
    // Not on the phone at all: the screen has to be made.
    const brokenTargetZones = links.filter(link => link?.target && !existingKeys.has(link.target));
    // On the phone, but the phone cannot draw it yet: it needs a picture.
    const unpaintedTargetZones = links.filter(link => link?.target
      && existingKeys.has(link.target) && !generatedKeys.has(link.target));
    // A "Go to" action wins over the target on the phone, so one to a
    // missing screen is a dead link too (phone round step 1, D1).
    const deadActionZones = deadNavigateZones(links, existingKeys);
    const untypedContentZones = contentZones.filter(zone => !zone?.content_type);
    const overlapPairs = findZoneOverlapPairs(links);

    const invalidBounds = invalidBoundsZones.length;
    const missingTarget = missingTargetZones.length;
    const brokenTarget = new Set([...brokenTargetZones, ...deadActionZones]).size;
    const unpaintedTarget = unpaintedTargetZones.length;
    const deadAction = deadActionZones.length;
    const untypedContent = untypedContentZones.length;
    const overlapCount = overlapPairs.length;

    const issues = [];
    const issueItems = [];
    if (brokenTarget > 0) issues.push(`${brokenTarget} zone${brokenTarget > 1 ? 's have' : ' has'} a destination that isn't on the phone`);
    if (unpaintedTarget > 0) {
      issues.push(`${unpaintedTarget} zone${unpaintedTarget > 1 ? 's open screens' : ' opens a screen'} with no picture yet`);
      const names = [...new Set(unpaintedTargetZones.map(z => (allScreenRows.find(x => x.id === z.target)?.name) || z.target))];
      issueItems.push({
        id: `${screen.id}-unpainted-target`,
        text: names.length === 1
          ? `"${names[0]}" is on the phone but has no picture yet, so this tap goes nowhere Lala can see`
          : `${names.length} screens these zones open have no picture yet: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`,
        mode: 'zones',
        screenId: screen.id,
        zoneId: unpaintedTargetZones[0]?.id,
      });
    }
    if (deadAction > 0) {
      const name = (z) => `"${z.label || z.target || `Zone ${links.indexOf(z) + 1}`}"`;
      issueItems.push({
        id: `${screen.id}-dead-action`,
        text: deadAction === 1
          ? `${name(deadActionZones[0])} has a Go to action to a screen that isn't on the phone`
          : `${deadAction} zones have a Go to action to a screen that isn't on the phone`,
        mode: 'zones',
        screenId: screen.id,
        zoneId: deadActionZones[0]?.id,
      });
    }
    if (brokenTargetZones.length > 0) {
      issueItems.push({
        id: `${screen.id}-broken-target`,
        text: `${brokenTargetZones.length} broken target${brokenTargetZones.length > 1 ? 's' : ''}`,
        mode: 'zones',
        screenId: screen.id,
        zoneId: brokenTargetZones[0]?.id,
      });
    }
    if (invalidBounds > 0) issues.push(`${invalidBounds} zone${invalidBounds > 1 ? 's are' : ' is'} outside valid bounds`);
    if (invalidBounds > 0) {
      // Name the zones, and offer the one-click fix (Task #2014).
      const names = invalidBoundsZones.map(z => `"${z.label || z.target || `Zone ${links.indexOf(z) + 1}`}"`);
      issueItems.push({
        id: `${screen.id}-invalid-bounds`,
        text: invalidBounds === 1
          ? `${names[0]} is out of bounds`
          : `${invalidBounds} zones out of bounds: ${names.slice(0, 3).join(', ')}${invalidBounds > 3 ? ` +${invalidBounds - 3}` : ''}`,
        mode: 'zones',
        screenId: screen.id,
        zoneId: invalidBoundsZones[0]?.id,
        fix: { kind: 'move-inside', zoneIds: invalidBoundsZones.map(z => z.id) },
      });
    }
    if (missingTarget > 0) issues.push(`${missingTarget} zone${missingTarget > 1 ? 's are' : ' is'} missing a target`);
    if (missingTarget > 0) {
      issueItems.push({
        id: `${screen.id}-missing-target`,
        text: `${missingTarget} zone${missingTarget > 1 ? 's' : ''} missing target`,
        mode: 'zones',
        screenId: screen.id,
        zoneId: missingTargetZones[0]?.id,
      });
    }
    if (untypedContent > 0) issues.push(`${untypedContent} content zone${untypedContent > 1 ? 's are' : ' is'} unassigned`);
    if (untypedContent > 0) {
      issueItems.push({
        id: `${screen.id}-content-untyped`,
        text: `${untypedContent} content zone${untypedContent > 1 ? 's' : ''} unassigned`,
        mode: 'content',
        screenId: screen.id,
        zoneId: untypedContentZones[0]?.id,
      });
    }
    if (overlapCount > 0) issues.push(`${overlapCount} zone overlap${overlapCount > 1 ? 's need' : ' needs'} review`);
    if (overlapCount > 0) {
      issueItems.push({
        id: `${screen.id}-overlap`,
        text: `${overlapCount} overlap${overlapCount > 1 ? 's' : ''} found`,
        mode: 'zones',
        screenId: screen.id,
        zoneId: overlapPairs[0]?.[0],
      });
    }

    let severity = 'ok';
    if (brokenTarget > 0 || invalidBounds > 0) severity = 'error';
    else if (issues.length > 0) severity = 'warn';

    diagnostics.set(screen.id, {
      counts: {
        tap: tapCount,
        icon: iconCount,
        content: contentZones.length,
      },
      issues,
      issueItems,
      issueCount: issues.length,
      severity,
      // Zones with no destination, for the screen cards' status (Task
      // #2042): no target set, or a target that is no generated screen.
      missingTarget,
      brokenTarget,
    });
  });

  return diagnostics;
}
