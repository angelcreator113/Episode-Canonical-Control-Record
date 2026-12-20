/**
 * V-1 (Evoni, 2026-12-19): a check the app could not READ is not work LEFT.
 *
 * Found in the Phase 3A browser run. A signed-in non-admin's catalog read is
 * refused, so "Social media checklist" cannot be worked out either way. The
 * checklist's own summary said so correctly -- "21 incomplete · 1 couldn't be
 * checked" -- while the next-step line beside it said "22 production checks
 * left.", folding the unreadable one into the work. The admin, who can read
 * everything, saw "21 production checks left." for the same episode.
 *
 * nextStep takes the loader's own three-way split (lib/episodeShell's
 * checklistReadability: done, incomplete, unreadable). It computes no counts
 * of its own and makes no request.
 */
import { describe, test, expect } from 'vitest';
import { nextStep } from './episodeOverview';
import { checklistProgress, checklistReadability } from './episodeShell';

// The same shape the real checklist has: a section list and the loader's
// { id: bool } answers, so the counts under test are the real helpers' own.
const SECTIONS = [
  { id: 'story', items: [{ id: 'arc_position' }, { id: 'archetype' }, { id: 'forward_hook' }] },
  { id: 'social', items: [{ id: 'social_checklist' }, { id: 'title_generated' }] },
];
const ALL_READS = {
  brief: {}, socialTasks: [], socialAssets: [], linkedEvent: null, sceneSets: [], plan: {},
  slotCoverage: {}, outfit: null, styleSheet: null, lookbook: null, overlays: [], episode: {},
  placements: [], lalaState: {}, showBrain: {},
};
/** The loader's `read` with one read missing: that read was refused. */
const without = (key) => Object.fromEntries(Object.entries(ALL_READS).filter(([k]) => k !== key));

const split = (checks, read) => {
  const progress = checklistProgress(checks, SECTIONS);
  return {
    checks: { done: progress.done, total: progress.total },
    checksRead: checklistReadability(checks, SECTIONS, read, { hasShow: true }),
  };
};

