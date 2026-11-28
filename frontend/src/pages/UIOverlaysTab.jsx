/**
 * UIOverlaysTab — Phone Hub Design
 *
 * The phone is the show's interface. All overlays are phone screens.
 * Left: phone device preview showing active screen
 * Right: screen type grid + actions
 * Bottom: detail panel for selected screen (generate, upload, edit, delete)
 */
import { useState, useEffect, useCallback, useRef, useMemo, Component } from 'react';
import { Sparkles, Loader, Upload, Trash2, Download, RefreshCw, X, Eraser, Maximize, Copy, Info, Monitor, Undo2, ChevronDown, ChevronRight, ChevronLeft, Check } from 'lucide-react';
import api from '../services/api';
import { createPortal } from 'react-dom';
import { Link, useInRouterContext } from 'react-router-dom';
import PhoneHub from '../components/PhoneHub';
import PhoneHubSectionTabs from '../components/PhoneHubSectionTabs';
import { phoneHubTiles, screenCaption, screenCardStatus, homeScreenOf, incomingById, phoneFlowMap, configuredReach, walkableReach } from '../lib/phoneHubSummary';
import { backTargetOf } from '../lib/phoneBack';
import ScreenLinkEditor from '../components/ScreenLinkEditor';
import { isIcon, isScreen, isGeneratedScreen, isDisplayable, deriveTypeKey, getScreenLinks, resolveZoneIconKey, withResolvedIconKey, pickZoneLibraryIcon, isZoneOutOfBounds, moveZoneInside } from '../lib/overlayUtils';

// A stable empty list for a screen with no content areas (Lala's Phone step 1).
const NO_ZONES = Object.freeze([]);
import ConditionRow from '../components/phone-editor/ConditionRow';
import ActionRow from '../components/phone-editor/ActionRow';
import ZoneIconPicker, { ZoneIconSummary } from '../components/phone-editor/ZoneIconPicker';
// PhoneHubSteps removed — see below where the 4-step guide was deleted.
import ContentZoneEditor from '../components/ContentZoneEditor';
import PhonePreviewMode from '../components/PhonePreviewMode';
import ScreenThumbnailStrip from '../components/phone/ScreenThumbnailStrip';
import ToolbarMenu from '../components/phone/ToolbarMenu';
import PhoneFrame from '../components/phone/PhoneFrame';
import PhoneSetupGuide, { phoneSetupProgress } from '../components/phone/PhoneSetupGuide';
import { deadNavigateZones, missionScreenIssues, stripScreenFromLinks } from '../lib/phoneDeadLinks';
import PhoneMapStage from '../components/phone/PhoneMapStage';
import ConnectScreenList from '../components/phone/ConnectScreenList';
import ContentAreaPicker from '../components/phone/ContentAreaPicker';
import { HOME_GRID, getGridSlot, snapZoneToGrid } from '../components/phone/homeGrid';
import '../components/phone/ZonesTab.css';
import './UIOverlaysTab.css';
import { activeShowId, rememberShow } from '../utils/activeShow';
import ShowChooser from '../components/ShowChooser';

// Browser-only skin key from before Task #1964; read once for the carry-over.
const LEGACY_SKIN_KEY = 'phone_hub_skin';

// A failed background removal, in plain words (Task #2024).
function bgFailureReason(err) {
  if (err?.response?.status === 503) return "Background removal isn't set up on this server";
  return err?.response?.data?.error || err?.message || 'Background removal failed';
}

class OverlayErrorBoundary extends Component {
  state = { hasError: false, error: null };
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(error, info) { console.error('[PhoneHub] Component error:', error, info); }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 40, textAlign: 'center', color: '#999' }}>
          <p style={{ fontSize: 14, fontWeight: 600, color: '#dc2626', marginBottom: 8 }}>Something went wrong in this section.</p>
          <p style={{ fontSize: 12 }}>{this.state.error?.message}</p>
          <button onClick={() => this.setState({ hasError: false, error: null })} style={{
            marginTop: 12, padding: '8px 16px', border: '1px solid #e8e0d0', borderRadius: 8,
            background: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 600,
          }}>Try Again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function zonesOverlap(a, b) {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const top = Math.max(a.y, b.y);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return right > left && bottom > top;
}

function countZoneOverlaps(zones = []) {
  let count = 0;
  for (let i = 0; i < zones.length; i += 1) {
    for (let j = i + 1; j < zones.length; j += 1) {
      if (zonesOverlap(zones[i], zones[j])) count += 1;
    }
  }
  return count;
}

function findZoneOverlapPairs(zones = []) {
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

// The flow test (Connect's Flow Test card, and the setup guide's Run,
// Task #2053): dead links, screens not reachable from startId, and cycles
// across the screens given. Pure; the page keeps the result in flowAudit.
function auditPhoneFlow(editableScreens, startId) {
  const byId = new Map(editableScreens.map(screen => [screen.id, screen]));
  const linksByScreen = new Map(editableScreens.map(screen => [screen.id, getScreenLinks(screen)]));
  const deadLinks = [];
  const graph = new Map();

  editableScreens.forEach((screen) => {
    const links = linksByScreen.get(screen.id) || [];
    const targets = [];
    links.forEach((zone) => {
      if (!zone?.target) return;
      if (!byId.has(zone.target)) {
        deadLinks.push({
          sourceScreenId: screen.id,
          sourceScreenName: screen.name,
          zoneId: zone.id,
          zoneLabel: zone.label || zone.target || 'Unnamed zone',
          target: zone.target,
        });
        return;
      }
      targets.push(zone.target);
    });
    graph.set(screen.id, targets);
  });

  // CONFIGURED reachability, through every screen that exists, and then
  // where the runtime would actually stop — the same two walks the Map
  // stage uses, from lib/phoneHubSummary (A1). No second graph engine.
  const targetsOf = (screen) => graph.get(screen?.id) || [];
  const visited = configuredReach(byId, targetsOf, startId);

  const unreachable = editableScreens
    .filter(screen => !visited.has(screen.id))
    .map(screen => ({ id: screen.id, name: screen.name }));

  // Wired up, but Lala cannot get there: the screen the phone cannot draw,
  // and whatever only it leads to.
  const { walkable, blocked } = walkableReach(byId, targetsOf, startId);

  const cycles = [];
  const cycleKeys = new Set();
  const state = new Map();
  const path = [];
  const dfs = (node) => {
    state.set(node, 1);
    path.push(node);
    (graph.get(node) || []).forEach((next) => {
      if (state.get(next) === 0 || !state.has(next)) {
        dfs(next);
        return;
      }
      if (state.get(next) === 1) {
        const idx = path.indexOf(next);
        const loop = [...path.slice(idx), next];
        const key = loop.join('>');
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          cycles.push(loop);
        }
      }
    });
    path.pop();
    state.set(node, 2);
  };
  editableScreens.forEach((screen) => {
    if (!state.has(screen.id)) dfs(screen.id);
  });

  return {
    deadLinks,
    unreachable,
    blocked,
    cycles,
    scanned: editableScreens.length,
    reached: visited.size,
    walkable: walkable.size,
    ranAt: new Date().toLocaleTimeString(),
  };
}

/**
 * A mission's episode, opened on its Phone tool (Production › Phone). The
 * label names the tool (Evoni, 2026-11-15: "Open its episode" opened the
 * Phone, not the episode's Overview). In the app it is a router link, so
 * the page is not reloaded; rendered with no router around it (this tab is
 * also mounted on its own), it is the plain link it was.
 */
export function EpisodePhoneLink({ episodeId }) {
  const to = `/episodes/${episodeId}?tab=phone`;
  const inRouter = useInRouterContext();
  return inRouter
    ? <Link className="ph-mission-health__link" to={to}>Open its phone in the episode</Link>
    : <a className="ph-mission-health__link" href={to}>Open its phone in the episode</a>;
}

