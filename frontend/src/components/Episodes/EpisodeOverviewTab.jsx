// frontend/src/components/Episodes/EpisodeOverviewTab.jsx
import { adminOnlyMessage } from '../../utils/authGroups';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { CalendarHeart, Tv, Globe, Link2, Briefcase, Zap, Trophy, RefreshCw, X, Sparkles, ArrowRight, ListOrdered, Package } from 'lucide-react';
import api from '../../services/api';
import { getEpisodeEvents } from '../../services/episodeEventsApi';
import { seasonPageHref } from '../../lib/seasonPage';
import { packageHref } from '../../lib/eventFlow';
import { purposeLines } from '../../lib/seasonArc';
import SceneSuggestionReview from '../episode/SceneSuggestionReview';
import EpisodeTeaserSection from './EpisodeTeaserSection';
import EpisodeMoneyCard from './EpisodeMoneyCard';
import { sceneAdminOnlyMessage } from '../../utils/authGroups';
import EpisodeStyleBoard from './EpisodeStyleBoard';
import { NextStepBanner, OverviewTiles, StoryBriefCard, FromEventCard } from './EpisodeOverviewSummary';
import { episodePlanning } from '../../utils/episodePlanning';
import { fromEventItems, nextStep, coinsAfterPlan } from '../../lib/episodeOverview';
import { isFreezeRefusal } from '../../lib/snapshotFreeze';
import { hasScript as episodeHasScript } from '../../lib/episodeScriptFacts';
import './EpisodeOverviewSections.css';

// EpisodeBrief enums — kept module-level so the chip rows don't re-create
// the array on every render. Order = display order.
const ARCHETYPES = ['Trial', 'Temptation', 'Breakdown', 'Redemption', 'Showcase', 'Rising', 'Pressure', 'Cliffhanger'];
const INTENTS = ['slay', 'pass', 'safe', 'fail'];

/**
 * EpisodeOverviewTab — Episode Dashboard
 *
 * Shows everything about this episode at a glance:
 * - Tier/score banner (if evaluated)
 * - Key stats row (status, prestige, cost, financial net)
 * - Event details
 * - Outfit summary
 * - Season position
 * - Quick actions
 */

const TIER_CONFIG = {
  slay: { emoji: '👑', label: 'SLAY', color: 'var(--lala-gold-text)', bg: 'var(--lala-gold-soft)' },
  pass: { emoji: '✨', label: 'PASS', color: 'var(--success-text)', bg: 'var(--success-bg)' },
  safe: { emoji: '😐', label: 'SAFE', color: 'var(--warning-text)', bg: 'var(--warning-bg)' },
  fail: { emoji: '💔', label: 'FAIL', color: 'var(--danger-text)', bg: 'var(--danger-bg)' },
};

/**
 * SectionBand — one part of the Overview below the summary (the Overview
 * redesign, 2026-10-08): a heading in the prose face, a line saying what
 * the part is for, then its cards. Same card language as the summary above
 * (EpisodeOverviewSummary.css); styles in EpisodeOverviewSections.css.
 */
const BAND_NOTES = {
  Identity: 'What this episode is and where it sits.',
  Source: 'Where it came from on The Pulse.',
  Stakes: "What's at risk, and the money.",
  Reference: 'Snapshots from the event, for reading only.',
};
function SectionBand({ title, children }) {
  return (
    <section className="eov-band" aria-label={title}>
      <header className="eov-band-head">
        <h3 className="eov-band-title">{title}</h3>
        {BAND_NOTES[title] && <p className="eov-band-note">{BAND_NOTES[title]}</p>}
      </header>
      {children}
    </section>
  );
}

/** A card's title row: a lucide icon, the title, and anything on the right. */
function CardTitle({ icon: Icon, children, aside }) {
  return (
    <div className="eov-card-head">
      <h4 className="eov-card-title">{Icon && <Icon size={16} aria-hidden="true" />}{children}</h4>
      {aside}
    </div>
  );
}

/** A labelled value inside a card. */
function Field({ label, children, wide, tone }) {
  return (
    <div className={`eov-field${wide ? ' is-wide' : ''}`}>
      <span className="eov-field-label">{label}</span>
      <div className={`eov-field-value${tone ? ` is-${tone}` : ''}`}>{children}</div>
    </div>
  );
}

/**
 * The look tile: the outfit locked on the Wardrobe tab once it is read
 * (the one the script writer reads), else the events' planned pieces.
 */
function lookTile(locked, planned) {
  const n = (k) => `${k} piece${k === 1 ? '' : 's'}`;
  if (Array.isArray(locked)) {
    if (locked.length) return { value: `${n(locked.length)} locked`, tone: null };
    return { value: planned.length ? 'Planned, not locked' : 'Not chosen', tone: 'warn' };
  }
  return { value: planned.length ? n(planned.length) : 'Not chosen', tone: planned.length ? null : 'warn' };
}

// The Edit episode form's fields from an episode. The Air Date is sent as
// `air_date`, the key the episode update keeps (it was `publish_date`, which
// the server dropped), and shown as the day a date input takes: the stored
// air_date is a timestamp ('2026-12-01T00:00:00.000Z'), its day in UTC as
// the release board reads it. Intent and Creative Notes are not in the form:
// they have no storage yet (Evoni, 2026-11-04: keep them, but do not present
// either as an editable control until it saves; see PENDING_FIELDS).
function editFormFrom(episode) {
  const air = episode?.air_date ? String(episode.air_date).slice(0, 10) : '';
  return {
    title: episode?.title || '',
    // The internal synopsis (P13, Task #2386). Saved as `description`: the
    // old `logline` key was not in the PUT whitelist, so edits were dropped.
    description: episode?.description || '',
    air_date: /^\d{4}-\d{2}-\d{2}$/.test(air) ? air : '',
  };
}

// Fields the Overview keeps a place for but cannot save yet. They were
// inputs sent as episode_intent / creative_notes, which no table stores, so
// every edit was lost. They show as read-only notes until a home is approved:
// Intent on the Episode Brief, Creative Notes in the episode's production
// planning (Evoni's ruling, 2026-11-04).
const PENDING_FIELDS = [
  { key: 'episode_intent', label: 'Intent', note: 'Not saved yet. It will live on the Episode Brief once that is approved.' },
  { key: 'creative_notes', label: 'Creative Notes', note: 'Not saved yet. Its home in production planning is still being decided.' },
];

/** Why the source event's Unlink is off: the server keeps an event with the episode it started (the terms lock). */
export const SOURCE_EVENT_PROTECTED = 'Source event: it stays with this episode, so it cannot be unlinked here.';
/** Why any other linked event's Unlink is off: the same server rule (the episode link is a locked term once it points at a live episode). */
export const LINKED_EVENT_LOCKED = 'Linked event: an event stays with the episode it is linked to, so it cannot be unlinked here.';

/**
 * Why an event row cannot be unlinked, from what the episode's events read
 * already says (services/episodeEventsService: link.anchor, link.stamped) and
 * the server's terms lock (src/utils/eventTermsLock.js): the brief's source
 * event, and any event whose own link points at this episode. null when the
 * server would allow it. No permission is invented here.
 */
export function unlinkLockReason(ev, episodeId) {
  if (ev?.link?.anchor) return SOURCE_EVENT_PROTECTED;
  if (ev?.link?.stamped || (episodeId && ev?.used_in_episode_id === episodeId)) return LINKED_EVENT_LOCKED;
  return null;
}