describe('V-1: the next step never counts an unreadable check as work left', () => {
  test('a partial permission refusal: the unreadable check is named, not added to the work left', () => {
    // Two of five done; of the three unticked, social_checklist could not be
    // read because the catalog refused (no `socialAssets` key in `read`).
    const ticked = { arc_position: true, archetype: true };
    const admin = split(ticked, ALL_READS);
    const viewer = split(ticked, without('socialAssets'));

    expect(admin.checksRead).toMatchObject({ done: 2, total: 5, incomplete: 3, unreadable: 0 });
    expect(viewer.checksRead).toMatchObject({ done: 2, total: 5, incomplete: 2, unreadable: 1 });

    // The admin, who can read everything: the plain count, exactly as before.
    expect(nextStep({ hasScript: true, ...admin })).toMatchObject({
      key: 'production', title: 'Work through production', action: 'Open Checklist', tab: 'checklist',
      why: '3 production checks left.',
    });

    // The viewer: the same work left, and the unreadable one said separately.
    expect(nextStep({ hasScript: true, ...viewer })).toMatchObject({
      key: 'production', title: 'Work through production', action: 'Open Checklist', tab: 'checklist',
      why: '2 production checks left. 1 check could not be verified.',
    });
  });

  test('the wording Evoni asked for, on the episode from the browser run', () => {
    // 24 checks, 3 done for an admin; the viewer can read all but one of the
    // 21 that are open.
    const checks = { done: 3, total: 24 };
    expect(nextStep({ hasScript: true, checks, checksRead: { done: 3, total: 24, incomplete: 21, unreadable: 0 } }).why)
      .toBe('21 production checks left.');
    expect(nextStep({ hasScript: true, checks, checksRead: { done: 2, total: 24, incomplete: 21, unreadable: 1 } }).why)
      .toBe('21 production checks left. 1 check could not be verified.');
  });

  test('more than one unreadable check is plural, one is singular', () => {
    const why = (unreadable, incomplete) => nextStep({
      hasScript: true, checks: { done: 1, total: 10 }, checksRead: { done: 1, total: 10, incomplete, unreadable },
    }).why;
    expect(why(1, 8)).toBe('8 production checks left. 1 check could not be verified.');
    expect(why(3, 6)).toBe('6 production checks left. 3 checks could not be verified.');
    expect(why(0, 9)).toBe('9 production checks left.');
    expect(why(2, 1)).toBe('1 production check left. 2 checks could not be verified.');
  });

  test('when only unreadable checks remain, verification is pending — never Results', () => {
    const step = nextStep({
      hasScript: true, checks: { done: 22, total: 24 }, checksRead: { done: 22, total: 24, incomplete: 0, unreadable: 2 },
    });
    expect(step).toMatchObject({ key: 'production', action: 'Open Checklist', tab: 'checklist' });
    expect(step.tab).not.toBe('results');
    expect(step.title).not.toBe('Complete the episode');
    expect(step.why).toMatch(/could not be verified/);
    expect(step.why).not.toMatch(/0 production checks left/);
    // One pending check reads as one, not as "1 checks".
    expect(nextStep({
      hasScript: true, checks: { done: 23, total: 24 }, checksRead: { done: 23, total: 24, incomplete: 0, unreadable: 1 },
    }).why).toMatch(/1 check could not be verified/);
  });

  test('every check unreadable is still not complete', () => {
    const step = nextStep({
      hasScript: true, checks: { done: 0, total: 5 }, checksRead: { done: 0, total: 5, incomplete: 0, unreadable: 5 },
    });
    expect(step.tab).toBe('checklist');
    expect(step.action).toBe('Open Checklist');
    expect(step.why).toMatch(/5 checks could not be verified/);
  });

  test('fully verified completion still opens Results', () => {
    expect(nextStep({
      hasScript: true, checks: { done: 24, total: 24 }, checksRead: { done: 24, total: 24, incomplete: 0, unreadable: 0 },
    })).toMatchObject({ key: 'results', title: 'Complete the episode', action: 'Open Results', tab: 'results', why: 'Every production check is done.' });
  });

  test('recovery: once the refused read answers again, the line goes back to the plain count', () => {
    const ticked = { arc_position: true, archetype: true };
    const refused = split(ticked, without('socialAssets'));
    const restored = split(ticked, ALL_READS);
    expect(nextStep({ hasScript: true, ...refused }).why).toBe('2 production checks left. 1 check could not be verified.');
    expect(nextStep({ hasScript: true, ...restored }).why).toBe('3 production checks left.');
    // And once the check itself passes, Results.
    const allDone = split({ arc_position: true, archetype: true, forward_hook: true, social_checklist: true, title_generated: true }, ALL_READS);
    expect(nextStep({ hasScript: true, ...allDone }).tab).toBe('results');
  });

  test('what was already true is untouched', () => {
    // No readability record at all (primaryAction's caller): the plain count.
    expect(nextStep({ hasScript: true, checks: { done: 16, total: 21 } }).why).toBe('5 production checks left.');
    // Zero checks: as before.
    expect(nextStep({ hasScript: true, checks: { done: 0, total: 0 } }).why).toBe('0 production checks left.');
    // Loading and a whole-checklist failure come first and are unchanged.
    expect(nextStep({ hasScript: true, checks: null, checksStatus: 'loading' })).toMatchObject({ key: 'checking', action: null });
    expect(nextStep({ hasScript: true, checks: null, checksStatus: 'failed' })).toMatchObject({
      key: 'production', action: 'Open Checklist',
      why: "The production checklist couldn't be checked. Open the Checklist tab to check again.",
    });
    // The outfit reminder still comes last, after both sentences.
    const plan = { items: [{ key: 'look', label: 'Look', done: false, beat: 9 }] };
    expect(nextStep({
      hasScript: true, plan, checks: { done: 1, total: 10 }, checksRead: { done: 1, total: 10, incomplete: 8, unreadable: 1 },
    }).why).toBe("8 production checks left. 1 check could not be verified. Lala's look can wait, but Beat 9 will need it.");
  });

  test('the overview and the checklist agree, because both read the same split', () => {
    // The Checklist tab works out `readability` with the very same helper and
    // hands it to the same nextStep, so the two lines cannot disagree.
    const ticked = { arc_position: true };
    const { checks, checksRead } = split(ticked, without('socialAssets'));
    const fromOverview = nextStep({ hasScript: true, checks, checksRead });
    const fromChecklist = nextStep({ hasScript: true, checks, checksRead });
    expect(fromOverview.why).toBe(fromChecklist.why);
    // And it agrees with the sentence the checklist summary prints.
    expect(`${checksRead.done} of ${checksRead.total} verified complete · ${checksRead.incomplete} incomplete · ${checksRead.unreadable} couldn't be checked`)
      .toBe('1 of 5 verified complete · 3 incomplete · 1 couldn\'t be checked');
    expect(fromOverview.why).toBe('3 production checks left. 1 check could not be verified.');
  });
});