export default function UIOverlaysTab({ showId: propShowId }) {
  const [showId, setShowId] = useState(propShowId || null);
  const [shows, setShows] = useState([]);
  const [overlays, setOverlays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  // The show's missions, for the health check (phone round step 1, D1).
  const [missions, setMissions] = useState([]);
  const [showsLoaded, setShowsLoaded] = useState(false);
  const [activeScreen, setActiveScreen] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [editorTab, setEditorTab] = useState('actions');
  const [generatingId, setGeneratingId] = useState(null);
  const [toast, setToast] = useState(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMode, setCreateMode] = useState('phone'); // 'phone' or 'phone_icon'
  const [phoneSkin, setPhoneSkin] = useState('rosegold');
  const [customFrameUrl, setCustomFrameUrl] = useState(null);
  // Top-level tab bar state — replaces the old `editingLinks` boolean and
  // PhoneHub's internal `gridSection`. Values: 'screens' | 'icons' |
  // 'placements' | 'zones' | 'content' | 'preview'. The row
  // shows them as stages (doctrine rule 18, Task #2010): Build (screens,
  // icons), Connect (zones), Content and Preview. Missions are made per
  // episode, in its Lala's Phone tab (Evoni, 2026-10-07).
  const [activeTab, setActiveTab] = useState('screens');
  const editingLinks = activeTab === 'zones';  // kept as an alias so legacy
                                                // references below keep working
                                                // until 3c refactors them out.
  const editingContent = activeTab === 'content';  // new Content top-level tab,
                                                   // promoted out of the old
                                                   // Zones mode toggle.
  // Connect and Content edit a screen, never an icon: with an icon selected
  // they used to open on it and save tap zones onto the icon's image. They
  // move to the home screen, else the first screen with an image (Evoni,
  // 2026-10-07, Lala's Phone step 1). A screen with no image moves too
  // (phone audit, 2026-10-15): there is nothing to draw zones or areas on,
  // and the stage opened blank.
  const editableHere = Boolean(activeScreen && isScreen(activeScreen) && activeScreen.url);
  useEffect(() => {
    if (!(editingLinks || editingContent) || editableHere) return;
    const target = overlays.find(o => o.is_home && o.generated && o.url && isScreen(o))
      || overlays.find(o => o.generated && o.url && isScreen(o));
    if (target) setActiveScreen(target);
  }, [editingLinks, editingContent, editableHere, overlays]);
  // Connect has one zone editor, ScreenLinkEditor (Task #2021): it draws tap
  // zones, places library icons by tapping, and edits both. The Tap / Icon
  // toggle and IconPlacementMode are gone. Content zones are a different
  // feature (content_zones) and live on the Content stage.
  const [tapZonesDraft, setTapZonesDraft] = useState([]);
  const [tapZonesDirty, setTapZonesDirty] = useState(false);
  const [tapSelectedZoneId, setTapSelectedZoneId] = useState(null);
  // Zones workspace (Task #2014): the Tap Zones row whose icon picker is
  // open; the side panel ICON mode renders its picker into, beside the phone;
  // and ICON mode's unsaved state, for the "Unsaved" marker.
  const [tapIconZoneId, setTapIconZoneId] = useState(null);
  // The TAP editor's ICON-mode abilities (Task #2020): the whole selection,
  // Multi Select, and snapping to the home icon grid (remembered, off by
  // default so drawn zones behave as before).
  const [tapSelectedIds, setTapSelectedIds] = useState([]);
  const [tapMultiSelect, setTapMultiSelect] = useState(false);
  const [tapIconGridSnap, setTapIconGridSnap] = useState(() => {
    try { return localStorage.getItem('screenLinkEditor.iconGridSnap') === '1'; } catch (err) { console.warn('[UIOverlaysTab] localStorage unavailable:', err.message); return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('screenLinkEditor.iconGridSnap', tapIconGridSnap ? '1' : '0'); } catch (err) { console.warn('[UIOverlaysTab] localStorage unavailable:', err.message); }
  }, [tapIconGridSnap]);
  const [iconSidePanel, setIconSidePanel] = useState(null);
  // The Content stage's slot for the content-area list (its card).
  const [contentSidePanel, setContentSidePanel] = useState(null);
  // The Build stage's slot for the screen panel (PhoneHub's aside).
  const [detailHost, setDetailHost] = useState(null);
  // Which zone row has its advanced panel (conditions + actions) open.
  // Kept separate from selection so picking a target doesn't auto-open a
  // big drawer.
  const [tapExpandedZoneId, setTapExpandedZoneId] = useState(null);
  const [pendingIssueFocus, setPendingIssueFocus] = useState(null);
  const [flowAudit, setFlowAudit] = useState(null);
  const [navHistory, setNavHistory] = useState([]);  // stack of screen keys for back navigation
  const [globalFit, setGlobalFit] = useState({});    // device-level fit applied to all screens
  const [showSizeGuide, setShowSizeGuide] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState('');
  const undoStackRef = useRef([]);  // undo history for activeScreen changes
  const frameRemovedRef = useRef(false);  // tracks if user explicitly removed the custom frame
  const activeScreenRef = useRef(null);  // ref mirror of activeScreen for stable closures
  // A link can open the Hub at one screen (#2867): ?screen=<id> beside
  // ?tab=overlays-tab, as the Episode tab's "To build" rows link. Read once,
  // from the location (the Hub also renders outside a router), and used up
  // by the first overlay load.
  const requestedScreenRef = useRef(
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('screen') : null,
  );
  // Hidden screens are kept per show (phone audit, 2026-10-15): the ids are
  // name slugs, so one shared list hid "feed" in every show. The old shared
  // list moves, once, to the first show opened, and is then gone.
  const hiddenKey = showId ? `phone_hub_hidden:${showId}` : null;
  const readHidden = (key) => {
    if (!key) return [];
    // Guard against malformed storage (non-array JSON) — earlier bugs wrote
    // strings or objects; if `.includes()` is called on a non-array it throws
    // and breaks the whole grid render. Fail closed (empty list) so creators
    // just see everything instead of a blank screen.
    try {
      let stored = localStorage.getItem(key);
      const legacy = localStorage.getItem('phone_hub_hidden');
      if (stored === null && legacy !== null) {
        stored = legacy;
        localStorage.setItem(key, legacy);
        localStorage.removeItem('phone_hub_hidden');
      }
      const raw = JSON.parse(stored ?? '[]');
      return Array.isArray(raw) ? raw : [];
    } catch (err) {
      console.error('[UIOverlaysTab] hidden screens unreadable:', err);
      return [];
    }
  };
  const [hiddenScreens, setHiddenScreens] = useState(() => readHidden(hiddenKey));
  useEffect(() => { setHiddenScreens(readHidden(hiddenKey)); }, [hiddenKey]);
  const [showHidden, setShowHidden] = useState(false);
  const fileInputRef = useRef(null);
  const frameInputRef = useRef(null);
  const linkEditorRef = useRef(null);  // exposes save()/isDirty()/undo()/redo() from the inline zone editor
  const contentEditorRef = useRef(null);  // exposes save()/isDirty() from the Content stage's editor
  // Save the zone and content editors' unsaved changes before Done, a screen
  // switch, a stage change or the jump to Content (Task #2016; one editor
  // since Task #2021). A failed save keeps you where you are, with your work
  // (phone audit, 2026-10-07: the switch used to go on and drop it).
  // Resolves true when it is safe to leave.
  const editorsDirty = () => [linkEditorRef.current, contentEditorRef.current].some(e => e?.isDirty?.());
  const leaveEditors = async () => {
    for (const editor of [linkEditorRef.current, contentEditorRef.current]) {
      if (!editor?.isDirty?.()) continue;
      const ok = await editor.save();
      if (ok === false) {
        flash('Not saved, so you are still on this screen. Your changes are kept; try Save again.', 'error');
        return false;
      }
    }
    return true;
  };
  // Runs `fn` once the editors have saved — at once when nothing is unsaved.
  const whenSaved = (fn) => {
    if (!editorsDirty()) return fn();
    return leaveEditors().then(ok => (ok ? fn() : undefined));
  };
  const afterSave = (fn) => (...args) => whenSaved(() => fn(...args));
  // Background removal this session, by overlay id: { state: 'removing' } or
  // { state: 'failed', reason }. Original / Removed come from bg_removed
  // (Task #2024); nothing here is stored.
  const [bgAttempts, setBgAttempts] = useState({});
  const [contentAreaPick, setContentAreaPick] = useState(false);
  // The kind picked in Content's "Add an area", waiting for the next drawn
  // area (Evoni's mockup, 2026-10-08); cleared on another screen or stage.
  const [armedContent, setArmedContent] = useState(null);
  useEffect(() => { setArmedContent(null); }, [activeScreen?.id, activeTab]);  // "+ Add" ▸ Content Area

  // Reloading or closing the page with unsaved zones or content areas asks
  // first (phone audit, 2026-10-07).
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (linkEditorRef.current?.isDirty?.() || contentEditorRef.current?.isDirty?.()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Keep activeScreenRef in sync with activeScreen state
  useEffect(() => { activeScreenRef.current = activeScreen; }, [activeScreen]);

  useEffect(() => {
    if (!pendingIssueFocus || !activeScreen) return;
    const sameScreen = activeScreen.id === pendingIssueFocus.screenId;
    // Content issues are picked up by the Content stage.
    if (!sameScreen || pendingIssueFocus.mode !== 'zones') return;
    if (pendingIssueFocus.mode === 'zones' && pendingIssueFocus.zoneId) {
      linkEditorRef.current?.setSelectedZone?.(pendingIssueFocus.zoneId);
    }
    setPendingIssueFocus(null);
  }, [pendingIssueFocus, activeScreen]);

  const handleHideScreen = (key) => {
    setHiddenScreens(prev => {
      const next = prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key];
      if (hiddenKey) {
        try { localStorage.setItem(hiddenKey, JSON.stringify(next)); } catch (err) {
          console.error('[UIOverlaysTab] could not save hidden screens:', err);
        }
      }
      return next;
    });
  };

  // The skin is saved per show on the server (Task #1964), so the Episode's
  // Preview Phone shows the same device as Producer Mode.
  const handleChangeSkin = (skin) => {
    setPhoneSkin(skin);
    if (!showId) return;
    api.put(`/api/v1/ui-overlays/${showId}/phone-skin`, { phone_skin: skin }).catch(err => {
      console.error('[PhoneHub] Failed to save phone skin:', err.message);
      flash('Failed to save phone skin', 'error');
    });
  };

  const flash = useCallback((msg, type = 'success') => { setToast({ msg, type }); setTimeout(() => setToast(null), 4000); }, []);

  // ── Undo system ──
  // Read from activeScreenRef (kept in sync below) rather than closing over
  // the `activeScreen` state so rapid sequences (switch screen → pushUndo →
  // switch back → pushUndo) capture the latest value without waiting for the
  // callback to be re-created on the next render.
  const pushUndo = useCallback(() => {
    const current = activeScreenRef.current;
    if (current) {
      undoStackRef.current.push(JSON.parse(JSON.stringify(current)));
      if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    }
  }, []);

  // Undo puts back the screen's fit only, the one edit here that is not
  // saved as it is made; zones, content, the name and the type are saved,
  // so restoring an old copy of them showed what the server no longer had
  // (phone audit, 2026-10-07).
  const handleUndo = useCallback(() => {
    if (undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current.pop();
    const fit = prev.image_fit ?? prev.metadata?.image_fit ?? null;
    const withFit = (o) => ({ ...o, image_fit: fit, metadata: { ...(o.metadata || {}), image_fit: fit } });
    setActiveScreen(cur => (cur?.id === prev.id ? withFit(cur) : cur));
    setOverlays(ov => ov.map(o => (o.id === prev.id ? withFit(o) : o)));
    flash('Undone');
  }, [flash]);

  // Close detail panel. Leaves the active screen as-is so the phone keeps
  // showing whatever the creator was previewing — closing the editor and
  // having the phone snap back to Home was disorienting and made it hard to
  // browse screens without committing to editing each one.
  // The panel lives beside the Build grid; another stage closes it.
  useEffect(() => {
    if (panelOpen && !['screens', 'icons', 'placements'].includes(activeTab)) setPanelOpen(false);
  }, [panelOpen, activeTab]);

  // Closing the panel keeps the stage you were on (phone audit, 2026-10-15:
  // closing an icon's panel jumped from Icons to Screens).
  const closePanel = useCallback(() => {
    setPanelOpen(false);
    setActiveTab(t => (t === 'placements' ? 'icons' : t));
    undoStackRef.current = [];
  }, []);

  // Ctrl+Z and Escape listener
  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        // Text fields keep their own undo, and the zone/content editors have
        // theirs (phone audit, 2026-10-07: both undid at once, and the page's
        // brought back old tap zones).
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (linkEditorRef.current || contentEditorRef.current) return;
        e.preventDefault();
        handleUndo();
      }
      if (e.key === 'Escape' && panelOpen) {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        closePanel();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleUndo, panelOpen, closePanel]);

  // Lock body scroll while the editor is a modal. Docked beside the grid
  // (detailHost) it is part of the page, and the lock left the page unable
  // to scroll on narrower screens (phone audit, 2026-10-15).
  useEffect(() => {
    if (!panelOpen || detailHost) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [panelOpen, detailHost]);

  const toggleSection = (key) => setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));

  // Load saved phone frame + global fit settings
  useEffect(() => {
    if (!showId) return;
    frameRemovedRef.current = false;  // reset on show change
    api.get(`/api/v1/ui-overlays/${showId}/frame`).then(r => {
      if (!frameRemovedRef.current && r.data?.frame_url) setCustomFrameUrl(r.data.frame_url);
      if (r.data?.global_fit) setGlobalFit(r.data.global_fit);
      if (r.data?.phone_skin) {
        setPhoneSkin(r.data.phone_skin);
      } else {
        // One-time carry-over (Task #1964): the skin used to live only in this
        // browser. The key is not per show, so it lands on the first show loaded.
        const legacySkin = localStorage.getItem(LEGACY_SKIN_KEY);
        if (legacySkin) {
          setPhoneSkin(legacySkin);
          api.put(`/api/v1/ui-overlays/${showId}/phone-skin`, { phone_skin: legacySkin })
            .then(() => localStorage.removeItem(LEGACY_SKIN_KEY))
            .catch(err => console.error('[PhoneHub] Failed to carry over the saved phone skin:', err.message));
        }
      }
    }).catch(err => {
      console.warn('[PhoneHub] Failed to load frame/fit settings:', err.message);
    });
  }, [showId]);

  // Upload custom phone frame (persists to S3)
  const handleFrameUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !showId) return;
    frameRemovedRef.current = false;
    const prevUrl = customFrameUrl;
    const previewUrl = URL.createObjectURL(file);
    // Revoke old blob URL to prevent memory leak
    if (prevUrl && prevUrl.startsWith('blob:')) URL.revokeObjectURL(prevUrl);
    setCustomFrameUrl(previewUrl);
    flash('Uploading frame...');
    try {
      const fd = new FormData();
      fd.append('frame', file);
      const res = await api.post(`/api/v1/ui-overlays/${showId}/frame`, fd, { timeout: 30000 });
      if (res.data?.frame_url) {
        setCustomFrameUrl(res.data.frame_url);
        flash('Frame uploaded!');
      } else {
        flash('Frame preview set (upload may still be processing)');
      }
    } catch (err) {
      // Keep the preview URL so the user can still see the frame locally
      console.error('[PhoneHub] Frame upload failed:', err.message);
      flash(err.response?.data?.error || 'Frame upload failed — preview only', 'error');
    }
    if (frameInputRef.current) frameInputRef.current.value = '';
  };

  // Load shows
  useEffect(() => {
    if (propShowId) { setShowId(propShowId); return; }
    api.get('/api/v1/shows').then(r => {
      const s = r.data?.data || [];
      setShows(s);
      setShowsLoaded(true);
      // The standalone page opens on the active show (utils/activeShow). With
      // several shows and none active it asks (audit CTX-01), never the first.
      if (s.length > 0 && !showId) {
        const active = activeShowId({ pathname: typeof window !== 'undefined' ? window.location.pathname : '', shows: s });
        if (active) setShowId(active);
      }
    }).catch((err) => {
      console.error('[UIOverlaysTab] shows load failed:', err);
      setShowsLoaded(true);
    });
  }, [propShowId]);

  // Load overlays — auto-select home screen as default
  const loadOverlays = useCallback((showLoader) => {
    if (!showId) return;
    if (showLoader) setLoading(true);
    api.get(`/api/v1/ui-overlays/${showId}`)
      .then(r => {
        const data = r.data?.data || [];
        setOverlays(data);
        setLoadError(null);
        // A screen named in the link opens in its editor, built or not, in
        // Build; an id this phone doesn't have says so and falls back to the
        // home screen below.
        const wanted = requestedScreenRef.current;
        if (wanted) {
          requestedScreenRef.current = null;
          const target = data.find(o => o.id === wanted && isScreen(o));
          if (target) {
            setActiveScreen(target);
            setActiveTab('screens');
            setEditorTab('actions');
            setPanelOpen(true);
            return;
          }
          flash(`No screen "${wanted}" on this phone. Showing the home screen.`, 'error');
        }
        // Auto-select home screen (or first screen) on initial load if nothing is selected
        if (!activeScreenRef.current) {
          const home = data.find(o => o.is_home && o.generated && o.url)
            || data.find(o => o.generated && o.url && isScreen(o));
          if (home) setActiveScreen(home);
        }
      })
      // A failed load says so, with Retry; it is not an empty phone (phone
      // audit, 2026-10-15). A failed refresh keeps the screens shown.
      .catch((err) => {
        console.error('[UIOverlaysTab] phone screens load failed:', err);
        const msg = err.response?.data?.error || err.message || 'Could not load the phone.';
        setLoadError(msg);
        if (!showLoader) flash(`The phone didn't refresh: ${msg}`, 'error');
      })
      .finally(() => setLoading(false));
  }, [showId, flash]);

  // The show's missions (every episode's), so the health check can name a
  // mission that needs a screen the phone doesn't have. A failed read is
  // logged and flags nothing; it is not the phone failing to load.
  const loadMissions = useCallback(() => {
    if (!showId) { setMissions([]); return; }
    api.get(`/api/v1/ui-overlays/${showId}/missions`)
      .then(r => setMissions(Array.isArray(r.data?.missions) ? r.data.missions : []))
      .catch((err) => {
        console.error('[UIOverlaysTab] missions not read, not checked:', err);
        setMissions([]);
      });
  }, [showId]);
  useEffect(() => { loadMissions(); }, [loadMissions]);

  // While Connect has unsaved zones, the screen being edited is checked as
  // drawn, not as last saved (phone audit, 2026-10-07: health named problems
  // already fixed, or missed new ones, until Save).
  const draftScreenId = editingLinks && tapZonesDirty ? activeScreen?.id : null;
  const screenDiagnostics = useMemo(() => {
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
  }, [overlays, draftScreenId, tapZonesDraft]);
  // Missions that need a screen the phone doesn't have (phone round step 1,
  // D1): a reward that opens it, or an objective or start condition that
  // asks for a visit to it. Missions are edited on the episode's Missions tab.
  // Nothing is checked while the screens failed to load: every screen
  // would read as missing.
  const missionIssues = useMemo(
    () => (loadError && overlays.length === 0 ? [] : missionScreenIssues(missions, new Set(overlays.map(o => o.id)))),
    [missions, overlays, loadError]
  );

  // Full edit of a screen: select it and open the detail panel in Build.
  // The card's ⋮ → Edit, a click on a card with no image, and a card's
  // "Continue →" for its image all come here.
  const openScreenEditor = async (s) => {
    if (editorsDirty() && !(await leaveEditors())) return;
    setActiveScreen(s);
    setPanelOpen(true);
    setNavHistory([]);
    setActiveTab('screens');
    setEditingName(false);
    setEditorTab('actions');
  };

  // A screen card's one next action (doctrine rule 18, Task #2042):
  //   image    → Build, the screen's editor
  //   links    → Connect on that screen, at its first zone with no destination
  //   incoming → Connect on the home screen, where a link to it is placed
  const handleContinueCard = async (s, step) => {
    if (!s) return;
    if (editorsDirty() && !(await leaveEditors())) return;
    if (step === 'image') { openScreenEditor(s); return; }
    let target = s;
    let zoneId = null;
    if (step === 'links') {
      const item = screenDiagnostics.get(s.id)?.issueItems
        ?.find(i => i.id.endsWith('-broken-target') || i.id.endsWith('-missing-target'));
      zoneId = item?.zoneId || null;
    } else if (step === 'incoming') {
      const generated = overlays.filter(o => o.generated && o.url && isScreen(o));
      target = generated.find(o => o.is_home) || generated[0] || s;
    }
    setActiveScreen(target);
    setNavHistory([]);
    setActiveTab('zones');
    setPendingIssueFocus({ screenId: target.id, mode: 'zones', zoneId });
  };

  // Another show starts clean (phone audit, 2026-10-15): the last show's
  // screen, Back history, flow test and open panel stayed on the phone.
  const loadedShowRef = useRef(showId);
  useEffect(() => {
    if (loadedShowRef.current === showId) return;
    loadedShowRef.current = showId;
    activeScreenRef.current = null;
    setActiveScreen(null);
    setOverlays([]);
    setNavHistory([]);
    setFlowAudit(null);
    setPanelOpen(false);
    setLoadError(null);
  }, [showId]);
  useEffect(() => { loadOverlays(true); }, [loadOverlays]);

  // "Generate All" was removed from the toolbar (Task #2016): it spent on AI
  // for every screen at once. Screens are generated one at a time below; the
  // backend's generate-all route stays.

  // Shared: auto-run background removal on freshly-uploaded icon assets.
  // Icons are almost always meant to be transparent PNGs sitting on top of a
  // phone screen — leaving the original background in makes them look like
  // clunky rectangles. Screens skip this (full-bleed images keep their
  // backgrounds). Non-blocking: if bg removal fails, the upload still stands
  // and creators can retry via the Remove BG button on the detail card.
  const autoRemoveBgIfIcon = async (freshOverlays, typeKey) => {
    if (!showId || !typeKey) return false;
    const item = freshOverlays.find(o => o.id === typeKey);
    if (!item) return false;
    if (!isIcon(item) || !item.asset_id || item.bg_removed) return false;
    try {
      await api.post(`/api/v1/ui-overlays/${showId}/remove-bg/${item.asset_id}`);
      return true;
    } catch (err) {
      console.warn('[autoRemoveBgIfIcon] failed', err);
      return false;
    }
  };

  // No automatic placement (doctrine rule 17, Task #2005): icons are placed
  // only through the deliberate placement paths (the phone's icon placement
  // mode, the Zones tab, the icon's Placements tab). Creating an icon,
  // Generate, Change image and setting an icon's target never create a zone.

  // Generate one
  const handleGenerateOne = async (overlayId, prompt) => {
    if (!showId) return;
    setGeneratingId(overlayId);
    try {
      const body = prompt ? { prompt } : {};
      await api.post(`/api/v1/ui-overlays/${showId}/generate/${overlayId}`, body);
      flash('Generated!');
      // Refresh this screen
      const res = await api.get(`/api/v1/ui-overlays/${showId}`);
      const all = res.data?.data || [];
      setOverlays(all);
      const updated = all.find(o => o.id === overlayId);
      if (updated) setActiveScreen(updated);
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
    setGeneratingId(null);
  };

  // Upload image for a screen
  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeScreen?.id) return;
    // Confirm overwrite if screen already has an image
    if (activeScreen.url && activeScreen.generated) {
      if (!confirm(`"${activeScreen.name}" already has an image. Replace it? Its tap zones, content areas and fit stay.`)) {
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
    }
    try {
      const fd = new FormData();
      fd.append('image', file);
      await api.post(`/api/v1/ui-overlays/${showId}/upload/${activeScreen.id}`, fd);
      flash('Uploaded!');
      let all = (await api.get(`/api/v1/ui-overlays/${showId}`)).data?.data || [];
      setOverlays(all);
      const updated = all.find(o => o.id === activeScreen.id);
      if (updated) setActiveScreen(updated);
      // Auto-bg-removal disabled — user reported it was replacing their
      // uploaded icon with a bg-stripped version, which read as "a new
      // image got auto-generated." The Remove BG button on the detail
      // card is still available for the cases where they DO want it.
      // No auto-placement either (doctrine rule 17): the icon's existing
      // placements draw the new image by its key; nothing is placed.
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Remove background
  // The message says what happened only once the refetch shows it: an icon
  // reads Removed when bg_removed is true, and Failed, with the reason,
  // otherwise (Task #2024, I3).
  const handleRemoveBg = async () => {
    const target = activeScreen;
    if (!target?.asset_id || bgAttempts[target.id]?.state === 'removing') return;
    const setAttempt = (attempt) => setBgAttempts(prev => {
      const next = { ...prev };
      if (attempt) next[target.id] = attempt; else delete next[target.id];
      return next;
    });
    setAttempt({ state: 'removing' });
    try {
      await api.post(`/api/v1/ui-overlays/${showId}/remove-bg/${target.asset_id}`);
      const res = await api.get(`/api/v1/ui-overlays/${showId}`);
      const all = res.data?.data || [];
      setOverlays(all);
      const updated = all.find(o => o.id === target.id);
      if (updated) setActiveScreen(prev => (prev?.id === target.id ? updated : prev));
      if (updated?.bg_removed) {
        setAttempt(null);
        flash('Background removed');
      } else {
        const reason = "The server didn't report the background as removed";
        setAttempt({ state: 'failed', reason });
        flash(reason, 'error');
      }
    } catch (err) {
      console.warn('[handleRemoveBg] failed', err);
      const reason = bgFailureReason(err);
      setAttempt({ state: 'failed', reason });
      flash(reason, 'error');
    }
  };

  // Delete screen + clean up any links pointing to it from other screens
  const handleDeleteScreen = async (screen) => {
    if (!screen) return;
    if (!confirm(`Delete "${screen.name}"? Any links pointing to this screen will be removed.`)) return;
    try {
      const deletedKey = screen.id;
      let removed = null;
      if (screen.custom && screen.custom_id) {
        // Custom screen: delete the type definition (removes it from the list entirely)
        removed = (await api.delete(`/api/v1/ui-overlays/${showId}/types/${screen.custom_id}`))?.data?.data || null;
      }
      if (screen.asset_id) {
        // Delete the asset (image)
        await api.delete(`/api/v1/ui-overlays/${showId}/asset/${screen.asset_id}`);
      }
      // For built-in screen types, hide them so they don't reappear as placeholders
      if (!screen.custom) {
        handleHideScreen(deletedKey);
      }
      // A screen you made: the server removes the zones that led to it, with
      // the type (phone audit, 2026-10-07). A built-in one only hides, so
      // its links are cleaned here, each save awaited and reported.
      const failed = [];
      if (!(screen.custom && screen.custom_id)) {
        for (const overlay of overlays) {
          const links = getScreenLinks(overlay);
          const kept = stripScreenFromLinks(links, deletedKey);
          if (!overlay.asset_id || (kept.length === links.length && kept.every((l, i) => l === links[i]))) continue;
          try {
            await api.put(`/api/v1/ui-overlays/${showId}/screen-links/${overlay.asset_id}`, { screen_links: kept });
          } catch (cleanErr) {
            console.error(`[handleDeleteScreen] link cleanup failed on ${overlay.name}`, cleanErr);
            failed.push(overlay.name);
          }
        }
      }
      // Zones that led to it are gone from the other screens too.
      // Go to actions that opened it go as well (phone round step 1, D1).
      const dropLinks = (o) => {
        const links = getScreenLinks(o);
        const kept = stripScreenFromLinks(links, deletedKey);
        if (kept.length === links.length && kept.every((l, i) => l === links[i])) return o;
        return { ...o, screen_links: kept, metadata: { ...(o.metadata || {}), screen_links: kept } };
      };
      setOverlays(prev => prev.map(dropLinks));
      // Optimistic removal from local state
      setOverlays(prev => prev.filter(o => o.id !== deletedKey));
      // The phone moves off the deleted screen, to the home screen (phone
      // audit, 2026-10-15: its image and Back stayed on the phone).
      if (activeScreen?.id === deletedKey) {
        closePanel();
        const rest = overlays.filter(o => o.id !== deletedKey);
        setActiveScreen(rest.find(o => o.is_home && o.generated && o.url && isScreen(o))
          || rest.find(o => o.generated && o.url && isScreen(o)) || null);
        setNavHistory([]);
      }
      // Mission rewards that opened it were removed; missions that ask for
      // a visit to it are kept, and the health check names them.
      loadMissions();
      const flagged = removed?.missionsFlagged?.length || 0;
      if (failed.length) flash(`Deleted, but links to it remain on: ${failed.join(', ')}`, 'error');
      else if (flagged) flash(`Deleted. ${flagged} mission${flagged === 1 ? ' asks' : 's ask'} for a visit to it: change ${flagged === 1 ? 'it' : 'them'} on the episode's Missions tab.`, 'error');
      else flash('Deleted');
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };
  const handleDelete = () => handleDeleteScreen(activeScreen);

  // Download — fetch as blob for cross-origin S3 URLs
  const handleDownload = async () => {
    if (!activeScreen?.url) return;
    const filename = `${activeScreen.id || 'screen'}.png`;
    try {
      const resp = await fetch(activeScreen.url);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    } catch {
      // Fallback: open in new tab if fetch fails (e.g., CORS)
      window.open(activeScreen.url, '_blank');
    }
  };

  // Create custom screen or icon
  // The Create modal is strictly for *new* entries. If the slug collides with
  // an existing type (409), bail with a clear error and point the creator at
  // the right remedy (rename, pick from grid, or use the Type toggle). The
  // previous "silently upload to the existing entry" recovery was confusing
  // because the modal's button says "Create" — replacing an existing screen
  // is supposed to happen from that screen's detail panel, not this modal.
  const handleCreateScreen = async (form, file) => {
    // If the user attaches a file while creating, we still want the image to land
    // on the matching type even when the create POST returns 409 (name already
    // exists). Resolve the target type_key from either the create response or
    // the existing list, then upload — but only if the existing type's category
    // matches what the creator just asked for, otherwise we'd silently upload
    // a new Icon's image to an existing Screen (or vice versa).
    const categoryMatches = (existing, target) => {
      return isIcon(existing) === isIcon({ category: target });
    };
    try {
      let newType = null;
      try {
        const res = await api.post(`/api/v1/ui-overlays/${showId}/types`, { ...form, category: createMode });
        newType = res.data?.data;
      } catch (err) {
        if (err.response?.status === 409) {
          // Find the colliding overlay locally to give the creator a precise
          // description of what to do. Fall back to a generic message if we
          // can't locate it (stale local state).
          const targetKey = deriveTypeKey(form.name);
          const existing = overlays.find(o => o.id === targetKey || deriveTypeKey(o.name) === targetKey);
          const existingKind = existing
            ? (isIcon(existing) ? 'icon' : 'screen')
            : 'item';
          flash(`Name "${form.name}" is already in use by an existing ${existingKind}. Pick a different name, or edit that ${existingKind} from the grid if you meant to replace its image.`, 'error');
          return;
        }
        throw err;
      }
      if (!newType) {
        flash('Create returned no data — reload and try again', 'error');
        return;
      }
      // Optimistic add so the card appears immediately; loadOverlays below
      // reconciles with server truth.
      setOverlays(prev => [...prev, {
        id: newType.type_key, name: newType.name, category: newType.category,
        beat: newType.beat, description: newType.description, prompt: newType.prompt,
        opens_screen: newType.opens_screen, is_home: !!newType.is_home,
        custom: true, custom_id: newType.id, generated: false, url: null,
      }]);
      // The message says what happened: a failed image upload is not
      // reported as uploaded, and a failed refresh keeps the list (phone
      // audit, 2026-10-07: the success message replaced the failure, and a
      // failed refresh emptied the grid).
      let uploaded = false;
      if (file && newType.type_key) {
        try {
          const fd = new FormData();
          fd.append('image', file);
          // Use newType.type_key — the earlier `targetKey` was scoped inside
          // the 409-conflict branch above and is undefined here on the happy
          // path. Caused "ReferenceError: targetKey is not defined" on every
          // screen/icon create with an attached image.
          await api.post(`/api/v1/ui-overlays/${showId}/upload/${newType.type_key}`, fd);
          uploaded = true;
        } catch (upErr) {
          console.warn('[createScreen] image upload failed', upErr);
        }
        // Refetch to surface the newly-uploaded asset URL on the icon. A new
        // icon lands in the icon library only; it is placed deliberately,
        // never automatically (doctrine rule 17). Auto-bg-removal is off
        // here too — mirror of handleUpload.
        try {
          const fresh = await api.get(`/api/v1/ui-overlays/${showId}`);
          if (Array.isArray(fresh.data?.data)) setOverlays(fresh.data.data);
        } catch (refreshErr) {
          console.error('[createScreen] refresh failed:', refreshErr);
        }
      }
      setShowCreateModal(false);
      const kind = createMode === 'phone_icon' ? 'Icon' : 'Screen';
      if (file && !uploaded) flash(`${kind} created, but the image upload failed — upload it from the card`, 'error');
      else flash(file ? `${kind} created + image uploaded` : `${kind} type created`);
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  // Auto-create a screen type from a placeholder, then run an action (upload or generate)
  const handleAutoCreateAndAction = async (action) => {
    if (!activeScreen?.placeholder || !showId) return;
    const findScreen = (all, res) => all.find(o => o.name === activeScreen.name || o.id === (res?.data?.data?.type_key))
      || all.find(o => (o.name || '').toLowerCase() === activeScreen.name.toLowerCase());
    try {
      const res = await api.post(`/api/v1/ui-overlays/${showId}/types`, {
        name: activeScreen.name,
        beat: activeScreen.beat || activeScreen.key || '',
        description: activeScreen.description || activeScreen.desc || '',
        prompt: `A luxury phone screen overlay for "${activeScreen.name}". Dreamy glassmorphism aesthetic with soft pink and lavender gradients. Frosted glass UI elements with sparkle particle effects. Rose gold accents. Elegant typography. Premium mobile UI design. Isolated on plain background.`,
        category: 'phone',
      });
      const listRes = await api.get(`/api/v1/ui-overlays/${showId}`);
      const all = listRes.data?.data || [];
      setOverlays(all);
      const created = findScreen(all, res);
      if (created) setActiveScreen(created);
      action(created);
    } catch (err) {
      if (err.response?.status === 409) {
        const listRes = await api.get(`/api/v1/ui-overlays/${showId}`);
        const all = listRes.data?.data || [];
        setOverlays(all);
        const existing = findScreen(all, null);
        if (existing) setActiveScreen(existing);
        action(existing);
      } else {
        flash(err.response?.data?.error || err.message, 'error');
      }
    }
  };

  const handleAutoCreateAndUpload = () => handleAutoCreateAndAction((screen) => {
    setTimeout(() => fileInputRef.current?.click(), 100);
  });

  const handleAutoCreateAndGenerate = () => handleAutoCreateAndAction((screen) => {
    if (screen) handleGenerateOne(screen.id);
  });

  // ── Screen link navigation ──

  // fromKey: the screen the phone was showing, when the caller knows it —
  // PhoneHub passes it so that navigating while an icon is selected records
  // that screen, not the icon, for Back (Task #2008).
  const handleNavigate = async (targetKey, fromKey) => {
    if (editorsDirty() && !(await leaveEditors())) return;
    // The screen the zone names: its key, else (older zones) its exact name.
    // A partial name match sent "Feed" to "Feed Settings" or a title card
    // (phone audit, 2026-10-07); icons are never a destination.
    const key = String(targetKey || '').toLowerCase();
    const screensOnly = overlays.filter(isScreen);
    const target = screensOnly.find(o => (o.id || '').toLowerCase() === key)
      || screensOnly.find(o => (o.overlay_type || '').toLowerCase() === key)
      || screensOnly.find(o => (o.name || '').toLowerCase() === key);
    if (target) {
      // Push current screen to history for back navigation
      const from = fromKey || (activeScreen && (activeScreen.id || activeScreen.key));
      if (from) {
        setNavHistory(prev => [...prev, from]);
      }
      setActiveScreen(target);
    }
  };

  // The phone's Back (Task #3162): the previous screen, else the screen whose
  // icon opens this one (Closet for a section page, Task #3165), else the home
  // screen, as in the Preview and playback.
  const handleBack = async () => {
    const home = homeScreenOf(overlays);
    if (navHistory.length === 0 && (!home || activeScreen?.id === home.id)) return;
    if (editorsDirty() && !(await leaveEditors())) return;
    if (navHistory.length === 0) {
      setActiveScreen(backTargetOf(activeScreen, overlays.filter(isScreen), overlays.filter(isIcon), home) || home);
      return;
    }
    const prevKey = navHistory[navHistory.length - 1];
    setNavHistory(prev => prev.slice(0, -1));
    const prevScreen = overlays.find(o => o.id === prevKey);
    if (prevScreen) setActiveScreen(prevScreen);
  };

  // ── Screen link editing ──

  // `screen` is the screen the editor loaded the zones for: a save that ends
  // after a switch updates that screen, never the one now shown (phone
  // audit, 2026-10-07). Resolves false when the save failed.
  const handleSaveLinks = async (savedLinks, screen = activeScreen) => {
    if (!screen?.asset_id || !showId) return false;
    // A legacy zone whose address is an icon's current image gains that
    // icon's key as it is saved, so the reference survives the next image
    // change (doctrine rule 17, Task #2005). Other zones are saved as given.
    const iconList = overlays.filter(isIcon);
    const links = (savedLinks || []).map(z => withResolvedIconKey(z, iconList));
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/screen-links/${screen.asset_id}`, { screen_links: links });
      // Update local state
      setOverlays(prev => prev.map(o => o.id === screen.id ? { ...o, screen_links: links, metadata: { ...(o.metadata || {}), screen_links: links } } : o));
      setActiveScreen(prev => (prev?.id === screen.id ? { ...prev, screen_links: links, metadata: { ...(prev.metadata || {}), screen_links: links } } : prev));
      flash('Links saved!');
      return true;
    } catch (err) {
      console.error('[UIOverlaysTab] saving zones failed:', err);
      flash(err.response?.data?.error || err.message, 'error');
      return false;
    }
  };

  // Screen health's "Move inside" (Task #2014): clamps the named zones into
  // the screen and saves at once. It starts from the editor's draft, so other
  // unsaved edits are saved with it, as Done would.
  const handleMoveInside = async (issue) => {
    const ids = new Set(issue?.fix?.zoneIds || []);
    if (!ids.size || !activeScreen) return;
    const source = linkEditorRef.current?.getZones?.() || getScreenLinks(activeScreen);
    await handleSaveLinks(source.map(z => (ids.has(z.id) ? moveZoneInside(z) : z)));
  };

  // The Icons stage (Evoni's mockup, 2026-10-08): put an icon on a screen —
  // where it was dropped on the phone (snapped to the home grid), or the
  // first free spot of that grid for "Place it". `screen` is the screen the
  // phone shows, else the home screen. A taken spot is said, not stacked.
  const handlePlaceIcon = async (icon, at, screen) => {
    const target = screen || homeScreenOf(overlays);
    const name = String(icon?.name || '').replace(/\s*icon$/i, '').trim() || 'Icon';
    if (!icon || !showId) return;
    if (!target?.asset_id) { flash('Give the home screen an image first, then place icons on it.', 'error'); return; }
    const current = overlays.find(o => o.id === target.id) || target;
    const links = getScreenLinks(current);
    const size = { w: HOME_GRID.width, h: HOME_GRID.height };
    const overlaps = (a) => links.some(b => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
    let spot = null;
    if (at) {
      const snapped = snapZoneToGrid({ x: at.x - size.w / 2, y: at.y - size.h / 2, ...size });
      if (overlaps(snapped)) { flash('That spot is taken. Drop it on an empty spot.', 'error'); return; }
      spot = snapped;
    } else {
      for (let i = 0; i < HOME_GRID.columns * 6 && !spot; i += 1) {
        const slot = { ...getGridSlot(i), ...size };
        if (!overlaps(slot)) spot = slot;
      }
      if (!spot) { flash(`No empty spot on ${target.name}. Make room in Connect.`, 'error'); return; }
    }
    const base = { id: `link-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, x: spot.x, y: spot.y, w: size.w, h: size.h, target: '' };
    const zone = { ...base, ...pickZoneLibraryIcon(base, icon, overlays.filter(isIcon)) };
    const next = [...links, zone];
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/screen-links/${target.asset_id}`, { screen_links: next });
      const withLinks = (o) => ({ ...o, screen_links: next, metadata: { ...(o.metadata || {}), screen_links: next } });
      setOverlays(prev => prev.map(o => (o.id === target.id ? withLinks(o) : o)));
      setActiveScreen(prev => (prev?.id === target.id ? withLinks(prev) : prev));
      flash(`Placed ${name} on ${target.name}`);
    } catch (err) {
      console.error('[UIOverlaysTab] placing an icon failed:', err);
      flash(err.response?.data?.error || err.message, 'error');
    }
  };

  // Bulk-place (Phase 3.3) — copies the given zone (icon, label, position) onto
  // each target screen as an independent new zone. Each copy gets a fresh id so
  // they can be repositioned / edited per screen without affecting the original.
  const handleBulkPlaceZone = async (sourceZone, targetScreenIds) => {
    if (!showId || !sourceZone || !Array.isArray(targetScreenIds) || targetScreenIds.length === 0) return;
    let ok = 0, failed = 0;
    // Update local state incrementally so each target flips immediately; each
    // screen's zones get persisted via the same endpoint handleSaveLinks uses.
    for (const targetId of targetScreenIds) {
      const target = overlays.find(o => o.id === targetId);
      if (!target?.asset_id) { failed++; continue; }
      const existing = target.screen_links || target.metadata?.screen_links || [];
      const copy = {
        ...sourceZone,
        id: `link-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      };
      const nextLinks = [...existing, copy];
      try {
        await api.put(`/api/v1/ui-overlays/${showId}/screen-links/${target.asset_id}`, { screen_links: nextLinks });
        setOverlays(prev => prev.map(o => o.id === targetId ? { ...o, screen_links: nextLinks, metadata: { ...(o.metadata || {}), screen_links: nextLinks } } : o));
        ok++;
      } catch (err) {
        console.error('[bulk-place] failed for screen', targetId, err);
        failed++;
      }
    }
    if (ok && !failed) flash(`Placed on ${ok} screen${ok === 1 ? '' : 's'}`);
    else if (ok && failed) flash(`Placed on ${ok}, ${failed} failed`, 'error');
    else flash('Bulk place failed', 'error');
  };

  // Request AI-proposed zones for the current screen. Returns the proposal so
  // ScreenLinkEditor can open its review modal; we deliberately do NOT write here.
  const handleRequestAiZones = async (hint) => {
    if (!activeScreen?.asset_id || !showId) return null;
    try {
      const res = await api.post(`/api/v1/ui-overlays/${showId}/ai/add-zones`, {
        asset_id: activeScreen.asset_id,
        prompt_hint: hint || undefined,
      });
      return res.data;
    } catch (err) {
      flash(err.response?.data?.error || err.message, 'error');
      throw err;
    }
  };

  const [aiZonesBusy, setAiZonesBusy] = useState(false);
  const requestAiZones = async () => {
    if (aiZonesBusy) return;
    setAiZonesBusy(true);
    try {
      const count = await linkEditorRef.current?.requestAiZones?.();
      if (count === 0) flash('AI found no zones to add on this screen', 'error');
    } catch (err) {
      // handleRequestAiZones has already said why.
      console.error('[UIOverlaysTab] AI zones failed:', err?.message);
    } finally {
      setAiZonesBusy(false);
    }
  };

  // Preview stage (Task #2010): the embedded, non-saving Preview phone, on its
  // own and large (Evoni, 2026-10-15) — no playthrough, nothing saved, as in
  // the Episode tab. It starts on the selected screen when that screen has an
  // image, otherwise on Home; "Start on" picks another.
  const previewing = activeTab === 'preview';
  // Bumped on every screen-card pick in Preview, so picking the screen
  // already selected still restarts the phone there.
  const [previewRun, setPreviewRun] = useState(0);
  // PREVIEWABLE — what the phone can draw and Start-on may offer. It does
  // NOT ask whether anything links here: a screen nothing leads to can still
  // be opened deliberately and inspected (Evoni, 2026-11-28).
  // Memoised because its identity is now a prop: PhonePreviewMode's
  // screen effect lists `screens` in its dependencies (its line 174), so a
  // fresh array each render would reset the phone on every render (A1b).
  const previewScreens = useMemo(() => overlays
    .filter(o => isDisplayable(o) && !hiddenScreens.includes(o.id))
    .sort((a, b) => Number(!!b.is_home) - Number(!!a.is_home)), [overlays, hiddenScreens]);
  // Where the Preview starts: the screen being worked on when Start-on
  // offers it, else the first it offers. One rule, read from the SAME
  // eligible list (A1, Evoni's review of #3957). The old fallback searched
  // for `generated` on its own, so it could pick a screen with no URL, pick
  // a hidden one the list does not offer, and never picked the Map, which
  // needs no upload at all.
  const previewStart = previewScreens.find(o => o.id === activeScreen?.id) || previewScreens[0] || null;

  // Zone-level AI — called from ContentZoneEditor via prop. Returns the proposal;
  // the editor renders an inline Apply/Discard surface and applies on approve.
  const handleFillContentZone = async (zoneId, hint) => {
    if (!activeScreen?.asset_id || !showId) return null;
    try {
      const res = await api.post(`/api/v1/ui-overlays/${showId}/ai/fill-content-zone`, {
        asset_id: activeScreen.asset_id,
        zone_id: zoneId,
        prompt_hint: hint || undefined,
      });
      return res.data;
    } catch (err) {
      flash(err.response?.data?.error || err.message, 'error');
      return null;
    }
  };

  const handleUploadIcon = async (linkId, file) => {
    // The screen the upload was started on: if you move on while it uploads,
    // the result still lands there, not on the screen now shown.
    const screen = activeScreen;
    if (!screen?.asset_id || !showId) return;
    try {
      const fd = new FormData();
      fd.append('icon', file);
      fd.append('link_id', linkId);
      const res = await api.post(`/api/v1/ui-overlays/${showId}/screen-links/${screen.asset_id}/icon`, fd);
      const iconUrl = res.data?.icon_url;
      if (iconUrl) {
        const currentLinks = getScreenLinks(overlays.find(o => o.id === screen.id) || screen);
        // The upload becomes the zone's image ("Custom image"), replacing a
        // library icon if it had one; otherwise the key would keep drawing
        // the library icon and the upload would never show (Task #2014).
        const updated = currentLinks.map(l => {
          if (l.id !== linkId) return l;
          const { icon_overlay_id: _replacedKey, ...rest } = l;
          return { ...rest, icon_urls: [iconUrl], icon_url: iconUrl };
        });
        setOverlays(prev => prev.map(o => o.id === screen.id ? { ...o, screen_links: updated, metadata: { ...(o.metadata || {}), screen_links: updated } } : o));
        setActiveScreen(prev => (prev?.id === screen.id ? { ...prev, screen_links: updated, metadata: { ...(prev.metadata || {}), screen_links: updated } } : prev));
        flash('Icon uploaded!');
      }
    } catch (err) {
      console.error('[UIOverlaysTab] icon upload failed:', err);
      flash(err.response?.data?.error || err.message, 'error');
    }
  };

  // ── Content zones (live data rendering on templates) ──

  // As handleSaveLinks: saved to the screen the areas were loaded for;
  // resolves false when the save failed.
  const handleSaveContentZones = async (zones, screen = activeScreen) => {
    if (!screen?.asset_id || !showId) return false;
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/content-zones/${screen.asset_id}`, { content_zones: zones });
      setOverlays(prev => prev.map(o => o.id === screen.id ? { ...o, content_zones: zones, metadata: { ...(o.metadata || {}), content_zones: zones } } : o));
      setActiveScreen(prev => (prev?.id === screen.id ? { ...prev, content_zones: zones, metadata: { ...(prev.metadata || {}), content_zones: zones } } : prev));
      flash('Content zones saved!');
      return true;
    } catch (err) {
      console.error('[UIOverlaysTab] saving content areas failed:', err);
      flash(err.response?.data?.error || err.message, 'error');
      return false;
    }
  };

  // ── Image fit controls ──

  // Per-screen fit
  const handleUpdateFit = (fitChanges) => {
    if (!activeScreen) return;
    pushUndo();
    const currentFit = activeScreen.image_fit || activeScreen.metadata?.image_fit || {};
    const newFit = { ...currentFit, ...fitChanges };
    setActiveScreen(prev => prev ? { ...prev, image_fit: newFit, metadata: { ...(prev.metadata || {}), image_fit: newFit } } : prev);
    setOverlays(prev => prev.map(o => o.id === activeScreen.id ? { ...o, image_fit: newFit, metadata: { ...(o.metadata || {}), image_fit: newFit } } : o));
  };

  const handleSaveFit = async () => {
    if (!activeScreen?.asset_id || !showId) return;
    const fit = activeScreen.image_fit || activeScreen.metadata?.image_fit || {};
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/image-fit/${activeScreen.asset_id}`, { image_fit: fit });
      flash('Fit saved for this screen!');
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  const handleClearScreenFit = async () => {
    if (!activeScreen?.asset_id || !showId) return;
    setActiveScreen(prev => prev ? { ...prev, image_fit: null, metadata: { ...(prev.metadata || {}), image_fit: null } } : prev);
    setOverlays(prev => prev.map(o => o.id === activeScreen.id ? { ...o, image_fit: null, metadata: { ...(o.metadata || {}), image_fit: null } } : o));
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/image-fit/${activeScreen.asset_id}`, { image_fit: null });
      flash('Using global fit');
    } catch (err) {
      console.warn('[clearScreenFit] failed to persist null fit — optimistic state kept', err);
      flash('Fit cleared locally but save failed — refresh to verify', 'error');
    }
  };

  // Global fit (applies to all screens that don't have a per-screen override)
  const handleUpdateGlobalFit = (fitChanges) => {
    setGlobalFit(prev => ({ ...prev, ...fitChanges }));
  };

  const handleSaveGlobalFit = async () => {
    if (!showId) return;
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/global-fit`, { global_fit: globalFit });
      flash('Global fit saved for all screens!');
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  // Rename screen
  const handleRename = async (newName) => {
    if (!newName?.trim() || !activeScreen || !showId) return;
    const trimmed = newName.trim();
    try {
      if (activeScreen.custom && activeScreen.custom_id) {
        await api.put(`/api/v1/ui-overlays/${showId}/types/${activeScreen.custom_id}`, { name: trimmed });
      }
      if (activeScreen.asset_id) {
        // Update asset name and preserve category
        await api.put(`/api/v1/ui-overlays/${showId}/category/${activeScreen.asset_id}`, { name: `UI Overlay: ${trimmed}`, category: activeScreen.category || 'phone' });
      }
      setActiveScreen(prev => prev ? { ...prev, name: trimmed } : prev);
      setOverlays(prev => prev.map(o => o.id === activeScreen.id ? { ...o, name: trimmed } : o));
      flash(`Renamed to "${trimmed}"`);
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
    setEditingName(false);
  };

  // Change screen's type (screen vs icon)
  const handleChangeScreenType = async (category) => {
    if (!activeScreen || !showId) return;
    try {
      if (activeScreen.custom && activeScreen.custom_id) {
        await api.put(`/api/v1/ui-overlays/${showId}/types/${activeScreen.custom_id}`, { category });
      }
      if (activeScreen.asset_id) {
        await api.put(`/api/v1/ui-overlays/${showId}/category/${activeScreen.asset_id}`, { category });
      }
      // Flipping to 'production' moves the item out of the Phone Hub entirely
      // (it'll show up in the UI Overlays / ProductionOverlaysTab instead), so
      // close the detail panel and drop it from local state rather than leaving
      // a dangling selection.
      if (category === 'production') {
        setOverlays(prev => prev.filter(o => o.id !== activeScreen.id));
        closePanel();
        flash('Moved to Overlays');
        return;
      }
      setActiveScreen(prev => prev ? { ...prev, category } : prev);
      setOverlays(prev => prev.map(o => o.id === activeScreen.id ? { ...o, category } : o));
      flash(category === 'phone_icon' ? 'Set as Icon' : 'Set as Screen');
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  // Toggle home screen
  const handleSetHome = async () => {
    if (!activeScreen?.custom_id || !showId) return;
    const newValue = !activeScreen.is_home;
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/types/${activeScreen.custom_id}`, { is_home: newValue });
      // Optimistic: unset all others, set this one
      setOverlays(prev => prev.map(o => ({ ...o, is_home: o.id === activeScreen.id ? newValue : false })));
      setActiveScreen(prev => prev ? { ...prev, is_home: newValue } : prev);
      flash(newValue ? `"${activeScreen.name}" set as Home Screen` : 'Home screen unset');
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  // Update the icon's navigation target (opens_screen). Empty string clears.
  // The backend validates the key exists; a flash surfaces the server-side
  // 400 if the picked target is no longer valid.
  const handleChangeOpensScreen = async (targetKey) => {
    if (!activeScreen?.custom_id || !showId) return;
    try {
      await api.put(`/api/v1/ui-overlays/${showId}/types/${activeScreen.custom_id}`, { opens_screen: targetKey || null });
      setOverlays(prev => prev.map(o => o.id === activeScreen.id ? { ...o, opens_screen: targetKey || null } : o));
      setActiveScreen(prev => prev ? { ...prev, opens_screen: targetKey || null } : prev);
      // Setting a target places nothing (doctrine rule 17); the icon is
      // placed deliberately from its Placements tab or the phone.
      flash(targetKey ? 'Opens screen updated' : 'Opens screen cleared');
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  // Duplicate screen settings to another screen
  const handleDuplicateSettings = async (targetScreenId) => {
    if (!activeScreen || !showId) return;
    const target = overlays.find(o => o.id === targetScreenId);
    if (!target?.asset_id) { flash('Target screen has no asset', 'error'); return; }
    const fit = activeScreen.image_fit || activeScreen.metadata?.image_fit;
    // Copies get their own ids, so editing one screen's zone never touches
    // the other's; a screen that has zones asks before they are replaced
    // (phone audit, 2026-10-07).
    const links = (activeScreen.screen_links || activeScreen.metadata?.screen_links || [])
      .map(z => ({ ...z, id: `link-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }));
    const existing = getScreenLinks(target).length;
    if (links.length && existing && !window.confirm(`Replace the ${existing} tap zone${existing === 1 ? '' : 's'} on "${target.name}" with ${links.length} from "${activeScreen.name}"?`)) return;
    try {
      if (fit) await api.put(`/api/v1/ui-overlays/${showId}/image-fit/${target.asset_id}`, { image_fit: fit });
      if (links?.length) await api.put(`/api/v1/ui-overlays/${showId}/screen-links/${target.asset_id}`, { screen_links: links });
      // Optimistic update
      setOverlays(prev => prev.map(o => o.id === targetScreenId ? {
        ...o,
        ...(fit ? { image_fit: fit, metadata: { ...(o.metadata || {}), image_fit: fit } } : {}),
        ...(links?.length ? { screen_links: links, metadata: { ...(o.metadata || {}), screen_links: links } } : {}),
      } : o));
      flash(`Settings copied to ${target.name}!`);
    } catch (err) { flash(err.response?.data?.error || err.message, 'error'); }
  };

  const activeIsHome = !!activeScreen && activeScreen.id === homeScreenOf(overlays)?.id;
  const headerTiles = phoneHubTiles(overlays.filter(o => !hiddenScreens.includes(o.id)), screenDiagnostics);
  // The screen panel's status: the cards' Ready rule and their lines in one
  // ("5 icons · 5/5 linked"), for a screen; icons have none.
  const panelStatus = (() => {
    if (!activeScreen || !isScreen(activeScreen) || activeScreen.placeholder) return null;
    const home = homeScreenOf(overlays);
    const st = screenCardStatus({
      hasImage: !!(activeScreen.generated && activeScreen.url),
      displayable: isDisplayable(activeScreen),
      diagnostics: screenDiagnostics.get(activeScreen.id),
      isHome: activeScreen.id === home?.id,
      incoming: incomingById(overlays.filter(o => isScreen(o))).get(activeScreen.id) || 0,
    });
    const line = st.lines.filter(l => l.key !== 'image' || l.warn).map(l => l.text.replace(/^✓ /, '')).join(' · ');
    return { ready: st.ready, line };
  })();

  // Step-header derived counts. "Screens" excludes phone icons — icons are
  // app tiles that live on a screen, not standalone workspaces.
  const screenOverlays = overlays.filter(o => isScreen(o));
  const screensGenerated = screenOverlays.filter(o => o.generated && o.url).length;
  const screensTotal = screenOverlays.length;
  const screensWithZones = screenOverlays.filter(o => {
    const links = o.screen_links || o.metadata?.screen_links || [];
    return Array.isArray(links) && links.length > 0;
  }).length;

  // Counts for the section tab bar. We render the tab bar here (above the
  // phone-hub-layout) so it stays visible across tab switches — including
  // when PhoneHub unmounts for the Zones workspace. These mirror the
  // derivations PhoneHub does internally.
  const iconOverlays = overlays.filter(isIcon);
  // Stable reference for consumers that do effect-dep comparison on this
  // array (ScreenLinkEditor re-enriches zones whenever iconOverlays changes
  // reference, which clobbers in-flight dropdown edits if we pass a fresh
  // array every render).
  const iconOverlaysForEditor = useMemo(
    () => overlays.filter(o => isIcon(o) && o.url),
    [overlays]
  );
  /**
   * The rows the Preview phone is given (A1b; Evoni, 2026-11-28). Only
   * ELIGIBLE screens, so Preview cannot open or navigate into one hidden
   * from it -- plus the show's icons, because PhonePreviewMode reads the
   * icons a tap zone draws out of this same prop (its `screens.filter(isIcon)`).
   * Passing the screens alone would leave every zone without its picture.
   *
   * Hiding is a producer's own view preference, kept in this browser
   * (`phone_hub_hidden:<showId>`); it has never had any gameplay meaning, so
   * narrowing this list changes the producer's preview and nothing else.
   */
  const previewPhoneRows = useMemo(
    () => [...previewScreens, ...iconOverlaysForEditor],
    [previewScreens, iconOverlaysForEditor]
  );
  // The same for the editor's links (Task #2044). A screen that has never had
  // zones has no screen_links, so getScreenLinks returns a new [] on every
  // call; the editor reset its zones on each one and the workspace re-rendered
  // it again, a loop that wiped every zone as soon as it was added. One array
  // per screen object.
  const activeScreenLinks = useMemo(() => getScreenLinks(activeScreen), [activeScreen]);
  const placementsCount = useMemo(() => {
    // Library icons always count, by key; zones that resolve to no icon
    // (inline uploads, stale addresses) count by address (doctrine rule 17).
    const seen = new Set(iconOverlays.filter(i => i.url).map(i => `icon:${i.id}`));
    screenOverlays.forEach(screen => {
      const links = getScreenLinks(screen);
      links.forEach(link => {
        const key = resolveZoneIconKey(link, iconOverlays);
        if (key) seen.add(`icon:${key}`);
        else if (link.icon_url) seen.add(`url:${link.icon_url}`);
      });
    });
    return seen.size;
  }, [iconOverlays, screenOverlays]);

  // The setup guide (doctrine rule 18, Task #2053). It starts collapsed once
  // Screens, Icons and Links are complete; a toggle is remembered per show in
  // this browser.
  // Hidden (removed) screens and icons aren't counted: they read as work
  // still to do (phone audit, 2026-10-07).
  // One count for the whole page (phone audit, 2026-10-15): the Build
  // toggle, the header chips, the setup guide and the flow test all count
  // the screens and icons that aren't hidden.
  const visibleScreens = screenOverlays.filter(o => !hiddenScreens.includes(o.id));
  const visibleIcons = iconOverlays.filter(o => !hiddenScreens.includes(o.id));
  // The Flow Test walks the configured graph, so it crosses every screen
  // that exists; it reports separately where the runtime cannot follow.
  const flowTestScreens = visibleScreens;
  const setupProgress = phoneSetupProgress({
    screens: visibleScreens,
    icons: visibleIcons,
    diagnostics: screenDiagnostics,
    flowAudit,
  });
  // The header bar's chips (Evoni's mockup, 2026-10-08): screens ready and
  // icons always; unplaced icons and screens nothing reaches only when
  // there are any. Hidden screens and icons aren't counted. No dead-end
  // chip: every screen but the home has the phone's own Back (Task #3162).
  const flowMap = useMemo(
    () => phoneFlowMap(overlays.filter(o => !hiddenScreens.includes(o.id)), iconOverlaysForEditor),
    [overlays, hiddenScreens, iconOverlaysForEditor]
  );
  const headerChips = (() => {
    // Unplaced as the setup guide counts it: no zone on a shown screen.
    const unplaced = setupProgress.icons.total - setupProgress.icons.placed;
    const ready = headerTiles.find(t => t.key === 'ready')?.value || '0/0';
    const [readyN, readyOf] = ready.split('/').map(Number);
    const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
    return [
      { key: 'ready', text: `${ready} screens ready`, tone: readyOf > 0 && readyN === readyOf ? 'good' : 'plain', tab: 'screens' },
      { key: 'icons', text: n(visibleIcons.length, 'icon'), tone: 'plain', tab: 'icons' },
      unplaced > 0 && { key: 'unplaced', text: `${n(unplaced, 'icon')} unplaced`, tone: 'warn', tab: 'icons' },
      flowMap.unreachable.length > 0 && { key: 'unreachable', text: `${n(flowMap.unreachable.length, 'screen')} not reachable`, tone: 'danger', tab: 'map' },
    ].filter(Boolean);
  })();
  const setupGuideKey = showId ? `phoneSetupGuide:${showId}` : null;
  const [setupGuideChoice, setSetupGuideChoice] = useState(null);
  useEffect(() => {
    let stored = null;
    try { stored = setupGuideKey ? window.localStorage.getItem(setupGuideKey) : null; } catch (err) {
      console.warn('[PhoneSetupGuide] could not read the collapsed choice:', err.message);
    }
    setSetupGuideChoice(stored === 'open' || stored === 'closed' ? stored : null);
  }, [setupGuideKey]);
  // One line (its next step) until opened (Evoni's mockup, 2026-10-08).
  const setupGuideCollapsed = setupGuideChoice ? setupGuideChoice === 'closed' : true;
  const toggleSetupGuide = () => {
    const choice = setupGuideCollapsed ? 'open' : 'closed';
    setSetupGuideChoice(choice);
    try { if (setupGuideKey) window.localStorage.setItem(setupGuideKey, choice); } catch (err) {
      console.warn('[PhoneSetupGuide] could not store the collapsed choice:', err.message);
    }
  };
  const homeScreenForGuide = () => {
    const generated = overlays.filter(o => o.generated && o.url && isScreen(o));
    return generated.find(o => o.is_home) || generated[0] || null;
  };
  // "Continue setup →" opens the same places the screen cards' Continue does.
  //   screens → Build, the first screen with no image (or "+ Add" ▸ Screen
  //             when there are no screens)
  //   links   → Connect on the first screen with a zone that has no destination
  //   icons   → the Icons stage, where each unplaced icon has "Place it"
  const continueSetup = (next) => {
    if (!next) return;
    if (next.key === 'screens') {
      if (next.screen) handleContinueCard(next.screen, 'image');
      else { setCreateMode('phone'); setShowCreateModal(true); }
      return;
    }
    if (next.key === 'links') { handleContinueCard(next.screen, 'links'); return; }
    // Unplaced icons open the Icons stage, as the header chip does, where
    // each unplaced icon has its "Place it".
    if (next.key === 'icons') setActiveTab('icons');
  };
  // Preview's Run: the Flow Test, from the home screen.
  const runSetupFlowTest = () => {
    const home = homeScreenForGuide();
    if (!home) return;
    setFlowAudit(auditPhoneFlow(flowTestScreens, home.id));
  };
  // A flow test describes the phone it ran on: any change to the screens
  // clears it, so the guide doesn't keep saying "no issues" (phone audit,
  // 2026-10-15).
  const flowTestFor = useRef(overlays);
  useEffect(() => {
    if (flowTestFor.current === overlays) return;
    flowTestFor.current = overlays;
    setFlowAudit(null);
  }, [overlays]);



  return (
    <div className="phone-hub-page">
      {/* Toast */}
      {toast && (
        <div className={`overlays-toast overlays-toast--${toast.type === 'error' ? 'error' : 'success'}`}>
          {toast.msg}
        </div>
      )}

      {/* Several shows and none active: choose one first (audit CTX-01). */}
      {!propShowId && !showId && shows.length > 1 && (
        <ShowChooser shows={shows} onChoose={(id) => { setShowId(id); rememberShow(id); }} purpose="to open Lala's Phone" />
      )}

      {/* The header bar (Evoni's mockup, 2026-10-08): the name, what needs
          doing as chips, and the stages on the right. A chip opens the stage
          that fixes it. The tools ("+ Add", the size guide, More) sit at its
          end; the setup guide is one line under it until opened. */}
      <section className="ph-bar overlays-header" aria-label="Lala's Phone">
        <div className="ph-bar__row">
          <div className="ph-bar__main">
            <h2 className="ph-bar__title">Lala&apos;s Phone</h2>
            {/* Show selector — visible when no propShowId so user can switch shows */}
            {!propShowId && shows.length > 0 && (
              <select
                value={showId || ''}
                onChange={(e) => { const id = e.target.value; afterSave(() => { setShowId(id); rememberShow(id); })(); }}
                aria-label="Show"
                className="overlays-show-select"
              >
                <option value="" disabled>Select show...</option>
                {shows.map(s => (
                  <option key={s.id} value={s.id}>{s.name || s.title}</option>
                ))}
              </select>
            )}
            {!loading && (
              <ul className="ph-bar__chips" data-testid="phone-hub-chips">
                {headerChips.map(c => (
                  <li key={c.key}>
                    <button type="button" className={`ph-bar__chip is-${c.tone}`} onClick={afterSave(() => setActiveTab(c.tab))} data-testid={`phone-chip-${c.key}`}>
                      {c.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!loading && (
            <PhoneHubSectionTabs
              part="stages"
              activeTab={activeTab}
              onChangeTab={afterSave(setActiveTab)}
              showMap
              showPreview
            />
          )}
        </div>
        <div className="overlays-toolbar ph-bar__tools">
          <ToolbarMenu label="Add" icon={<span style={{ fontWeight: 700, marginRight: 2 }}>+</span>} disabled={!showId}>
            <div className="overlays-add-chooser__title" role="presentation">What are you adding?</div>
            <button className="overlays-add-chooser__option" onClick={() => { setCreateMode('phone'); setShowCreateModal(true); }} disabled={!showId}>
              <span className="overlays-add-chooser__label">Screen</span>{' '}
              <span className="overlays-add-chooser__desc">A page of the phone, like a feed, a chat or settings</span>
            </button>
            <button className="overlays-add-chooser__option" onClick={() => { setCreateMode('phone_icon'); setShowCreateModal(true); }} disabled={!showId}>
              <span className="overlays-add-chooser__label">Icon</span>{' '}
              <span className="overlays-add-chooser__desc">An app icon you place on a screen to open another</span>
            </button>
            <button className="overlays-add-chooser__option" onClick={() => setContentAreaPick(true)} disabled={!showId}>
              <span className="overlays-add-chooser__label">Content Area</span>{' '}
              <span className="overlays-add-chooser__desc">A part of a screen whose content changes per episode</span>
            </button>
          </ToolbarMenu>
          <input ref={frameInputRef} type="file" accept="image/*" onChange={handleFrameUpload} style={{ display: 'none' }} />
          <div className="overlays-header-actions">
            {/* Size-guide toggle stays as a small icon button (frequent quick-check). */}
            <button onClick={() => setShowSizeGuide(!showSizeGuide)} title="Upload size guide" aria-label="Toggle upload size guide" className="overlays-header-btn" style={{ color: '#aaa', border: '1px solid #eee' }}>
              <Info size={13} />
            </button>
            {/* The header Preview button was removed (Task #2016): the Preview
                stage plays the phone inside the page. */}
            {/* The phone frame sits in "More": used less often ("+ Add" only
                asks what you're adding, Task #2024). Batch upload, the contact
                sheet and variants were removed (Evoni, 2026-10-07, Lala's
                Phone step 2). The Map opens from its stage only (phone audit,
                2026-10-15: More ▸ Flow Map was a second way to the same
                stage). */}
            <ToolbarMenu label="More">
              <button onClick={() => frameInputRef.current?.click()}>
                <Monitor size={13} /> {customFrameUrl ? 'Change Frame' : 'Upload Frame'}
              </button>
              {customFrameUrl && (
                <button
                  onClick={async () => {
                    if (!confirm('Remove custom phone frame?')) return;
                    frameRemovedRef.current = true;
                    setCustomFrameUrl(null);
                    flash('Using built-in frame');
                    if (showId) {
                      try { await api.delete(`/api/v1/ui-overlays/${showId}/frame`); } catch (err) {
                        console.warn('[PhoneHub] Failed to delete frame:', err.message);
                      }
                    }
                  }}
                  style={{ color: '#dc2626' }}
                >
                  <X size={13} /> Remove Frame
                </button>
              )}
            </ToolbarMenu>
          </div>
        </div>
        {/* Size guide */}
        {showSizeGuide && (
          <div className="overlays-size-guide">
            <div className="overlays-size-guide__title">Recommended Upload Sizes</div>
            <div className="overlays-size-guide__grid">
              <span style={{ color: '#999' }}>Screens (HD):</span><span><strong>1080 x 1920</strong> px (9:16)</span>
              <span style={{ color: '#999' }}>Screens (Retina):</span><span><strong>1170 x 2532</strong> px (iPhone 15 Pro)</span>
              <span style={{ color: '#999' }}>App Icons:</span><span><strong>512 x 512</strong> px (square)</span>
              <span style={{ color: '#999' }}>Phone Frame:</span><span><strong>1170 x 2532</strong> px (match screen)</span>
            </div>
            <div style={{ marginTop: 6, color: '#aaa', fontSize: 9 }}>PNG with transparency recommended for icons. JPG/PNG for screens.</div>
          </div>
        )}
      </section>

      {/* The setup guide (doctrine rule 18, Task #2053): plain-word progress,
          one next step; it collapses once screens, icons and links are done. */}
      {!loading && (
        <PhoneSetupGuide
          progress={setupProgress}
          collapsed={setupGuideCollapsed}
          onToggle={toggleSetupGuide}
          onContinue={continueSetup}
          onRunPreview={runSetupFlowTest}
        />
      )}

      {/* Missions that need a screen the phone doesn't have (phone round
          step 1, D1). Missions live on the episode, so each links there. */}
      {!loading && missionIssues.length > 0 && (
        <section className="ph-mission-health" role="status" aria-label="Missions to check" data-testid="phone-mission-health">
          <p className="ph-mission-health__title">
            {missionIssues.length} mission{missionIssues.length === 1 ? ' needs' : 's need'} a screen that isn&apos;t on the phone
          </p>
          <ul className="ph-mission-health__list">
            {missionIssues.slice(0, 5).map(({ mission, rewards, objectives, start }) => (
              <li key={mission.id}>
                <strong>{mission.name || 'A mission'}</strong>
                {': '}
                {[
                  ...objectives.map(o => `${o.label} asks for a visit to "${o.key}"`),
                  ...start.map(k => `it starts after a visit to "${k}"`),
                  ...rewards.map(k => `its reward opens "${k}"`),
                ].join('; ')}
                {mission.episode_id && (
                  <>
                    {' '}
                    <EpisodePhoneLink episodeId={mission.episode_id} />
                  </>
                )}
              </li>
            ))}
          </ul>
          {missionIssues.length > 5 && <p className="ph-mission-health__more">and {missionIssues.length - 5} more</p>}
        </section>
      )}

      {/* No show to open (phone audit, 2026-10-15: "Loading…" spun for good):
          the chooser above asks, or there are no shows yet. */}
      {!showId ? (
        showsLoaded && shows.length === 0 ? (
          <div className="overlays-load-state" role="status">
            <p>There are no shows yet. Lala&apos;s Phone belongs to a show: create one first.</p>
          </div>
        ) : !showsLoaded ? (
          <div className="overlays-loading">
            <Loader size={24} className="spin" />
            <p>Loading shows...</p>
          </div>
        ) : null
      ) : loading ? (
        <div className="overlays-loading">
          <Loader size={24} className="spin" />
          <p>Loading phone screens...</p>
        </div>
      ) : loadError && overlays.length === 0 ? (
        <div className="overlays-load-state is-error" role="alert">
          <p>The phone&apos;s screens didn&apos;t load: {loadError}</p>
          <button type="button" className="ph-btn" onClick={() => loadOverlays(true)}>
            <RefreshCw size={13} /> Try again
          </button>
        </div>
      ) : (
        <>
        <div className="phone-hub-layout">
          {/* Section tabs rendered outside PhoneHub so they stay visible
              even when PhoneHub unmounts for the Zones workspace. */}
          {/* The stages are in the header bar; Build's Screens | Icons
              toggle stays here, over the grid. */}
          <PhoneHubSectionTabs
            part="build"
            activeTab={activeTab}
            onChangeTab={afterSave(setActiveTab)}
            screenCount={visibleScreens.length}
            iconCount={visibleIcons.length}
            placementCount={placementsCount}
            hiddenCount={hiddenScreens.length}
            showHidden={showHidden}
            onToggleShowHidden={() => setShowHidden(h => !h)}
          />
          {/* The Map stage (Evoni's mockup, 2026-10-08): a screen opens in Connect. */}
          {activeTab === 'map' && (
            <PhoneMapStage
              overlays={overlays.filter(o => !hiddenScreens.includes(o.id))}
              icons={iconOverlaysForEditor}
              skin={phoneSkin}
              customFrameUrl={customFrameUrl}
              globalFit={globalFit}
              showId={showId}
              onOpenScreen={afterSave((target) => {
                if (!target) return;
                setActiveScreen(target);
                setNavHistory([]);
                setActiveTab('zones');
              })}
            />
          )}
          {/* The Preview stage (Evoni, 2026-10-15: "I thought preview would
              enlarge it and I would just see the phone"): the phone alone,
              large and centred, with the screen it starts on picked above
              it. Nothing here is saved. */}
          {previewing && (
            <section className="phone-preview-stage" aria-label="Preview">
              {previewScreens.length === 0 ? (
                /* Nothing the phone can draw and show (A1b): say which of the
                   two reasons it is, and offer the way out of each. Without
                   this the phone drew whatever row came first, hidden ones
                   included. */
                (() => {
                  // Which of the reasons it is, counted off the collections
                  // the page already keeps: screenOverlays is every screen
                  // that EXISTS and visibleScreens is those not removed, so
                  // the difference counts only removed ids that match a real
                  // screen -- a stale id left behind by a deleted screen
                  // cannot inflate it (Evoni's review of #3958).
                  const removedReal = screenOverlays.length - visibleScreens.length;
                  const undrawable = visibleScreens.length;   // visible, and none can be drawn
                  const plural = (n) => (n === 1 ? 'screen is' : 'screens are');
                  return (
                    <div className="phone-preview-stage__empty" role="status" data-testid="phone-preview-empty">
                      <p className="phone-preview-stage__empty-title">There is nothing to play through yet.</p>
                      {screenOverlays.length === 0 ? (
                        <>
                          <p>This phone has no screens yet. Add one in Build and give it a picture.</p>
                          <button type="button" className="ph-btn" onClick={() => setActiveTab('screens')}>Go to Build</button>
                        </>
                      ) : undrawable === 0 ? (
                        <>
                          {/* Every screen that exists is removed. */}
                          <p>
                            {removedReal === 1 ? 'The only screen is' : `All ${removedReal} screens are`}
                            {' '}removed from this phone, so the Preview has nothing to open.
                          </p>
                          <button type="button" className="ph-btn" onClick={() => { setShowHidden(true); setActiveTab('screens'); }}>
                            Show removed screens in Build
                          </button>
                        </>
                      ) : removedReal === 0 ? (
                        <>
                          {/* Screens are here; none of them can be drawn. */}
                          <p>
                            {undrawable === 1 ? 'The one screen here needs' : `${undrawable} screens here need`}
                            {' '}a picture before the Preview can open {undrawable === 1 ? 'it' : 'them'}. The Map draws itself and needs none.
                          </p>
                          <button type="button" className="ph-btn" onClick={() => setActiveTab('screens')}>Go to Build</button>
                        </>
                      ) : (
                        <>
                          {/* Both at once: say both, and claim neither of the whole. */}
                          <p>
                            {removedReal} {plural(removedReal)} removed from this phone, and the
                            {' '}{undrawable === 1 ? 'one that is left needs' : `${undrawable} that are left need`}
                            {' '}a picture. The Map draws itself and needs none.
                          </p>
                          <div className="phone-preview-stage__empty-actions">
                            <button type="button" className="ph-btn" onClick={() => { setShowHidden(true); setActiveTab('screens'); }}>
                              Show removed screens in Build
                            </button>
                            <button type="button" className="ph-btn" onClick={() => setActiveTab('screens')}>Go to Build</button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })()
              ) : (
              <>
              <label className="phone-preview-stage__start">
                Start on
                <select
                  value={previewStart?.id || ''}
                  onChange={(e) => {
                    const s = previewScreens.find(o => o.id === e.target.value);
                    if (!s) return;
                    setActiveScreen(s);
                    setNavHistory([]);
                    setPreviewRun(n => n + 1);
                  }}
                >
                  {previewScreens.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </label>
              <div className="phone-preview-stage__phone">
                {/* Keyed on the starting screen and each pick: a pick
                    restarts the phone there.
                    `screens` is the ELIGIBLE rows, not every overlay (A1b):
                    the phone's own fallback, its home screen and its
                    target lookup all read this prop, so a screen hidden
                    from the Preview can no longer be opened or tapped into.
                    The show's icons are included because the zones' icon
                    images come from the same prop. */}
                <PhonePreviewMode
                  key={`${previewStart?.id || 'none'}:${previewRun}`}
                  embedded
                  screens={previewPhoneRows}
                  initialScreen={previewStart}
                  globalFit={globalFit}
                  phoneSkin={phoneSkin}
                  customFrameUrl={customFrameUrl}
                  playthrough={null}
                  missions={[]}
                  showId={showId}
                />
              </div>
              <p className="phone-hub-preview-hint">Tap the icons on the phone to try it. Nothing here is saved.</p>
              </>
              )}
            </section>
          )}
          {activeTab !== 'map' && !previewing && !((editingLinks || editingContent) && activeScreen?.url && isScreen(activeScreen)) && <div className="phone-hub-main">
            <OverlayErrorBoundary>
              <PhoneHub
                screens={overlays}
                activeScreen={activeScreen}
                onSelectScreen={afterSave((s) => {
                  // Preview-only: just swap which screen the phone is showing.
                  // No modal, no nav history reset — creators can browse
                  // screens by clicking cards without committing to editing.
                  setActiveScreen(s);
                  setNavHistory([]);
                })}
                onEditScreen={openScreenEditor}
                screenDiagnostics={screenDiagnostics}
                onContinue={handleContinueCard}
                onDelete={handleDeleteScreen}
                onHideScreen={handleHideScreen}
                hiddenScreens={hiddenScreens}
                showHidden={showHidden}
                onToggleShowHidden={() => setShowHidden(h => !h)}
                onNavigate={handleNavigate}
                navigationHistory={navHistory}
                onBack={handleBack}
                skin={phoneSkin}
                onChangeSkin={handleChangeSkin}
                customFrameUrl={customFrameUrl}
                globalFit={globalFit}
                onEditZones={afterSave(() => setActiveTab('zones'))}
                onPlaceIcon={handlePlaceIcon}
                onNewIcon={() => { setCreateMode('phone_icon'); setShowCreateModal(true); }}
                iconsLastStep={setupProgress.next?.key === 'icons'}
                activeTab={activeTab}
                onChangeTab={afterSave(setActiveTab)}
                suppressSectionTabs
                detailOpen={!!(panelOpen && activeScreen && ['screens', 'icons', 'placements'].includes(activeTab))}
                detailRef={setDetailHost}
                deviceFooter={activeScreen && isScreen(activeScreen) ? (
                  <div className="ph-device-caption" data-testid="phone-device-caption">
                    <div className="ph-device-name">{activeScreen.name}</div>
                    <div className="ph-device-meta">{screenCaption(activeScreen, screenDiagnostics)}</div>
                    <div className="ph-device-actions">
                      <button type="button" className="ph-btn ph-btn--primary" onClick={() => openScreenEditor(activeScreen)}>Edit screen</button>
                      {/* The Preview stage, starting on this screen; nothing there is saved. */}
                      {activeScreen.generated && activeScreen.url && (
                        <button type="button" className="ph-btn" onClick={() => setActiveTab('preview')}>Play through</button>
                      )}
                    </div>
                  </div>
                ) : null}
              />
            </OverlayErrorBoundary>

            {/* AI Assistant moved into the inline zone editor — it only
                appears when you're actively editing zones since that's
                what it acts on. */}
          </div>}

          {editingLinks && activeScreen?.url && isScreen(activeScreen) && (
            /* ── Unified Zones Tab — rendered as tab content inside the same
                 Phone Hub shell so section tabs remain visible.
                 ── */
            (() => {
              const editableScreens = overlays.filter(o => o.generated && o.url && isScreen(o));
              const switchToScreen = async (target) => {
                if (!target || target.id === activeScreen.id) return;
                if (editorsDirty() && !(await leaveEditors())) return;
                setActiveScreen(target);
                setNavHistory([]);
                setFlowAudit(null);
              };
              // An unnamed zone reads as its icon ("Camera"), else "Zone N".
              const zoneIconName = (z) => {
                const ico = z?.icon_overlay_id && iconOverlaysForEditor.find(i => i.id === z.icon_overlay_id);
                return ico ? String(ico.name || '').replace(/\s+icon$/i, '').trim() : '';
              };
              const activeHealth = screenDiagnostics.get(activeScreen.id) || {
                issues: [],
                issueItems: [],
                issueCount: 0,
                severity: 'ok',
              };
              const focusIssue = async (issue) => {
                if (!issue) return;
                if (editorsDirty() && !(await leaveEditors())) return;
                const targetScreen = editableScreens.find(s => s.id === issue.screenId);
                if (targetScreen && targetScreen.id !== activeScreen.id) {
                  setActiveScreen(targetScreen);
                  setNavHistory([]);
                  setFlowAudit(null);
                }
                // Content issues live on their own top-level tab now.
                if (issue.mode === 'content') {
                  setActiveTab('content');
                  setPendingIssueFocus({
                    screenId: issue.screenId || activeScreen.id,
                    mode: 'content',
                    zoneId: issue.zoneId || null,
                  });
                  return;
                }
                setPendingIssueFocus({
                  screenId: issue.screenId || activeScreen.id,
                  mode: issue.mode || 'zones',
                  zoneId: issue.zoneId || null,
                });
              };
              // The Flow Test starts where the player does, at home (phone
              // audit, 2026-10-07: it started from the screen being edited).
              const runFlowAudit = () => setFlowAudit(auditPhoneFlow(flowTestScreens, (homeScreenOf(overlays) || activeScreen).id));
              // "Things to check" also names zones on this screen that open
              // the same screen (Evoni's mockup, 2026-10-08).
              const twiceHere = flowMap.openedTwice.filter(o => o.screen.id === activeScreen.id);
              const checkCount = activeHealth.issueCount + twiceHere.length;
              const homeForConnect = homeScreenOf(overlays);
              return (
                <div className="phone-hub-zones-panel phone-hub-zones-panel--3col">
                  {/* Left: the screens, the ones that need something first
                      (Evoni's mockup, 2026-10-08). */}
                  <ConnectScreenList
                    screens={editableScreens.filter(sc => !hiddenScreens.includes(sc.id))}
                    activeId={activeScreen.id}
                    diagnostics={screenDiagnostics}
                    homeId={homeForConnect?.id}
                    /* Counted over EVERY screen, not only the drawable ones
                       this list shows: a zone on a screen with no picture
                       still links here (A1). */
                    reach={incomingById(overlays.filter(o => isScreen(o) && !hiddenScreens.includes(o.id)))}
                    onSelect={switchToScreen}
                    onAdd={() => { setCreateMode('phone'); setShowCreateModal(true); }}
                  />
                                  <div className="zones-tab">
                    <div className="zones-tab__canvas">
                    <ScreenLinkEditor
                        ref={linkEditorRef}
                        screen={activeScreen}
                        screenUrl={activeScreen.url}
                        links={activeScreenLinks}
                        screenTypes={overlays.filter(o => isScreen(o)).map(o => ({ key: o.id, label: o.name, desc: o.description || '' }))}
                        generatedScreenKeys={new Set(overlays.filter(o => o.generated && o.url).map(o => o.id))}
                        iconOverlays={iconOverlaysForEditor}
                        globalFit={globalFit}
                        customFrameUrl={customFrameUrl}
                        phoneSkin={phoneSkin}
                        onSave={handleSaveLinks}
                        isHome={activeIsHome}
                        onUploadIcon={handleUploadIcon}
                        onNavigate={handleNavigate}
                        navigationHistory={navHistory}
                        onBack={handleBack}
                        onRequestAiZones={handleRequestAiZones}
                        allScreens={overlays.filter(o => isScreen(o) && o.url).map(o => ({ id: o.id, name: o.name }))}
                        onBulkPlace={handleBulkPlaceZone}
                        embedded
                        contentZones={activeScreen.content_zones || activeScreen.metadata?.content_zones || []}
                        showId={showId}
                        onZonesChange={(zones, dirty, selectedId, selectedIds) => {
                          setTapZonesDraft(zones || []);
                          setTapZonesDirty(!!dirty);
                          setTapSelectedZoneId(selectedId || null);
                          setTapSelectedIds(selectedIds || []);
                        }}
                        sidePanel={iconSidePanel}
                        multiSelect={tapMultiSelect}
                        iconGridSnap={tapIconGridSnap}
                      />
                      <p className="zones-tab__canvas-hint">Drag on the screen to draw a tap zone, or tap it to place an icon</p>
                  </div>

                    <div className="zones-tab__controls">
                      <div className="zones-tab__sidebar-card zones-tab__sidebar-card--primary">
                      <div className="zone-editor-header">
                        <div className="zones-tab__sidebar-meta">
                          <div className="zones-tab__sidebar-label">Tap zones</div>
                          <div className="zones-tab__sidebar-title-row">
                            <div className="zones-tab__sidebar-screen">{activeScreen?.name}</div>
                            {tapZonesDraft.length > 0 && (() => {
                              const linked = tapZonesDraft.filter(z => z.target).length;
                              return (
                                <span className={`zones-linked-pill${linked < tapZonesDraft.length ? ' is-warn' : ''}`} data-testid="zones-linked-pill">
                                  {linked} of {tapZonesDraft.length} linked
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                        {tapZonesDirty && (
                          <span className="zones-unsaved" role="status">● Unsaved</span>
                        )}
                        <button onClick={afterSave(() => {
                          setActiveTab('screens');
                          setNavHistory([]);
                        })} className="zone-editor-done-btn">
                          <Check size={14} /> Done
                        </button>
                      </div>

                      {/* Both editors render their icon picker here, beside the
                          phone (Tasks #2014, #2020). Hidden while empty. */}
                      <div ref={setIconSidePanel} className="zones-tab__icon-panel" />

                      {/* The screen list (left) picks the screen now; the
                          thumbnail strip is gone (Evoni's mockup, 2026-10-08). */}
                      <div className={`zones-health zones-health--${checkCount > 0 && activeHealth.severity === 'ok' ? 'warn' : activeHealth.severity}`} data-testid="zones-checks">
                        <div className="zones-health__header">
                          <span className="zones-health__label">{checkCount > 0 ? `${checkCount} thing${checkCount === 1 ? '' : 's'} to check` : 'Things to check'}</span>
                          {checkCount === 0 && <span className="zones-health__badge zones-health__badge--ok">Ready</span>}
                        </div>
                        {checkCount > 0 ? (
                          <ul className="zones-health__list">
                            {twiceHere.map((o) => (
                              <li key={`twice-${o.target.id}`}>
                                <button
                                  type="button"
                                  className="zones-health__jump"
                                  onClick={() => linkEditorRef.current?.setSelectedZone?.(o.zoneIds[1] || o.zoneIds[0])}
                                >
                                  {o.labels.slice(0, -1).join(', ')} and {o.labels[o.labels.length - 1]} both open {o.target.name}. Is that on purpose?
                                </button>
                              </li>
                            ))}
                            {(activeHealth.issueItems || []).slice(0, 3).map((issue) => (
                              <li key={issue.id} className={issue.fix ? 'zones-health__item--fixable' : undefined}>
                                <button
                                  type="button"
                                  className="zones-health__jump"
                                  onClick={() => focusIssue(issue)}
                                >
                                  {issue.text}
                                </button>
                                {issue.fix?.kind === 'move-inside' && (
                                  <button
                                    type="button"
                                    className="zones-health__fix"
                                    onClick={() => handleMoveInside(issue)}
                                  >
                                    Move inside
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <div className="zones-health__ok">Nothing to check on this screen.</div>
                        )}
                      </div>

                      {(
                        <div className="zones-tab__sidebar-card">
                          <div className="zones-tap-panel__header">
                            <span className="zones-tap-panel__title">Zones ({tapZonesDraft.length})</span>
                            <div className="zones-tap-panel__actions">
                              <button
                                type="button"
                                className="zones-tap-panel__btn"
                                onClick={() => linkEditorRef.current?.addDefaultZone?.()}
                              >
                                Add
                              </button>
                              {/* AI "Add zones" (Evoni, 2026-10-07): proposes zones for
                                  this screen to review before they are added. */}
                              <button
                                type="button"
                                className="zones-tap-panel__btn"
                                disabled={aiZonesBusy || !activeScreen?.asset_id}
                                onClick={requestAiZones}
                                data-testid="zones-ai-add"
                                title="Let AI propose tap zones for this screen; you review them before they're added"
                              >
                                <Sparkles size={12} aria-hidden="true" /> {aiZonesBusy ? 'Thinking…' : 'AI zones'}
                              </button>
                              {tapZonesDirty && (
                                <button
                                  type="button"
                                  className="zones-tap-panel__btn zones-tap-panel__btn--save"
                                  onClick={() => linkEditorRef.current?.save?.()}
                                >
                                  Save
                                </button>
                              )}
                            </div>
                          </div>

                          {tapZonesDraft.length > 0 && (
                            <details className="zones-tap-tools-fold">
                            <summary>Layout tools</summary>
                            <div className="zones-tap-tools">
                              {/* ICON mode's layout abilities (Task #2020). They act on
                                  the selection when it holds two or more zones. */}
                              <button type="button" aria-pressed={tapMultiSelect} className={tapMultiSelect ? 'is-on' : undefined} onClick={() => setTapMultiSelect(v => !v)}>Multi Select</button>
                              <button type="button" aria-pressed={tapIconGridSnap} className={tapIconGridSnap ? 'is-on' : undefined} onClick={() => setTapIconGridSnap(v => !v)}>{tapIconGridSnap ? 'Snap On' : 'Snap Off'}</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('make_row')}>Make Row</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('make_column')}>Make Column</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('snap_grid')}>Snap to Grid</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('auto_layout')}>Auto Layout</button>
                              {tapSelectedIds.length > 1 && (
                                <button type="button" className="zones-tap-tools__danger" onClick={() => linkEditorRef.current?.removeZones?.(tapSelectedIds)}>
                                  Delete {tapSelectedIds.length} Selected
                                </button>
                              )}
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('align_left')}>Align L</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('align_center')}>Align C</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('align_right')}>Align R</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('distribute_horizontal')}>Dist H</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('distribute_vertical')}>Dist V</button>
                              <button type="button" onClick={() => linkEditorRef.current?.transformZones?.('equal_size')}>Equal Size</button>
                            </div>
                            </details>
                          )}

                          {tapZonesDraft.length === 0 ? (
                            <div className="zones-tap-panel__empty">Tap the phone to place an icon, or draw to make a tap zone.</div>
                          ) : (
                            <div className="zones-tap-panel__list">
                              {tapZonesDraft.map((zone, index) => {
                                const isSelected = tapSelectedZoneId === zone.id || tapSelectedIds.includes(zone.id);
                                const hasTarget = !!zone.target;
                                const isExpanded = tapExpandedZoneId === zone.id;
                                const isIconOpen = tapIconZoneId === zone.id;
                                const conditionCount = Array.isArray(zone.conditions) ? zone.conditions.length : 0;
                                const actionCount = Array.isArray(zone.actions) ? zone.actions.length : 0;
                                const advancedCount = conditionCount + actionCount;
                                const screenOptions = overlays.filter(o => isScreen(o) && o.url).map(o => ({ key: o.id, label: o.name }));
                                return (
                                  <div key={zone.id} className={`zones-tap-row zones-tap-row--inline ${isSelected ? 'active' : ''}`}>
                                    {/* The number on the phone's box for this zone */}
                                    <button
                                      type="button"
                                      className="zones-tap-row__number"
                                      onClick={() => linkEditorRef.current?.setSelectedZone?.(zone.id)}
                                      aria-label={`Select zone ${index + 1}`}
                                    >
                                      {index + 1}
                                    </button>
                                    <input
                                      className="zones-tap-row__label-input"
                                      value={zone.label || ''}
                                      onChange={(e) => linkEditorRef.current?.updateZone?.(zone.id, { label: e.target.value })}
                                      onFocus={() => linkEditorRef.current?.setSelectedZone?.(zone.id)}
                                      placeholder={zoneIconName(zone) || `Zone ${index + 1}`}
                                      aria-label={`Zone ${index + 1} name`}
                                    />
                                    <span className="zones-tap-row__opens" aria-hidden="true">opens</span>
                                    <select
                                      aria-label={`${zone.label || `Zone ${index + 1}`} opens`}
                                      className={`zones-tap-row__target-select ${hasTarget ? '' : 'zones-tap-row__target-select--warn'}`}
                                      value={zone.target || ''}
                                      onChange={(e) => {
                                        const target = e.target.value;
                                        linkEditorRef.current?.updateZone?.(zone.id, { target, label: zone.label || target || '' });
                                      }}
                                    >
                                      <option value="">Nothing yet</option>
                                      {overlays.filter(o => isScreen(o)).map(screen => (
                                        <option key={screen.id} value={screen.id}>{screen.name}</option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      className="zones-tap-row__expand-btn"
                                      onClick={() => setTapExpandedZoneId(isExpanded ? null : zone.id)}
                                      aria-label={isExpanded ? 'Hide advanced' : 'Show advanced'}
                                      title={advancedCount > 0 ? `${advancedCount} advanced rule${advancedCount > 1 ? 's' : ''}` : 'Conditions + actions'}
                                      aria-expanded={isExpanded}
                                    >
                                      {isExpanded ? '▴' : '▾'}{advancedCount > 0 ? ` ${advancedCount}` : ''}
                                    </button>
                                    <button
                                      type="button"
                                      className="zones-tap-row__delete-btn"
                                      onClick={() => linkEditorRef.current?.removeZone?.(zone.id)}
                                      aria-label={`Delete ${zone.label || `zone ${index + 1}`}`}
                                      title="Delete"
                                    >
                                      ×
                                    </button>
                                    {/* The zone's icon (Task #2014): one line on every
                                        row, and the icon grid on demand. */}
                                    <div className="zones-tap-row__icon">
                                      <ZoneIconSummary zone={zone} icons={iconOverlaysForEditor} />
                                      <button
                                        type="button"
                                        className="zones-tap-panel__btn"
                                        onClick={() => {
                                          setTapIconZoneId(isIconOpen ? null : zone.id);
                                          linkEditorRef.current?.setSelectedZone?.(zone.id);
                                        }}
                                        aria-expanded={isIconOpen}
                                        aria-label={`${isIconOpen ? 'Close icons for' : 'Choose icon for'} ${zone.label || `zone ${index + 1}`}`}
                                      >
                                        {isIconOpen ? 'Close' : (zone.icon_url || zone.icon_overlay_id ? 'Change icon' : 'Choose icon')}
                                      </button>
                                    </div>
                                    {isIconOpen && (
                                      <div className="zones-tap-row__icon-picker">
                                        <ZoneIconPicker
                                          zone={zone}
                                          icons={iconOverlaysForEditor}
                                          onPick={(ico) => linkEditorRef.current?.updateZone?.(zone.id, pickZoneLibraryIcon(zone, ico, iconOverlaysForEditor))}
                                          onUpload={() => linkEditorRef.current?.uploadIcon?.(zone.id)}
                                        />
                                      </div>
                                    )}
                                    {isExpanded && (
                                      <div className="zones-tap-row__advanced">
                                        {/* Pin: shown on every screen (ICON mode's pin, Task #2021).
                                            Only the home screen's pins show elsewhere, so it is
                                            offered there (phone audit, 2026-10-07). */}
                                        {activeIsHome ? (
                                          <label className="zones-tap-row__pin">
                                            <input
                                              type="checkbox"
                                              checked={!!zone.persistent}
                                              onChange={(e) => linkEditorRef.current?.updateZone?.(zone.id, { persistent: e.target.checked })}
                                            />
                                            Pin to all screens
                                          </label>
                                        ) : (
                                          <div className="zones-tap-row__pin zones-tap-row__pin--note" data-testid="pin-home-only">
                                            To show a zone on every screen, pin it on the home screen.
                                          </div>
                                        )}
                                        {/* Size, kept inside the screen (Task #2020). */}
                                        <div className="zones-tap-row__adv-section zones-tap-row__size">
                                          <div className="zones-tap-row__adv-header"><span>SIZE</span></div>
                                          {[['w', 'Width', 'x'], ['h', 'Height', 'y']].map(([key, name, pos]) => (
                                            <label key={key} className="zones-tap-row__size-control">
                                              <span>{name} {Math.round(zone[key])}%</span>
                                              <input
                                                type="range"
                                                min={3}
                                                max={100}
                                                value={Math.round(zone[key]) || 3}
                                                aria-label={`${name} of ${zone.label || `zone ${index + 1}`}`}
                                                onChange={(e) => {
                                                  const size = Math.max(3, Math.min(100, parseInt(e.target.value, 10) || 3));
                                                  const at = typeof zone[pos] === 'number' ? zone[pos] : 0;
                                                  linkEditorRef.current?.updateZone?.(zone.id, { [key]: size, [pos]: Math.max(0, Math.min(100 - size, at)) });
                                                }}
                                              />
                                            </label>
                                          ))}
                                        </div>
                                        <div className="zones-tap-row__adv-section">
                                          <div className="zones-tap-row__adv-header">
                                            <span>VISIBLE WHEN{conditionCount > 0 ? ` (${conditionCount})` : ' — always'}</span>
                                            <button
                                              type="button"
                                              className="zones-tap-panel__btn"
                                              onClick={() => {
                                                const next = [...(zone.conditions || []), { key: '', op: 'eq', value: true }];
                                                linkEditorRef.current?.updateZone?.(zone.id, { conditions: next });
                                              }}
                                            >
                                              + Condition
                                            </button>
                                          </div>
                                          {(zone.conditions || []).map((cond, ci) => (
                                            <ConditionRow
                                              key={ci}
                                              condition={cond}
                                              onChange={(updated) => {
                                                const next = [...(zone.conditions || [])];
                                                next[ci] = updated;
                                                linkEditorRef.current?.updateZone?.(zone.id, { conditions: next });
                                              }}
                                              onRemove={() => {
                                                const next = (zone.conditions || []).filter((_, i) => i !== ci);
                                                linkEditorRef.current?.updateZone?.(zone.id, { conditions: next.length ? next : undefined });
                                              }}
                                            />
                                          ))}
                                        </div>
                                        <div className="zones-tap-row__adv-section">
                                          <div className="zones-tap-row__adv-header">
                                            <span>ON TAP{actionCount > 0 ? ` (${actionCount})` : ' — navigate only'}</span>
                                            <button
                                              type="button"
                                              className="zones-tap-panel__btn"
                                              onClick={() => {
                                                const next = [...(zone.actions || []), { type: 'set_state', key: '', value: true }];
                                                linkEditorRef.current?.updateZone?.(zone.id, { actions: next });
                                              }}
                                            >
                                              + Action
                                            </button>
                                          </div>
                                          {(zone.actions || []).map((act, ai) => (
                                            <ActionRow
                                              key={ai}
                                              action={act}
                                              screenOptions={screenOptions}
                                              onChange={(updated) => {
                                                const next = [...(zone.actions || [])];
                                                next[ai] = updated;
                                                linkEditorRef.current?.updateZone?.(zone.id, { actions: next });
                                              }}
                                              onRemove={() => {
                                                const next = (zone.actions || []).filter((_, i) => i !== ai);
                                                linkEditorRef.current?.updateZone?.(zone.id, { actions: next.length ? next : undefined });
                                              }}
                                            />
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Persistent icons inherited from the Home screen —
                          rendered everywhere via PersistentOverlay but only
                          editable on the Home screen. Surface them here so
                          creators can tell what's pinned and jump back to
                          Home in one click instead of hunting for them. */}
                      {(() => {
                        const homeScreen = overlays.find(o => o.is_home && isScreen(o))
                          || overlays.find(o => o.generated && o.url && isScreen(o));
                        if (!homeScreen || homeScreen.id === activeScreen.id) return null;
                        const inherited = (getScreenLinks(homeScreen) || []).filter(l => l.persistent);
                        if (!inherited.length) return null;
                        return (
                          <div className="zones-tab__sidebar-card">
                            <div className="zones-tap-panel__header">
                              <span className="zones-tap-panel__title">From Home ({inherited.length})</span>
                              <button
                                type="button"
                                className="zones-tap-panel__btn"
                                onClick={() => switchToScreen(homeScreen)}
                                title="Jump to the Home screen to edit pinned icons"
                              >
                                Edit on Home →
                              </button>
                            </div>
                            <div style={{ fontSize: 11, color: '#999', lineHeight: 1.5, marginBottom: 8 }}>
                              These icons are pinned on Home and shown on every screen, including this one. Edit them on the Home screen.
                            </div>
                            <div className="zones-tap-panel__list">
                              {inherited.map((zone, idx) => {
                                const targetName = zone.target ? (overlays.find(o => o.id === zone.target)?.name || zone.target) : null;
                                return (
                                  <div key={`pinned-${zone.id || idx}`} className="zones-tap-row" style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 8, opacity: 0.85 }}>
                                    {zone.icon_url && (
                                      <img src={zone.icon_url} alt="" style={{ width: 22, height: 22, objectFit: 'contain', flexShrink: 0, opacity: 0.85 }} />
                                    )}
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div className="zones-tap-row__name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {zone.label || `Pinned ${idx + 1}`}
                                      </div>
                                      <div className="zones-tap-row__state" style={{ color: 'var(--lala-ink-faint)' }}>
                                        {targetName ? `→ ${targetName}` : 'no target'}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      {(
                        <div className="zones-tab__sidebar-card">
                          <div className="zones-flow__header">
                            <span className="zones-flow__title">Flow Test</span>
                            <button type="button" className="zones-tap-panel__btn" onClick={runFlowAudit}>Run</button>
                          </div>
                          {flowAudit ? (
                            <div className="zones-flow__results">
                              <div className="zones-flow__meta">Checked {flowAudit.scanned} screens, reached {flowAudit.reached}. Last run {flowAudit.ranAt}.</div>
                              <div className="zones-flow__stat">Dead links: <strong>{flowAudit.deadLinks.length}</strong></div>
                              <div className="zones-flow__stat">Unreachable screens: <strong>{flowAudit.unreachable.length}</strong></div>
                              <div className="zones-flow__stat">Cycles: <strong>{flowAudit.cycles.length}</strong></div>

                              {flowAudit.deadLinks.slice(0, 3).map((item) => (
                                <button
                                  key={`${item.sourceScreenId}-${item.zoneId}`}
                                  type="button"
                                  className="zones-flow__jump"
                                  onClick={() => focusIssue({
                                    screenId: item.sourceScreenId,
                                    mode: 'zones',
                                    zoneId: item.zoneId,
                                  })}
                                >
                                  {item.sourceScreenName}: {item.zoneLabel} → {item.target}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <div className="zones-flow__empty">Run a flow test to find dead links, loops, and unreachable screens.</div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* The AI Assistant panel was removed from the zones
                        workspace (Task #2016); its component and routes stay. */}
                    </div>
                </div>
                </div>
              );
            })()
          )}

          {/* ── Content Workspace — top-level tab. Mirrors the Zones workspace
               layout (sticky phone on the left, controls on the right) so the
               phone sits in the exact same visual slot as Screens/Icons/Zones. */}
          {editingContent && activeScreen?.url && isScreen(activeScreen) && (() => {
            const editableScreens = overlays.filter(o => o.generated && o.url && isScreen(o));
            const switchToScreen = async (target) => {
              if (!target || target.id === activeScreen.id) return;
              if (editorsDirty() && !(await leaveEditors())) return;
              setActiveScreen(target);
              setNavHistory([]);
            };
            const contentZoneCounts = new Map();
            editableScreens.forEach(s => {
              const content = (s.content_zones || s.metadata?.content_zones || []).length;
              contentZoneCounts.set(s.id, { tap: 0, icon: 0, content });
            });
            const activeContentZones = activeScreen.content_zones || activeScreen.metadata?.content_zones || NO_ZONES;
            const otherContentScreens = editableScreens
              .filter(sc => sc.id !== activeScreen.id && (contentZoneCounts.get(sc.id)?.content || 0) > 0)
              .map(sc => ({ screen: sc, count: contentZoneCounts.get(sc.id).content }));
            return (
              <div className="phone-hub-zones-panel">
                <div className="zones-tab">
                  <div className="zones-tab__canvas">
                    <ContentZoneEditor
                      ref={contentEditorRef}
                      screenUrl={activeScreen.url}
                      screen={activeScreen}
                      globalFit={globalFit}
                      zones={activeScreen.content_zones || activeScreen.metadata?.content_zones || NO_ZONES}
                      screenLinks={getScreenLinks(activeScreen)}
                      showId={showId}
                      onSave={handleSaveContentZones}
                      onAiFillZone={handleFillContentZone}
                      phoneSkin={phoneSkin}
                      customFrameUrl={customFrameUrl}
                      compact
                      sidePanel={contentSidePanel}
                      armedType={armedContent}
                      onArmedUsed={() => setArmedContent(null)}
                    />
                    <p className="zones-tab__canvas-hint">
                      {armedContent ? `Drag on the screen to place the ${armedContent.label}` : 'Drag on the screen to draw a content area'}
                    </p>
                  </div>
                  <div className="zones-tab__controls">
                    <div className="zones-tab__sidebar-card zones-tab__sidebar-card--primary">
                      <div className="zone-editor-header">
                        <div className="zones-tab__sidebar-meta">
                          <div className="zones-tab__sidebar-label">Live content</div>
                          <div className="zones-tab__sidebar-title-row">
                            <div className="zones-tab__sidebar-screen">{activeScreen?.name}</div>
                          </div>
                        </div>
                        <button
                          onClick={afterSave(() => { setActiveTab('screens'); setNavHistory([]); })}
                          className="zone-editor-done-btn"
                        >
                          <Check size={14} /> Done
                        </button>
                      </div>
                      {/* "Add an area" (Evoni's mockup, 2026-10-08): the next
                          area drawn on the phone gets the picked kind. */}
                      <ContentAreaPicker
                        zones={activeContentZones}
                        armedKey={armedContent?.key || null}
                        onArm={setArmedContent}
                        otherScreens={otherContentScreens}
                        onPickScreen={switchToScreen}
                      />
                      <div className="zones-tab__pick-label">Pick a screen</div>
                      <ScreenThumbnailStrip
                        screens={editableScreens}
                        activeId={activeScreen.id}
                        onSelect={switchToScreen}
                        globalFit={globalFit}
                        zoneCounts={contentZoneCounts}
                        showZero
                      />
                      {/* The content-area list and its settings render here (ContentZoneEditor's sidePanel) */}
                      <div ref={setContentSidePanel} className="zones-tab__content-panel" />
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

      {/* ── Floating Editor Modal ── */}
      {/* The screen's panel, docked beside the grid in Build (Evoni's mock,
          2026-10-07; it was a centred modal over a scrim). PhoneHub holds
          the slot; the panel is portalled into it. */}
      {activeScreen && panelOpen && (() => { const panel = (
          <div className={`editor-modal${detailHost ? ' editor-panel' : ''}`}>
            {/* ── Header ── */}
            <div className="editor-modal-header">
              <div className="editor-modal-header-left">
                {(() => {
                  const displayUrl = activeScreen.url;
                  const iconThumb = isIcon(activeScreen);
                  return displayUrl ? (
                    <div className={`editor-modal-thumb ${iconThumb ? 'icon' : 'screen'}`}>
                      <img src={displayUrl} alt="" />
                    </div>
                  ) : (
                    <div className="editor-modal-thumb screen placeholder-thumb">📱</div>
                  );
                })()}
                <div className="editor-modal-title">
                  <div className="editor-modal-name-row">
                    {editingName ? (
                      <input
                        autoFocus
                        className="editor-modal-name-input"
                        value={editNameValue}
                        onChange={e => setEditNameValue(e.target.value)}
                        onBlur={() => { if (editNameValue.trim()) handleRename(editNameValue); else setEditingName(false); }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') { if (editNameValue.trim()) handleRename(editNameValue); else setEditingName(false); }
                          if (e.key === 'Escape') setEditingName(false);
                        }}
                      />
                    ) : (
                      <div
                        className="editor-modal-name"
                        onClick={() => { setEditNameValue(activeScreen.name || ''); setEditingName(true); }}
                        title="Click to rename"
                      >{activeScreen.name}</div>
                    )}
                  </div>
                  {/* Kind, home and status, as on the screen cards (Evoni's mock, 2026-10-07) */}
                  <div className="editor-panel-chips">
                    <span className={`editor-modal-badge ${isIcon(activeScreen) ? 'badge-icon' : 'badge-screen'}`}>
                      {isIcon(activeScreen) ? 'Icon' : 'Screen'}
                    </span>
                    {isScreen(activeScreen) && activeScreen.is_home && <span className="editor-panel-home">★ Home screen</span>}
                  </div>
                  {panelStatus && (
                    <div className="editor-panel-status" data-testid="editor-panel-status">
                      <span className={`editor-panel-status__word${panelStatus.ready ? ' is-ready' : ''}`}>{panelStatus.ready ? 'Ready' : 'Needs setup'}</span>
                      {panelStatus.line && <span className="editor-panel-status__line">{panelStatus.line}</span>}
                    </div>
                  )}
                  {activeScreen.description && (
                    <div className="editor-modal-meta"><span>{activeScreen.description.slice(0, 80)}</span></div>
                  )}
                </div>
              </div>
              <div className="editor-modal-header-actions">
                <button onClick={handleUndo} disabled={undoStackRef.current.length === 0} title={undoStackRef.current.length > 0 ? `Undo (${undoStackRef.current.length})` : 'Nothing to undo'} className="editor-modal-icon-btn">
                  <Undo2 size={16} />
                </button>
                <button onClick={closePanel} className="editor-modal-icon-btn close" aria-label="Close">
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* ── Tab Bar ── */}
            <div className="editor-modal-tabs">
              {[
                { key: 'actions', label: 'Actions' },
                ...(activeScreen?.url && !activeScreen.placeholder ? [
                  { key: 'fit', label: 'Image fit' },
                ] : []),
                // Placements tab — icons only. Shows every screen the icon
                // is placed on, with one-click unlink + add-to-new-screen,
                // so creators don't have to visit each screen to manage
                // icon usage.
                ...(isIcon(activeScreen) && activeScreen?.url ? [
                  { key: 'placements', label: 'Placements' },
                ] : []),
              ].map(tab => (
                <button
                  key={tab.key}
                  className={`editor-tab ${editorTab === tab.key ? 'active' : ''}`}
                  onClick={() => setEditorTab(tab.key)}
                >
                  {tab.label}
                  {tab.badge > 0 && <span className="editor-tab-badge">{tab.badge}</span>}
                </button>
              ))}
              {/* Deep-link into the top-level Zones tab, preselecting the
                  right mode. Replaces the old Links / Content sub-tabs. */}
              {activeScreen?.url && !activeScreen.placeholder && (
                <button
                  type="button"
                  className="editor-tab editor-tab--link"
                  onClick={() => {
                    // A screen with content zones opens on the Content stage, as
                    // this link always meant to; it used to set a 'content' zone
                    // mode, which the Tap / Icon toggle read as ICON mode.
                    const hasContent = (activeScreen.content_zones || activeScreen.metadata?.content_zones || []).length > 0;
                    setActiveTab(hasContent ? 'content' : 'zones');
                    setPanelOpen(false);
                  }}
                  title="Open the Zones tab for this screen"
                >
                  Zones →
                </button>
              )}
            </div>

            {/* ── Tab Content ── */}
            <div className="editor-modal-body">

              {/* ── Actions Tab ── */}
              {editorTab === 'actions' && (
                <div className="editor-tab-content">
                  {/* Placeholder indicator */}
                  {activeScreen.placeholder && (
                    <div className="editor-placeholder-notice">
                      New screen — upload an image or generate one to get started
                    </div>
                  )}

                  {/* Type toggle — Screen ↔ Icon ↔ UI Overlay. Only meaningful once
                      an asset exists (placeholder cards don't have a type to change
                      yet). Flipping to "UI Overlay" re-tags the item as
                      category='production' so it moves out of the Phone Hub and
                      into the UI Overlays (ProductionOverlaysTab) view. */}
                  {activeScreen.asset_id && (
                    <div className="editor-section">
                      <div className="editor-section-label">This is a</div>
                      <div className="editor-type-toggle">
                        <button
                          onClick={() => handleChangeScreenType('phone')}
                          className={`editor-type-btn ${isScreen(activeScreen) ? 'active-screen' : ''}`}
                        >
                          Screen
                        </button>
                        <button
                          onClick={() => handleChangeScreenType('phone_icon')}
                          className={`editor-type-btn ${isIcon(activeScreen) ? 'active-icon' : ''}`}
                        >
                          Icon
                        </button>
                        <button
                          onClick={() => {
                            if (window.confirm("Move this to the show's Overlays? It will leave Lala's Phone.")) {
                              handleChangeScreenType('production');
                            }
                          }}
                          className={`editor-type-btn ${activeScreen.category === 'production' ? 'active-overlay' : ''}`}
                          title="Move to the show's Overlays"
                        >
                          UI overlay
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Opens Screen — icons only. Edit the icon's default navigation
                      target after creation. The Create modal surfaces this too, but
                      creators often realise they need to change it (or didn't pick
                      one at all) once the icon is placed. */}
                  {activeScreen.custom_id && isIcon(activeScreen) && (
                    <div className="editor-section">
                      <div className="editor-section-label">Opens Screen</div>
                      <select
                        value={activeScreen.opens_screen || ''}
                        onChange={e => handleChangeOpensScreen(e.target.value)}
                        className="overlays-modal__field"
                        style={{ cursor: 'pointer', width: '100%' }}
                      >
                        <option value="">None (no navigation)</option>
                        {overlays
                          .filter(o => isScreen(o))
                          .map(s => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                      </select>
                      {!activeScreen.opens_screen && (
                        <div style={{ fontSize: 10, color: '#A09889', marginTop: 4, fontFamily: "'DM Mono', monospace" }}>
                          Pick a target so tap zones placing this icon inherit it.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Primary Actions — Generate is gold (primary); Upload is ink-muted
                      so the two read as equal-weight options without competing for
                      the eye. Previously Upload was sky-blue which fought the gold palette. */}
                  <div className="editor-section-label">Picture</div>
                  <div className="editor-primary-actions">
                    {!activeScreen.placeholder ? (
                      <>
                        <ActionBtn icon={Sparkles} label={generatingId === activeScreen.id ? '...' : 'Generate'} onClick={() => handleGenerateOne(activeScreen.id)} disabled={generatingId === activeScreen.id} className="ph-btn ph-btn--primary editor-picture-btn" />
                        <ActionBtn icon={Upload} label="Upload" onClick={() => fileInputRef.current?.click()} className="ph-btn editor-picture-btn" />
                      </>
                    ) : (
                      <>
                        <ActionBtn icon={Upload} label="Upload" onClick={() => handleAutoCreateAndUpload()} className="ph-btn editor-picture-btn" />
                        <ActionBtn icon={Sparkles} label="Generate" onClick={() => handleAutoCreateAndGenerate()} disabled={generatingId === activeScreen.id} className="ph-btn ph-btn--primary editor-picture-btn" />
                      </>
                    )}
                  </div>

                  {/* Home Screen Toggle */}
                  {activeScreen.custom_id && isScreen(activeScreen) && (
                    <div className="editor-section">
                      {/* A switch (Evoni's mock, 2026-10-07; it was a "Set as Home Screen" button) */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!!activeScreen.is_home}
                        onClick={handleSetHome}
                        className={`editor-home-switch${activeScreen.is_home ? ' is-home' : ''}`}
                      >
                        <span className="editor-home-switch__text">
                          <strong>Home screen</strong>
                          <span>The phone opens here</span>
                        </span>
                        <span className="editor-home-switch__track" aria-hidden="true"><span className="editor-home-switch__knob" /></span>
                      </button>
                      {/* With no home marked, say where the phone opens instead —
                          the first generated screen, as PhoneHub picks it (Task #2016). */}
                      {(() => {
                        const generated = overlays.filter(o => o.generated && o.url && isScreen(o));
                        if (generated.some(o => o.is_home)) return null;
                        const opensOn = generated[0];
                        if (!opensOn) return null;
                        return (
                          <p className="editor-home-hint">
                            {opensOn.id === activeScreen.id
                              ? 'No home screen set — the phone opens on this screen'
                              : `No home screen set — the phone opens on ${opensOn.name}`}
                          </p>
                        );
                      })()}
                    </div>
                  )}

                  {/* Secondary Actions — non-destructive only (Download, Remove BG, Copy To).
                      Delete moved to its own "Danger Zone" section below so it doesn't
                      sit next to benign buttons and get hit by accident. */}
                  {!activeScreen.placeholder && (activeScreen.url || activeScreen.asset_id) && (
                    <div className="editor-secondary-actions">
                      {activeScreen.url && <ActionBtn icon={Download} label="Download" onClick={handleDownload} className="ph-chip-btn" />}
                      {activeScreen.asset_id && (() => {
                        const removing = bgAttempts[activeScreen.id]?.state === 'removing';
                        return <ActionBtn icon={removing ? Loader : Eraser} label={removing ? 'Removing…' : 'Remove background'} onClick={handleRemoveBg} disabled={removing} className="ph-chip-btn" />;
                      })()}
                      {activeScreen.url && overlays.filter(o => o.id !== activeScreen.id && o.generated && o.asset_id && isScreen(o) === isScreen(activeScreen)).length > 0 && (
                        <DuplicateSettingsBtn
                          screens={overlays.filter(o => o.id !== activeScreen.id && o.generated && o.asset_id && isScreen(o) === isScreen(activeScreen))}
                          onDuplicate={handleDuplicateSettings}
                        />
                      )}
                    </div>
                  )}

                  {/* An icon's background, truthfully: Original, Removing…,
                      Removed or Failed with Retry (Task #2024, I3). Screens
                      keep their backgrounds and show no state. */}
                  {isIcon(activeScreen) && activeScreen.asset_id && (() => {
                    const attempt = bgAttempts[activeScreen.id];
                    const state = attempt?.state === 'removing' ? 'removing'
                      : attempt?.state === 'failed' ? 'failed'
                        : activeScreen.bg_removed ? 'removed' : 'original';
                    const words = { original: 'Original', removing: 'Removing…', removed: 'Removed', failed: 'Failed' };
                    return (
                      <div className={`editor-bg-state editor-bg-state--${state}`} data-testid="bg-state" role="status">
                        <span className="editor-bg-state__label">Background:</span>{' '}
                        <strong>{words[state]}</strong>
                        {state === 'failed' && (
                          <>
                            <span className="editor-bg-state__reason"> — {attempt.reason}</span>
                            <button type="button" className="editor-bg-state__retry" onClick={handleRemoveBg}>Retry</button>
                          </>
                        )}
                      </div>
                    );
                  })()}

                  {/* Danger Zone — destructive actions isolated at the bottom with a
                      visible boundary so Delete isn't a one-tap mistake next to Download. */}
                  {!activeScreen.placeholder && (activeScreen.url || activeScreen.asset_id || activeScreen.custom) && (
                    <div className="editor-danger-zone">
                      <button type="button" className="editor-delete-link" onClick={handleDelete}>
                        <Trash2 size={13} aria-hidden="true" /> Delete this {isIcon(activeScreen) ? 'icon' : 'screen'}…
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* ── Image Fit Tab ── */}
              {editorTab === 'fit' && activeScreen?.url && !activeScreen.placeholder && (
                <div className="editor-tab-content">
                  <ImageFitControls
                    fit={activeScreen.image_fit || activeScreen.metadata?.image_fit || globalFit || {}}
                    hasScreenOverride={!!(activeScreen.image_fit || activeScreen.metadata?.image_fit)}
                    onChange={handleUpdateFit}
                    onSave={handleSaveFit}
                    onClearOverride={handleClearScreenFit}
                    globalFit={globalFit}
                    onChangeGlobal={handleUpdateGlobalFit}
                    onSaveGlobal={handleSaveGlobalFit}
                  />
                </div>
              )}

              {/* ── Placements Tab (icons only) ── */}
              {/* Shows every screen this icon is placed on, with a one-click
                  unlink button per screen and an add-to-new-screen dropdown.
                  Lets creators manage icon usage without visiting each
                  screen's Zones tab. Saves go straight through the same
                  screen-links endpoint Tap zones use. */}
              {editorTab === 'placements' && isIcon(activeScreen) && activeScreen?.url && (() => {
                // Only a screen with an image can hold placements; one without
                // had no asset, so a placement saved to screen-links/null
                // (phone audit, 2026-10-07).
                const screenList = overlays.filter(o => isScreen(o) && o.asset_id);
                // A zone belongs to this icon when it resolves to the icon's
                // key, whatever image it last stored (doctrine rule 17).
                const iconList = overlays.filter(isIcon);
                const isThisIcon = (l) => resolveZoneIconKey(l, iconList) === activeScreen.id;
                const placements = [];
                const placedScreenIds = new Set();
                screenList.forEach(s => {
                  const links = s.screen_links || s.metadata?.screen_links || [];
                  const matching = links.filter(isThisIcon);
                  if (matching.length) {
                    placements.push({ screen: s, matchingCount: matching.length });
                    placedScreenIds.add(s.id);
                  }
                });
                const unplacedScreens = screenList.filter(s => !placedScreenIds.has(s.id));

                const removeFromScreen = async (screen) => {
                  const links = screen.screen_links || screen.metadata?.screen_links || [];
                  const next = links.filter(l => !isThisIcon(l));
                  try {
                    await api.put(`/api/v1/ui-overlays/${showId}/screen-links/${screen.asset_id}`, { screen_links: next });
                    setOverlays(prev => prev.map(o => o.id === screen.id
                      ? { ...o, screen_links: next, metadata: { ...(o.metadata || {}), screen_links: next } }
                      : o));
                    flash(`Removed from ${screen.name}`);
                  } catch (err) {
                    flash(`Failed: ${err?.message || 'unknown error'}`, 'error');
                  }
                };

                // The same placement as the Icons stage's "Place it" (phone
                // audit, 2026-10-15): the first free spot of the grid, and the
                // icon's own destination. A fixed spot stacked repeat adds on
                // top of each other, with no destination.
                const addToScreen = (screen) => {
                  if (!screen) return;
                  handlePlaceIcon(activeScreen, null, screen);
                };

                return (
                  <div className="editor-tab-content">
                    <div style={{ marginBottom: 14 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#2C2C2C', marginBottom: 4 }}>
                        Placed on {placements.length} screen{placements.length === 1 ? '' : 's'}
                      </div>
                      <div style={{ fontSize: 11, color: '#888', lineHeight: 1.5 }}>
                        Add this icon to more screens, or remove it from screens it's already on. Targets and positions stay editable in each screen's Connect stage.
                      </div>
                    </div>

                    {placements.length === 0 ? (
                      <div style={{ fontSize: 11, color: '#999', padding: '12px 0' }}>
                        Not placed on any screen yet.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                        {placements.map(({ screen, matchingCount }) => (
                          <div key={screen.id} style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: 8, border: '1px solid #e8e0d0', borderRadius: 8, background: '#fff',
                          }}>
                            {screen.url ? (
                              <img src={screen.url} alt={screen.name} style={{ width: 32, height: 56, objectFit: 'cover', borderRadius: 4, background: '#f0f0f0', flexShrink: 0 }} />
                            ) : (
                              <div style={{ width: 32, height: 56, borderRadius: 4, background: '#f0ece4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, flexShrink: 0 }}>📱</div>
                            )}
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 600, color: '#2C2C2C', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {screen.name}
                              </div>
                              <div style={{ fontSize: 10, color: '#888', fontFamily: "'DM Mono', monospace" }}>
                                {matchingCount} placement{matchingCount === 1 ? '' : 's'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeFromScreen(screen)}
                              style={{
                                padding: '6px 10px', fontSize: 11, fontWeight: 600,
                                border: '1px solid #f3c5b8', borderRadius: 6,
                                background: '#fff', color: '#B84D2E',
                                cursor: 'pointer', minHeight: 32,
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div style={{ paddingTop: 10, borderTop: '1px solid #f0ece4' }}>
                      <label style={{ display: 'block', fontSize: 10, color: '#888', fontFamily: "'DM Mono', monospace", marginBottom: 4, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase' }}>
                        Place on another screen
                      </label>
                      {unplacedScreens.length === 0 ? (
                        <div style={{ fontSize: 11, color: '#999', padding: '6px 0' }}>
                          Already placed on every screen with an image.
                        </div>
                      ) : (
                        <select
                          value=""
                          onChange={(e) => {
                            const screen = unplacedScreens.find(s => s.id === e.target.value);
                            if (screen) addToScreen(screen);
                          }}
                          style={{ width: '100%', padding: '8px 10px', border: '1px solid #e0d9ce', borderRadius: 6, fontSize: 13, minHeight: 36, background: '#fff' }}
                        >
                          <option value="">— Pick a screen —</option>
                          {unplacedScreens.map(s => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Tap Links render block removed — the tab itself is gone (see tab definitions
                  above). Tap-zone editing lives on the main phone display via the
                  "Edit Tap Zones" button below the phone. */}

              {/* Content Zones sub-tab removed — edit content zones on the
                  top-level Zones tab (Content mode). The detail panel is
                  for per-screen metadata now. */}
            </div>

            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleUpload} style={{ display: 'none' }} />
          </div>
        );
        // Without the Build slot (another stage, or PhoneHub not mounted)
        // it opens as the centred modal it was.
        return detailHost ? createPortal(panel, detailHost) : (
          <>
            <div className="editor-modal-scrim" onClick={closePanel} />
            {panel}
          </>
        );
      })()}
      </>
      )}


      {/* Create Screen Modal */}
      {showCreateModal && (
        <CreateScreenModal
          onClose={() => setShowCreateModal(false)}
          onCreate={handleCreateScreen}
          isIcon={createMode === 'phone_icon'}
          showId={showId}
          existingScreens={overlays.filter(o => isScreen(o))}
        />
      )}

      {/* "+ Add" ▸ Content Area: pick the screen, then draw it in Content
          (Task #2024). */}
      {contentAreaPick && (
        <ContentAreaPickModal
          screens={overlays.filter(o => o.generated && o.url && isScreen(o))}
          currentId={activeScreen?.id}
          onClose={() => setContentAreaPick(false)}
          onPick={afterSave((target) => {
            setContentAreaPick(false);
            setPanelOpen(false);
            setActiveScreen(target);
            setNavHistory([]);
            setActiveTab('content');
          })}
          onAddScreen={() => {
            setContentAreaPick(false);
            setCreateMode('phone');
            setShowCreateModal(true);
          }}
        />
      )}

    </div>
  );
}

const FIT_MODES = [
  { key: 'cover', label: 'Fill & Crop' },
  { key: 'contain', label: 'Fit Inside' },
  { key: 'fill', label: 'Stretch' },
];

function ImageFitControls({ fit, hasScreenOverride, onChange, onSave, onClearOverride, globalFit, onChangeGlobal, onSaveGlobal }) {
  // Default to 'screen' (per-screen override) so accidental edits don't propagate
  // to every screen via the global defaults. Users who explicitly want to change
  // the global defaults have to click "All Screens" first.
  const [editMode, setEditMode] = useState('screen');
  const activeFit = editMode === 'global' ? (globalFit || {}) : fit;
  const activeChange = editMode === 'global' ? onChangeGlobal : onChange;
  const activeSave = editMode === 'global' ? onSaveGlobal : onSave;

  const mode = activeFit.mode || 'cover';
  const scale = activeFit.scale || 100;
  const offsetX = activeFit.offsetX || 0;
  const offsetY = activeFit.offsetY || 0;

  return (
    <div style={{ padding: '4px 0' }}>
      <div className="editor-tab-hint">
        Adjust how the image fits within the phone screen. Use "All Screens" for global defaults or "This Screen" to override.
      </div>
      {/* Mode toggle: global vs per-screen */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 4 }}>
          <button onClick={() => setEditMode('global')} style={{
            padding: '6px 10px', fontSize: 10, fontWeight: 600, border: '1px solid #e0d9ce',
            borderRadius: 6, cursor: 'pointer', minHeight: 32,
            background: editMode === 'global' ? '#B8962E' : '#fff',
            color: editMode === 'global' ? '#fff' : '#888',
          }}>All Screens</button>
          <button onClick={() => setEditMode('screen')} style={{
            padding: '6px 10px', fontSize: 10, fontWeight: 600, border: '1px solid #e0d9ce',
            borderRadius: 6, cursor: 'pointer', minHeight: 32,
            background: editMode === 'screen' ? '#B8962E' : '#fff',
            color: editMode === 'screen' ? '#fff' : '#888',
          }}>This Screen</button>
        </div>
        <button onClick={activeSave} style={{
          padding: '6px 12px', fontSize: 10, fontWeight: 600, border: 'none',
          borderRadius: 6, background: '#B8962E', color: '#fff', cursor: 'pointer', minHeight: 32,
        }}>Save</button>
      </div>

      <div style={{ fontSize: 9, color: '#999', marginBottom: 6, fontFamily: "'DM Mono', monospace" }}>
        {editMode === 'global'
          ? 'These settings apply to all screens by default.'
          : hasScreenOverride
            ? 'This screen has a custom fit override.'
            : 'No override \u2014 using global fit. Change here to override.'}
      </div>

      {/* Fit mode */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
        {FIT_MODES.map(m => (
          <button
            key={m.key}
            onClick={() => activeChange({ mode: m.key })}
            style={{
              flex: 1, padding: '8px 0', fontSize: 11, fontWeight: 600, border: '1px solid #e0d9ce',
              borderRadius: 6, cursor: 'pointer', minHeight: 34,
              background: mode === m.key ? '#2C2C2C' : '#fff',
              color: mode === m.key ? '#fff' : '#888',
            }}
          >{m.label}</button>
        ))}
      </div>

      {/* Scale slider */}
      <div style={{ marginBottom: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
          <span style={{ fontSize: 9, color: '#999', fontFamily: "'DM Mono', monospace" }}>Scale</span>
          <span style={{ fontSize: 9, color: '#666', fontFamily: "'DM Mono', monospace" }}>{scale}%</span>
        </div>
        <input type="range" min={50} max={200} value={scale} onChange={e => activeChange({ scale: parseInt(e.target.value) })}
          style={{ width: '100%', height: 4, cursor: 'pointer' }} />
      </div>

      {/* Position offsets */}
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span style={{ fontSize: 9, color: '#999', fontFamily: "'DM Mono', monospace" }}>X Offset</span>
            <span style={{ fontSize: 9, color: '#666', fontFamily: "'DM Mono', monospace" }}>{offsetX}%</span>
          </div>
          <input type="range" min={-50} max={50} value={offsetX} onChange={e => activeChange({ offsetX: parseInt(e.target.value) })}
            style={{ width: '100%', height: 4, cursor: 'pointer' }} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span style={{ fontSize: 9, color: '#999', fontFamily: "'DM Mono', monospace" }}>Y Offset</span>
            <span style={{ fontSize: 9, color: '#666', fontFamily: "'DM Mono', monospace" }}>{offsetY}%</span>
          </div>
          <input type="range" min={-50} max={50} value={offsetY} onChange={e => activeChange({ offsetY: parseInt(e.target.value) })}
            style={{ width: '100%', height: 4, cursor: 'pointer' }} />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button onClick={() => activeChange({ mode: 'cover', scale: 100, offsetX: 0, offsetY: 0 })} style={{
          padding: '6px 10px', fontSize: 10, color: '#999', background: 'none',
          border: '1px solid #eee', borderRadius: 6, cursor: 'pointer', minHeight: 32,
        }}>Reset</button>
        {editMode === 'screen' && hasScreenOverride && (
          <button onClick={onClearOverride} style={{
            padding: '6px 10px', fontSize: 10, color: '#B8962E', background: 'none',
            border: '1px solid #B8962E30', borderRadius: 6, cursor: 'pointer', minHeight: 32,
          }}>Use Global Fit</button>
        )}
      </div>
    </div>
  );
}

function SectionHeader({ label, expanded, onToggle, badge }) {
  return (
    <button onClick={onToggle} style={{
      display: 'flex', alignItems: 'center', gap: 6, width: '100%',
      padding: '10px 0', border: 'none', background: 'none', cursor: 'pointer',
      borderTop: '1px solid #f0ece4', marginTop: 4, minHeight: 36,
    }}>
      {expanded ? <ChevronDown size={12} color="#aaa" /> : <ChevronRight size={12} color="#aaa" />}
      <span style={{ fontSize: 10, fontWeight: 700, color: '#888', fontFamily: "'DM Mono', monospace", letterSpacing: 0.5, textTransform: 'uppercase' }}>
        {label}
      </span>
      {badge && <span style={{ fontSize: 9, background: '#B8962E20', color: '#B8962E', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>{badge}</span>}
    </button>
  );
}

function ActionBtn({ icon: Icon, label, onClick, disabled, color, primary, className }) {
  // With a className the page's CSS styles it (the screen panel, 2026-10-07).
  if (className) {
    return (
      <button type="button" onClick={onClick} disabled={disabled} className={className}>
        <Icon size={14} aria-hidden="true" /> {label}
      </button>
    );
  }
  return (
    <button onClick={onClick} disabled={disabled} style={{
      display: 'flex', alignItems: 'center', justifyContent: primary ? 'center' : 'flex-start', gap: 6,
      padding: primary ? '10px 16px' : '8px 14px',
      border: primary ? 'none' : `1px solid ${color}20`, borderRadius: 8,
      background: primary ? color : `${color}08`,
      color: primary ? '#fff' : color,
      fontSize: primary ? 13 : 12, fontWeight: 600,
      cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
      minHeight: primary ? 42 : 36, whiteSpace: 'nowrap',
      flex: primary ? 1 : undefined,
    }}>
      <Icon size={primary ? 16 : 14} /> {label}
    </button>
  );
}

function DuplicateSettingsBtn({ screens, onDuplicate }) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false);
    };
    const handleEsc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => { document.removeEventListener('mousedown', handleClickOutside); document.removeEventListener('keydown', handleEsc); };
  }, [open]);

  return (
    <div ref={wrapperRef} style={{ position: 'relative' }}>
      <ActionBtn icon={Copy} label="Copy to…" onClick={() => setOpen(!open)} className="ph-chip-btn" />
      {open && (
        <div className="overlays-dup-dropdown">
          <div className="overlays-dup-dropdown__header">
            Copy fit & links to:
          </div>
          {screens.map(s => (
            <button key={s.id} onClick={() => { onDuplicate(s.id); setOpen(false); }} className="overlays-dup-dropdown__item">
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// "+ Add" ▸ Content Area (Task #2024): a content area is drawn on a screen,
// so this asks which one, starting from the phone's current screen, then
// opens the Content stage there. With no screen to draw on, it offers Screen.
function ContentAreaPickModal({ screens, currentId, onClose, onPick, onAddScreen }) {
  const [pickedId, setPickedId] = useState(() => (
    screens.some(s => s.id === currentId) ? currentId : (screens[0]?.id || '')
  ));
  const picked = screens.find(s => s.id === pickedId);
  return (
    <div className="overlays-modal-backdrop" onClick={onClose}>
      <div className="overlays-modal" role="dialog" aria-label="Add a content area" onClick={e => e.stopPropagation()}>
        <div className="overlays-modal__header">
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>New Content Area</h3>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#999', padding: 8, minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={18} /></button>
        </div>
        <div className="overlays-modal__body">
          {screens.length === 0 ? (
            <div className="overlays-content-pick">
              <p className="overlays-content-pick__note">A content area is drawn on a screen, and no screen has an image yet. Add a screen first.</p>
              <button type="button" className="overlays-modal__submit" onClick={onAddScreen}>Add a Screen</button>
            </div>
          ) : (
            <div className="overlays-content-pick">
              <label htmlFor="content-area-screen" className="overlays-content-pick__label">Which screen is it on?</label>
              <select id="content-area-screen" value={pickedId} onChange={e => setPickedId(e.target.value)} className="overlays-modal__field" style={{ cursor: 'pointer' }}>
                {screens.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="overlays-content-pick__note">Content opens on this screen. Draw the area where the content goes.</p>
              <button type="button" className="overlays-modal__submit" onClick={() => picked && onPick(picked)} disabled={!picked}>Draw it in Content</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CreateScreenModal({ onClose, onCreate, isIcon = false, showId, existingScreens = [] }) {
  const [form, setForm] = useState({ name: '', beat: '', description: '', prompt: '', opens_screen: '' });
  // Optional details (beat / description / generation prompt) collapsed by
  // default — most creators just want to name the thing and pick what it opens.
  // The Generation Prompt is only needed if you plan to AI-generate the image;
  // uploading one later works fine without it.
  const [showOptional, setShowOptional] = useState(false);
  // Direct-upload support: attach an image while creating so the asset is
  // immediately populated. Preview shown inline before Create is clicked.
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadPreview, setUploadPreview] = useState(null);
  const fileInputRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [suggestions, setSuggestions] = useState([]);

  // Auto-suggest linked screen when creating an icon
  useEffect(() => {
    if (!isIcon || !form.name.trim() || !showId) { setSuggestions([]); return; }
    const timer = setTimeout(() => {
      api.get(`/api/v1/ui-overlays/${showId}/types/suggest-links/${encodeURIComponent(form.name.trim())}`)
        .then(r => {
          const data = r.data?.data || [];
          setSuggestions(data);
          // Auto-select first suggestion if user hasn't picked one
          if (data.length > 0 && !form.opens_screen) {
            setForm(f => ({ ...f, opens_screen: data[0].id }));
          }
        })
        .catch(() => setSuggestions([]));
    }, 400);
    return () => clearTimeout(timer);
  }, [isIcon, form.name, showId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    await onCreate(form, uploadFile);
    setSaving(false);
  };

  // File picker: store the File for submit-time upload AND generate a local
  // object URL for an inline preview so creators can confirm before hitting Create.
  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFile(file);
    setUploadPreview((prev) => {
      if (prev) { try { URL.revokeObjectURL(prev); } catch {} }
      return URL.createObjectURL(file);
    });
  };
  const clearFile = () => {
    setUploadFile(null);
    setUploadPreview((prev) => {
      if (prev) { try { URL.revokeObjectURL(prev); } catch {} }
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };
  useEffect(() => () => {
    // Revoke the preview URL on unmount to avoid leaks.
    if (uploadPreview) { try { URL.revokeObjectURL(uploadPreview); } catch {} }
  }, [uploadPreview]);

  return (
    <div className="overlays-modal-backdrop" onClick={onClose}>
      <div className="overlays-modal" onClick={e => e.stopPropagation()}>
        <div className="overlays-modal__header">
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{isIcon ? 'New App Icon' : 'New Phone Screen'}</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#999', padding: 8, minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={18} /></button>
        </div>
        <form onSubmit={handleSubmit} className="overlays-modal__body">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 4, display: 'block' }}>{isIcon ? 'Icon Name' : 'Screen Name'}</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder={isIcon ? 'e.g., Social Feed Icon, Camera Icon' : 'e.g., Feed View, DM Conversation'} className="overlays-modal__field" />
              {/* The key is set from the name now and never changes; a
                  rename later changes only the name (Task #2024). */}
              {deriveTypeKey(form.name) && (
                <div className="overlays-modal__key" data-testid="create-key">
                  Key: <code>{deriveTypeKey(form.name)}</code> — can't be changed later
                </div>
              )}
            </div>

            {/* Inline image upload — lets creators attach their own image right
                here instead of creating a placeholder first then uploading on
                the card. Optional; skipping keeps today's "generate or upload
                later" flow intact. */}
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 4, display: 'block' }}>
                {isIcon ? 'Icon Image' : 'Screen Image'} <span style={{ color: '#A09889', fontWeight: 500 }}>— optional, upload your own</span>
              </label>
              {uploadPreview ? (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: 10,
                  border: '1px solid #E8E0D0',
                  borderRadius: 8,
                  background: '#FAF7F0',
                }}>
                  <img
                    src={uploadPreview}
                    alt="Preview"
                    style={{
                      width: isIcon ? 48 : 42,
                      height: isIcon ? 48 : 72,
                      objectFit: isIcon ? 'contain' : 'cover',
                      borderRadius: 6,
                      background: '#fff',
                      border: '1px solid #E8E0D0',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#2C2C2C', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {uploadFile?.name || 'Selected image'}
                    </div>
                    <div style={{ fontSize: 10, color: '#6B6557', fontFamily: "'DM Mono', monospace", marginTop: 2 }}>
                      Will upload when you click Create
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearFile}
                    style={{
                      padding: '6px 10px', fontSize: 11, fontWeight: 600,
                      border: '1px solid #E8E0D0', borderRadius: 6,
                      background: '#fff', color: '#6B6557',
                      cursor: 'pointer', fontFamily: "'DM Mono', monospace",
                    }}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    width: '100%',
                    padding: '12px',
                    border: '2px dashed #E8E0D0',
                    borderRadius: 8,
                    background: '#FAF7F0',
                    color: '#6B6557',
                    cursor: 'pointer',
                    fontFamily: "'DM Mono', monospace",
                    fontSize: 12,
                    fontWeight: 600,
                    letterSpacing: 0.3,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    transition: 'border-color 0.15s, color 0.15s',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#B8962E'; e.currentTarget.style.color = '#B8962E'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#E8E0D0'; e.currentTarget.style.color = '#6B6557'; }}
                >
                  <Upload size={14} /> Upload image (PNG or JPG)
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFilePick}
                style={{ display: 'none' }}
              />
            </div>
            {isIcon && (
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 4, display: 'block' }}>Opens Screen</label>
                <select
                  value={form.opens_screen}
                  onChange={e => setForm(f => ({ ...f, opens_screen: e.target.value }))}
                  className="overlays-modal__field"
                  style={{ cursor: 'pointer' }}
                >
                  <option value="">None (no navigation)</option>
                  {/* Show suggestions first, highlighted */}
                  {suggestions.length > 0 && <optgroup label="Suggested">
                    {suggestions.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </optgroup>}
                  {/* All screens */}
                  <optgroup label="All Screens">
                    {existingScreens.filter(s => !suggestions.find(sg => sg.id === s.id)).map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </optgroup>
                </select>
                {suggestions.length > 0 && (
                  <div style={{ fontSize: 10, color: '#B8962E', marginTop: 3, fontFamily: "'DM Mono', monospace" }}>
                    Auto-suggested based on icon name
                  </div>
                )}
              </div>
            )}
            {/* Optional details — collapsed by default since most creators
                just want a name + what-it-opens. Beat/Description are
                nice-to-have; Generation Prompt is only needed if you plan
                to AI-generate the image (you can upload one later instead). */}
            <div>
              <button
                type="button"
                onClick={() => setShowOptional(o => !o)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '6px 0', fontSize: 12, fontWeight: 600,
                  border: 'none', background: 'none', cursor: 'pointer',
                  color: '#6B6557', fontFamily: "'DM Mono', monospace",
                  letterSpacing: 0.3,
                }}
              >
                <ChevronRight
                  size={14}
                  style={{
                    transform: showOptional ? 'rotate(90deg)' : 'rotate(0deg)',
                    transition: 'transform 0.15s',
                  }}
                />
                Optional details
                <span style={{ color: '#A09889', fontWeight: 500 }}>
                  · beat, description, AI prompt
                </span>
              </button>
            </div>
            {showOptional && (
              <>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 4, display: 'block' }}>
                    Beat / Trigger <span style={{ color: '#A09889', fontWeight: 500 }}>— optional</span>
                  </label>
                  <input value={form.beat} onChange={e => setForm(f => ({ ...f, beat: e.target.value }))} placeholder="e.g., Beat 2, Login" className="overlays-modal__field" />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 4, display: 'block' }}>
                    Description <span style={{ color: '#A09889', fontWeight: 500 }}>— optional</span>
                  </label>
                  <input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="What the screen shows" className="overlays-modal__field" />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 4, display: 'block' }}>
                    Generation Prompt <span style={{ color: '#A09889', fontWeight: 500 }}>— only if you plan to AI-generate</span>
                  </label>
                  <textarea value={form.prompt} onChange={e => setForm(f => ({ ...f, prompt: e.target.value }))} rows={3} placeholder="Describe the screen for AI generation..." className="overlays-modal__field" style={{ resize: 'vertical' }} />
                </div>
              </>
            )}
            <button type="submit" disabled={saving || !form.name.trim()} className="overlays-modal__submit">
              {saving ? 'Creating...' : isIcon ? 'Create Icon' : 'Create Screen'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