function EpisodeOverviewTab({ episode, show, onUpdate, onOpenTab, checks = null, balance = null, onRead = null, checksStatus = null, checksRead = null, onChanged = null }) {
  const navigate = useNavigate();
  const [isEditing, setIsEditing] = useState(false);
  const [allEvents, setAllEvents] = useState([]);  // every event in the show — drives the linker dropdown
  const [linkedEvents, setLinkedEvents] = useState([]);  // GET /episodes/:id/events — the brief's source event first, then events whose used_in_episode_id is this episode
  const [sceneSets, setSceneSets] = useState([]);
  const [scriptInfo, setScriptInfo] = useState(null);
  // Reads that failed (Evoni, 2026-11-12): said on the page with Retry. A
  // failed read is not "no events linked", "no script" or an empty brief.
  const [loadFailed, setLoadFailed] = useState({});
  // Reads that have answered, so "not read yet" is not shown as "none":
  // events, eventList, script, brief, outfit. A read is pending while it is
  // neither here nor in loadFailed. Written where loadFailed is, by the
  // newest run only; emptied for another episode, kept through a Retry so
  // what has answered stays on screen while the rest is read again.
  const [answered, setAnswered] = useState({});
  const heard = (key) => setAnswered((a) => (a[key] ? a : { ...a, [key]: true }));
  const failedRead = (key, label, err) => { console.error(`[EpisodeOverview] ${label} load failed:`, err); setLoadFailed((f) => ({ ...f, [key]: label })); };
  // Each run of loadContext has a number. Only the newest run's answers and
  // failures are applied, so a slow earlier read (a Retry pressed twice, or
  // another episode's) never overwrites newer results or brings back an
  // error a newer read cleared.
  const loadRun = useRef(0);
  const [linkBusy, setLinkBusy] = useState(false);
  // A refused link or unlink, in the server's words (e.g. the terms lock, §8(x) D4)
  const [linkError, setLinkError] = useState(null);
  // { allowed, reason, restore_event_id } from GET /episodes/:id/events, or null when the server did not say.
  const [addEvent, setAddEvent] = useState(null);
  // World locations for the show — needed to resolve venue_location_id on
  // each linked event into a name + thumbnail. Locations don't propagate
  // to the episode directly; the Locations card reads them through the
  // linked events. One source of truth.
  // Episode-scoped financial ledger — every transaction (event_payment,
  // wardrobe_purchase, tier_reward, event_reward, etc.) tagged with this
  // episode_id. Surfaced as a breakdown card in the Stakes band so the
  // Net P&L number on the stat strip has a "where did it come from" view
  // right next to it.
  const [ledger, setLedger] = useState({ transactions: [], loading: true });
  // The episode's Money plan (GET /world/:showId/episodes/:id/money), the one
  // honest estimate (Task #1919): the event's terms and the chosen look only,
  // no closet and no fee that is not earned. null: not read yet; false: could not be.
  const [money, setMoney] = useState(null);
  // EpisodeBrief snapshot + editable creative fields. Loaded alongside the
  // rest of the context. The `draft` mirror lets us debounce edits to
  // textareas without firing a PUT on every keystroke (saved on blur).
  const [brief, setBrief] = useState(null);
  const [draft, setDraft] = useState({});
  const [savingBrief, setSavingBrief] = useState(false);
  const [parentEvent, setParentEvent] = useState(null);
  // The brief's source event as the Event Package reads it (with its
  // organizer, scene set and venue): "From the event" and the next step.
  const [source, setSource] = useState(null);
  // The outfit locked on the Wardrobe tab (undefined until read; the
  // event's planned look stands in if it cannot be read).
  const [outfit, setOutfit] = useState(undefined);
  // Feed origin for an event started from a Feed creator (Task #1790): the
  // brief's automation holds only started_from_profile_id, so the name and
  // handle are read from that profile.
  const [startedFromProfile, setStartedFromProfile] = useState(null);
  // AI scene-set suggester state — fetch is one-shot, the modal is the
  // creator's review surface, and apply links the chosen sets via the
  // existing /scene-sets endpoint.
  const [sceneSuggestion, setSceneSuggestion] = useState(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  // Which column a phone shows: 'story' | 'style'.
  const [phoneCol, setPhoneCol] = useState('story');
  const [applyBusy, setApplyBusy] = useState(false);
  const [formData, setFormData] = useState(() => editFormFrom(episode));
  // A reloaded episode (after a save, or a date set on the release board)
  // refills the form while it is closed, so Edit opens on the stored values.
  useEffect(() => {
    if (!isEditing) setFormData(editFormFrom(episode));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode]);

  const showId = show?.id || episode?.show_id;

  // The season context snapshotted at Start Episode (Season Arc §8(ff) A5).
  const seasonContext = (() => {
    const sc = episode?.season_context;
    if (!sc) return null;
    if (typeof sc !== 'string') return sc;
    try { return JSON.parse(sc); } catch (err) { console.error('[Episode] season_context parse failed:', err); return null; }
  })();

  useEffect(() => {
    if (!episode?.id) return;
    setAnswered({});
    // Another episode's script answer does not decide this one's next step,
    // even if this tab is not unmounted in between.
    setScriptInfo(null);
    loadContext();
  }, [episode?.id]);

  const loadContext = async () => {
    const run = ++loadRun.current;
    const live = () => run === loadRun.current;
    const failed = (key, label) => (err) => { if (live()) failedRead(key, label, err); else console.error(`[EpisodeOverview] an earlier ${label} read failed:`, err); };
    setLoadFailed({});
    // The brief and the scene sets are told to the page (onRead, optional)
    // so its production checklist does not ask for them again: each exactly
    // once per run, with the answer or as failed. An answer the checklist
    // would read differently from this tab is told as failed, and the
    // checklist then reads it itself.
    const episodeId = episode.id;
    const told = {};
    const tell = (key, result) => {
      if (told[key] || !live()) return;
      told[key] = true;
      try { onRead?.(episodeId, key, result); } catch (err) { console.error('[EpisodeOverview] onRead failed:', err); }
    };
    try {
      // The episode's own events (Task #1906): the brief's source event
      // first, then any additional linked events.
      getEpisodeEvents(episode.id).then((data) => {
        if (!live()) return;
        setLinkedEvents(data?.events || []);
        // Whether another event can be linked now (the server's word; absent from an older server).
        setAddEvent(data?.add_event || null);
        heard('events');
      }).catch(failed('events', "this episode's events"));
      if (showId) {
        // The show's event list feeds only the linker dropdown (events not
        // yet linked anywhere). It is not how this episode finds its events.
        api.get(`/api/v1/world/${showId}/events`).then(({ data }) => {
          if (!live()) return;
          setAllEvents(data?.events || []);
          heard('eventList');
        }).catch(failed('eventList', "the show's events"));
        // Episode-scoped ledger. Skipping when no showId — the endpoint
        // requires it, and a draft episode without a show wouldn't have
        // transactions anyway.
        api.get(`/api/v1/world/${showId}/episodes/${episode.id}/money`)
          .then((r) => { if (live()) setMoney(r?.data?.data || false); })
          .catch((err) => { console.error('[EpisodeOverview] money plan load failed:', err); if (live()) setMoney(false); });
        api.get(`/api/v1/world/${showId}/financial-ledger?episode_id=${episode.id}&limit=50`)
          .then(({ data }) => {
            // Only the rows that count toward Lala's balance: a voided row
            // stays in the ledger as history but is not money (Task #2273).
            const txs = (data?.data?.transactions || []).filter(t => t.counted !== false);
            if (live()) setLedger({ transactions: txs, loading: false });
          })
          .catch((err) => { console.error('[EpisodeOverview] ledger load failed:', err); if (live()) setLedger({ transactions: [], loading: false }); });
      } else {
        setLedger({ transactions: [], loading: false });
      }
      api.get(`/api/v1/episodes/${episode.id}/scene-sets`).then(({ data }) => {
        if (!live()) return;
        tell('sceneSets', { ok: !(data && !data.data && data.sceneSets), value: data?.data || [] });
        setSceneSets(data?.data || []);
      }).catch((err) => { console.error('[EpisodeOverviewTab] scene sets load failed:', err); tell('sceneSets', { ok: false }); });
      api.get(`/api/v1/episodes/${episode.id}/scripts?includeAllVersions=false`).then(({ data }) => {
        if (!live()) return;
        const scripts = data?.data || data?.scripts || [];
        if (scripts.length > 0) setScriptInfo({ exists: true, wordCount: scripts[0].content?.split(/\s+/).length || 0 });
        heard('script');
      }).catch(failed('script', 'the script check'));
      // EpisodeBrief — drives the merged Identity/Source/Stakes/Reference
      // sections. Auto-creates if missing (the GET handler does that).
      api.get(`/api/v1/episode-brief/${episode.id}`).then(({ data }) => {
        if (!live()) return;
        const b = data?.data || null;
        tell('brief', { ok: data != null, value: b });
        setBrief(b);
        heard('brief');
        setDraft({
          narrative_purpose: b?.narrative_purpose || '',
          forward_hook: b?.forward_hook || '',
          episode_archetype: b?.episode_archetype || '',
          designed_intent: b?.designed_intent || '',
          allowed_outcomes: Array.isArray(b?.allowed_outcomes) ? b.allowed_outcomes : [],
          arc_number: b?.arc_number ?? '',
          position_in_arc: b?.position_in_arc ?? '',
        });
        if (b?.event_id && showId) {
          api.get(`/api/v1/world/${showId}/events/${b.event_id}`)
            .then((res) => { if (live()) setSource(res.data || null); })
            .catch((err) => { console.error('[Episode] source event load failed:', err); if (live()) setSource(null); });
          api.get(`/api/v1/wardrobe/outfit/${episode.id}`)
            .then((res) => { if (live()) { setOutfit(Array.isArray(res.data?.items) ? res.data.items : undefined); heard('outfit'); } })
            // A failed read is not "no look locked": it is said in the note with Retry and on the Look tile.
            .catch((err) => { console.error('[Episode] locked outfit load failed:', err); if (live()) { setOutfit(undefined); setLoadFailed((f) => ({ ...f, outfit: 'the locked outfit' })); } });
        }
        // Resolve narrative_chain.parent_event_id → event name for the Source band.
        const parentId = b?.narrative_chain?.parent_event_id;
        if (parentId && showId) {
          api.get(`/api/v1/world/${showId}/events`).then(({ data: ev }) => {
            const events = ev?.events || [];
            if (live()) setParentEvent(events.find(e => e.id === parentId) || null);
          }).catch((err) => console.error('[EpisodeOverview] parent event load failed:', err));
        }
      }).catch((err) => { failed('brief', 'the story brief')(err); tell('brief', { ok: false }); });
    } catch (err) {
      // A read that could not even be asked for: said here, and the page is
      // not left waiting for it.
      console.error('[EpisodeOverview] load stopped early:', err);
      tell('sceneSets', { ok: false });
      tell('brief', { ok: false });
    }
  };

  // ── Brief edit helpers ─────────────────────────────────────────────────
  // Save a single field via PUT. The brief route's whitelist limits which
  // keys are accepted; passing a snapshot field would be a no-op on the
  // server, so we only call this from editable controls.
  const isLocked = brief?.status === 'locked';
  const saveBriefField = async (field, value) => {
    if (!brief || isLocked) return;
    setSavingBrief(true);
    try {
      const { data } = await api.put(`/api/v1/episode-brief/${episode.id}`, { [field]: value });
      setBrief(data?.data || brief);
      // Saved: the arc position, the archetype and the designed intent are
      // required checklist items, and the purpose and hook are counted ones,
      // so the page's production checks are a generation behind from here
      // (Evoni, 2026-11-26). Only on success — a refusal leaves them alone.
      try { onChanged?.(); } catch (err) { console.error('[EpisodeOverview] onChanged failed:', err); }
    } catch (err) {
      // A1.2a: a filmed episode's Start record and intent are refused (409);
      // the field shows its saved value again, so the page never shows an
      // unsaved change as if it were kept.
      if (isFreezeRefusal(err)) setDraft((d) => ({ ...d, [field]: brief[field] ?? (field === 'allowed_outcomes' ? [] : '') }));
      alert(adminOnlyMessage(err) || 'Save failed: ' + (err?.response?.data?.error || err.message));
    } finally {
      setSavingBrief(false);
    }
  };
  const toggleOutcome = (outcome) => {
    if (isLocked) return;
    const next = draft.allowed_outcomes.includes(outcome)
      ? draft.allowed_outcomes.filter(o => o !== outcome)
      : [...draft.allowed_outcomes, outcome];
    setDraft(d => ({ ...d, allowed_outcomes: next }));
    saveBriefField('allowed_outcomes', next);
  };

  // Parse evaluation
  let evalData = null;
  if (episode.evaluation_json) {
    evalData = typeof episode.evaluation_json === 'string' ? JSON.parse(episode.evaluation_json) : episode.evaluation_json;
  }
  const tier = evalData?.tier_final ? TIER_CONFIG[evalData.tier_final] : null;

  // First linked event drives the legacy single-event display fields
  // (prestige, outfit). When multiple events are linked, the rest still
  // render as chips below.
  const primaryEvent = linkedEvents[0] || null;

  // Aggregate outfit pieces across all linked events so multi-event
  // episodes show the combined wardrobe count. Each event's
  // outfit_pieces is parsed leniently (string OR array OR null) so
  // legacy data with stringified JSON keeps working.
  const outfitPieces = (() => {
    const all = [];
    linkedEvents.forEach(ev => {
      let pieces = ev.outfit_pieces;
      if (typeof pieces === 'string') try { pieces = JSON.parse(pieces); } catch { pieces = []; }
      if (Array.isArray(pieces)) all.push(...pieces);
    });
    return all;
  })();

  // Link / unlink handlers — call the world-events PUT to set or clear
  // used_in_episode_id, then refresh the local list. Events the show
  // already has but aren't linked anywhere are eligible for linking;
  // events linked to a different episode are filtered out.
  const linkEvent = async (eventId) => {
    if (!eventId || !showId) return;
    // A first link needs no question. Adding an event to an episode that
    // already has one is a reassociation the server will not undo (an event
    // stays with the episode it is linked to), so it says what will change.
    // Linking the source event again (the repair the server names) changes
    // nothing else, so it asks nothing either.
    const restoring = Boolean(restoreId && eventId === restoreId);
    if (linkedEvents.length > 0 && !restoring) {
      const adding = allEvents.find((e) => e.id === eventId);
      const source = linkedEvents.find((e) => e.link?.anchor) || linkedEvents[0];
      const ok = window.confirm(
        `Link "${adding?.name || 'this event'}" to this episode as well?\n\n`
        + `What changes: "${adding?.name || 'this event'}" becomes linked to "${episode.title || 'this episode'}".\n`
        + `What does not change: "${source?.name || 'the current event'}" stays this episode's ${source?.link?.anchor ? 'source event' : 'event'}.\n\n`
        + 'An event stays with the episode it is linked to, so this cannot be undone here.',
      );
      if (!ok) return;
    }
    setLinkBusy(true);
    setLinkError(null);
    try {
      await api.put(`/api/v1/world/${showId}/events/${eventId}`, { used_in_episode_id: episode.id });
      const ev = allEvents.find(e => e.id === eventId);
      if (ev) {
        if (!restoring) setLinkedEvents(prev => [...prev, { ...ev, used_in_episode_id: episode.id }]);
        setAllEvents(prev => prev.map(e => e.id === eventId ? { ...e, used_in_episode_id: episode.id } : e));
      }
      // The episode's events as the server has them now, and whether another can still be added.
      getEpisodeEvents(episode.id).then((data) => {
        if (restoring) setLinkedEvents(data?.events || []);
        setAddEvent(data?.add_event || null);
      }).catch((err) => console.error('[Episode] events refresh after a link failed:', err));
    } catch (err) {
      console.error('[Episode] Failed to link event:', err);
      setLinkError(`Could not link the event: ${err.response?.data?.error || err.message || 'request failed'}`);
    } finally {
      setLinkBusy(false);
    }
  };
  const unlinkEvent = async (eventId) => {
    if (!eventId || !showId) return;
    const leaving = linkedEvents.find((e) => e.id === eventId);
    // A locked link is never unlinked from here (its button is off); this is a second guard.
    if (unlinkLockReason(leaving, episode.id)) return;
    const ok = window.confirm(
      `Unlink "${leaving?.name || 'this event'}" from this episode?\n\n`
      + `What changes: "${leaving?.name || 'this event'}" would no longer be linked to "${episode.title || 'this episode'}".\n`
      + 'What does not change: the event and the episode themselves are not deleted.',
    );
    if (!ok) return;
    setLinkBusy(true);
    setLinkError(null);
    try {
      await api.put(`/api/v1/world/${showId}/events/${eventId}`, { used_in_episode_id: null });
      setLinkedEvents(prev => prev.filter(e => e.id !== eventId));
      setAllEvents(prev => prev.map(e => e.id === eventId ? { ...e, used_in_episode_id: null } : e));
    } catch (err) {
      console.error('[Episode] Failed to unlink event:', err);
      setLinkError(`Could not unlink the event: ${err.response?.data?.error || err.message || 'request failed'}`);
    } finally {
      setLinkBusy(false);
    }
  };
  // When the server says no other event can be added, the control is shown
  // disabled with its reason, never enabled to fail. The one exception is the
  // repair it names: the source event whose own link is missing.
  const addBlocked = Boolean(addEvent && addEvent.allowed === false);
  const restoreId = addBlocked ? (addEvent.restore_event_id || null) : null;
  const linkableEvents = allEvents.filter(e => !e.used_in_episode_id && (!addBlocked || (restoreId && e.id === restoreId)));
  const addBlockedReason = addBlocked ? (addEvent.reason || 'No other event can be added to this episode now.') : null;

  // Regenerate this episode from one of its linked events. The backend
  // soft-deletes the current episode and re-runs the generator on the
  // event — useful after editing the event (new outfit, stakes, etc.).
  // After success we navigate to the new episode since the old id is
  // no longer the active one.
  const regenerateFromEvent = async (ev) => {
    if (!showId) return;
    const ok = window.confirm(
      `Regenerate this episode from "${ev.name}"?\n\n`
      + `What changes: "${episode.title || 'this episode'}" is soft-deleted and a new episode is created from the event.\n`
      + 'A filmed episode is never replaced: the server refuses and nothing changes.',
    );
    if (!ok) return;
    setLinkError(null);
    try {
      const res = await api.post(`/api/v1/world/${showId}/events/${ev.id}/regenerate-episode`);
      const newId = res.data?.data?.episode?.id;
      if (newId && newId !== episode.id) {
        navigate(`/episodes/${newId}`, { replace: true });
      } else {
        // Same id (rare) — just refresh
        if (typeof onUpdate === 'function') onUpdate({});
      }
    } catch (err) {
      console.error('[Episode] Failed to regenerate from the event:', err);
      // The refusal (a filmed episode, a blocked start) in the server's words, on the card.
      setLinkError(adminOnlyMessage(err) || `Could not regenerate the episode: ${err?.response?.data?.error || err.message || 'request failed'}`);
    }
  };

  // Financials
  // P&L derivation moved below the ledger derivations so it can prefer
  // the live ledger sums over the cached columns. See block after
  // hasFinancials.

  // ── Brief snapshot derivations ────────────────────────────────────────
  // Read-only objects come from the source event at generation time.
  // Sections render only when their underlying object has data, so most
  // episodes will only show the bands that apply.
  const careerCtx = brief?.career_context || {};
  const eventDiff = brief?.event_difficulty || {};
  const canonCons = brief?.canon_consequences || {};
  const narChain = brief?.narrative_chain || {};
  const eventMeta = brief?.event_metadata || {};
  const beatOutline = Array.isArray(brief?.beat_outline) ? brief.beat_outline : [];
  const seeds = Array.isArray(narChain.seeds_future_events) ? narChain.seeds_future_events : [];
  // Feed origin lives nested in canon_consequences.automation when an event
  // was created from a SocialProfile. Strip it from the canon JSON view to
  // avoid duplicating the Source section. Events started from the Feed since
  // Task #1790 record the creator as started_from_profile_id (not as the
  // organizer); older ones carry the automation.host_* copy.
  const automation = canonCons.automation || {};
  const startedFromId = automation.started_from_profile_id || null;
  useEffect(() => {
    if (!startedFromId) { setStartedFromProfile(null); return; }
    api.get(`/api/v1/social-profiles/${startedFromId}`)
      .then(({ data }) => setStartedFromProfile(data?.profile || null))
      .catch((err) => { console.error('[EpisodeOverviewTab] started-from profile load failed:', err?.message); setStartedFromProfile(null); });
  }, [startedFromId]);
  const feedOriginName = automation.host_display_name || automation.host_handle
    || startedFromProfile?.display_name || startedFromProfile?.handle || 'Unknown profile';
  const feedOriginHandle = automation.host_handle || startedFromProfile?.handle || null;
  const hasFeedOrigin = !!(startedFromId || automation.host_profile_id || automation.host_handle || automation.host_display_name);
  const canonConsCleaned = (() => { const { automation: _a, ...rest } = canonCons; return rest; })();
  const hasCanonCons = Object.keys(canonConsCleaned).length > 0;
  const hasCareerCtx = Object.keys(careerCtx).length > 0;
  const hasEventDiff = Object.keys(eventDiff).length > 0;
  const hasEventMeta = Object.keys(eventMeta).length > 0;
  // Rewards: prefer the live event (creator may have edited after generation)
  // and fall back to the brief's snapshot. Either source has the same shape:
  // { coins, reputation, brand_trust, influence, outcomes }.
  const liveRewards = (linkedEvents[0] && linkedEvents[0].rewards) || null;
  const rewardsRaw = liveRewards || eventMeta.rewards || {};
  const rewards = (typeof rewardsRaw === 'string'
    ? (() => { try { return JSON.parse(rewardsRaw); } catch { return {}; } })()
    : rewardsRaw) || {};
  const rewardOutcomes = Array.isArray(rewards.outcomes) ? rewards.outcomes : [];
  const rewardStats = ['coins', 'reputation', 'brand_trust', 'influence']
    .filter(k => (parseInt(rewards[k], 10) || 0) > 0);
  const hasRewards = rewardStats.length > 0 || rewardOutcomes.length > 0;
  // Financial breakdown derivations — group ledger rows by income vs
  // expense, sum each side, and total. The card hides while loading or
  // when an episode has no transactions yet (draft episodes never finalized).
  const ledgerIncome = ledger.transactions.filter(t => ['income', 'reward'].includes(t.type));
  const ledgerExpense = ledger.transactions.filter(t => ['expense', 'deduction'].includes(t.type));
  const hasFinancials = ledger.transactions.length > 0;
  // Whether Complete was accepted: the Money plan then reads what posted.
  const isAccepted = episode.evaluation_status === 'accepted';
  const hasNarChain = Object.keys(narChain).length > 0;
  const hasSourceBand = hasFeedOrigin || hasNarChain;
  const hasStakesBand = hasCareerCtx || hasEventDiff || hasRewards || hasFinancials || !!showId;
  const hasReferenceBand = hasCanonCons || beatOutline.length > 0 || hasEventMeta;

  // The top of the Overview (Evoni's Episode mock): the next step, the
  // tiles, the brief and what Start Episode carried from the event.
  const plan = source?.event
    ? episodePlanning({ episode, event: source.event, sourceProfile: source.sourceProfile, sceneSet: source.sceneSet, venueLocation: source.venueLocation, outfit })
    : null;
  const fromEvent = fromEventItems(plan);
  const hasScriptText = episodeHasScript(episode);
  const hasScript = hasScriptText || !!scriptInfo?.exists;
  // What is still being read, per area ('loading', 'failed' or null). Each
  // looks only at the read it needs.
  const pending = (key) => (loadFailed[key] ? 'failed' : !answered[key] ? 'loading' : null);
  const eventsStatus = pending('events');
  const eventListStatus = showId ? pending('eventList') : null;
  const briefStatus = brief ? null : pending('brief');
  // The episode's own script text settles it at once; else the script check does.
  const scriptStatus = hasScript ? null : pending('script');
  // checksRead is the loader's three-way split (done, incomplete, unreadable);
  // the next step takes it so a check that could not be read is named rather
  // than counted as work left (V-1, Evoni 2026-12-19). It is the same record
  // the checklist line below prints, so the two cannot disagree.
  const step = nextStep({ hasScript, brief: brief ? { ...brief, ...draft } : null, plan, checks, script: scriptStatus, briefStatus, checksStatus, checksRead });
  // The checklist line under the next step. Three ways only when the
  // loader said which checks it could not read (checksRead); else the count.
  const checksMeta = checks
    ? (checksRead?.unreadable > 0
      ? `Production checklist: ${checksRead.done} of ${checksRead.total} verified complete · ${checksRead.incomplete} incomplete · ${checksRead.unreadable} couldn't be checked. Open the Checklist tab to check again.`
      : `Production checklist: ${checks.done} of ${checks.total} done`)
    : checksStatus === 'loading' ? 'Production checklist: checking…'
      : checksStatus === 'failed' ? "Production checklist: couldn't be checked. Open the Checklist tab to check again."
        : null;
  // The look tile also waits for the locked outfit, which is read once the brief names an event.
  const lookStatus = eventsStatus === 'loading' || briefStatus === 'loading' || (brief?.event_id && showId && !answered.outfit && !loadFailed.outfit) ? 'loading' : null;
  // The locked outfit could not be read: the event's planned look still
  // stands in when there is one, and the tile says what it could not read.
  const lookUnread = loadFailed.outfit
    ? (outfitPieces.length
      ? { value: `${outfitPieces.length} piece${outfitPieces.length === 1 ? '' : 's'}`, tone: null, note: 'locked outfit could not be read' }
      : { value: '—', tone: null, note: 'could not be read' })
    : null;
  // Coins after the episode from the Money plan (Task #1919), never from the
  // columns Start Episode estimated (which once counted the whole closet).
  const coinsTile = coinsAfterPlan(money, { accepted: isAccepted });
  const prestige = primaryEvent?.prestige;
  const tiles = [
    { key: 'prestige', label: 'Prestige', value: eventsStatus ? '—' : prestige ? `${prestige} / 10` : 'Not set', note: eventsStatus === 'failed' ? 'could not be read' : 'from the event' },
    { key: 'coins', label: 'Coins after episode', value: coinsTile.value, link: { label: 'Open Money', tab: 'money' }, note: coinsTile.note },
    { key: 'look', label: "Lala's look", ...(lookStatus ? { value: '—', tone: null } : lookUnread || lookTile(outfit, outfitPieces)), link: { label: 'Open Wardrobe', tab: 'wardrobe' } },
  ];

  // The form shows what the server saved: the update's reply (or, without
  // one, the episode as the page has it) refills it, so an Air Date the
  // server did not keep does not stay on screen as if it had.
  const handleSave = async () => {
    try {
      // An unchanged Air Date is not sent: the input holds only the day, and
      // sending it back would reset a stored time to 00:00 UTC and move the
      // episode's scheduled posts with it (postRelease shiftForAirDate).
      const payload = { ...formData };
      if (payload.air_date === editFormFrom(episode).air_date) delete payload.air_date;
      const res = await onUpdate(payload);
      const saved = res?.data && typeof res.data === 'object' ? res.data : null;
      if (saved) setFormData(editFormFrom({ ...episode, ...saved }));
      setIsEditing(false);
    } catch (err) {
      console.error('[EpisodeOverviewTab] save failed:', err);
      alert(err?.response?.data?.error || 'Failed to save');
    }
  };

  // AI scene-set suggester, in the next-step card (Evoni, 2026-10-22
  // Overview layout list): disabled until the episode has a script, since
  // there is nothing to analyze otherwise. Fires the suggest endpoint, then
  // opens SceneSuggestionReview to approve or discard.
  const suggestScenes = async () => {
    setSuggestBusy(true);
    try {
      const { data } = await api.post(`/api/v1/episodes/${episode.id}/suggest-scenes`);
      if (data?.success && data?.proposal) {
        setSceneSuggestion({ proposal: data.proposal, contextSummary: data.context_summary });
      } else {
        alert(data?.error || 'No suggestions returned');
      }
    } catch (err) {
      alert(err?.response?.data?.error || err.message || 'Failed to fetch suggestions');
    } finally {
      setSuggestBusy(false);
    }
  };

  // Allowed outcomes, toggleable: disabling a tier narrows what the script
  // generator and the evaluator may land on. In the Story brief, beside
  // Designed intent.
  const outcomes = brief ? (
    <div className="eos-field eov-outcomes" data-testid="overview-allowed-outcomes">
      <span className="eos-field-label">Allowed outcomes</span>
      <div className="eov-chips" role="group" aria-label="Allowed outcomes">
        {INTENTS.map(o => {
          const cfg = TIER_CONFIG[o];
          const active = draft.allowed_outcomes.includes(o);
          return (
            <button
              key={o}
              type="button"
              className={`eov-outcome${active ? ' is-on' : ''}`}
              style={{ '--tier-color': cfg.color, '--tier-bg': cfg.bg }}
              aria-pressed={active}
              disabled={isLocked}
              onClick={() => toggleOutcome(o)}
            >{active ? '✓' : '✗'} {cfg.emoji} {o}</button>
          );
        })}
      </div>
      <span className="eov-card-note">Turn one off and the script and the evaluation won't land on it.</span>
    </div>
  ) : null;


  if (isEditing) {
    return (
      <div className="eov-edit">
        <div className="eov-edit-head">
          <h2 className="eov-edit-title">Edit episode</h2>
          <div className="eov-actions">
            <button type="button" className="eov-btn" onClick={() => setIsEditing(false)}>Cancel</button>
            <button type="button" className="eov-btn-primary" onClick={handleSave}>Save</button>
          </div>
        </div>
        {[
          { key: 'title', label: 'Title', type: 'input', placeholder: 'Episode title...' },
          { key: 'description', label: 'Synopsis (internal)', type: 'textarea', placeholder: 'What happens in this episode (production only; viewers see the teaser)...', rows: 3 },
          { key: 'air_date', label: 'Air Date', type: 'date' },
        ].map(f => (
          <div key={f.key} className="eov-edit-field">
            <label className="eov-field-label" htmlFor={`eov-edit-${f.key}`}>{f.label}</label>
            {f.type === 'textarea' ? (
              <textarea id={`eov-edit-${f.key}`} className="eov-input" value={formData[f.key] || ''} onChange={e => setFormData({ ...formData, [f.key]: e.target.value })}
                placeholder={f.placeholder} rows={f.rows} />
            ) : (
              <input id={`eov-edit-${f.key}`} className="eov-input" type={f.type || 'text'} value={formData[f.key] || ''} onChange={e => setFormData({ ...formData, [f.key]: e.target.value })}
                placeholder={f.placeholder} />
            )}
          </div>
        ))}
        {PENDING_FIELDS.map(f => (
          <div key={f.key} className="eov-edit-field is-pending" data-testid={`eov-pending-${f.key}`}>
            <span className="eov-field-label">{f.label}</span>
            <p className="eov-field-pending">{f.note}</p>
          </div>
        ))}
      </div>
    );
  }

  const failedLabels = Object.values(loadFailed);
  return (
    <div className="eov">
      {/* The one announcement of a failed read; the lines inside the cards say it again in place, silently. */}
      {failedLabels.length > 0 && (
        <p role="alert" className="eov-warn" data-testid="eov-load-failed">
          Couldn't load {failedLabels.join(', ')}. What's shown below may be incomplete; nothing was changed.{' '}
          <button type="button" className="eov-retry" onClick={() => loadContext()}>Retry</button>
        </p>
      )}
      {/* Tier Banner (if evaluated) */}
      {tier && (
        <div className="eov-tier" style={{ '--tier-color': tier.color, '--tier-bg': tier.bg }}>
          <div className="eov-tier-main">
            <span className="eov-tier-emoji" aria-hidden="true">{tier.emoji}</span>
            <div>
              <div className="eov-tier-title">{tier.label} — {evalData.score}/100</div>
              {evalData.narrative_lines?.short && <div className="eov-tier-line">{evalData.narrative_lines.short}</div>}
            </div>
          </div>
          <div className="eov-tier-stats">
            {[
              { icon: '🪙', val: evalData.stat_deltas?.coins, label: 'Coins' },
              { icon: '⭐', val: evalData.stat_deltas?.reputation, label: 'Rep' },
            ].map(st => st.val ? (
              <div key={st.label} className="eov-tier-stat">
                <div className={`eov-tier-stat-value ${st.val > 0 ? 'is-up' : 'is-down'}`}>{st.val > 0 ? '+' : ''}{st.val}</div>
                <div className="eov-tier-stat-label">{st.icon} {st.label}</div>
              </div>
            ) : null)}
          </div>
        </div>
      )}

      {/* The shorter Overview (Evoni, 2026-10-22 layout list): the next step
          and the four tiles on one row, then two columns, Story (the brief,
          the teaser, the outcomes, the events, the stakes) and Style (the
          Episode Style board, Evoni's mock of 2026-10-16). The cards that
          were the tabs over again (Locations, Script, Quick tools, the
          button bar) are gone; each still has its tab. */}
      <div className="eov-top">
        <NextStepBanner
          step={step} onOpenTab={onOpenTab}
          meta={checksMeta}
          extra={(
            <button
              type="button"
              className="eos-next-btn is-quiet"
              onClick={suggestScenes}
              disabled={!scriptInfo?.exists || suggestBusy}
              title={loadFailed.script ? "Couldn't check the script. Retry above." : !scriptInfo?.exists ? 'Add a script first' : 'AI suggests scene sets per beat'}
            >
              <Sparkles size={15} aria-hidden="true" /> {suggestBusy ? 'Thinking…' : 'Suggest Scenes'}
            </button>
          )}
        />
        <OverviewTiles tiles={tiles} onOpenTab={onOpenTab} />
      </div>
      {/* On a phone, one column at a time (Evoni, 2026-10-22 Overview layout
          list); the desktop keeps both side by side. */}
      <div className="eov-switch" role="group" aria-label="Show">
        {[['story', 'Story'], ['style', 'Style']].map(([k, label]) => (
          <button key={k} type="button" className={`eov-switch-btn${phoneCol === k ? ' is-on' : ''}`} aria-pressed={phoneCol === k} onClick={() => setPhoneCol(k)}>{label}</button>
        ))}
      </div>
      <div className="eov-columns" data-phone-col={phoneCol}>
      <section className="eov-col" data-col="story" aria-labelledby="eov-col-story" data-testid="overview-story">
      <h2 className="eov-col-title" id="eov-col-story">Story</h2>
      <div className="eos-grid">
        <StoryBriefCard
          brief={brief} draft={draft} setDraft={setDraft} saveBriefField={saveBriefField}
          saving={savingBrief} locked={isLocked} synopsis={formData.description} status={briefStatus}
          onEdit={() => setIsEditing(true)} archetypes={ARCHETYPES} intents={INTENTS}
          outcomes={outcomes}
        />
        <FromEventCard from={fromEvent} showId={showId} eventId={source?.event?.id} episodeId={episode?.id} onOpenTab={onOpenTab} />
      </div>

      {/* Viewer teaser (P12, Task #2386) */}
      <EpisodeTeaserSection episode={episode} onUpdate={onUpdate} />

      {/* IDENTITY band — what is this episode? The events driving it and
          where it sits in the season (the allowed outcomes are in the brief). */}
      <SectionBand title="Identity">
      <div className="eov-grid">
        {/* Events — multi-link. Each linked event is a row with × to
            unlink. The dropdown below lists every show event not yet
            linked anywhere; picking one stamps it with this episode's
            used_in_episode_id. */}
        <div className="eov-card">
          <CardTitle icon={CalendarHeart}>Events {!eventsStatus && <span className="eov-count">{linkedEvents.length}</span>}</CardTitle>
          {loadFailed.events ? (
            <p className="eov-empty" data-testid="eov-events-failed">Couldn't load this episode's events. Retry above.</p>
          ) : eventsStatus === 'loading' ? (
            <p className="eov-empty" data-testid="eov-events-loading">Loading…</p>
          ) : linkedEvents.length === 0 ? (
            <p className="eov-empty">No events linked</p>
          ) : (
            <div className="eov-events">
              {linkedEvents.map(ev => (
                <div key={ev.id} className="eov-event">
                  <div className="eov-event-main">
                    <div className="eov-event-name">{ev.name}</div>
                    <div className="eov-tags">
                      {/* The brief's source event (Task #1906). It stays
                          listed while the brief names it, even if its
                          used_in_episode_id link is cleared. */}
                      {ev.link?.anchor && <span className="eov-tag is-source" title={ev.link.stamped ? 'The event this episode was started from' : 'The event this episode was started from; its link to this episode is missing or points elsewhere'}>source{ev.link.stamped ? '' : ' · unlinked'}</span>}
                      {ev.host && <span className="eov-tag">{ev.host}</span>}
                      {ev.dress_code && <span className="eov-tag">{ev.dress_code}</span>}
                      {ev.event_type && <span className="eov-tag">{ev.event_type}</span>}
                    </div>
                    {/* Back to the event (Task #2356): its Event Package,
                        read-only once Start Episode has locked the terms. */}
                    {(ev.show_id || showId) && (
                      <Link
                        to={packageHref(ev.show_id || showId, ev.id, episode?.id ? { kind: 'episode', id: episode.id } : null)}
                        data-testid={`overview-event-package-${ev.id}`}
                        className="eov-link"
                      >
                        Open the event package <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                  <div className="eov-event-tools">
                    <button
                      type="button"
                      className="eov-icon-btn"
                      onClick={() => regenerateFromEvent(ev)}
                      disabled={linkBusy}
                      title="Regenerate this episode from the event (soft-deletes the current episode; refused for a filmed episode)"
                      aria-label="Regenerate this episode from the event"
                      data-testid={`overview-event-regenerate-${ev.id}`}
                    ><RefreshCw size={15} aria-hidden="true" /></button>
                    <button
                      type="button"
                      className="eov-icon-btn"
                      onClick={() => unlinkEvent(ev.id)}
                      // Wherever the server would refuse, the control is shown, off, with the reason (2026-11-12).
                      disabled={linkBusy || Boolean(unlinkLockReason(ev, episode.id))}
                      title={unlinkLockReason(ev, episode.id) || 'Unlink event from this episode'}
                      aria-label={unlinkLockReason(ev, episode.id) ? `Unlink is off. ${unlinkLockReason(ev, episode.id)}` : 'Unlink event from this episode'}
                      data-testid={`overview-event-unlink-${ev.id}`}
                    ><X size={15} aria-hidden="true" /></button>
                  </div>
                  {unlinkLockReason(ev, episode.id) && (
                    <p className="eov-protected-note" data-testid={`overview-event-protected-${ev.id}`}>{unlinkLockReason(ev, episode.id)}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          {linkError && (
            <p role="alert" className="eov-warn">{linkError}</p>
          )}
          <select
            className="eov-select"
            aria-label="Link an event"
            value=""
            disabled={linkBusy || linkableEvents.length === 0 || Boolean(eventsStatus || eventListStatus)}
            aria-describedby={addBlockedReason ? 'overview-add-event-blocked' : undefined}
            onChange={(e) => { if (e.target.value) linkEvent(e.target.value); e.target.value = ''; }}
          >
            <option value="">{loadFailed.events || loadFailed.eventList ? "Events didn't load"
              : eventsStatus === 'loading' || eventListStatus === 'loading' ? 'Loading events…'
              : restoreId && linkableEvents.length > 0 ? '+ Link the source event again…'
                : addBlocked ? 'No event can be added now'
                  : linkableEvents.length === 0 ? 'No unlinked events available' : '+ Link an event…'}</option>
            {linkableEvents.map(ev => (
              <option key={ev.id} value={ev.id}>{ev.name}{ev.event_type ? ` (${ev.event_type})` : ''}</option>
            ))}
          </select>
          {addBlockedReason && (
            <p id="overview-add-event-blocked" className="eov-protected-note" data-testid="overview-add-event-blocked">{addBlockedReason}</p>
          )}
        </div>

        {/* Season Position — the season context snapshotted at Start Episode
            (Season Arc §8(ff) A5), shown "S1 · E7" (Q3); the show-wide
            episode count stays internal. Every purpose, primary first (A10),
            and the desired pressure (Evoni, 2026-10-25: it showed the first
            purpose only). */}
        <div className="eov-card" data-testid="season-position">
          <CardTitle icon={Tv}>Season position</CardTitle>
          {seasonContext?.label ? (
            <>
              <div className="eov-season-bar" aria-hidden="true">
                {Array.from({ length: 24 }, (_, i) => (
                  <span key={i} className={(i + 1) === seasonContext.slot_number ? 'is-here' : (i + 1) < seasonContext.slot_number ? 'is-past' : ''} />
                ))}
              </div>
              <div className="eov-season-label">
                {seasonContext.label}
                {seasonContext.phase?.title && <span className="eov-season-phase"> · Phase {seasonContext.phase.number}: {seasonContext.phase.title}</span>}
              </div>
              {(() => {
                const lines = purposeLines(seasonContext);
                if (!lines.length) return <p className="eov-empty">No story purpose set for this slot yet.</p>;
                return (
                  <ul className="eov-season-purposes" data-testid="season-purposes" aria-label="Story purposes">
                    {lines.map((p, i) => (
                      <li key={i} className={p.primary ? 'is-primary' : ''}>
                        {lines.length > 1 && <span className="eov-season-tag">{p.primary ? 'Primary' : 'Also'}</span>}
                        <span className="eov-season-purpose">{p.text || `Continues ${p.thread}`}</span>
                        {p.text && p.thread && <span className="eov-season-thread">Thread: {p.thread}</span>}
                      </li>
                    ))}
                  </ul>
                );
              })()}
              {seasonContext.desired_pressure && (
                <p className="eov-season-pressure" data-testid="season-pressure">Desired pressure: <strong>{seasonContext.desired_pressure}</strong></p>
              )}
              {/* A placed episode's way back to its slot (2026-11-12). The slot comes from the episode's own season context; nothing is placed or moved from here. */}
              {showId && Number.isInteger(Number(seasonContext.slot_number)) && Number(seasonContext.slot_number) > 0 && (
                <Link className="eov-link" to={seasonPageHref(showId, 'roadmap', { slot: seasonContext.slot_number })} data-testid="season-position-roadmap">
                  View on the Season Roadmap <ArrowRight size={14} aria-hidden="true" />
                </Link>
              )}
            </>
          ) : (
            <p className="eov-empty">
              Not in a season slot yet.{' '}
              {showId ? <Link to={seasonPageHref(showId, 'roadmap')} data-testid="season-position-link">Place it on the Season page</Link> : 'Place it on the Season page.'}
            </p>
          )}
        </div>
      </div>
      </SectionBand>

      {/* SOURCE band — where this episode came from. Feed Origin (when the
          source event was created from a SocialProfile) + Narrative Chain
          (parent event, seeds for future events). Both render only when
          their data exists, and the band itself only renders when at
          least one is present. */}
      {hasSourceBand && (
        <SectionBand title="Source">
          <div className="eov-grid">
          {hasFeedOrigin && (
            <div className="eov-card">
              <CardTitle icon={Globe} aside={<Link to="/pulse" className="eov-link">The Pulse <ArrowRight size={14} aria-hidden="true" /></Link>}>{feedOriginName}</CardTitle>
              <div className="eov-origin-meta">
                {feedOriginHandle && <span className="eov-handle">@{String(feedOriginHandle).replace(/^@/, '')}</span>}
                {automation.content_category && <span className="eov-tag">{automation.content_category}</span>}
              </div>
              {(automation.follow_motivation || automation.follow_emotion || automation.follow_trigger || automation.event_excitement != null) && (
                <>
                  <h5 className="eov-sub">Why this hooked Lala</h5>
                  <div className="eov-fields">
                    {automation.follow_motivation && <Field label="Motivation">{automation.follow_motivation}</Field>}
                    {automation.follow_emotion && <Field label="Emotion">{automation.follow_emotion}</Field>}
                    {automation.follow_trigger && <Field label="Trigger" wide>{automation.follow_trigger}</Field>}
                    {automation.event_excitement != null && <Field label="Excitement" tone="gold">{automation.event_excitement}/10</Field>}
                  </div>
                </>
              )}
              {(automation.lifestyle_claim || automation.lifestyle_reality || automation.lifestyle_gap) && (
                <>
                  <h5 className="eov-sub">Lifestyle gap</h5>
                  <div className="eov-fields">
                    {automation.lifestyle_claim && <Field label="Claim" wide>{automation.lifestyle_claim}</Field>}
                    {automation.lifestyle_reality && <Field label="Reality" wide>{automation.lifestyle_reality}</Field>}
                    {automation.lifestyle_gap && <Field label="Gap" wide tone="danger">{automation.lifestyle_gap}</Field>}
                  </div>
                </>
              )}
              {(automation.host_brand || automation.beauty_factor) && (
                <div className="eov-fields">
                  {automation.host_brand && <Field label="Brand">{automation.host_brand}</Field>}
                  {automation.beauty_factor && <Field label="Beauty hook">{automation.beauty_factor}{automation.beauty_description ? ` — ${automation.beauty_description}` : ''}</Field>}
                </div>
              )}
            </div>
          )}
          {hasNarChain && (
            <div className="eov-card">
              <CardTitle icon={Link2}>Narrative chain</CardTitle>
              <div className="eov-fields">
                {narChain.chain_position != null && <Field label="Chain position">{narChain.chain_position}</Field>}
                {narChain.parent_event_id && (
                  <Field label="Parent event">
                    {parentEvent ? (
                      parentEvent.used_in_episode_id
                        ? <Link to={`/episodes/${parentEvent.used_in_episode_id}`} className="eov-link">{parentEvent.name} <ArrowRight size={14} aria-hidden="true" /></Link>
                        : <>{parentEvent.name} <span className="eov-muted">(no episode yet)</span></>
                    ) : <span className="eov-handle">{String(narChain.parent_event_id).slice(0, 8)}…</span>}
                  </Field>
                )}
                {narChain.chain_reason && <Field label="Chain reason" wide tone="quiet">{narChain.chain_reason}</Field>}
              </div>
              {seeds.length > 0 && (
                <>
                  <h5 className="eov-sub">Seeds for future events</h5>
                  <ul className="eov-list">
                    {seeds.map((seed, i) => <li key={i}>{typeof seed === 'string' ? seed : JSON.stringify(seed)}</li>)}
                  </ul>
                </>
              )}
            </div>
          )}
          </div>
        </SectionBand>
      )}

      {/* STAKES band — what's at risk this episode? Career context (tier,
          milestone, success unlock, fail consequence) + difficulty knobs
          (strictness, deadline). Snapshot from the source event — not
          editable here; change them on the event itself. */}
      {hasStakesBand && (() => {
        // Pending vs earned: read evaluation_json.tier_final to badge each
        // reward. slay/pass = earned (matches episodeCompletionService gate),
        // safe/fail = missed (rewards don't fire), undefined = pending.
        const tierFinal = evalData?.tier_final || null;
        const rewardStatus = !tierFinal ? 'pending' : (['slay', 'pass'].includes(tierFinal) ? 'earned' : 'missed');
        const statusCfg = {
          pending: { label: 'Pending', bg: 'var(--warning-bg)', color: 'var(--warning-text)', border: 'var(--warning-border)' },
          earned: { label: 'Earned', bg: 'var(--success-bg)', color: 'var(--success-text)', border: 'var(--success-border)' },
          missed: { label: 'Missed', bg: 'var(--danger-bg)', color: 'var(--danger-text)', border: 'var(--danger-border)' },
        }[rewardStatus];
        const statIcons = { coins: '🪙', reputation: '⭐', brand_trust: '🤝', influence: '📣' };
        return (
          <SectionBand title="Stakes">
            {(hasCareerCtx || hasEventDiff || hasRewards) && (
            <div className="eov-grid is-auto">
              {hasCareerCtx && (
                <div className="eov-card">
                  <CardTitle icon={Briefcase}>Career context</CardTitle>
                  <div className="eov-fields">
                    {careerCtx.career_tier && <Field label="Tier">{careerCtx.career_tier}</Field>}
                    {careerCtx.career_milestone && <Field label="Milestone">{careerCtx.career_milestone}</Field>}
                    {careerCtx.success_unlock && <Field label="Success unlock" wide tone="success">{careerCtx.success_unlock}</Field>}
                    {careerCtx.fail_consequence && <Field label="Fail consequence" wide tone="danger">{careerCtx.fail_consequence}</Field>}
                  </div>
                </div>
              )}
              {hasEventDiff && (
                <div className="eov-card">
                  <CardTitle icon={Zap}>Event difficulty</CardTitle>
                  <div className="eov-fields is-three">
                    {eventDiff.strictness != null && <Field label="Strictness" tone="big">{eventDiff.strictness}/10</Field>}
                    {eventDiff.deadline_type && <Field label="Deadline">{eventDiff.deadline_type}</Field>}
                    {eventDiff.deadline_minutes != null && <Field label="Minutes" tone="big">{eventDiff.deadline_minutes}</Field>}
                  </div>
                </div>
              )}
              {hasRewards && (
                <div className="eov-card">
                  <CardTitle
                    icon={Trophy}
                    aside={(
                      <span
                        className="eov-status"
                        style={{ '--status-bg': statusCfg.bg, '--status-color': statusCfg.color, '--status-border': statusCfg.border }}
                        title={
                          rewardStatus === 'pending' ? 'Episode not evaluated yet — rewards will fire on slay/pass.' :
                          rewardStatus === 'earned' ? 'Episode landed slay or pass — rewards applied.' :
                          'Episode landed safe or fail — rewards did not fire.'
                        }
                      >{statusCfg.label}</span>
                    )}
                  >Rewards</CardTitle>
                  {rewardStats.length > 0 && (
                    <div className="eov-fields">
                      {rewardStats.map(k => (
                        <Field key={k} label={`${statIcons[k] || ''} ${k.replace('_', ' ')}`} tone={rewardStatus === 'earned' ? 'success-big' : rewardStatus === 'missed' ? 'quiet-big' : 'big'}>+{rewards[k]}</Field>
                      ))}
                    </div>
                  )}
                  {rewardOutcomes.length > 0 && (
                    <>
                      <h5 className="eov-sub">Outcomes</h5>
                      <ul className="eov-list">
                        {rewardOutcomes.map((o, i) => <li key={i}>{o}</li>)}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
            )}
            {/* The Money card (§8(gg) MB5, Q10): it replaces the ledger list;
                the Money tab is the one full view. */}
            {showId && <EpisodeMoneyCard showId={showId} episodeId={episode.id} money={money} />}
          </SectionBand>
        );
      })()}

      {/* REFERENCE band — heavy snapshot data that creators rarely need
          but should be able to inspect. All collapsed by default; clicking
          a summary expands the JSON / list. */}
      {hasReferenceBand && (
        <SectionBand title="Reference">
          {hasCanonCons && (
            <details className="eov-card eov-details">
              <summary><Globe size={16} aria-hidden="true" /> Canon consequences</summary>
              <pre className="eov-pre">{JSON.stringify(canonConsCleaned, null, 2)}</pre>
            </details>
          )}
          {beatOutline.length > 0 && (
            <details className="eov-card eov-details">
              <summary><ListOrdered size={16} aria-hidden="true" /> AI beat outline ({beatOutline.length})</summary>
              <ol className="eov-outline">
                {beatOutline.map((beat, i) => (
                  <li key={i}>
                    <div className="eov-outline-title">{beat.summary || beat.name || `Beat ${beat.beat_number || i + 1}`}</div>
                    {beat.dramatic_function && <div className="eov-outline-note">{beat.dramatic_function}</div>}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {hasEventMeta && (
            <details className="eov-card eov-details">
              <summary><Package size={16} aria-hidden="true" /> Event metadata</summary>
              <pre className="eov-pre">{JSON.stringify(eventMeta, null, 2)}</pre>
            </details>
          )}
        </SectionBand>
      )}

      </section>

      <section className="eov-col" data-col="style" aria-labelledby="eov-col-style" data-testid="overview-style">
        <h2 className="eov-col-title" id="eov-col-style">Style</h2>
        <EpisodeStyleBoard episode={episode} source={source} linkedEvents={linkedEvents}
          outfit={outfit} onOpenTab={onOpenTab} />
      </section>
      </div>
      {sceneSuggestion && (
        <SceneSuggestionReview
          proposal={sceneSuggestion.proposal}
          contextSummary={sceneSuggestion.contextSummary}
          busy={applyBusy}
          onReject={() => setSceneSuggestion(null)}
          onApprove={async ({ sceneSetIds }) => {
            if (!sceneSetIds.length) { setSceneSuggestion(null); return; }
            setApplyBusy(true);
            try {
              await api.post(`/api/v1/episodes/${episode.id}/scene-sets`, { sceneSetIds });
              // Refresh the episode's linked sets so the Locations / Scene
              // Plan UI reflects the new links without a full page reload.
              const { data } = await api.get(`/api/v1/episodes/${episode.id}/scene-sets`);
              setSceneSets(data?.data || []);
              setSceneSuggestion(null);
            } catch (err) {
              alert(sceneAdminOnlyMessage(err) || err?.response?.data?.error || err.message || 'Failed to apply');
            } finally {
              setApplyBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}

export default EpisodeOverviewTab;
